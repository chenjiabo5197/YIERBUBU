pub mod archive;
pub mod picker;
pub mod store;
pub mod validator;

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const BUILTIN_PACK_ID: &str = "builtin.yierbubu";
pub const BUILTIN_MEMBER_YIER: &str = "yier";
pub const BUILTIN_MEMBER_BUBU: &str = "bubu";

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterSelection {
    pub pack_id: String,
    pub member_id: String,
}

impl CharacterSelection {
    pub fn builtin_yier() -> Self {
        Self {
            pack_id: BUILTIN_PACK_ID.to_string(),
            member_id: BUILTIN_MEMBER_YIER.to_string(),
        }
    }

    pub fn builtin_bubu() -> Self {
        Self {
            pack_id: BUILTIN_PACK_ID.to_string(),
            member_id: BUILTIN_MEMBER_BUBU.to_string(),
        }
    }

    pub fn is_builtin(&self) -> bool {
        self.pack_id == BUILTIN_PACK_ID
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuActionSummary {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessoryModelSummary {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessoryVariantSummary {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swatch: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessorySummary {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub default_enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_model: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub models: Vec<AccessoryModelSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_variant: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variants: Vec<AccessoryVariantSummary>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberSummary {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub menu_actions: Vec<MenuActionSummary>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub accessories: Vec<AccessorySummary>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub supported_triggers: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSummary {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    #[serde(default)]
    pub builtin: bool,
    pub members: [MemberSummary; 2],
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidatedPackPayload {
    pub summary: PackSummary,
    pub manifest: Value,
    pub models: BTreeMap<String, Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationIssue {
    pub code: String,
    pub field: String,
    pub message: String,
}

impl ValidationIssue {
    pub fn new(code: impl Into<String>, field: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            field: field.into(),
            message: message.into(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackError {
    pub code: String,
    pub field: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub issues: Vec<ValidationIssue>,
}

impl PackError {
    pub fn single(code: impl Into<String>, field: impl Into<String>, message: impl Into<String>) -> Self {
        let code = code.into();
        let field = field.into();
        let message = message.into();
        Self {
            issues: vec![ValidationIssue::new(code.clone(), field.clone(), message.clone())],
            code,
            field,
            message,
        }
    }

    pub fn from_issues(issues: Vec<ValidationIssue>) -> Self {
        if let Some(first) = issues.first() {
            Self {
                code: first.code.clone(),
                field: first.field.clone(),
                message: first.message.clone(),
                issues,
            }
        } else {
            Self::single("ERR_INVALID_TYPE", "pack", "Unknown validation error")
        }
    }
}

impl std::fmt::Display for PackError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({}): {}", self.code, self.field, self.message)
    }
}

impl std::error::Error for PackError {}
