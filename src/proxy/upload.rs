//! Streamed uploads: counting and bounding the client's bytes, and rewriting
//! the `model` part of a multipart form while it passes through.
use super::{models, multipart::Multipart};
use crate::{
    config::{Capability, Config},
    error::{Error, Result},
    identity::Caller,
};
use axum::body::{Body, BodyDataStream};
use bytes::Bytes;
use futures_util::StreamExt;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicI64, Ordering},
};

/// The message of the error that aborts an oversized upload.
const TOO_LARGE: &str = "upload exceeds limit";

/// State shared between the streaming upload (polled by the HTTP client)
/// and the exchange task that owns the meter.
#[derive(Clone, Default)]
pub(super) struct UploadCounter {
    bytes: Arc<AtomicI64>,
    too_large: Arc<AtomicBool>,
    /// The client's own upload failed (disconnect, reset) mid-stream.
    client_aborted: Arc<AtomicBool>,
    rejection: Arc<Mutex<Option<Error>>>,
}

impl UploadCounter {
    /// Bytes of the request body read so far.
    pub(super) fn bytes(&self) -> i64 {
        self.bytes.load(Ordering::Relaxed)
    }

    /// Whether the upload was cut off for exceeding the size limit.
    pub(super) fn is_too_large(&self) -> bool {
        self.too_large.load(Ordering::Relaxed)
    }

    /// Takes the reason the upload was aborted (the client gets this error,
    /// not a 502).
    pub(super) fn take_rejection(&self) -> Option<Error> {
        self.rejection
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
    }

    /// Records the abort reason (first one wins).
    fn reject(&self, error: Error) -> std::io::Error {
        let message = error.to_string();
        self.rejection
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_or_insert(error);
        std::io::Error::other(message)
    }

    /// Records that reading the client's body failed and returns the error
    /// that aborts the upstream upload.
    fn client_failed(
        &self,
        error: impl std::error::Error + Send + Sync + 'static,
    ) -> std::io::Error {
        self.client_aborted.store(true, Ordering::Relaxed);
        std::io::Error::other(error)
    }

    /// Whether the upload stopped because of the client (too large, aborted,
    /// or rejected), not because of the route. Such attempts say nothing about
    /// the route's health and are not retried elsewhere.
    pub(super) fn client_caused(&self) -> bool {
        self.is_too_large() || self.client_aborted.load(Ordering::Relaxed)
    }

    /// Counts `len` more uploaded bytes. False when that exceeds `max`.
    pub(super) fn add(&self, len: usize, max: usize) -> bool {
        let len = i64::try_from(len).unwrap_or(i64::MAX);
        let over = self
            .bytes
            .fetch_add(len, Ordering::Relaxed)
            .saturating_add(len)
            > i64::try_from(max).unwrap_or(i64::MAX);
        if over {
            self.too_large.store(true, Ordering::Relaxed);
        }
        !over
    }
}

/// Streams `body` unchanged, counting its bytes and aborting above `max`.
pub(super) fn raw_body(body: Body, counter: UploadCounter, max: usize) -> reqwest::Body {
    let mut source = body.into_data_stream();
    reqwest::Body::wrap_stream(async_stream::stream! {
        while let Some(chunk) = source.next().await {
            let chunk = chunk.map_err(|e| counter.client_failed(e))?;
            if !counter.add(chunk.len(), max) {
                yield Err(std::io::Error::other(TOO_LARGE));
                return;
            }
            yield Ok::<Bytes, std::io::Error>(chunk);
        }
    })
}

/// The start of a multipart upload, read until its `model` part completed
/// (or a bounded amount of it), and the rest of the stream.
pub(super) struct PendingUpload {
    boundary: String,
    /// Everything read so far, unmodified.
    prefix: Vec<u8>,
    /// The rest of the body, or `None` when it ended while the prefix was read.
    rest: Option<BodyDataStream>,
    /// Follows the model parts of the rest of the body.
    sniff: Multipart,
    /// The first `model` part, when the prefix holds one.
    requested: Option<String>,
    /// Further `model` parts of the prefix.
    later: Vec<String>,
    /// The resolved model, for checking later parts. Set once it is known.
    bound: Option<Bound>,
}

/// What later `model` parts are compared with.
pub(super) struct Bound {
    pub config: Arc<Config>,
    pub caller: Caller,
    pub capability: Capability,
    /// Public id of the model the request resolved to.
    pub id: String,
}

impl PendingUpload {
    /// Reads the body until the first `model` part is complete, or until
    /// `max_json_body_bytes` were buffered, or the body ends.
    pub(super) async fn read(
        config: &Arc<Config>,
        boundary: &str,
        body: Body,
        counter: &UploadCounter,
    ) -> Result<Self> {
        let max = config.max_stream_body_bytes;
        let mut sniff = Multipart::reader(boundary);
        let mut rest = body.into_data_stream();
        let mut prefix = Vec::new();
        let mut models = Vec::new();
        let mut ended = false;
        loop {
            let Some(chunk) = rest.next().await else {
                ended = true;
                break;
            };
            let chunk = chunk.map_err(|_| Error::bad("The upload was interrupted"))?;
            if !counter.add(chunk.len(), max) {
                return Err(Error::too_large("Upload exceeds limit"));
            }
            sniff.push(&chunk)?;
            prefix.extend_from_slice(&chunk);
            models.extend(sniff.take_models());
            if !models.is_empty() || prefix.len() > config.max_json_body_bytes {
                break;
            }
        }
        let mut models = models.into_iter();
        Ok(Self {
            boundary: boundary.to_owned(),
            prefix,
            rest: (!ended).then_some(rest),
            sniff,
            requested: models.next(),
            later: models.collect(),
            bound: None,
        })
    }

    /// The model the form asks for, when its prefix names one.
    pub(super) fn requested(&self) -> Option<&str> {
        self.requested.as_deref()
    }

    /// Ties the upload to the model it resolved to: every further `model`
    /// part must name the same one.
    pub(super) fn bind(&mut self, bound: Bound) -> Result<()> {
        for later in &self.later {
            bound.check(later)?;
        }
        self.bound = Some(bound);
        Ok(())
    }

    /// The upload body, with the `model` part rewritten to `route_model`.
    /// A form without one gains it at the end.
    pub(super) fn into_body(
        self,
        route_model: &str,
        counter: UploadCounter,
        max: usize,
    ) -> reqwest::Body {
        let Self {
            boundary,
            prefix,
            mut rest,
            mut sniff,
            bound,
            ..
        } = self;
        let mut rewrite = Multipart::rewriter(&boundary, route_model);
        let upload = async_stream::stream! {
            match rewrite.push(&prefix) {
                Ok(out) if !out.is_empty() => yield Ok::<Bytes, std::io::Error>(Bytes::from(out)),
                Ok(_) => {}
                Err(e) => {
                    yield Err(counter.reject(e));
                    return;
                }
            }
            loop {
                let next = match rest.as_mut() {
                    Some(rest) => rest.next().await,
                    None => None,
                };
                let Some(chunk) = next else { break };
                let chunk = match chunk {
                    Ok(chunk) => chunk,
                    Err(e) => {
                        yield Err(counter.client_failed(e));
                        return;
                    }
                };
                if !counter.add(chunk.len(), max) {
                    yield Err(std::io::Error::other(TOO_LARGE));
                    return;
                }
                if let Err(e) = sniff.push(&chunk) {
                    yield Err(counter.reject(e));
                    return;
                }
                if let Some(bound) = &bound {
                    for value in sniff.take_models() {
                        if let Err(e) = bound.check(&value) {
                            yield Err(counter.reject(e));
                            return;
                        }
                    }
                }
                match rewrite.push(&chunk) {
                    Ok(out) if !out.is_empty() => yield Ok(Bytes::from(out)),
                    Ok(_) => {}
                    Err(e) => {
                        yield Err(counter.reject(e));
                        return;
                    }
                }
            }
            let out = rewrite.finish();
            if !out.is_empty() {
                yield Ok(Bytes::from(out));
            }
        };
        reqwest::Body::wrap_stream(upload)
    }
}

impl Bound {
    /// Fails with `model_must_precede_file` when `value` (a `model` part)
    /// names another model than the one the request resolved to.
    fn check(&self, value: &str) -> Result<()> {
        if value.is_empty() {
            return Ok(());
        }
        let model = models::resolve(&self.config, &self.caller, self.capability, Some(value))?;
        if model.id == self.id {
            Ok(())
        } else {
            Err(
                Error::bad("The model part must come before the file and may not change")
                    .with_code("model_must_precede_file")
                    .with_param("model"),
            )
        }
    }
}
