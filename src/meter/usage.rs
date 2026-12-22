//! Billable quantities and their price.
use crate::{
    config::{Config, Price},
    error::{Error, Result},
    money,
};
use rust_decimal::{Decimal, prelude::ToPrimitive};
use serde_json::Value;

/// Billable quantities observed for one request.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Usage {
    /// Input tokens, including cached ones.
    pub input: i64,
    /// Of `input`, tokens served from the provider's prompt cache.
    pub cached_input: i64,
    /// Output tokens, including reasoning tokens (providers already count
    /// those within the completion total).
    pub output: i64,
    /// Total tokens, as reported or as input plus output.
    pub total: i64,
    /// Audio duration in milliseconds.
    pub audio_ms: i64,
    /// Generated images (images API responses, chat-completion images).
    pub images: i64,
    /// Unicode characters of text-to-speech input.
    pub characters: i64,
    /// Provider-reported cost in micro-USD. It replaces the token, audio,
    /// image, and character components of the price table, including an
    /// explicit zero. The flat per-request fee is always added on top.
    pub cost: Option<i64>,
    /// Token counts are our estimate: the upstream reported no usage.
    pub estimated: bool,
}

/// Rounds a USD amount to whole micro-USD, half away from zero. A positive
/// amount never rounds down to nothing, so sub-micro requests cannot be
/// repeated for free.
fn round_micro(usd: Decimal) -> Result<i64> {
    let micro = money::round_half_up(usd * Decimal::from(1_000_000))
        .to_i64()
        .ok_or_else(|| Error::bad("Billing overflow"))?;
    Ok(if micro == 0 && usd > Decimal::ZERO {
        1
    } else {
        micro
    })
}

impl Usage {
    /// No usage at all, for example the estimate of a request whose cost
    /// cannot be known up front.
    pub const NONE: Self = Self {
        input: 0,
        cached_input: 0,
        output: 0,
        total: 0,
        audio_ms: 0,
        images: 0,
        characters: 0,
        cost: None,
        estimated: false,
    };

    /// Reads an OpenAI-style `usage` object.
    ///
    /// Accepts both `prompt_tokens` and `input_tokens` spellings, and audio
    /// durations in `audio_seconds` or `seconds`. Counts are clamped to sane
    /// ranges.
    pub fn parse(v: &Value) -> Self {
        let tokens = |a: &str, b: &str| {
            v[a].as_i64()
                .or_else(|| v[b].as_i64())
                .unwrap_or(0)
                .clamp(0, 1_000_000_000)
        };
        let input = tokens("prompt_tokens", "input_tokens");
        let output = tokens("completion_tokens", "output_tokens");
        let cached = [
            "prompt_tokens_details",
            "input_tokens_details",
            "input_token_details",
        ]
        .into_iter()
        .find_map(|k| v[k]["cached_tokens"].as_i64())
        .unwrap_or(0)
        .clamp(0, input);
        let audio_seconds = v["audio_seconds"]
            .as_f64()
            .or_else(|| v["seconds"].as_f64())
            .unwrap_or(0.0)
            .clamp(0.0, 864_000.0);
        Self {
            input,
            cached_input: cached,
            output,
            total: v["total_tokens"]
                .as_i64()
                .unwrap_or(input + output)
                .clamp(0, 2_000_000_000),
            audio_ms: (audio_seconds * 1000.0).round() as i64,
            cost: v
                .get("cost")
                .filter(|c| !c.is_null())
                .and_then(|c| money::value(c).ok()),
            ..Self::default()
        }
    }

    /// Whether any billable quantity was observed.
    pub fn is_empty(&self) -> bool {
        self.cost.is_none()
            && self.total == 0
            && self.audio_ms == 0
            && self.images == 0
            && self.characters == 0
    }

    /// Accumulates another usage report (for example one per realtime
    /// response within a WebSocket session).
    pub fn add(&mut self, other: &Self) {
        self.input = self.input.saturating_add(other.input);
        self.cached_input = self.cached_input.saturating_add(other.cached_input);
        self.output = self.output.saturating_add(other.output);
        self.total = self.total.saturating_add(other.total);
        self.audio_ms = self.audio_ms.saturating_add(other.audio_ms);
        self.images = self.images.saturating_add(other.images);
        self.characters = self.characters.saturating_add(other.characters);
        self.estimated |= other.estimated;
        self.cost = match (self.cost, other.cost) {
            (None, None) => None,
            (a, b) => Some(a.unwrap_or(0).saturating_add(b.unwrap_or(0))),
        };
    }

    /// Returns the upstream cost of the request in micro-USD.
    ///
    /// The exact decimal sum is rounded once:
    ///
    /// ```text
    /// usage  = provider cost                      if the provider reported one
    ///        = ((input - cached) * input_price
    ///           + cached * cached_input_price     (defaults to input_price)
    ///           + output * output_price
    ///           + characters * characters_price) / 1e6
    ///          + audio_seconds * audio_second_price
    ///          + images * image_price             otherwise
    /// cost   = usage + request_price              only when `success`
    /// ```
    ///
    /// `success` means the upstream answered 2xx (or a realtime session was
    /// established). Failed requests are never charged the flat fee.
    pub fn cost(&self, config: &Config, model: &str, success: bool) -> Result<i64> {
        let price = config.price(model);
        let mut total = match (self.cost, price) {
            (Some(cost), _) => Decimal::from(cost) / Decimal::from(1_000_000),
            (None, Some(price)) => self.priced(price)?,
            (None, None) => Decimal::ZERO,
        };
        if success && let Some(price) = price {
            total += money::decimal(&price.request)?;
        }
        round_micro(total)
    }

    fn priced(&self, price: &Price) -> Result<Decimal> {
        let per_million = Decimal::from(1_000_000);
        let input = money::decimal(&price.input)?;
        let cached_price = match &price.cached_input {
            Some(p) => money::decimal(p)?,
            None => input,
        };
        let cached = self.cached_input.clamp(0, self.input);
        Ok((Decimal::from(self.input - cached) * input
            + Decimal::from(cached) * cached_price
            + Decimal::from(self.output) * money::decimal(&price.output)?
            + Decimal::from(self.characters) * money::decimal(&price.characters)?)
            / per_million
            + Decimal::from(self.audio_ms) * money::decimal(&price.audio_second)?
                / Decimal::from(1000)
            + Decimal::from(self.images) * money::decimal(&price.image)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(price: Price) -> Config {
        let mut config = Config::default();
        config.prices.insert("m".into(), price);
        config
    }

    fn price(input: &str, output: &str) -> Price {
        Price {
            input: input.into(),
            output: output.into(),
            ..Price::default()
        }
    }

    #[test]
    fn cached_input_is_billed_at_its_own_rate_and_total_is_unchanged() {
        let usage = Usage {
            input: 1000,
            cached_input: 400,
            output: 100,
            total: 1100,
            ..Usage::default()
        };
        let cached = Price {
            cached_input: Some("0.5".into()),
            ..price("2", "8")
        };
        // 600*2 + 400*0.5 + 100*8 = 2200 micro-USD.
        assert_eq!(usage.cost(&config(cached), "m", true).unwrap(), 2200);
        // Without a cached price the input price applies to every input token.
        assert_eq!(
            usage.cost(&config(price("2", "8")), "m", true).unwrap(),
            2800
        );
    }

    #[test]
    fn provider_cost_replaces_components_but_not_the_request_fee() {
        let priced = Price {
            request: "0.001".into(),
            ..price("2", "8")
        };
        let config = config(priced);
        let free = Usage {
            input: 1000,
            cost: Some(0),
            ..Usage::default()
        };
        assert_eq!(free.cost(&config, "m", true).unwrap(), 1000);
        assert_eq!(free.cost(&config, "m", false).unwrap(), 0);
        let paid = Usage {
            cost: Some(250),
            ..Usage::default()
        };
        assert_eq!(paid.cost(&config, "m", true).unwrap(), 1250);
    }

    #[test]
    fn characters_audio_and_images_are_priced() {
        let priced = Price {
            characters: "15".into(),
            audio_second: "0.01".into(),
            image: "0.04".into(),
            ..price("0", "0")
        };
        let usage = Usage {
            characters: 1000,
            audio_ms: 1500,
            images: 2,
            ..Usage::default()
        };
        // 1000 chars * 15 / 1e6 + 1.5 s * 0.01 + 2 * 0.04.
        assert_eq!(
            usage.cost(&config(priced), "m", true).unwrap(),
            15_000 + 15_000 + 80_000
        );
    }

    #[test]
    fn rounding_is_done_once_half_away_and_never_to_free() {
        let config = config(price("0.5", "1.5"));
        // 10*0.5 + 5*1.5 = 12.5 micro-USD rounds up (half-even would give 12).
        let usage = Usage {
            input: 10,
            output: 5,
            ..Usage::default()
        };
        assert_eq!(usage.cost(&config, "m", true).unwrap(), 13);
        // 1 token at 0.5/M is 0.5 micro-USD: charged, not rounded to nothing.
        let one = Usage {
            input: 1,
            ..Usage::default()
        };
        assert_eq!(one.cost(&config, "m", true).unwrap(), 1);
        assert_eq!(Usage::default().cost(&config, "m", true).unwrap(), 0);
    }

    #[test]
    fn add_accumulates_every_component() {
        let mut a = Usage {
            input: 1,
            cached_input: 1,
            characters: 2,
            ..Usage::default()
        };
        a.add(&Usage {
            input: 2,
            estimated: true,
            cost: Some(5),
            ..Usage::default()
        });
        assert_eq!(
            (a.input, a.cached_input, a.characters, a.cost),
            (3, 1, 2, Some(5))
        );
        assert!(a.estimated);
    }
}
