//! Streaming `multipart/form-data` parser that reads or rewrites the `model`
//! field of an upload (for example speech-to-text) without buffering files.
use crate::error::{Error, Result};

/// Longest accepted `model` form value, in bytes (matches the allowlist entry
/// limit).
const MODEL_LIMIT: usize = 256;
/// Longest accepted header block of one part, in bytes.
const PART_HEADER_LIMIT: usize = 64 * 1024;

/// Streaming parser of a multipart/form-data body. Every part other than
/// `model`, including file payloads, streams through untouched.
///
/// A body that cannot be parsed is an error, never forwarded unparsed: a
/// `model` part this parser misses would reach the upstream unchecked.
pub struct Multipart {
    marker: Vec<u8>,
    delim: Vec<u8>,
    /// The model written in place of the client's, and added to a form
    /// without one. `None` only reads the client's.
    replacement: Option<Vec<u8>>,
    model_seen: bool,
    leading_crlf: bool,
    /// The part being read is replaced, so its value is not forwarded.
    discard: bool,
    /// Client value of the model part being read.
    capture: Option<Vec<u8>>,
    /// Client model values completed since the last `take_models`.
    observed: Vec<String>,
    state: Part,
    buf: Vec<u8>,
}

#[derive(PartialEq)]
enum Part {
    Preamble,
    Marker,
    Headers,
    Body,
    Epilogue,
}

impl Multipart {
    /// Reports the client's `model` values through [`Multipart::take_models`].
    pub fn reader(boundary: &str) -> Self {
        Self::new(boundary, None)
    }

    /// Replaces every `model` value with `model`, and adds the field to a
    /// form without one.
    pub fn rewriter(boundary: &str, model: &str) -> Self {
        Self::new(boundary, Some(model.as_bytes().to_vec()))
    }

    fn new(boundary: &str, replacement: Option<Vec<u8>>) -> Self {
        Self {
            marker: format!("--{boundary}").into_bytes(),
            delim: format!("\r\n--{boundary}").into_bytes(),
            replacement,
            model_seen: false,
            leading_crlf: false,
            discard: false,
            capture: None,
            observed: Vec::new(),
            state: Part::Preamble,
            buf: Vec::new(),
        }
    }

    /// Client model values whose parts completed since the last call, in
    /// body order.
    pub fn take_models(&mut self) -> Vec<String> {
        std::mem::take(&mut self.observed)
    }

    /// Feeds one input chunk. Returns the bytes that should be forwarded.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<u8>> {
        self.buf.extend_from_slice(chunk);
        let mut out = Vec::with_capacity(chunk.len() + 64);
        while self.step(&mut out)? {}
        Ok(out)
    }

    /// Flush at end of input. A truncated model part is dropped rather than
    /// forwarded after its replacement.
    pub fn finish(&mut self) -> Vec<u8> {
        if self.state == Part::Body && self.discard {
            self.buf.clear();
        }
        std::mem::take(&mut self.buf)
    }

    fn step(&mut self, out: &mut Vec<u8>) -> Result<bool> {
        match self.state {
            Part::Preamble => {
                let Some(i) = find(&self.buf, &self.marker) else {
                    // The preamble is ignored per RFC 2046. Retain only a tail that
                    // could still hold the first boundary.
                    if self.buf.len() > self.marker.len() {
                        let cut = self.buf.len() - self.marker.len();
                        self.buf.drain(..cut);
                    }
                    return Ok(false);
                };
                self.buf.drain(..i);
                self.leading_crlf = false;
                self.state = Part::Marker;
                Ok(true)
            }
            Part::Marker => {
                let start = if self.leading_crlf { 2 } else { 0 };
                let tail = start + self.marker.len();
                if self.buf.len() < tail + 2 {
                    return Ok(false);
                }
                if &self.buf[tail..tail + 2] == b"\r\n" {
                    out.extend_from_slice(&self.buf[..tail + 2]);
                    self.buf.drain(..tail + 2);
                    self.discard = false;
                    self.state = Part::Headers;
                } else if &self.buf[tail..tail + 2] == b"--" {
                    match &self.replacement {
                        // The form has no model part: open a new part
                        // (delimiter line, then headers) before the closing
                        // delimiter.
                        Some(model) if !self.model_seen => {
                            out.extend_from_slice(&self.buf[..start]);
                            out.extend_from_slice(&self.marker);
                            out.extend_from_slice(
                                b"\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n",
                            );
                            out.extend_from_slice(model);
                            out.extend_from_slice(b"\r\n");
                            out.extend_from_slice(&self.marker);
                            out.extend_from_slice(b"--");
                        }
                        _ => out.extend_from_slice(&self.buf[..tail + 2]),
                    }
                    self.buf.drain(..tail + 2);
                    self.state = Part::Epilogue;
                } else {
                    return Err(Error::bad("Malformed multipart body"));
                }
                Ok(true)
            }
            Part::Headers => {
                let Some(i) = find(&self.buf, b"\r\n\r\n") else {
                    if self.buf.len() > PART_HEADER_LIMIT {
                        return Err(Error::bad("multipart part headers exceed limit"));
                    }
                    return Ok(false);
                };
                let name = part_name(&self.buf[..i])?;
                out.extend_from_slice(&self.buf[..i + 4]);
                self.buf.drain(..i + 4);
                if name.eq_ignore_ascii_case("model") {
                    self.model_seen = true;
                    match &self.replacement {
                        Some(model) => {
                            out.extend_from_slice(model);
                            self.discard = true;
                        }
                        None => self.capture = Some(Vec::new()),
                    }
                }
                self.state = Part::Body;
                Ok(true)
            }
            Part::Body => {
                let Some(i) = find(&self.buf, &self.delim) else {
                    // Hold back a possible split delimiter before forwarding.
                    let keep = self.delim.len();
                    if self.buf.len() > keep {
                        let cut = self.buf.len() - keep;
                        if !self.discard {
                            out.extend_from_slice(&self.buf[..cut]);
                        }
                        self.capture_value(cut)?;
                        self.buf.drain(..cut);
                    }
                    return Ok(false);
                };
                if !self.discard {
                    out.extend_from_slice(&self.buf[..i]);
                }
                self.capture_value(i)?;
                if let Some(value) = self.capture.take() {
                    let value = String::from_utf8(value)
                        .map_err(|_| Error::bad("model must be valid UTF-8"))?;
                    self.observed.push(value);
                }
                self.buf.drain(..i);
                self.leading_crlf = true;
                self.state = Part::Marker;
                Ok(true)
            }
            Part::Epilogue => {
                out.append(&mut self.buf);
                Ok(false)
            }
        }
    }

    /// Appends `self.buf[..end]` to the model value being captured.
    fn capture_value(&mut self, end: usize) -> Result<()> {
        if let Some(value) = &mut self.capture {
            value.extend_from_slice(&self.buf[..end]);
            if value.len() > MODEL_LIMIT {
                return Err(Error::bad(format!("model exceeds {MODEL_LIMIT} bytes")));
            }
        }
        Ok(())
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    let first = needle[0];
    let mut i = 0;
    while i + needle.len() <= haystack.len() {
        i += haystack[i..].iter().position(|&b| b == first)?;
        if i + needle.len() > haystack.len() {
            return None;
        }
        if &haystack[i..i + needle.len()] == needle {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// The field name in the `Content-Disposition` header of a part.
///
/// A name that is missing, or that parsers could read differently, is an
/// error: the upstream might see a `model` part where this server sees none.
fn part_name(headers: &[u8]) -> Result<String> {
    // Only the ASCII structure matters: other bytes (a raw file name) must
    // not hide the field name. Folded lines belong to the header above.
    let text = String::from_utf8_lossy(headers)
        .replace("\r\n ", " ")
        .replace("\r\n\t", " ");
    let mut names = text
        .split("\r\n")
        .filter_map(|line| line.split_once(':'))
        .filter(|(header, _)| header.trim().eq_ignore_ascii_case("content-disposition"))
        .flat_map(|(_, value)| parameters(value).unwrap_or_default())
        .filter(|(key, _)| key.eq_ignore_ascii_case("name"));
    match (names.next(), names.next()) {
        (Some((_, name)), None) => Ok(name),
        _ => Err(Error::bad(
            "Every multipart part needs one Content-Disposition name",
        )),
    }
}

/// The `;`-separated parameters after the first value of a header, or `None`
/// when they are malformed. Quoted values may contain `;`, `=` and backslash
/// escapes.
fn parameters(value: &str) -> Option<Vec<(&str, String)>> {
    let mut out = Vec::new();
    let mut rest = value.split_once(';').map_or("", |(_, rest)| rest);
    while !rest.trim().is_empty() {
        let (key, after) = rest.split_once('=')?;
        let after = after.trim_start();
        let (parsed, tail) = match after.strip_prefix('"') {
            Some(quoted) => unquote(quoted)?,
            None => {
                let end = after.find(';').unwrap_or(after.len());
                (after[..end].trim().to_owned(), &after[end..])
            }
        };
        out.push((key.trim(), parsed));
        let tail = tail.trim_start();
        rest = match tail.strip_prefix(';') {
            Some(rest) => rest,
            None if tail.is_empty() => "",
            None => return None,
        };
    }
    Some(out)
}

/// Reads a quoted string after its opening quote: the value, and the text
/// behind the closing quote. `None` when it never closes.
fn unquote(text: &str) -> Option<(String, &str)> {
    let mut out = String::new();
    let mut chars = text.char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            '"' => return Some((out, &text[i + 1..])),
            '\\' => out.extend(chars.next().map(|(_, escaped)| escaped)),
            _ => out.push(c),
        }
    }
    None
}

/// Extracts the boundary parameter from a `multipart/form-data` content type.
pub fn boundary(content_type: &str) -> Option<String> {
    let mime = content_type.split(';').next()?.trim();
    if !mime.eq_ignore_ascii_case("multipart/form-data") {
        return None;
    }
    parameters(content_type)?
        .into_iter()
        .find(|(key, _)| key.eq_ignore_ascii_case("boundary"))
        .map(|(_, boundary)| boundary)
        .filter(|boundary| !boundary.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body() -> Vec<u8> {
        let mut b = b"--b\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nwhisper-1\r\n\
              --b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.wav\"\r\n\
              Content-Type: audio/wav\r\n\r\n"
            .to_vec();
        b.extend_from_slice(b"\x00\x01AUDIO\xff\r\n--b--\r\n");
        b
    }

    fn rewrite(chunks: &[&[u8]]) -> Vec<u8> {
        let mut m = Multipart::rewriter("b", "configured");
        let mut out = Vec::new();
        for c in chunks {
            out.extend(m.push(c).unwrap());
        }
        out.extend(m.finish());
        out
    }

    #[test]
    fn the_model_is_replaced_and_the_payload_kept() {
        let out = rewrite(&[&body()]);
        let s = String::from_utf8_lossy(&out);
        assert!(
            s.contains("name=\"model\"\r\n\r\nconfigured\r\n--b\r\n"),
            "{s}"
        );
        assert!(!s.contains("whisper-1"), "{s}");
        assert!(
            out.windows(8).any(|w| w == &b"\x00\x01AUDIO\xff"[..]),
            "audio payload must survive"
        );
        assert!(s.ends_with("--b--\r\n"), "{s}");
    }

    #[test]
    fn a_missing_model_is_added() {
        let form = b"--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.wav\"\r\n\r\nAUDIO\r\n--b--\r\n";
        let out = rewrite(&[form]);
        assert_eq!(
            String::from_utf8_lossy(&out),
            "--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.wav\"\r\n\r\nAUDIO\r\n\
             --b\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nconfigured\r\n--b--\r\n"
        );
        for split in 1..form.len() {
            let (a, b) = form.split_at(split);
            assert_eq!(rewrite(&[a, b]), out, "split {split}");
        }
        // A body without parts gains exactly one model part.
        assert_eq!(
            String::from_utf8_lossy(&rewrite(&[b"--b--\r\n"])),
            "--b\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nconfigured\r\n--b--\r\n"
        );
    }

    #[test]
    fn every_chunk_split_reassembles_identically() {
        let body = body();
        let expected = rewrite(&[&body]);
        for split in 1..body.len() {
            let (a, b) = body.split_at(split);
            assert_eq!(rewrite(&[a, b]), expected, "split at {split}");
        }
        // Byte-at-a-time streaming must also survive.
        let chunks: Vec<&[u8]> = body.chunks(1).collect();
        assert_eq!(rewrite(&chunks), expected);
    }

    /// The model is reported once its part completes, under every chunking,
    /// and reading forwards the body byte for byte.
    #[test]
    fn a_reader_reports_the_model_and_changes_nothing() {
        let body = body();
        for split in 1..body.len() {
            let mut m = Multipart::reader("b");
            let mut out = m.push(&body[..split]).unwrap();
            let mut seen = m.take_models();
            out.extend(m.push(&body[split..]).unwrap());
            out.extend(m.finish());
            seen.extend(m.take_models());
            assert_eq!(seen, ["whisper-1"], "split {split}");
            assert_eq!(out, body, "split {split}");
        }
    }

    #[test]
    fn an_oversized_model_is_rejected() {
        let mut huge = b"--b\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n".to_vec();
        huge.extend(vec![b'x'; MODEL_LIMIT + 32]);
        assert!(Multipart::reader("b").push(&huge).is_err());
    }

    /// A model part that is written unusually must not slip through unseen:
    /// the upstream would read it although nobody checked or billed it.
    #[test]
    fn unusual_model_parts_are_recognized() {
        for disposition in [
            &b"Content-Disposition: form-data; filename=\"x\"; name=\"model\""[..],
            b"Content-Disposition: form-data; filename=\"a; name=file\"; name=\"model\"",
            b"Content-Disposition: form-data; filename=\"a\\\"; name=file\"; name=\"model\"",
            b"Content-Disposition: form-data; filename=\"\xff\"; name=\"model\"",
            b"content-disposition : form-data; NAME = model",
            b"Content-Disposition: form-data;\r\n name=\"model\"",
            b"Content-Disposition: form-data; name=\"mod\\el\"",
        ] {
            let form = [b"--b\r\n", disposition, b"\r\n\r\nsecret\r\n--b--\r\n"].concat();
            let shown = String::from_utf8_lossy(disposition);
            let mut m = Multipart::reader("b");
            m.push(&form).unwrap();
            assert_eq!(m.take_models(), ["secret"], "{shown}");
            let out = rewrite(&[&form]);
            assert!(!String::from_utf8_lossy(&out).contains("secret"), "{shown}");
        }
        for ambiguous in [
            &b"Content-Disposition: form-data"[..],
            b"Content-Disposition: form-data; name=\"file\"; name=\"model\"",
            b"Content-Disposition: form-data; filename=\"a\\\"; name=\"model\"; name=\"file\"",
            b"Content-Type: text/plain",
        ] {
            let shown = String::from_utf8_lossy(ambiguous);
            assert!(part_name(ambiguous).is_err(), "{shown}");
        }
        // The file name is not the field name.
        assert_eq!(
            part_name(b"Content-Disposition: form-data; filename=\"model\"; name=\"file\"")
                .unwrap(),
            "file"
        );
    }

    #[test]
    fn a_malformed_delimiter_is_an_error() {
        for form in [&b"--b \r\nX"[..], b"--bc\r\nX"] {
            assert!(Multipart::reader("b").push(form).is_err());
        }
    }

    #[test]
    fn quoted_boundary_is_parsed() {
        assert_eq!(
            boundary("multipart/form-data; boundary=\"a-1\"; charset=utf-8").as_deref(),
            Some("a-1")
        );
        assert_eq!(
            boundary("multipart/form-data; charset=utf-8; boundary=x").as_deref(),
            Some("x")
        );
        assert_eq!(boundary("multipart/form-data; boundary="), None);
        assert_eq!(boundary("application/json"), None);
    }
}
