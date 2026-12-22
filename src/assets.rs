//! Static files of the UI, embedded in the binary.
use axum::{
    http::header,
    response::{IntoResponse, Response},
};

const CSS: &str = "text/css; charset=utf-8";
const JAVASCRIPT: &str = "text/javascript; charset=utf-8";
const PNG: &str = "image/png";
const SVG: &str = "image/svg+xml";

/// One embedded file.
pub(crate) struct Asset {
    /// The URL path that serves it.
    pub path: &'static str,
    content_type: &'static str,
    bytes: &'static [u8],
}

impl Asset {
    pub(crate) fn response(&self) -> Response {
        ([(header::CONTENT_TYPE, self.content_type)], self.bytes).into_response()
    }
}

/// Embeds `assets/<file>` and serves it as `/assets/<file>`.
macro_rules! asset {
    ($content_type:expr, $file:literal) => {
        Asset {
            path: concat!("/assets/", $file),
            content_type: $content_type,
            bytes: include_bytes!(concat!("../assets/", $file)),
        }
    };
}

/// Files other than the UI modules.
static FILES: &[Asset] = &[
    asset!(JAVASCRIPT, "theme.js"),
    asset!(CSS, "style.css"),
    asset!(SVG, "favicon.svg"),
    asset!(PNG, "favicon-32.png"),
];

/// The ES modules of the UI. `main.js` is the entry point.
static MODULES: &[Asset] = &[
    asset!(JAVASCRIPT, "app/accounts.js"),
    asset!(JAVASCRIPT, "app/api.js"),
    asset!(JAVASCRIPT, "app/billing.js"),
    asset!(JAVASCRIPT, "app/charts.js"),
    asset!(JAVASCRIPT, "app/checkout.js"),
    asset!(JAVASCRIPT, "app/code.js"),
    asset!(JAVASCRIPT, "app/consent.js"),
    asset!(JAVASCRIPT, "app/crypto.js"),
    asset!(JAVASCRIPT, "app/docs.js"),
    asset!(JAVASCRIPT, "app/feedback.js"),
    asset!(JAVASCRIPT, "app/format.js"),
    asset!(JAVASCRIPT, "app/guides.js"),
    asset!(JAVASCRIPT, "app/header.js"),
    asset!(JAVASCRIPT, "app/icons.js"),
    asset!(JAVASCRIPT, "app/keys.js"),
    asset!(JAVASCRIPT, "app/landing.js"),
    asset!(JAVASCRIPT, "app/legal.js"),
    asset!(JAVASCRIPT, "app/links.js"),
    asset!(JAVASCRIPT, "app/lists.js"),
    asset!(JAVASCRIPT, "app/main.js"),
    asset!(JAVASCRIPT, "app/orders.js"),
    asset!(JAVASCRIPT, "app/plan-forms.js"),
    asset!(JAVASCRIPT, "app/plans.js"),
    asset!(JAVASCRIPT, "app/qr.js"),
    asset!(JAVASCRIPT, "app/requests.js"),
    asset!(JAVASCRIPT, "app/routing.js"),
    asset!(JAVASCRIPT, "app/shell.js"),
    asset!(JAVASCRIPT, "app/signup.js"),
    asset!(JAVASCRIPT, "app/skeletons.js"),
    asset!(JAVASCRIPT, "app/state.js"),
    asset!(JAVASCRIPT, "app/theme.js"),
    asset!(JAVASCRIPT, "app/top-up.js"),
    asset!(JAVASCRIPT, "app/ui.js"),
    asset!(JAVASCRIPT, "app/views.js"),
    asset!(JAVASCRIPT, "app/wiring.js"),
];

/// Every embedded file.
pub(crate) fn all() -> impl Iterator<Item = &'static Asset> {
    FILES.iter().chain(MODULES)
}

/// `<link rel="modulepreload">` tags for the UI modules, so the browser
/// fetches them at once instead of discovering them import by import.
pub(crate) fn module_preloads() -> String {
    MODULES
        .iter()
        .map(|module| format!("<link rel=\"modulepreload\" href=\"{}\">", module.path))
        .collect::<Vec<_>>()
        .join("\n  ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn every_ui_module_is_embedded() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/assets/app");
        let on_disk: BTreeSet<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .filter(|name| name.ends_with(".js"))
            .map(|name| format!("/assets/app/{name}"))
            .collect();
        let embedded: BTreeSet<String> = MODULES.iter().map(|m| m.path.to_owned()).collect();
        assert_eq!(embedded, on_disk);
    }
}
