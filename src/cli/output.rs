//! Command results and the compact `key=value` line format agents read.

use serde_json::Value as JsonValue;
use thiserror::Error;

#[derive(Debug, Clone)]
pub struct Output {
    /// Plain text, one line per item.
    pub text: String,
    /// The same result for `--json`.
    pub json: JsonValue,
}

/// A user-facing error: printed as `learn: <message>` with exit code 1.
#[derive(Debug, Error)]
#[error("{0}")]
pub struct CliError(pub String);

impl CliError {
    pub fn new(msg: impl Into<String>) -> Self {
        Self(msg.into())
    }
}

impl From<crate::store::StoreError> for CliError {
    fn from(err: crate::store::StoreError) -> Self {
        Self(err.to_string())
    }
}

impl From<rusqlite::Error> for CliError {
    fn from(err: rusqlite::Error) -> Self {
        Self(err.to_string())
    }
}

impl From<crate::core::mastery::MasteryError> for CliError {
    fn from(err: crate::core::mastery::MasteryError) -> Self {
        Self(err.to_string())
    }
}

impl From<crate::page::PageError> for CliError {
    fn from(err: crate::page::PageError) -> Self {
        Self(err.to_string())
    }
}

#[derive(Debug, Clone)]
pub enum Val<'a> {
    Str(&'a str),
    Owned(String),
    Int(i64),
    Usize(usize),
    Float(f64),
    Bool(bool),
    Null,
}

impl<'a> From<&'a str> for Val<'a> {
    fn from(v: &'a str) -> Self {
        Self::Str(v)
    }
}

impl<'a> From<String> for Val<'a> {
    fn from(v: String) -> Self {
        Self::Owned(v)
    }
}

impl<'a> From<&'a String> for Val<'a> {
    fn from(v: &'a String) -> Self {
        Self::Str(v.as_str())
    }
}

impl<'a> From<i64> for Val<'a> {
    fn from(v: i64) -> Self {
        Self::Int(v)
    }
}

impl<'a> From<usize> for Val<'a> {
    fn from(v: usize) -> Self {
        Self::Usize(v)
    }
}

impl<'a> From<f64> for Val<'a> {
    fn from(v: f64) -> Self {
        Self::Float(v)
    }
}

impl<'a> From<bool> for Val<'a> {
    fn from(v: bool) -> Self {
        Self::Bool(v)
    }
}

impl<'a, T: Into<Val<'a>>> From<Option<T>> for Val<'a> {
    fn from(v: Option<T>) -> Self {
        match v {
            Some(inner) => inner.into(),
            None => Self::Null,
        }
    }
}

/// Quotes values that would break `key=value` parsing (spaces, quotes, `=`, empty).
pub fn fmt_val(value: &Val<'_>) -> String {
    match value {
        Val::Null => "-".to_string(),
        Val::Bool(b) => if *b { "yes" } else { "no" }.to_string(),
        Val::Int(n) => n.to_string(),
        Val::Usize(n) => n.to_string(),
        Val::Float(n) => {
            if n.fract() == 0.0 && n.abs() < 1e15 {
                format!("{}", *n as i64)
            } else {
                n.to_string()
            }
        }
        Val::Str(s) => fmt_str(s),
        Val::Owned(s) => fmt_str(s),
    }
}

fn fmt_str(text: &str) -> String {
    if text.is_empty() || text.chars().any(|c| c.is_whitespace() || c == '"' || c == '=') {
        serde_json::to_string(text).unwrap_or_else(|_| format!("\"{text}\""))
    } else {
        text.to_string()
    }
}

/// `tag k=v k=v`; `None` fields (passed as `Option::<_>::None` via `opt_field`) are omitted.
pub fn line(tag: &str, fields: &[(&str, Option<Val<'_>>)]) -> String {
    let mut parts = Vec::with_capacity(fields.len() + 1);
    if !tag.is_empty() {
        parts.push(tag.to_string());
    }
    for (key, value) in fields {
        if let Some(v) = value {
            parts.push(format!("{key}={}", fmt_val(v)));
        }
    }
    parts.join(" ")
}

/// `k=v k=v` without a tag.
pub fn kv(fields: &[(&str, Option<Val<'_>>)]) -> String {
    line("", fields)
}

pub fn f<'a>(key: &'a str, val: impl Into<Val<'a>>) -> (&'a str, Option<Val<'a>>) {
    (key, Some(val.into()))
}

pub fn f_opt<'a, T: Into<Val<'a>>>(key: &'a str, val: Option<T>) -> (&'a str, Option<Val<'a>>) {
    (key, val.map(Into::into))
}

pub fn output(lines: Vec<String>, json: JsonValue) -> Output {
    Output {
        text: lines.join("\n"),
        json,
    }
}
