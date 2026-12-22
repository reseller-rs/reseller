//! Request admission, usage accounting, and settlement.
//!
//! [`Meter::begin`] admits a request (key status, balance for paid models,
//! rate and usage limits) and logs it with its worst-case cost ([`Hold`]) in
//! the same write transaction. Holds of requests in flight count against the
//! balance and every limit, so concurrent requests cannot overshoot them.
//! [`Meter::finish`] prices observed usage and settles it exactly once. A
//! meter dropped mid-stream settles in the background with whatever usage was
//! observed.
mod admission;
mod usage;

pub use admission::{Hold, preflight};
pub use usage::Usage;

use crate::{
    App, billing,
    config::{Config, Tier},
    db::{self, HOUR, id, now},
    error::Result,
    identity::Identity,
    money,
    payments::deposits,
};
use axum::http::StatusCode;
use sqlx::SqliteConnection;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};

/// Logged status of a request whose client left before the end (nginx's
/// "client closed request").
const CLIENT_CLOSED_REQUEST: u16 = 499;
/// Background tries to persist a settlement that failed.
const SETTLEMENT_RETRIES: u32 = 3;

/// Descriptive fields recorded for every proxied request.
#[derive(Clone, Copy, Debug)]
pub struct RequestMeta<'a> {
    pub method: &'a str,
    pub path: &'a str,
    pub kind: &'a str,
    /// Public model id (empty when the request needs none).
    pub model: &'a str,
    /// Free requests are never billed and need no balance.
    pub tier: Tier,
    /// Upstream model names of the model's routes. A paid request holds the
    /// worst case over them.
    pub routes: &'a [&'a str],
    pub ip: &'a str,
    /// Worst-case usage of the request, priced into its [`Hold`].
    pub estimate: &'a Usage,
}

/// One request sent to a route.
#[derive(Clone, Debug)]
pub struct Attempt {
    pub provider: String,
    /// Upstream model name.
    pub model: String,
    /// HTTP status, or 0 when no response head arrived.
    pub status: u16,
    pub latency_ms: i64,
}

/// An admitted request awaiting settlement.
pub struct Meter {
    app: App,
    pub id: String,
    identity: Option<Identity>,
    config: Arc<Config>,
    public_model: String,
    tier: Tier,
    pub status: u16,
    /// The upstream answered successfully. It gates the flat request fee.
    /// Independent of `status`, which also records client-side outcomes
    /// such as 499.
    pub success: bool,
    pub bytes_in: i64,
    pub bytes_out: i64,
    pub usage: Usage,
    pub error: Option<String>,
    attempts: Vec<Attempt>,
    start: Instant,
    settled: bool,
}

/// Values persisted at settlement. They are detached from [`Meter`] so a
/// dropped meter can settle on a background task.
struct Settlement {
    app: App,
    id: String,
    identity: Option<Identity>,
    config: Arc<Config>,
    public_model: String,
    tier: Tier,
    status: u16,
    success: bool,
    duration_ms: i64,
    bytes_in: i64,
    bytes_out: i64,
    usage: Usage,
    error: Option<String>,
    attempts: Vec<Attempt>,
}

impl Meter {
    /// Admits and logs a request. Callers without a key (anonymous and the
    /// operator) are logged but never billed.
    pub async fn begin(
        app: &App,
        identity: Option<Identity>,
        meta: RequestMeta<'_>,
    ) -> Result<Self> {
        let config = app.config().await;
        let hold = match (&identity, meta.tier) {
            (Some(identity), Tier::Paid) => {
                Hold::of(&config, identity, meta.routes, meta.estimate)?
            }
            (Some(_), Tier::Free) => Hold {
                micro: 0,
                tokens: meta.estimate.total.max(0),
            },
            (None, _) => Hold::default(),
        };
        let mut tx = db::write(&app.db).await?;
        if let Some(identity) = &identity
            && let Err(e) = admission::admit(&mut tx, &config, identity, meta.tier, hold).await
        {
            // Release the write lock before asking Payroof for deposit details.
            tx.rollback().await?;
            return Err(deposits::explain_quota(app, &config, &identity.account_id, e).await);
        }
        let request_id = id();
        sqlx::query(
            "INSERT INTO requests(id,account_id,key_id,created_at,method,path,kind,model,public_model,\
             tier,ip,hold_micro,hold_tokens) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(&request_id)
        .bind(identity.as_ref().map(|i| &i.account_id))
        .bind(identity.as_ref().map(|i| &i.key_id))
        .bind(now())
        .bind(meta.method)
        .bind(meta.path)
        .bind(meta.kind)
        .bind(meta.model)
        .bind(meta.model)
        .bind(meta.tier.as_str())
        .bind(meta.ip)
        .bind(hold.micro)
        .bind(hold.tokens)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(Self {
            app: app.clone(),
            id: request_id,
            identity,
            config,
            public_model: meta.model.into(),
            tier: meta.tier,
            status: StatusCode::BAD_GATEWAY.as_u16(),
            success: false,
            bytes_in: 0,
            bytes_out: 0,
            usage: Usage::default(),
            error: None,
            attempts: Vec::new(),
            start: Instant::now(),
            settled: false,
        })
    }

    /// Records a failure that happened before any response was relayed.
    pub fn fail(&mut self, status: StatusCode, error: &str) {
        self.status = status.as_u16();
        self.error = Some(error.into());
    }

    /// Records that the client left before the response ended, unless a
    /// failure was recorded first.
    pub fn client_disconnected(&mut self) {
        if self.error.is_none() {
            self.status = CLIENT_CLOSED_REQUEST;
            self.error = Some("client disconnected".into());
        }
    }

    /// Records one attempt on a route. The last one is the route that
    /// answered, and prices the request.
    pub fn attempt(&mut self, provider: &str, model: &str, status: u16, latency: Duration) {
        self.attempts.push(Attempt {
            provider: provider.into(),
            model: model.into(),
            status,
            latency_ms: i64::try_from(latency.as_millis()).unwrap_or(i64::MAX),
        });
    }

    /// Settles the request: bills usage, updates aggregates, and closes the log.
    ///
    /// If settlement fails, the same values are retried in the background and
    /// the error is still returned.
    pub async fn finish(mut self) -> Result<()> {
        self.settled = true;
        let settlement = self.settlement();
        let result = settlement.persist().await;
        if result.is_err() {
            settlement.retry_in_background();
        }
        result
    }

    fn settlement(&self) -> Settlement {
        Settlement {
            app: self.app.clone(),
            id: self.id.clone(),
            identity: self.identity.clone(),
            config: self.config.clone(),
            public_model: self.public_model.clone(),
            tier: self.tier,
            status: self.status,
            success: self.success,
            duration_ms: i64::try_from(self.start.elapsed().as_millis()).unwrap_or(i64::MAX),
            bytes_in: self.bytes_in,
            bytes_out: self.bytes_out,
            usage: self.usage.clone(),
            error: self.error.clone(),
            attempts: self.attempts.clone(),
        }
    }
}

impl Drop for Meter {
    /// Settles an unfinished meter in the background as a 499 interrupted
    /// request, so streamed tokens are still billed.
    fn drop(&mut self) {
        if self.settled {
            return;
        }
        let mut settlement = self.settlement();
        settlement.status = CLIENT_CLOSED_REQUEST;
        settlement.error = Some("stream interrupted".into());
        settlement.retry_in_background();
    }
}

impl Settlement {
    /// Persists on a tracked background task that shutdown waits for.
    ///
    /// Retries a few times to ride out transient database contention.
    fn retry_in_background(self) {
        let tasks = self.app.tasks.clone();
        tasks.spawn(async move {
            for attempt in 1..=SETTLEMENT_RETRIES {
                match self.persist().await {
                    Ok(()) => return,
                    Err(e) => tracing::error!(
                        error = %e,
                        request_id = %self.id,
                        attempt,
                        "meter settlement failed"
                    ),
                }
                tokio::time::sleep(Duration::from_millis(100) * attempt).await;
            }
        });
    }

    /// The upstream cost and the amount billed, in micro-USD, for usage of
    /// the upstream `model`.
    fn cost(&self, model: &str) -> Result<Cost> {
        // Free requests are never billed. The cost is only recorded when the
        // provider reported one.
        if self.tier == Tier::Free {
            return Ok(Cost {
                upstream: self.usage.cost.unwrap_or(0).max(0),
                billed: 0,
            });
        }
        let upstream = self.usage.cost(&self.config, model, self.success)?;
        let billed = match &self.identity {
            Some(identity) => money::markup(upstream, &identity.markup)?,
            None => 0,
        };
        Ok(Cost { upstream, billed })
    }

    async fn persist(&self) -> Result<()> {
        let answered = self.attempts.last();
        let model = answered.map_or(self.public_model.as_str(), |a| a.model.as_str());
        let cost = self.cost(model)?;
        let mut tx = db::write(&self.app.db).await?;
        if !self.close_request(&mut tx, answered, model, cost).await? {
            return Ok(()); // already settled
        }
        if let Some(identity) = &self.identity {
            self.bill(&mut tx, identity, cost).await?;
        }
        self.record_routes(&mut tx, cost).await?;
        sqlx::query(
            "UPDATE totals SET requests=requests+1,tokens=tokens+?,\
             upstream_micro=upstream_micro+?,billed_micro=billed_micro+? WHERE id=1",
        )
        .bind(self.usage.total)
        .bind(cost.upstream)
        .bind(cost.billed)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        tracing::info!(
            request_id = %self.id,
            status = self.status,
            model = %self.public_model,
            tier = self.tier.as_str(),
            provider = answered.map_or("", |a| a.provider.as_str()),
            attempts = self.attempts.len(),
            tokens = self.usage.total,
            estimated = self.usage.estimated,
            billed_micro = cost.billed,
            "request completed"
        );
        Ok(())
    }

    /// Closes the request row, which releases its hold. False when it was
    /// closed before.
    async fn close_request(
        &self,
        conn: &mut SqliteConnection,
        answered: Option<&Attempt>,
        model: &str,
        cost: Cost,
    ) -> Result<bool> {
        let closed = sqlx::query(
            "UPDATE requests SET status=?,duration_ms=?,bytes_in=?,bytes_out=?,tokens=?,\
             upstream_micro=?,billed_micro=?,error=?,model=?,provider=?,attempts=?,estimated=?,\
             input_tokens=?,output_tokens=?,cached_tokens=?,characters=?,audio_ms=?,images=?,\
             finished=1 WHERE id=? AND finished=0",
        )
        .bind(i64::from(self.status))
        .bind(self.duration_ms)
        .bind(self.bytes_in)
        .bind(self.bytes_out)
        .bind(self.usage.total)
        .bind(cost.upstream)
        .bind(cost.billed)
        .bind(&self.error)
        .bind(model)
        .bind(answered.map(|a| &a.provider))
        .bind(i64::try_from(self.attempts.len()).unwrap_or(i64::MAX))
        .bind(self.usage.estimated)
        .bind(self.usage.input.max(0))
        .bind(self.usage.output.max(0))
        .bind(self.usage.cached_input.max(0))
        .bind(self.usage.characters.max(0))
        .bind(self.usage.audio_ms.max(0))
        .bind(self.usage.images.max(0))
        .bind(&self.id)
        .execute(&mut *conn)
        .await?;
        Ok(closed.rows_affected() > 0)
    }

    /// Debits the account and adds the request to the key's usage.
    async fn bill(
        &self,
        conn: &mut SqliteConnection,
        identity: &Identity,
        cost: Cost,
    ) -> Result<()> {
        billing::debit(conn, &identity.account_id, cost.billed).await?;
        sqlx::query(
                "INSERT INTO usage_buckets(hour,key_id,account_id,model,requests,tokens,upstream_micro,billed_micro) \
                 VALUES(?,?,?,?,1,?,?,?) ON CONFLICT(hour,key_id,model) DO UPDATE SET \
                 requests=requests+1,tokens=tokens+excluded.tokens,\
                 upstream_micro=upstream_micro+excluded.upstream_micro,\
                 billed_micro=billed_micro+excluded.billed_micro",
            )
            .bind(now() / HOUR * HOUR)
            .bind(&identity.key_id)
            .bind(&identity.account_id)
            .bind(&self.public_model)
            .bind(self.usage.total)
            .bind(cost.upstream)
            .bind(cost.billed)
            .execute(&mut *conn)
            .await?;
        sqlx::query("UPDATE api_keys SET billed_micro=billed_micro+? WHERE id=?")
            .bind(cost.billed)
            .bind(&identity.key_id)
            .execute(&mut *conn)
            .await?;
        Ok(())
    }

    /// Adds every attempt to the statistics of its route. The last one
    /// answered, so it carries the tokens and the cost.
    async fn record_routes(&self, conn: &mut SqliteConnection, cost: Cost) -> Result<()> {
        for (i, attempt) in self.attempts.iter().enumerate() {
            let last = i + 1 == self.attempts.len();
            let failed = matches!(attempt.status, 0 | 401..=403 | 408 | 500..);
            sqlx::query(
                "INSERT INTO route_usage(hour,provider,model,tier,requests,failures,rate_limited,\
                 tokens,upstream_micro,latency_ms_sum) VALUES(?,?,?,?,1,?,?,?,?,?) \
                 ON CONFLICT(hour,provider,model,tier) DO UPDATE SET requests=requests+1,\
                 failures=failures+excluded.failures,rate_limited=rate_limited+excluded.rate_limited,\
                 tokens=tokens+excluded.tokens,upstream_micro=upstream_micro+excluded.upstream_micro,\
                 latency_ms_sum=latency_ms_sum+excluded.latency_ms_sum",
            )
            .bind(now() / HOUR * HOUR)
            .bind(&attempt.provider)
            .bind(&attempt.model)
            .bind(self.tier.as_str())
            .bind(i64::from(failed))
            .bind(i64::from(attempt.status == 429))
            .bind(if last { self.usage.total } else { 0 })
            .bind(if last { cost.upstream } else { 0 })
            .bind(attempt.latency_ms)
            .execute(&mut *conn)
            .await?;
        }
        Ok(())
    }
}

/// What a settled request cost, in micro-USD.
#[derive(Clone, Copy)]
struct Cost {
    upstream: i64,
    billed: i64,
}
