//! Connected apps: the OAuth grants on an account's keys (customer API).
use crate::{
    App,
    error::{Error, Result},
};
use serde_json::{Value, json};
use sqlx::Row;

/// `GET /v1/account/apps`: the OAuth grants on the account's keys.
pub async fn list_apps(app: &App, account: &str) -> Result<Value> {
    let rows = sqlx::query(
        "SELECT g.id,g.client_id,c.name,c.client_uri,c.logo_uri,g.key_id,k.key_prefix,k.name AS key_name,\
         g.scope,g.created_at,g.last_used_at FROM oauth_grants g \
         JOIN oauth_clients c ON c.id=g.client_id JOIN api_keys k ON k.id=g.key_id \
         WHERE k.account_id=? ORDER BY g.created_at DESC,g.id",
    )
    .bind(account)
    .fetch_all(&app.db)
    .await?;
    let apps: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<String, _>("id"),
                "client_id": r.get::<String, _>("client_id"),
                "client_name": r.get::<String, _>("name"),
                "client_uri": r.get::<Option<String>, _>("client_uri"),
                "logo_uri": r.get::<Option<String>, _>("logo_uri"),
                "key_id": r.get::<String, _>("key_id"),
                "key_prefix": r.get::<String, _>("key_prefix"),
                "key_name": r.get::<String, _>("key_name"),
                "scope": r.get::<String, _>("scope"),
                "created_at": r.get::<i64, _>("created_at"),
                "last_used_at": r.get::<Option<i64>, _>("last_used_at"),
            })
        })
        .collect();
    Ok(json!({"apps": apps}))
}

/// `DELETE /v1/account/apps/{id}`: revokes a grant and all its tokens.
pub async fn revoke_app(app: &App, account: &str, id: &str) -> Result<Value> {
    let done = sqlx::query(
        "DELETE FROM oauth_grants WHERE id=? AND key_id IN (SELECT id FROM api_keys WHERE account_id=?)",
    )
    .bind(id)
    .bind(account)
    .execute(&app.db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(Error::not_found("app_not_found", "No such connected app"));
    }
    Ok(json!({"revoked": true, "id": id}))
}
