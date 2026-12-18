use std::collections::{BTreeMap, HashSet};

use serde_json::{Map, Value};

use super::{
    AccessorySummary, AccessoryVariantSummary, MemberSummary, MenuActionSummary, PackError,
    PackSummary, ValidatedPackPayload, ValidationIssue,
};

const PACK_API_VERSION: u64 = 1;
const MAX_LAYERS_PER_MEMBER: usize = 128;
const MAX_SHAPES_PER_LAYER: usize = 128;
const MAX_PATH_COMMANDS_PER_MEMBER: usize = 20_000;
const MAX_HIT_AREAS_PER_MEMBER: usize = 32;
const MAX_ACTIONS_PER_MEMBER: usize = 64;
const MAX_TRIGGERS_PER_ACTION: usize = 8;
const MAX_BINDINGS_PER_ACTION: usize = 32;
const MAX_TRACKS_PER_ACTION: usize = 32;
const MAX_KEYFRAMES_PER_TRACK: usize = 256;
const MAX_PALETTE_ENTRIES: usize = 64;
const MAX_STRING_LENGTH: usize = 120;
const MAX_COORD_MAGNITUDE: f64 = 10_000.0;
const MAX_SCALE: f64 = 20.0;
const MAX_JSON_DEPTH: usize = 16;
const MAX_MORPH_TARGETS_PER_SHAPE: usize = 16;
const MAX_DEFORMERS_PER_LAYER: usize = 16;
const MAX_DEFORMER_POINTS: usize = 64;
const MAX_DEFORMER_OFFSET: f64 = 200.0;
const MAX_PROPS_PER_MEMBER: usize = 16;
const MAX_ACCESSORIES_PER_MEMBER: usize = 16;
const MAX_ACCESSORY_VARIANTS: usize = 16;
const MAX_CUSTOM_ANCHORS: usize = 16;
const MAX_TRANSITION_DURATION_MS: f64 = 10_000.0;
const MAX_TRANSITION_FRAMES: u64 = 600;
const MAX_HOLD_INTERVALS: usize = 16;

const SUPPORTED_LAYER_BUCKETS: [&str; 3] = ["behindDesk", "front", "overlay"];
const SUPPORTED_BEHAVIOR_PROPS: [&str; 6] = ["x", "y", "rotationDeg", "scaleX", "scaleY", "opacity"];
const SUPPORTED_PROP_BEHAVIOR_PROPS: [&str; 7] = [
    "x",
    "y",
    "rotationDeg",
    "scaleX",
    "scaleY",
    "opacity",
    "visible",
];
const SUPPORTED_POINTER_INPUTS: [&str; 3] = ["drag.dx", "drag.dy", "drag.distance"];
const SUPPORTED_GESTURES: [&str; 3] = ["click", "hold", "drag"];
const SUPPORTED_EASINGS: [&str; 3] = ["linear", "easeOut", "spring"];

pub fn is_valid_pack_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 || id.contains("..") {
        return false;
    }
    let first = bytes[0];
    let last = bytes[bytes.len() - 1];
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return false;
    }
    if !last.is_ascii_lowercase() && !last.is_ascii_digit() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-'))
}

pub fn is_valid_member_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 32 {
        return false;
    }
    let first = bytes[0];
    let last = bytes[bytes.len() - 1];
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return false;
    }
    if !last.is_ascii_lowercase() && !last.is_ascii_digit() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
}

pub fn is_builtin_pack_id(id: &str) -> bool {
    id.starts_with("builtin.")
}

fn is_valid_ident(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

pub(super) fn is_valid_model_path(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("characters/") else {
        return false;
    };
    let Some(stem) = rest.strip_suffix(".json") else {
        return false;
    };
    !stem.is_empty()
        && stem
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
}

fn is_valid_hex_color(s: &str) -> bool {
    let Some(hex) = s.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit())
}

fn check_json_depth(value: &Value, max_depth: usize, depth: usize) -> bool {
    if depth > max_depth {
        return false;
    }
    match value {
        Value::Array(arr) => arr.iter().all(|v| check_json_depth(v, max_depth, depth + 1)),
        Value::Object(map) => map
            .values()
            .all(|v| check_json_depth(v, max_depth, depth + 1)),
        _ => true,
    }
}

fn finite_num(value: &Value) -> Option<f64> {
    value.as_f64().filter(|n| n.is_finite())
}

fn is_coord(value: &Value) -> bool {
    finite_num(value)
        .map(|n| n.abs() <= MAX_COORD_MAGNITUDE)
        .unwrap_or(false)
}

fn validate_non_empty_string<'a>(
    issues: &mut Vec<ValidationIssue>,
    value: Option<&'a Value>,
    field: &str,
    max_len: usize,
) -> Option<&'a str> {
    let Some(s) = value.and_then(Value::as_str) else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_TYPE",
            field,
            "Expected non-empty string",
        ));
        return None;
    };
    if s.trim().is_empty() {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_TYPE",
            field,
            "Expected non-empty string",
        ));
        return None;
    }
    if s.chars().count() > max_len {
        issues.push(ValidationIssue::new(
            "ERR_LIMIT_EXCEEDED",
            field,
            format!("String exceeds {max_len} characters"),
        ));
        return None;
    }
    Some(s)
}

fn validate_point(issues: &mut Vec<ValidationIssue>, value: Option<&Value>, field: &str) -> bool {
    let Some(obj) = value.and_then(Value::as_object) else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_TYPE",
            field,
            "Expected { x, y } point object",
        ));
        return false;
    };
    let mut ok = true;
    for axis in ["x", "y"] {
        let axis_field = format!("{field}.{axis}");
        match obj.get(axis) {
            Some(v) if is_coord(v) => {}
            Some(v) if finite_num(v).is_some() => {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    axis_field,
                    "Coordinate out of bounds",
                ));
                ok = false;
            }
            _ => {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_NUMBER",
                    axis_field,
                    "Expected finite coordinate",
                ));
                ok = false;
            }
        }
    }
    ok
}

fn validate_color_ref(
    issues: &mut Vec<ValidationIssue>,
    value: Option<&Value>,
    palette: &HashSet<String>,
    field: &str,
) -> bool {
    let Some(s) = value.and_then(Value::as_str) else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_COLOR",
            field,
            "Expected hex color or palette reference",
        ));
        return false;
    };
    if s.is_empty() {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_COLOR",
            field,
            "Expected hex color or palette reference",
        ));
        return false;
    }
    if s.starts_with('#') {
        if !is_valid_hex_color(s) {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_COLOR",
                field,
                format!("Invalid hex color: {s}"),
            ));
            return false;
        }
        return true;
    }
    if !palette.contains(s) {
        issues.push(ValidationIssue::new(
            "ERR_UNKNOWN_PALETTE_COLOR",
            field,
            format!("Undefined palette reference: {s}"),
        ));
        return false;
    }
    true
}

fn validate_commands(
    issues: &mut Vec<ValidationIssue>,
    value: Option<&Value>,
    field: &str,
    command_budget: &mut usize,
) -> bool {
    let Some(arr) = value.and_then(Value::as_array) else {
        issues.push(ValidationIssue::new(
            "ERR_EMPTY_CONTOUR",
            field,
            "Path commands must be a non-empty array",
        ));
        return false;
    };
    if arr.is_empty() {
        issues.push(ValidationIssue::new(
            "ERR_EMPTY_CONTOUR",
            field,
            "Path commands must be a non-empty array",
        ));
        return false;
    }
    let mut has_draw_segment = false;
    for (i, raw) in arr.iter().enumerate() {
        *command_budget += 1;
        if *command_budget > MAX_PATH_COMMANDS_PER_MEMBER {
            issues.push(ValidationIssue::new(
                "ERR_LIMIT_EXCEEDED",
                format!("{field}[{i}]"),
                format!("Path command count exceeds limit ({MAX_PATH_COMMANDS_PER_MEMBER})"),
            ));
            return false;
        }
        let Some(cmd) = raw.as_array() else {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_PATH_COMMAND",
                format!("{field}[{i}]"),
                "Command must be a tuple [op, ...nums]",
            ));
            return false;
        };
        let Some(op) = cmd.first().and_then(Value::as_str) else {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_PATH_COMMAND",
                format!("{field}[{i}]"),
                "Command must start with string op",
            ));
            return false;
        };
        let arity = match op {
            "M" | "L" => 2,
            "Q" => 4,
            "C" => 6,
            "Z" => 0,
            _ => {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_PATH_COMMAND",
                    format!("{field}[{i}][0]"),
                    format!("Unsupported path command \"{op}\""),
                ));
                return false;
            }
        };
        if cmd.len() != arity + 1 {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_PATH_COMMAND",
                format!("{field}[{i}]"),
                format!("Command \"{op}\" expects {arity} numeric arguments"),
            ));
            return false;
        }
        if i == 0 && op != "M" {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_PATH_COMMAND",
                format!("{field}[0]"),
                "Path must start with \"M\"",
            ));
            return false;
        }
        if matches!(op, "L" | "Q" | "C") {
            has_draw_segment = true;
        }
        for (arg_idx, arg_val) in cmd.iter().enumerate().skip(1) {
            if !is_coord(arg_val) {
                let code = if finite_num(arg_val).is_some() {
                    "ERR_OUT_OF_RANGE"
                } else {
                    "ERR_INVALID_NUMBER"
                };
                issues.push(ValidationIssue::new(
                    code,
                    format!("{field}[{i}][{arg_idx}]"),
                    "Path coordinate out of bounds or non-finite",
                ));
                return false;
            }
        }
    }
    if !has_draw_segment {
        issues.push(ValidationIssue::new(
            "ERR_EMPTY_CONTOUR",
            field,
            "Path must contain at least one L, Q, or C segment",
        ));
        return false;
    }
    true
}

fn command_op_sequence(val: Option<&Value>) -> Option<Vec<String>> {
    let arr = val?.as_array()?;
    let mut ops = Vec::with_capacity(arr.len());
    for item in arr {
        let op = item.as_array()?.first()?.as_str()?;
        ops.push(op.to_string());
    }
    Some(ops)
}

fn validate_shapes_collecting_morphs(
    issues: &mut Vec<ValidationIssue>,
    value: Option<&Value>,
    palette: &HashSet<String>,
    field: &str,
    command_budget: &mut usize,
    morph_names_out: Option<&mut HashSet<String>>,
) -> Vec<Vec<String>> {
    let mut shape_ops: Vec<Vec<String>> = Vec::new();
    let Some(arr) = value.and_then(Value::as_array) else {
        issues.push(ValidationIssue::new(
            "ERR_EMPTY_CONTOUR",
            field,
            "Shapes must be a non-empty array",
        ));
        return shape_ops;
    };
    if arr.is_empty() {
        issues.push(ValidationIssue::new(
            "ERR_EMPTY_CONTOUR",
            field,
            "Shapes must be a non-empty array",
        ));
        return shape_ops;
    }
    if arr.len() > MAX_SHAPES_PER_LAYER {
        issues.push(ValidationIssue::new(
            "ERR_LIMIT_EXCEEDED",
            field,
            format!("Shape count exceeds {MAX_SHAPES_PER_LAYER}"),
        ));
        return shape_ops;
    }
    let mut morph_names = morph_names_out;
    for (i, raw) in arr.iter().enumerate() {
        let s_field = format!("{field}[{i}]");
        let Some(obj) = raw.as_object() else {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_TYPE",
                s_field,
                "Shape must be an object",
            ));
            shape_ops.push(Vec::new());
            continue;
        };
        validate_commands(issues, obj.get("commands"), &format!("{s_field}.commands"), command_budget);
        let base_ops = command_op_sequence(obj.get("commands")).unwrap_or_default();
        if let Some(mt_val) = obj.get("morphTargets") {
            let m_field = format!("{s_field}.morphTargets");
            match mt_val.as_object() {
                None => issues.push(ValidationIssue::new(
                    "ERR_INVALID_TYPE",
                    m_field,
                    "morphTargets must be an object",
                )),
                Some(map) if map.len() > MAX_MORPH_TARGETS_PER_SHAPE => {
                    issues.push(ValidationIssue::new(
                        "ERR_LIMIT_EXCEEDED",
                        m_field,
                        format!("morphTargets exceeds {MAX_MORPH_TARGETS_PER_SHAPE}"),
                    ));
                }
                Some(map) => {
                    for (m_name, raw_cmds) in map {
                        let entry_field = format!("{m_field}.{m_name}");
                        if !is_valid_ident(m_name) {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                entry_field,
                                format!("Invalid morphTarget id \"{m_name}\""),
                            ));
                            continue;
                        }
                        let before = issues.len();
                        validate_commands(issues, Some(raw_cmds), &entry_field, command_budget);
                        if issues.len() == before {
                            let target_ops = command_op_sequence(Some(raw_cmds)).unwrap_or_default();
                            if target_ops != base_ops {
                                issues.push(ValidationIssue::new(
                                    "ERR_MORPH_TOPOLOGY_MISMATCH",
                                    entry_field,
                                    format!("morphTarget \"{m_name}\" command topology does not match base shape commands"),
                                ));
                            } else if let Some(ref mut set) = morph_names {
                                set.insert(m_name.clone());
                            }
                        }
                    }
                }
            }
        }
        shape_ops.push(base_ops);
        let has_fill = obj.contains_key("fill");
        let has_stroke = obj.contains_key("stroke");
        if has_fill {
            validate_color_ref(issues, obj.get("fill"), palette, &format!("{s_field}.fill"));
        }
        if has_stroke {
            validate_color_ref(issues, obj.get("stroke"), palette, &format!("{s_field}.stroke"));
        }
        if !has_fill && !has_stroke {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_COLOR",
                s_field.clone(),
                "Shape must define fill and/or stroke",
            ));
        }
        if let Some(sw) = obj.get("strokeWidth") {
            if finite_num(sw).map(|v| !(0.0..=100.0).contains(&v)).unwrap_or(true) {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    format!("{s_field}.strokeWidth"),
                    "strokeWidth must be in [0, 100]",
                ));
            }
        }
        if let Some(op) = obj.get("opacity") {
            if finite_num(op).map(|v| !(0.0..=1.0).contains(&v)).unwrap_or(true) {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    format!("{s_field}.opacity"),
                    "opacity must be in [0, 1]",
                ));
            }
        }
    }
    shape_ops
}

fn validate_shapes(
    issues: &mut Vec<ValidationIssue>,
    value: Option<&Value>,
    palette: &HashSet<String>,
    field: &str,
    command_budget: &mut usize,
) {
    let _ = validate_shapes_collecting_morphs(issues, value, palette, field, command_budget, None);
}

#[derive(Default, Clone)]
struct ModelIndex {
    layer_ids: HashSet<String>,
    deformers_by_layer: BTreeMap<String, HashSet<String>>,
    morphs_by_layer: BTreeMap<String, HashSet<String>>,
    prop_ids: HashSet<String>,
    hit_area_ids: HashSet<String>,
    accessories: Vec<AccessorySummary>,
}

fn validate_model(
    issues: &mut Vec<ValidationIssue>,
    raw: &Value,
    field_prefix: &str,
) -> ModelIndex {
    let mut index = ModelIndex::default();
    if !check_json_depth(raw, MAX_JSON_DEPTH, 0) {
        issues.push(ValidationIssue::new(
            "ERR_MAX_DEPTH_EXCEEDED",
            field_prefix,
            format!("JSON depth exceeds {MAX_JSON_DEPTH}"),
        ));
        return index;
    }
    let Some(obj) = raw.as_object() else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_TYPE",
            field_prefix,
            "Model must be an object",
        ));
        return index;
    };

    // viewBox
    let vb_field = format!("{field_prefix}.viewBox");
    match obj.get("viewBox").and_then(Value::as_array) {
        Some(vb) if vb.len() == 4 && vb.iter().all(is_coord) => {
            let w = finite_num(&vb[2]).unwrap_or(0.0);
            let h = finite_num(&vb[3]).unwrap_or(0.0);
            if w <= 0.0 || h <= 0.0 {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    vb_field,
                    "viewBox width and height must be positive",
                ));
            }
        }
        _ => issues.push(ValidationIssue::new(
            "ERR_INVALID_TYPE",
            vb_field,
            "viewBox must be [minX, minY, width, height] with valid coords",
        )),
    }

    validate_point(issues, obj.get("seat"), &format!("{field_prefix}.seat"));

    let scale_ok = obj
        .get("scale")
        .and_then(finite_num)
        .map(|s| s > 0.0 && s <= MAX_SCALE)
        .unwrap_or(false);
    if !scale_ok {
        issues.push(ValidationIssue::new(
            "ERR_OUT_OF_RANGE",
            format!("{field_prefix}.scale"),
            format!("scale must be in (0, {MAX_SCALE}]"),
        ));
    }

    if let Some(theme) = obj.get("deviceTheme") {
        if !matches!(theme.as_str(), Some("warm" | "cool")) {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_TYPE",
                format!("{field_prefix}.deviceTheme"),
                "deviceTheme must be \"warm\" or \"cool\"",
            ));
        }
    }

    // palette
    let mut palette = HashSet::new();
    let pal_field = format!("{field_prefix}.palette");
    match obj.get("palette").and_then(Value::as_object) {
        None => issues.push(ValidationIssue::new(
            "ERR_INVALID_TYPE",
            pal_field,
            "palette must be an object mapping token -> hex color",
        )),
        Some(map) => {
            if map.len() > MAX_PALETTE_ENTRIES {
                issues.push(ValidationIssue::new(
                    "ERR_LIMIT_EXCEEDED",
                    pal_field.clone(),
                    format!("palette exceeds {MAX_PALETTE_ENTRIES} entries"),
                ));
            }
            for (key, val) in map {
                let entry_field = format!("{pal_field}.{key}");
                if !is_valid_ident(key) {
                    issues.push(ValidationIssue::new(
                        "ERR_INVALID_TYPE",
                        entry_field,
                        "Invalid palette key name",
                    ));
                } else if val.as_str().map(is_valid_hex_color).unwrap_or(false) {
                    palette.insert(key.clone());
                } else {
                    issues.push(ValidationIssue::new(
                        "ERR_INVALID_COLOR",
                        entry_field,
                        "Palette color must be hex (#RGB, #RRGGBB, or #RRGGBBAA)",
                    ));
                }
            }
        }
    }

    let mut command_budget = 0usize;

    // layers
    let layers_field = format!("{field_prefix}.layers");
    match obj.get("layers").and_then(Value::as_array) {
        None => issues.push(ValidationIssue::new(
            "ERR_EMPTY_CONTOUR",
            layers_field,
            "layers must be a non-empty array",
        )),
        Some(arr) if arr.is_empty() => issues.push(ValidationIssue::new(
            "ERR_EMPTY_CONTOUR",
            layers_field,
            "layers must be a non-empty array",
        )),
        Some(arr) if arr.len() > MAX_LAYERS_PER_MEMBER => issues.push(ValidationIssue::new(
            "ERR_LIMIT_EXCEEDED",
            layers_field,
            format!("layers exceeds {MAX_LAYERS_PER_MEMBER}"),
        )),
        Some(arr) => {
            for (i, raw_layer) in arr.iter().enumerate() {
                let l_field = format!("{layers_field}[{i}]");
                let Some(l_obj) = raw_layer.as_object() else {
                    issues.push(ValidationIssue::new(
                        "ERR_INVALID_TYPE",
                        l_field,
                        "Layer must be an object",
                    ));
                    continue;
                };
                let layer_id = match l_obj.get("id").and_then(Value::as_str) {
                    Some(id) if is_valid_ident(id) => {
                        if !index.layer_ids.insert(id.to_string()) {
                            issues.push(ValidationIssue::new(
                                "ERR_DUPLICATE_ID",
                                format!("{l_field}.id"),
                                format!("Duplicate layer id \"{id}\""),
                            ));
                            continue;
                        }
                        id.to_string()
                    }
                    _ => {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_TYPE",
                            format!("{l_field}.id"),
                            "Invalid layer id",
                        ));
                        continue;
                    }
                };
                let z_ok = l_obj
                    .get("z")
                    .and_then(Value::as_str)
                    .map(|z| SUPPORTED_LAYER_BUCKETS.contains(&z))
                    .unwrap_or(false);
                if !z_ok {
                    issues.push(ValidationIssue::new(
                        "ERR_INVALID_TYPE",
                        format!("{l_field}.z"),
                        "Invalid layer z bucket",
                    ));
                }
                if let Some(pivot) = l_obj.get("pivot") {
                    let ok = pivot
                        .as_array()
                        .map(|p| p.len() == 2 && is_coord(&p[0]) && is_coord(&p[1]))
                        .unwrap_or(false);
                    if !ok {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_TYPE",
                            format!("{l_field}.pivot"),
                            "pivot must be [x, y] finite coords",
                        ));
                    }
                }
                let mut layer_morphs = HashSet::new();
                let shape_ops = validate_shapes_collecting_morphs(
                    issues,
                    l_obj.get("shapes"),
                    &palette,
                    &format!("{l_field}.shapes"),
                    &mut command_budget,
                    Some(&mut layer_morphs),
                );
                if !layer_morphs.is_empty() {
                    index.morphs_by_layer.insert(layer_id.clone(), layer_morphs);
                }
                if let Some(def_val) = l_obj.get("deformers") {
                    let d_field = format!("{l_field}.deformers");
                    match def_val.as_array() {
                        None => issues.push(ValidationIssue::new(
                            "ERR_INVALID_TYPE",
                            d_field,
                            "deformers must be an array",
                        )),
                        Some(defs) if defs.len() > MAX_DEFORMERS_PER_LAYER => {
                            issues.push(ValidationIssue::new(
                                "ERR_LIMIT_EXCEEDED",
                                d_field,
                                format!("deformers exceeds {MAX_DEFORMERS_PER_LAYER}"),
                            ));
                        }
                        Some(defs) => {
                            let mut seen_def_ids = HashSet::new();
                            for (di, raw_d) in defs.iter().enumerate() {
                                let item_field = format!("{d_field}[{di}]");
                                let Some(d_obj) = raw_d.as_object() else {
                                    issues.push(ValidationIssue::new(
                                        "ERR_INVALID_TYPE",
                                        item_field,
                                        "deformer must be an object",
                                    ));
                                    continue;
                                };
                                let d_id = match d_obj.get("id").and_then(Value::as_str) {
                                    Some(id) if is_valid_ident(id) => {
                                        if !seen_def_ids.insert(id.to_string()) {
                                            issues.push(ValidationIssue::new(
                                                "ERR_DUPLICATE_ID",
                                                format!("{item_field}.id"),
                                                format!("Duplicate deformer id \"{id}\""),
                                            ));
                                            continue;
                                        }
                                        id.to_string()
                                    }
                                    _ => {
                                        issues.push(ValidationIssue::new(
                                            "ERR_INVALID_TYPE",
                                            format!("{item_field}.id"),
                                            "Invalid deformer id",
                                        ));
                                        continue;
                                    }
                                };
                                let shape_idx = match d_obj.get("shapeIndex").and_then(Value::as_u64) {
                                    Some(idx) if (idx as usize) < shape_ops.len() => idx as usize,
                                    _ => {
                                        issues.push(ValidationIssue::new(
                                            "ERR_OUT_OF_RANGE",
                                            format!("{item_field}.shapeIndex"),
                                            "shapeIndex out of bounds",
                                        ));
                                        continue;
                                    }
                                };
                                if let Some(mo) = d_obj.get("maxOffset") {
                                    if finite_num(mo)
                                        .map(|v| v <= 0.0 || v > MAX_DEFORMER_OFFSET)
                                        .unwrap_or(true)
                                    {
                                        issues.push(ValidationIssue::new(
                                            "ERR_OUT_OF_RANGE",
                                            format!("{item_field}.maxOffset"),
                                            format!("maxOffset must be in (0, {MAX_DEFORMER_OFFSET}]"),
                                        ));
                                        continue;
                                    }
                                }
                                let Some(pts) = d_obj.get("points").and_then(Value::as_array) else {
                                    issues.push(ValidationIssue::new(
                                        "ERR_INVALID_TYPE",
                                        format!("{item_field}.points"),
                                        "deformer points must be a non-empty array",
                                    ));
                                    continue;
                                };
                                if pts.is_empty() || pts.len() > MAX_DEFORMER_POINTS {
                                    issues.push(ValidationIssue::new(
                                        if pts.is_empty() { "ERR_INVALID_TYPE" } else { "ERR_LIMIT_EXCEEDED" },
                                        format!("{item_field}.points"),
                                        format!("deformer points must have 1..={MAX_DEFORMER_POINTS} entries"),
                                    ));
                                    continue;
                                }
                                let target_ops = &shape_ops[shape_idx];
                                for (pi, rp) in pts.iter().enumerate() {
                                    let p_field = format!("{item_field}.points[{pi}]");
                                    let Some(p_obj) = rp.as_object() else {
                                        issues.push(ValidationIssue::new(
                                            "ERR_INVALID_TYPE",
                                            p_field,
                                            "deformer point must be an object",
                                        ));
                                        continue;
                                    };
                                    let Some(ci) = p_obj.get("commandIndex").and_then(Value::as_u64) else {
                                        issues.push(ValidationIssue::new(
                                            "ERR_OUT_OF_RANGE",
                                            format!("{p_field}.commandIndex"),
                                            "commandIndex out of range",
                                        ));
                                        continue;
                                    };
                                    let Some(op) = target_ops.get(ci as usize) else {
                                        issues.push(ValidationIssue::new(
                                            "ERR_OUT_OF_RANGE",
                                            format!("{p_field}.commandIndex"),
                                            "commandIndex out of range",
                                        ));
                                        continue;
                                    };
                                    let pair_count: u64 = match op.as_str() {
                                        "M" | "L" => 1,
                                        "Q" => 2,
                                        "C" => 3,
                                        _ => 0,
                                    };
                                    let coord_ok = p_obj
                                        .get("coordIndex")
                                        .and_then(Value::as_u64)
                                        .map(|c| c < pair_count)
                                        .unwrap_or(false);
                                    if !coord_ok {
                                        issues.push(ValidationIssue::new(
                                            "ERR_OUT_OF_RANGE",
                                            format!("{p_field}.coordIndex"),
                                            "coordIndex out of range for command",
                                        ));
                                        continue;
                                    }
                                    for wkey in ["weightX", "weightY"] {
                                        if let Some(wv) = p_obj.get(wkey) {
                                            if finite_num(wv).map(|w| w.abs() > 4.0).unwrap_or(true) {
                                                issues.push(ValidationIssue::new(
                                                    "ERR_OUT_OF_RANGE",
                                                    p_field.clone(),
                                                    "weightX/weightY must be finite in [-4, 4]",
                                                ));
                                            }
                                        }
                                    }
                                }
                                index
                                    .deformers_by_layer
                                    .entry(layer_id.clone())
                                    .or_default()
                                    .insert(d_id);
                            }
                        }
                    }
                }
            }
        }
    }

    // anchors
    let anchor_field = format!("{field_prefix}.anchors");
    let mut valid_anchor_names: HashSet<String> = ["seat", "leftHand", "rightHand"]
        .into_iter()
        .map(String::from)
        .collect();
    match obj.get("anchors").and_then(Value::as_object) {
        None => issues.push(ValidationIssue::new(
            "ERR_INVALID_TYPE",
            anchor_field,
            "anchors must be an object",
        )),
        Some(a_obj) => {
            for key in [
                "leftShoulder",
                "rightShoulder",
                "leftEye",
                "rightEye",
                "leftPalmOrigin",
                "rightPalmOrigin",
            ] {
                validate_point(issues, a_obj.get(key), &format!("{anchor_field}.{key}"));
            }
            if let Some(mouth) = a_obj.get("mouth") {
                validate_point(issues, Some(mouth), &format!("{anchor_field}.mouth"));
                valid_anchor_names.insert("mouth".to_string());
            }
            if let Some(custom_val) = a_obj.get("custom") {
                let c_field = format!("{anchor_field}.custom");
                match custom_val.as_object() {
                    None => issues.push(ValidationIssue::new(
                        "ERR_INVALID_TYPE",
                        c_field,
                        "anchors.custom must be an object",
                    )),
                    Some(map) if map.len() > MAX_CUSTOM_ANCHORS => {
                        issues.push(ValidationIssue::new(
                            "ERR_LIMIT_EXCEEDED",
                            c_field,
                            format!("anchors.custom exceeds {MAX_CUSTOM_ANCHORS}"),
                        ));
                    }
                    Some(map) => {
                        for (k, v) in map {
                            let kf = format!("{c_field}.{k}");
                            if !is_valid_ident(k) {
                                issues.push(ValidationIssue::new(
                                    "ERR_INVALID_TYPE",
                                    kf,
                                    format!("Invalid custom anchor id \"{k}\""),
                                ));
                                continue;
                            }
                            validate_point(issues, Some(v), &kf);
                            valid_anchor_names.insert(k.clone());
                        }
                    }
                }
            }
        }
    }

    // arms
    let arms_field = format!("{field_prefix}.arms");
    match obj.get("arms").and_then(Value::as_object) {
        None => issues.push(ValidationIssue::new(
            "ERR_INVALID_TYPE",
            arms_field,
            "arms must be an object",
        )),
        Some(arms_obj) => {
            if !arms_obj
                .get("width")
                .and_then(finite_num)
                .map(|w| w > 0.0 && w <= 120.0)
                .unwrap_or(false)
            {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    format!("{arms_field}.width"),
                    "arms.width must be in (0, 120]",
                ));
            }
            if !arms_obj
                .get("maxReach")
                .and_then(finite_num)
                .map(|r| r > 0.0 && r <= 600.0)
                .unwrap_or(false)
            {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    format!("{arms_field}.maxReach"),
                    "arms.maxReach must be in (0, 600]",
                ));
            }
            validate_color_ref(issues, arms_obj.get("fill"), &palette, &format!("{arms_field}.fill"));
            if arms_obj.contains_key("stroke") {
                validate_color_ref(
                    issues,
                    arms_obj.get("stroke"),
                    &palette,
                    &format!("{arms_field}.stroke"),
                );
            }
            if let Some(sw) = arms_obj.get("strokeWidth") {
                if finite_num(sw).map(|v| !(0.0..=40.0).contains(&v)).unwrap_or(true) {
                    issues.push(ValidationIssue::new(
                        "ERR_OUT_OF_RANGE",
                        format!("{arms_field}.strokeWidth"),
                        "arms.strokeWidth must be in [0, 40]",
                    ));
                }
            }
            if let Some(pr) = arms_obj.get("pawRadius") {
                if finite_num(pr).map(|v| !(v > 0.0 && v <= 80.0)).unwrap_or(true) {
                    issues.push(ValidationIssue::new(
                        "ERR_OUT_OF_RANGE",
                        format!("{arms_field}.pawRadius"),
                        "arms.pawRadius must be in (0, 80]",
                    ));
                }
            }
            if arms_obj.contains_key("leftPawShapes") {
                validate_shapes(
                    issues,
                    arms_obj.get("leftPawShapes"),
                    &palette,
                    &format!("{arms_field}.leftPawShapes"),
                    &mut command_budget,
                );
            }
            if arms_obj.contains_key("rightPawShapes") {
                validate_shapes(
                    issues,
                    arms_obj.get("rightPawShapes"),
                    &palette,
                    &format!("{arms_field}.rightPawShapes"),
                    &mut command_budget,
                );
            }
        }
    }

    // eyes (optional)
    if let Some(eyes_val) = obj.get("eyes") {
        let e_field = format!("{field_prefix}.eyes");
        match eyes_val.as_object() {
            None => issues.push(ValidationIssue::new(
                "ERR_INVALID_TYPE",
                e_field,
                "eyes must be an object",
            )),
            Some(e_obj) => {
                if !e_obj
                    .get("radiusX")
                    .and_then(finite_num)
                    .map(|v| v > 0.0 && v <= 40.0)
                    .unwrap_or(false)
                {
                    issues.push(ValidationIssue::new(
                        "ERR_OUT_OF_RANGE",
                        format!("{e_field}.radiusX"),
                        "radiusX must be in (0, 40]",
                    ));
                }
                if !e_obj
                    .get("radiusY")
                    .and_then(finite_num)
                    .map(|v| v > 0.0 && v <= 40.0)
                    .unwrap_or(false)
                {
                    issues.push(ValidationIssue::new(
                        "ERR_OUT_OF_RANGE",
                        format!("{e_field}.radiusY"),
                        "radiusY must be in (0, 40]",
                    ));
                }
                validate_color_ref(issues, e_obj.get("color"), &palette, &format!("{e_field}.color"));
                if e_obj.contains_key("highlightColor") {
                    validate_color_ref(
                        issues,
                        e_obj.get("highlightColor"),
                        &palette,
                        &format!("{e_field}.highlightColor"),
                    );
                }
            }
        }
    }

    // hitAreas (optional)
    if let Some(hit_val) = obj.get("hitAreas") {
        let h_field = format!("{field_prefix}.hitAreas");
        match hit_val.as_array() {
            None => issues.push(ValidationIssue::new(
                "ERR_INVALID_TYPE",
                h_field,
                "hitAreas must be an array",
            )),
            Some(arr) if arr.len() > MAX_HIT_AREAS_PER_MEMBER => issues.push(ValidationIssue::new(
                "ERR_LIMIT_EXCEEDED",
                h_field,
                format!("hitAreas exceeds {MAX_HIT_AREAS_PER_MEMBER}"),
            )),
            Some(arr) => {
                for (i, item) in arr.iter().enumerate() {
                    let item_field = format!("{h_field}[{i}]");
                    let Some(h_obj) = item.as_object() else {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_TYPE",
                            item_field,
                            "hitArea must be an object",
                        ));
                        continue;
                    };
                    match h_obj.get("id").and_then(Value::as_str) {
                        Some(id) if is_valid_ident(id) => {
                            if !index.hit_area_ids.insert(id.to_string()) {
                                issues.push(ValidationIssue::new(
                                    "ERR_DUPLICATE_ID",
                                    format!("{item_field}.id"),
                                    format!("Duplicate hitArea id \"{id}\""),
                                ));
                                continue;
                            }
                        }
                        _ => {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.id"),
                                "Invalid hitArea id",
                            ));
                            continue;
                        }
                    }
                    if let Some(layer_ref) = h_obj.get("layerId") {
                        if !layer_ref
                            .as_str()
                            .map(|id| index.layer_ids.contains(id))
                            .unwrap_or(false)
                        {
                            issues.push(ValidationIssue::new(
                                "ERR_UNKNOWN_LAYER",
                                format!("{item_field}.layerId"),
                                "hitArea references unknown layer",
                            ));
                        }
                    }
                    validate_commands(
                        issues,
                        h_obj.get("commands"),
                        &format!("{item_field}.commands"),
                        &mut command_budget,
                    );
                }
            }
        }
    }

    // props (optional G2)
    if let Some(props_val) = obj.get("props") {
        let p_field = format!("{field_prefix}.props");
        match props_val.as_array() {
            None => issues.push(ValidationIssue::new(
                "ERR_INVALID_TYPE",
                p_field,
                "props must be an array",
            )),
            Some(arr) if arr.len() > MAX_PROPS_PER_MEMBER => {
                issues.push(ValidationIssue::new(
                    "ERR_LIMIT_EXCEEDED",
                    p_field,
                    format!("props exceeds {MAX_PROPS_PER_MEMBER}"),
                ));
            }
            Some(arr) => {
                for (i, item) in arr.iter().enumerate() {
                    let item_field = format!("{p_field}[{i}]");
                    let Some(p_obj) = item.as_object() else {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_TYPE",
                            item_field,
                            "prop must be an object",
                        ));
                        continue;
                    };
                    match p_obj.get("id").and_then(Value::as_str) {
                        Some(id) if is_valid_ident(id) => {
                            if !index.prop_ids.insert(id.to_string()) {
                                issues.push(ValidationIssue::new(
                                    "ERR_DUPLICATE_ID",
                                    format!("{item_field}.id"),
                                    format!("Duplicate prop id \"{id}\""),
                                ));
                                continue;
                            }
                        }
                        _ => {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.id"),
                                "Invalid prop id",
                            ));
                            continue;
                        }
                    }
                    let z_ok = p_obj
                        .get("z")
                        .and_then(Value::as_str)
                        .map(|z| SUPPORTED_LAYER_BUCKETS.contains(&z))
                        .unwrap_or(false);
                    if !z_ok {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_TYPE",
                            format!("{item_field}.z"),
                            "Invalid prop z bucket",
                        ));
                    }
                    if let Some(anchor_val) = p_obj.get("anchor") {
                        let ok = anchor_val
                            .as_str()
                            .map(|a| valid_anchor_names.contains(a))
                            .unwrap_or(false);
                        if !ok {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.anchor"),
                                "Prop references unknown anchor",
                            ));
                        }
                    }
                    if let Some(pivot) = p_obj.get("pivot") {
                        let ok = pivot
                            .as_array()
                            .map(|p| p.len() == 2 && is_coord(&p[0]) && is_coord(&p[1]))
                            .unwrap_or(false);
                        if !ok {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.pivot"),
                                "prop pivot must be [x, y] finite coords",
                            ));
                        }
                    }
                    validate_shapes(
                        issues,
                        p_obj.get("shapes"),
                        &palette,
                        &format!("{item_field}.shapes"),
                        &mut command_budget,
                    );
                }
            }
        }
    }

    // accessories (optional wearable accessory declarations)
    if let Some(acc_val) = obj.get("accessories") {
        let a_field = format!("{field_prefix}.accessories");
        match acc_val.as_array() {
            None => issues.push(ValidationIssue::new(
                "ERR_INVALID_TYPE",
                a_field,
                "accessories must be an array",
            )),
            Some(arr) if arr.len() > MAX_ACCESSORIES_PER_MEMBER => {
                issues.push(ValidationIssue::new(
                    "ERR_LIMIT_EXCEEDED",
                    a_field,
                    format!("accessories exceeds {MAX_ACCESSORIES_PER_MEMBER}"),
                ));
            }
            Some(arr) => {
                let mut seen_acc_ids = HashSet::new();
                for (i, item) in arr.iter().enumerate() {
                    let item_field = format!("{a_field}[{i}]");
                    let Some(a_obj) = item.as_object() else {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_TYPE",
                            item_field,
                            "accessory must be an object",
                        ));
                        continue;
                    };
                    let id = match a_obj.get("id").and_then(Value::as_str) {
                        Some(id) if is_valid_ident(id) => {
                            if !seen_acc_ids.insert(id.to_string()) {
                                issues.push(ValidationIssue::new(
                                    "ERR_DUPLICATE_ID",
                                    format!("{item_field}.id"),
                                    format!("Duplicate accessory id \"{id}\""),
                                ));
                                continue;
                            }
                            id.to_string()
                        }
                        _ => {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.id"),
                                "Invalid accessory id",
                            ));
                            continue;
                        }
                    };
                    let label = match a_obj.get("label").and_then(Value::as_str) {
                        Some(s) if !s.trim().is_empty() && s.len() <= MAX_STRING_LENGTH => {
                            Some(s.trim().to_string())
                        }
                        _ => {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.label"),
                                "Accessory label must be a non-empty string",
                            ));
                            None
                        }
                    };
                    let z_ok = a_obj
                        .get("z")
                        .and_then(Value::as_str)
                        .map(|z| SUPPORTED_LAYER_BUCKETS.contains(&z))
                        .unwrap_or(false);
                    if !z_ok {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_TYPE",
                            format!("{item_field}.z"),
                            "Invalid accessory z bucket",
                        ));
                    }
                    if let Some(anchor_val) = a_obj.get("anchor") {
                        let ok = anchor_val
                            .as_str()
                            .map(|a| valid_anchor_names.contains(a))
                            .unwrap_or(false);
                        if !ok {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.anchor"),
                                "Accessory references unknown anchor",
                            ));
                        }
                    }
                    if let Some(layer_val) = a_obj.get("layerId") {
                        let ok = layer_val
                            .as_str()
                            .map(|l| index.layer_ids.contains(l))
                            .unwrap_or(false);
                        if !ok {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.layerId"),
                                "Accessory references unknown layerId",
                            ));
                        }
                    }
                    if let Some(pivot) = a_obj.get("pivot") {
                        let ok = pivot
                            .as_array()
                            .map(|p| p.len() == 2 && is_coord(&p[0]) && is_coord(&p[1]))
                            .unwrap_or(false);
                        if !ok {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.pivot"),
                                "accessory pivot must be [x, y] finite coords",
                            ));
                        }
                    }
                    let mut common_variant_keys: Option<HashSet<String>> = None;
                    let mut variants = Vec::new();
                    let mut seen_vids = HashSet::new();
                    if let Some(vars_val) = a_obj.get("variants") {
                        let v_field = format!("{item_field}.variants");
                        match vars_val.as_array() {
                            None => issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                v_field,
                                "accessory variants must be an array",
                            )),
                            Some(varr) if varr.len() > MAX_ACCESSORY_VARIANTS => {
                                issues.push(ValidationIssue::new(
                                    "ERR_LIMIT_EXCEEDED",
                                    v_field,
                                    format!("accessory variants exceeds {MAX_ACCESSORY_VARIANTS}"),
                                ));
                            }
                            Some(varr) => {
                                for (vi, rv) in varr.iter().enumerate() {
                                    let vf = format!("{v_field}[{vi}]");
                                    let Some(v_obj) = rv.as_object() else {
                                        issues.push(ValidationIssue::new(
                                            "ERR_INVALID_TYPE",
                                            vf,
                                            "accessory variant must be an object",
                                        ));
                                        continue;
                                    };
                                    let vid = match v_obj.get("id").and_then(Value::as_str) {
                                        Some(s) if is_valid_ident(s) => {
                                            if !seen_vids.insert(s.to_string()) {
                                                issues.push(ValidationIssue::new(
                                                    "ERR_DUPLICATE_ID",
                                                    format!("{vf}.id"),
                                                    format!("Duplicate accessory variant id \"{s}\""),
                                                ));
                                                continue;
                                            }
                                            s.to_string()
                                        }
                                        _ => {
                                            issues.push(ValidationIssue::new(
                                                "ERR_INVALID_TYPE",
                                                format!("{vf}.id"),
                                                "Invalid accessory variant id",
                                            ));
                                            continue;
                                        }
                                    };
                                    let v_label = match v_obj.get("label").and_then(Value::as_str) {
                                        Some(s) if !s.trim().is_empty() && s.len() <= MAX_STRING_LENGTH => {
                                            s.trim().to_string()
                                        }
                                        _ => {
                                            issues.push(ValidationIssue::new(
                                                "ERR_INVALID_TYPE",
                                                format!("{vf}.label"),
                                                "Accessory variant label must be non-empty",
                                            ));
                                            continue;
                                        }
                                    };
                                    let swatch = match v_obj.get("swatch") {
                                        None => None,
                                        Some(sv) => match sv.as_str() {
                                            Some(s) if is_valid_hex_color(s) => Some(s.to_string()),
                                            _ => {
                                                issues.push(ValidationIssue::new(
                                                    "ERR_INVALID_COLOR",
                                                    format!("{vf}.swatch"),
                                                    "Invalid variant swatch hex color",
                                                ));
                                                None
                                            }
                                        },
                                    };
                                    let mut variant_keys = HashSet::new();
                                    if let Some(vp_val) = v_obj.get("palette") {
                                        match vp_val.as_object() {
                                            None => issues.push(ValidationIssue::new(
                                                "ERR_INVALID_TYPE",
                                                format!("{vf}.palette"),
                                                "variant palette must be an object",
                                            )),
                                            Some(vp_map) if vp_map.len() > MAX_PALETTE_ENTRIES => {
                                                issues.push(ValidationIssue::new(
                                                    "ERR_LIMIT_EXCEEDED",
                                                    format!("{vf}.palette"),
                                                    "variant palette exceeds limit",
                                                ));
                                            }
                                            Some(vp_map) => {
                                                for (pk, pv) in vp_map {
                                                    if !is_valid_ident(pk)
                                                        || !pv.as_str().map(is_valid_hex_color).unwrap_or(false)
                                                    {
                                                        issues.push(ValidationIssue::new(
                                                            "ERR_INVALID_COLOR",
                                                            format!("{vf}.palette.{pk}"),
                                                            "Invalid variant palette entry",
                                                        ));
                                                        continue;
                                                    }
                                                    variant_keys.insert(pk.clone());
                                                }
                                            }
                                        }
                                    }
                                    if let Some(common) = &mut common_variant_keys {
                                        common.retain(|key| variant_keys.contains(key));
                                    } else {
                                        common_variant_keys = Some(variant_keys);
                                    }
                                    variants.push(AccessoryVariantSummary {
                                        id: vid,
                                        label: v_label,
                                        swatch,
                                    });
                                }
                            }
                        }
                    }
                    let default_variant = match a_obj.get("defaultVariant") {
                        None => variants.first().map(|v| v.id.clone()),
                        Some(dv) => match dv.as_str() {
                            Some(s) if seen_vids.contains(s) => Some(s.to_string()),
                            _ => {
                                issues.push(ValidationIssue::new(
                                    "ERR_INVALID_TYPE",
                                    format!("{item_field}.defaultVariant"),
                                    "defaultVariant must match a variant id",
                                ));
                                None
                            }
                        },
                    };
                    // A shape must resolve in every variant. Count its commands only once.
                    let mut available_colors = palette.clone();
                    available_colors.extend(common_variant_keys.unwrap_or_default());
                    validate_shapes(
                        issues,
                        a_obj.get("shapes"),
                        &available_colors,
                        &format!("{item_field}.shapes"),
                        &mut command_budget,
                    );
                    if let Some(label) = label {
                        index.accessories.push(AccessorySummary {
                            id,
                            label,
                            default_enabled: a_obj.get("defaultEnabled").and_then(Value::as_bool)
                                == Some(true),
                            default_model: None,
                            models: Vec::new(),
                            default_variant,
                            variants,
                        });
                    }
                }
            }
        }
    }

    index
}

fn validate_target(
    issues: &mut Vec<ValidationIssue>,
    value: Option<&Value>,
    index: &ModelIndex,
    field: &str,
) -> bool {
    let Some(raw) = value.and_then(Value::as_str) else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_BEHAVIOR",
            field,
            "Target must be \"<layerId>.<property>\"",
        ));
        return false;
    };
    let parts: Vec<&str> = raw.split('.').collect();
    if parts.len() < 2 {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_BEHAVIOR",
            field,
            "Target must be \"<layerId>.<property>\"",
        ));
        return false;
    }

    // G2 prop target: "prop.<propId>.<prop>"
    if parts[0] == "prop" && parts.len() == 3 {
        let (prop_id, prop_key) = (parts[1], parts[2]);
        if !index.prop_ids.contains(prop_id) {
            issues.push(ValidationIssue::new(
                "ERR_UNKNOWN_LAYER",
                field,
                format!("Target references unknown prop \"{prop_id}\""),
            ));
            return false;
        }
        if !SUPPORTED_PROP_BEHAVIOR_PROPS.contains(&prop_key) {
            issues.push(ValidationIssue::new(
                "ERR_UNSUPPORTED_PROPERTY",
                field,
                format!("Unsupported prop property \"{prop_key}\""),
            ));
            return false;
        }
        return true;
    }

    // G2 hand override target: "hand.<left|right>.<x|y|blend>"
    if parts[0] == "hand" && parts.len() == 3 && matches!(parts[1], "left" | "right") {
        if !matches!(parts[2], "x" | "y" | "blend") {
            issues.push(ValidationIssue::new(
                "ERR_UNSUPPORTED_PROPERTY",
                field,
                format!("Unsupported hand property \"{}\"", parts[2]),
            ));
            return false;
        }
        return true;
    }

    // G1 deformer target: "<layerId>.deform.<deformerId>.<dx|dy>"
    if parts.len() == 4 && parts[1] == "deform" {
        let (layer_id, deformer_id, axis) = (parts[0], parts[2], parts[3]);
        if !index.layer_ids.contains(layer_id) {
            issues.push(ValidationIssue::new(
                "ERR_UNKNOWN_LAYER",
                field,
                format!("Target references unknown layer \"{layer_id}\""),
            ));
            return false;
        }
        let has_def = index
            .deformers_by_layer
            .get(layer_id)
            .map(|s| s.contains(deformer_id))
            .unwrap_or(false);
        if !has_def {
            issues.push(ValidationIssue::new(
                "ERR_UNSUPPORTED_PROPERTY",
                field,
                format!("Unknown deformer \"{deformer_id}\" on layer \"{layer_id}\""),
            ));
            return false;
        }
        if !matches!(axis, "dx" | "dy") {
            issues.push(ValidationIssue::new(
                "ERR_UNSUPPORTED_PROPERTY",
                field,
                format!("Deformer axis must be dx or dy (got \"{axis}\")"),
            ));
            return false;
        }
        return true;
    }

    // G1 morph target: "<layerId>.morph.<morphName>"
    if parts.len() == 3 && parts[1] == "morph" {
        let (layer_id, morph_name) = (parts[0], parts[2]);
        if !index.layer_ids.contains(layer_id) {
            issues.push(ValidationIssue::new(
                "ERR_UNKNOWN_LAYER",
                field,
                format!("Target references unknown layer \"{layer_id}\""),
            ));
            return false;
        }
        let has_morph = index
            .morphs_by_layer
            .get(layer_id)
            .map(|s| s.contains(morph_name))
            .unwrap_or(false);
        if !has_morph {
            issues.push(ValidationIssue::new(
                "ERR_UNSUPPORTED_PROPERTY",
                field,
                format!("Unknown morphTarget \"{morph_name}\" on layer \"{layer_id}\""),
            ));
            return false;
        }
        return true;
    }

    let Some((layer_id, prop)) = raw.split_once('.') else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_BEHAVIOR",
            field,
            "Target must be \"<layerId>.<property>\"",
        ));
        return false;
    };
    if !index.layer_ids.contains(layer_id) {
        issues.push(ValidationIssue::new(
            "ERR_UNKNOWN_LAYER",
            field,
            format!("Target references unknown layer \"{layer_id}\""),
        ));
        return false;
    }
    if !SUPPORTED_BEHAVIOR_PROPS.contains(&prop) {
        issues.push(ValidationIssue::new(
            "ERR_UNSUPPORTED_PROPERTY",
            field,
            format!("Unsupported layer property \"{prop}\""),
        ));
        return false;
    }
    true
}

fn validate_timeline_meta(issues: &mut Vec<ValidationIssue>, obj: &Map<String, Value>, field: &str) {
    if let Some(dur) = obj.get("durationMs") {
        match finite_num(dur) {
            Some(v) if v > 0.0 && v <= MAX_TRANSITION_DURATION_MS => {}
            Some(v) if v > MAX_TRANSITION_DURATION_MS => issues.push(ValidationIssue::new(
                "ERR_LIMIT_EXCEEDED",
                format!("{field}.durationMs"),
                format!("durationMs exceeds {MAX_TRANSITION_DURATION_MS} ms"),
            )),
            _ => issues.push(ValidationIssue::new(
                "ERR_OUT_OF_RANGE",
                format!("{field}.durationMs"),
                "durationMs must be positive",
            )),
        }
    }
    if let Some(mf) = obj.get("maxFrames") {
        match mf.as_u64() {
            Some(v) if (1..=MAX_TRANSITION_FRAMES).contains(&v) => {}
            Some(v) if v > MAX_TRANSITION_FRAMES => issues.push(ValidationIssue::new(
                "ERR_LIMIT_EXCEEDED",
                format!("{field}.maxFrames"),
                format!("maxFrames exceeds {MAX_TRANSITION_FRAMES}"),
            )),
            _ => issues.push(ValidationIssue::new(
                "ERR_OUT_OF_RANGE",
                format!("{field}.maxFrames"),
                "maxFrames must be a positive integer",
            )),
        }
    }
    if let Some(hi_val) = obj.get("holdIntervals") {
        let hi_field = format!("{field}.holdIntervals");
        match hi_val.as_array() {
            None => issues.push(ValidationIssue::new(
                "ERR_INVALID_BEHAVIOR",
                hi_field,
                "holdIntervals must be an array",
            )),
            Some(arr) if arr.len() > MAX_HOLD_INTERVALS => {
                issues.push(ValidationIssue::new(
                    "ERR_LIMIT_EXCEEDED",
                    hi_field,
                    format!("holdIntervals exceeds {MAX_HOLD_INTERVALS}"),
                ));
            }
            Some(arr) => {
                let mut prev_end = 0.0_f64;
                for (i, item) in arr.iter().enumerate() {
                    let ok = item.as_array().and_then(|pair| {
                        if pair.len() != 2 {
                            return None;
                        }
                        let s = finite_num(&pair[0])?;
                        let e = finite_num(&pair[1])?;
                        Some((s, e))
                    });
                    match ok {
                        None => issues.push(ValidationIssue::new(
                            "ERR_INVALID_BEHAVIOR",
                            format!("{hi_field}[{i}]"),
                            "holdInterval must be [startMs, endMs]",
                        )),
                        Some((s, e))
                            if s < prev_end || e <= s || e > MAX_TRANSITION_DURATION_MS =>
                        {
                            issues.push(ValidationIssue::new(
                                "ERR_UNSORTED_KEYFRAMES",
                                format!("{hi_field}[{i}]"),
                                "holdIntervals must be sorted non-overlapping within budget",
                            ));
                        }
                        Some((_, e)) => prev_end = e,
                    }
                }
            }
        }
    }
}

fn validate_keyframes(issues: &mut Vec<ValidationIssue>, value: Option<&Value>, field: &str) -> bool {
    let Some(arr) = value.and_then(Value::as_array) else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_BEHAVIOR",
            field,
            "keyframes must contain at least 2 [ms, value] pairs",
        ));
        return false;
    };
    if arr.len() < 2 {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_BEHAVIOR",
            field,
            "keyframes must contain at least 2 [ms, value] pairs",
        ));
        return false;
    }
    if arr.len() > MAX_KEYFRAMES_PER_TRACK {
        issues.push(ValidationIssue::new(
            "ERR_LIMIT_EXCEEDED",
            field,
            format!("keyframes exceeds {MAX_KEYFRAMES_PER_TRACK}"),
        ));
        return false;
    }
    let mut prev_time = -1.0_f64;
    for (i, item) in arr.iter().enumerate() {
        let Some(pair) = item.as_array() else {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_BEHAVIOR",
                format!("{field}[{i}]"),
                "Keyframe must be [ms, value]",
            ));
            return false;
        };
        if pair.len() != 2 {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_BEHAVIOR",
                format!("{field}[{i}]"),
                "Keyframe must be [ms, value]",
            ));
            return false;
        }
        let Some(t) = finite_num(&pair[0]) else {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_BEHAVIOR",
                format!("{field}[{i}]"),
                "Keyframe time must be finite",
            ));
            return false;
        };
        if finite_num(&pair[1]).is_none() {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_BEHAVIOR",
                format!("{field}[{i}]"),
                "Keyframe value must be finite",
            ));
            return false;
        }
        if t < 0.0 || t < prev_time {
            issues.push(ValidationIssue::new(
                "ERR_UNSORTED_KEYFRAMES",
                format!("{field}[{i}][0]"),
                format!("Keyframe timestamp {t} must be >= 0 and non-decreasing"),
            ));
            return false;
        }
        prev_time = t;
    }
    true
}

fn validate_behavior(
    issues: &mut Vec<ValidationIssue>,
    value: Option<&Value>,
    index: &ModelIndex,
    has_pointer_trigger: bool,
    has_time_trigger: bool,
    field: &str,
) {
    let Some(obj) = value.and_then(Value::as_object) else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_BEHAVIOR",
            field,
            "behavior must be an object",
        ));
        return;
    };

    if let Some(bindings_val) = obj.get("bindings") {
        if has_time_trigger && !has_pointer_trigger {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_BEHAVIOR",
                field,
                "Pointer bindings require a pointer trigger",
            ));
            return;
        }
        let Some(bindings) = bindings_val.as_array() else {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_BEHAVIOR",
                format!("{field}.bindings"),
                "bindings must be an array",
            ));
            return;
        };
        if bindings.is_empty() || bindings.len() > MAX_BINDINGS_PER_ACTION {
            let code = if bindings.is_empty() {
                "ERR_INVALID_BEHAVIOR"
            } else {
                "ERR_LIMIT_EXCEEDED"
            };
            issues.push(ValidationIssue::new(
                code,
                format!("{field}.bindings"),
                "Invalid bindings count",
            ));
            return;
        }
        for (i, b) in bindings.iter().enumerate() {
            let b_field = format!("{field}.bindings[{i}]");
            let Some(b_obj) = b.as_object() else {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_BEHAVIOR",
                    b_field,
                    "Binding must be an object",
                ));
                continue;
            };
            let input_ok = b_obj
                .get("input")
                .and_then(Value::as_str)
                .map(|s| SUPPORTED_POINTER_INPUTS.contains(&s))
                .unwrap_or(false);
            if !input_ok {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_BEHAVIOR",
                    format!("{b_field}.input"),
                    "Unsupported binding input",
                ));
            }
            let range_ok = b_obj
                .get("range")
                .and_then(Value::as_array)
                .and_then(|r| {
                    if r.len() == 2 {
                        Some((finite_num(&r[0])?, finite_num(&r[1])?))
                    } else {
                        None
                    }
                })
                .map(|(a, b)| a < b)
                .unwrap_or(false);
            if !range_ok {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_BEHAVIOR",
                    format!("{b_field}.range"),
                    "range must be [min, max] with min < max",
                ));
            }
            let values_ok = b_obj
                .get("values")
                .and_then(Value::as_array)
                .map(|v| v.len() == 2 && finite_num(&v[0]).is_some() && finite_num(&v[1]).is_some())
                .unwrap_or(false);
            if !values_ok {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_BEHAVIOR",
                    format!("{b_field}.values"),
                    "values must be [start, end] of finite numbers",
                ));
            }
            validate_target(issues, b_obj.get("target"), index, &format!("{b_field}.target"));
        }
        if let Some(rel) = obj.get("release") {
            let ok = rel
                .as_object()
                .map(|r| {
                    let dur_ok = r
                        .get("durationMs")
                        .and_then(finite_num)
                        .map(|d| (0.0..=5_000.0).contains(&d))
                        .unwrap_or(false);
                    let ease_ok = r
                        .get("easing")
                        .and_then(Value::as_str)
                        .map(|e| SUPPORTED_EASINGS.contains(&e))
                        .unwrap_or(false);
                    dur_ok && ease_ok
                })
                .unwrap_or(false);
            if !ok {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_BEHAVIOR",
                    format!("{field}.release"),
                    "Invalid release spec",
                ));
            }
        }
        return;
    }

    validate_timeline_meta(issues, obj, field);

    if let Some(tracks_val) = obj.get("tracks") {
        let Some(tracks) = tracks_val.as_array() else {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_BEHAVIOR",
                format!("{field}.tracks"),
                "tracks must be an array",
            ));
            return;
        };
        if tracks.is_empty() || tracks.len() > MAX_TRACKS_PER_ACTION {
            let code = if tracks.is_empty() {
                "ERR_INVALID_BEHAVIOR"
            } else {
                "ERR_LIMIT_EXCEEDED"
            };
            issues.push(ValidationIssue::new(
                code,
                format!("{field}.tracks"),
                "Invalid tracks count",
            ));
            return;
        }
        for (i, tr) in tracks.iter().enumerate() {
            let t_field = format!("{field}.tracks[{i}]");
            let Some(tr_obj) = tr.as_object() else {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_BEHAVIOR",
                    t_field,
                    "Track must be an object",
                ));
                continue;
            };
            validate_target(issues, tr_obj.get("target"), index, &format!("{t_field}.target"));
            validate_keyframes(
                issues,
                tr_obj.get("keyframes"),
                &format!("{t_field}.keyframes"),
            );
        }
        return;
    }

    validate_target(issues, obj.get("target"), index, &format!("{field}.target"));
    validate_keyframes(issues, obj.get("keyframes"), &format!("{field}.keyframes"));
}

fn validate_trigger(
    issues: &mut Vec<ValidationIssue>,
    value: &Value,
    hit_area_ids: &HashSet<String>,
    field: &str,
) -> Option<(String, Option<String>)> {
    let Some(obj) = value.as_object() else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_TRIGGER",
            field,
            "Trigger must be an object",
        ));
        return None;
    };
    let Some(kind) = obj.get("type").and_then(Value::as_str) else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_TRIGGER",
            field,
            "Trigger must define string type",
        ));
        return None;
    };
    match kind {
        "pointer" => {
            if !obj
                .get("area")
                .and_then(Value::as_str)
                .map(|a| hit_area_ids.contains(a))
                .unwrap_or(false)
            {
                issues.push(ValidationIssue::new(
                    "ERR_UNKNOWN_HIT_AREA",
                    format!("{field}.area"),
                    "Pointer trigger references unknown hitArea",
                ));
                return None;
            }
            if !obj
                .get("gesture")
                .and_then(Value::as_str)
                .map(|g| SUPPORTED_GESTURES.contains(&g))
                .unwrap_or(false)
            {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_TRIGGER",
                    format!("{field}.gesture"),
                    "Unsupported pointer gesture",
                ));
                return None;
            }
            Some((kind.to_string(), None))
        }
        "menu" => {
            let label = if obj.contains_key("label") {
                validate_non_empty_string(issues, obj.get("label"), &format!("{field}.label"), 40)
                    .map(str::to_string)
            } else {
                None
            };
            Some((kind.to_string(), label))
        }
        "idle" => {
            if !obj
                .get("afterMs")
                .and_then(finite_num)
                .map(|v| v >= 0.0)
                .unwrap_or(false)
            {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    format!("{field}.afterMs"),
                    "idle.afterMs must be >= 0",
                ));
                return None;
            }
            if let Some(p) = obj.get("priority") {
                if finite_num(p).is_none() {
                    issues.push(ValidationIssue::new(
                        "ERR_INVALID_NUMBER",
                        format!("{field}.priority"),
                        "priority must be finite",
                    ));
                }
            }
            Some((kind.to_string(), None))
        }
        "random" => {
            if !obj
                .get("intervalMs")
                .and_then(finite_num)
                .map(|v| v >= 100.0)
                .unwrap_or(false)
            {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    format!("{field}.intervalMs"),
                    "random.intervalMs must be >= 100",
                ));
                return None;
            }
            if !obj
                .get("chance")
                .and_then(finite_num)
                .map(|v| v > 0.0 && v <= 1.0)
                .unwrap_or(false)
            {
                issues.push(ValidationIssue::new(
                    "ERR_OUT_OF_RANGE",
                    format!("{field}.chance"),
                    "random.chance must be in (0, 1]",
                ));
                return None;
            }
            if let Some(w) = obj.get("weight") {
                if !finite_num(w).map(|v| v > 0.0).unwrap_or(false) {
                    issues.push(ValidationIssue::new(
                        "ERR_OUT_OF_RANGE",
                        format!("{field}.weight"),
                        "random.weight must be > 0",
                    ));
                    return None;
                }
            }
            if let Some(cd) = obj.get("cooldownMs") {
                if !finite_num(cd).map(|v| v >= 0.0).unwrap_or(false) {
                    issues.push(ValidationIssue::new(
                        "ERR_OUT_OF_RANGE",
                        format!("{field}.cooldownMs"),
                        "random.cooldownMs must be >= 0",
                    ));
                    return None;
                }
            }
            Some((kind.to_string(), None))
        }
        "restReminder" => {
            if !matches!(
                obj.get("phase").and_then(Value::as_str),
                Some("start" | "acknowledge")
            ) {
                issues.push(ValidationIssue::new(
                    "ERR_INVALID_TRIGGER",
                    format!("{field}.phase"),
                    "restReminder.phase must be \"start\" or \"acknowledge\"",
                ));
                return None;
            }
            Some((kind.to_string(), None))
        }
        "entrance" | "exit" => Some((kind.to_string(), None)),
        _ => {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_TRIGGER",
                format!("{field}.type"),
                format!("Unsupported trigger type \"{kind}\""),
            ));
            None
        }
    }
}

pub fn validate_vector_pack(
    manifest: Value,
    models: BTreeMap<String, Value>,
    license: Option<String>,
) -> Result<ValidatedPackPayload, PackError> {
    let mut issues = Vec::new();
    if !check_json_depth(&manifest, MAX_JSON_DEPTH, 0) {
        return Err(PackError::single(
            "ERR_MAX_DEPTH_EXCEEDED",
            "manifest",
            format!("Manifest JSON depth exceeds {MAX_JSON_DEPTH}"),
        ));
    }
    let Some(m_obj) = manifest.as_object() else {
        return Err(PackError::single(
            "ERR_INVALID_TYPE",
            "manifest",
            "Manifest must be an object",
        ));
    };

    if m_obj.get("apiVersion").and_then(Value::as_u64) != Some(PACK_API_VERSION) {
        issues.push(ValidationIssue::new(
            "ERR_UNSUPPORTED_API_VERSION",
            "manifest.apiVersion",
            format!("Unsupported apiVersion (expected {PACK_API_VERSION})"),
        ));
    }

    let id = m_obj.get("id").and_then(Value::as_str).unwrap_or("");
    if !is_valid_pack_id(id) {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_PACK_ID",
            "manifest.id",
            format!("Invalid pack id \"{id}\""),
        ));
    } else if is_builtin_pack_id(id) {
        issues.push(ValidationIssue::new(
            "ERR_RESERVED_PACK_ID",
            "manifest.id",
            format!("Pack id \"{id}\" uses reserved \"builtin.\" namespace"),
        ));
    }

    let name = validate_non_empty_string(&mut issues, m_obj.get("name"), "manifest.name", MAX_STRING_LENGTH)
        .map(str::to_string);
    let version =
        validate_non_empty_string(&mut issues, m_obj.get("version"), "manifest.version", 40)
            .map(str::to_string);
    let author =
        validate_non_empty_string(&mut issues, m_obj.get("author"), "manifest.author", MAX_STRING_LENGTH)
            .map(str::to_string);

    let Some(raw_members) = m_obj.get("members").and_then(Value::as_array) else {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_MEMBER_COUNT",
            "manifest.members",
            "v1 pack must define exactly 2 members",
        ));
        return Err(PackError::from_issues(issues));
    };
    if raw_members.len() != 2 {
        issues.push(ValidationIssue::new(
            "ERR_INVALID_MEMBER_COUNT",
            "manifest.members",
            "v1 pack must define exactly 2 members",
        ));
        return Err(PackError::from_issues(issues));
    }

    let mut member_summaries: Vec<MemberSummary> = Vec::with_capacity(2);
    let mut member_ids = HashSet::new();
    let mut model_index_by_member: BTreeMap<String, ModelIndex> = BTreeMap::new();

    for (i, raw_member) in raw_members.iter().enumerate() {
        let m_field = format!("manifest.members[{i}]");
        let Some(mem_obj) = raw_member.as_object() else {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_TYPE",
                m_field,
                "Member must be an object",
            ));
            continue;
        };
        let member_id = mem_obj.get("id").and_then(Value::as_str).unwrap_or("");
        if !is_valid_member_id(member_id) {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_MEMBER_ID",
                format!("{m_field}.id"),
                format!("Invalid member id \"{member_id}\""),
            ));
        } else if !member_ids.insert(member_id.to_string()) {
            issues.push(ValidationIssue::new(
                "ERR_DUPLICATE_MEMBER_ID",
                format!("{m_field}.id"),
                format!("Duplicate member id \"{member_id}\""),
            ));
        }

        let member_name =
            validate_non_empty_string(&mut issues, mem_obj.get("name"), &format!("{m_field}.name"), 60)
                .map(str::to_string);

        let model_path = mem_obj.get("model").and_then(Value::as_str).unwrap_or("");
        if !is_valid_model_path(model_path) {
            issues.push(ValidationIssue::new(
                "ERR_INVALID_MODEL_PATH",
                format!("{m_field}.model"),
                format!("Model path \"{model_path}\" must match characters/<name>.json"),
            ));
            continue;
        }
        let Some(model_val) = models.get(model_path) else {
            issues.push(ValidationIssue::new(
                "ERR_MISSING_MODEL",
                format!("{m_field}.model"),
                format!("Model file \"{model_path}\" not found in pack"),
            ));
            continue;
        };

        let model_index = validate_model(&mut issues, model_val, model_path);
        model_index_by_member.insert(member_id.to_string(), model_index.clone());

        let mut menu_actions = Vec::new();
        let mut trigger_types: Vec<String> = Vec::new();
        let mut seen_trigger_types = HashSet::new();

        if let Some(actions_val) = mem_obj.get("actions") {
            let a_field = format!("{m_field}.actions");
            match actions_val.as_array() {
                None => issues.push(ValidationIssue::new(
                    "ERR_INVALID_TYPE",
                    a_field,
                    "actions must be an array",
                )),
                Some(actions_arr) if actions_arr.len() > MAX_ACTIONS_PER_MEMBER => {
                    issues.push(ValidationIssue::new(
                        "ERR_LIMIT_EXCEEDED",
                        a_field,
                        format!("actions exceeds {MAX_ACTIONS_PER_MEMBER}"),
                    ));
                }
                Some(actions_arr) => {
                    let mut seen_action_ids = HashSet::new();
                    for (ai, raw_action) in actions_arr.iter().enumerate() {
                        let item_field = format!("{a_field}[{ai}]");
                        let Some(a_obj) = raw_action.as_object() else {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                item_field,
                                "Action must be an object",
                            ));
                            continue;
                        };
                        let action_id = match a_obj.get("id").and_then(Value::as_str) {
                            Some(aid) if is_valid_ident(aid) => {
                                if !seen_action_ids.insert(aid.to_string()) {
                                    issues.push(ValidationIssue::new(
                                        "ERR_DUPLICATE_ID",
                                        format!("{item_field}.id"),
                                        format!("Duplicate action id \"{aid}\""),
                                    ));
                                    continue;
                                }
                                aid.to_string()
                            }
                            _ => {
                                issues.push(ValidationIssue::new(
                                    "ERR_INVALID_TYPE",
                                    format!("{item_field}.id"),
                                    "Invalid action id",
                                ));
                                continue;
                            }
                        };
                        let action_label = if a_obj.contains_key("label") {
                            validate_non_empty_string(
                                &mut issues,
                                a_obj.get("label"),
                                &format!("{item_field}.label"),
                                40,
                            )
                            .map(str::to_string)
                        } else {
                            None
                        };

                        if a_obj.get("interruptible").is_some_and(|v| !v.is_boolean()) {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TYPE",
                                format!("{item_field}.interruptible"),
                                "interruptible must be a boolean",
                            ));
                            continue;
                        }
                        let Some(triggers_arr) = a_obj.get("triggers").and_then(Value::as_array) else {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TRIGGER",
                                format!("{item_field}.triggers"),
                                "Action must define at least 1 trigger",
                            ));
                            continue;
                        };
                        if triggers_arr.is_empty() {
                            issues.push(ValidationIssue::new(
                                "ERR_INVALID_TRIGGER",
                                format!("{item_field}.triggers"),
                                "Action must define at least 1 trigger",
                            ));
                            continue;
                        }
                        if triggers_arr.len() > MAX_TRIGGERS_PER_ACTION {
                            issues.push(ValidationIssue::new(
                                "ERR_LIMIT_EXCEEDED",
                                format!("{item_field}.triggers"),
                                format!("triggers exceeds {MAX_TRIGGERS_PER_ACTION}"),
                            ));
                            continue;
                        }

                        let mut has_pointer = false;
                        let mut has_time = false;
                        for (ti, raw_trigger) in triggers_arr.iter().enumerate() {
                            if let Some((t_type, menu_label)) = validate_trigger(
                                &mut issues,
                                raw_trigger,
                                &model_index.hit_area_ids,
                                &format!("{item_field}.triggers[{ti}]"),
                            ) {
                                if t_type == "pointer" {
                                    has_pointer = true;
                                } else {
                                    has_time = true;
                                }
                                if t_type == "menu" {
                                    menu_actions.push(MenuActionSummary {
                                        id: action_id.clone(),
                                        label: menu_label
                                            .or_else(|| action_label.clone())
                                            .unwrap_or_else(|| action_id.clone()),
                                    });
                                }
                                if seen_trigger_types.insert(t_type.clone()) {
                                    trigger_types.push(t_type);
                                }
                            }
                        }

                        validate_behavior(
                            &mut issues,
                            a_obj.get("behavior"),
                            &model_index,
                            has_pointer,
                            has_time,
                            &format!("{item_field}.behavior"),
                        );
                    }
                }
            }
        }

        if let Some(m_name) = member_name {
            member_summaries.push(MemberSummary {
                id: member_id.to_string(),
                name: m_name,
                menu_actions,
                accessories: model_index.accessories.clone(),
                supported_triggers: trigger_types,
            });
        }
    }

    // handoffs (optional)
    if let Some(handoffs_val) = m_obj.get("handoffs") {
        match handoffs_val.as_array() {
            None => issues.push(ValidationIssue::new(
                "ERR_INVALID_HANDOFF",
                "manifest.handoffs",
                "handoffs must be an array",
            )),
            Some(handoffs_arr) => {
                let mut seen_dirs = HashSet::new();
                for (hi, raw_h) in handoffs_arr.iter().enumerate() {
                    let h_field = format!("manifest.handoffs[{hi}]");
                    let Some(h_obj) = raw_h.as_object() else {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_HANDOFF",
                            h_field,
                            "Handoff must be an object",
                        ));
                        continue;
                    };
                    let from = h_obj.get("from").and_then(Value::as_str).unwrap_or("");
                    let to = h_obj.get("to").and_then(Value::as_str).unwrap_or("");
                    if !member_ids.contains(from) || !member_ids.contains(to) || from == to {
                        issues.push(ValidationIssue::new(
                            "ERR_INVALID_HANDOFF",
                            h_field,
                            "Handoff must reference two distinct members in this pack",
                        ));
                        continue;
                    }
                    let dir = format!("{from}->{to}");
                    if !seen_dirs.insert(dir.clone()) {
                        issues.push(ValidationIssue::new(
                            "ERR_DUPLICATE_ID",
                            h_field,
                            format!("Duplicate handoff direction \"{dir}\""),
                        ));
                        continue;
                    }
                    let empty = ModelIndex::default();
                    let from_index = model_index_by_member.get(from).unwrap_or(&empty);
                    let to_index = model_index_by_member.get(to).unwrap_or(&empty);
                    validate_behavior(
                        &mut issues,
                        h_obj.get("behavior"),
                        from_index,
                        false,
                        true,
                        &format!("{h_field}.behavior"),
                    );
                    if let Some(partner_val) = h_obj.get("partnerBehavior") {
                        validate_behavior(
                            &mut issues,
                            Some(partner_val),
                            to_index,
                            false,
                            true,
                            &format!("{h_field}.partnerBehavior"),
                        );
                    }
                    validate_timeline_meta(&mut issues, h_obj, &h_field);
                }
            }
        }
    }

    if !issues.is_empty() || member_summaries.len() != 2 {
        return Err(PackError::from_issues(issues));
    }
    let (Some(name), Some(version), Some(author)) = (name, version, author) else {
        return Err(PackError::from_issues(issues));
    };

    let mut iter = member_summaries.into_iter();
    let first = iter.next().unwrap();
    let second = iter.next().unwrap();

    // Normalize manifest by retaining only validated top-level fields.
    let mut normalized_manifest = Map::new();
    for key in ["apiVersion", "id", "name", "version", "author", "members", "handoffs"] {
        if let Some(val) = m_obj.get(key) {
            normalized_manifest.insert(key.to_string(), val.clone());
        }
    }

    Ok(ValidatedPackPayload {
        summary: PackSummary {
            id: id.to_string(),
            name,
            version,
            author,
            builtin: false,
            members: [first, second],
        },
        manifest: Value::Object(normalized_manifest),
        models,
        license,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fixtures_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("tests")
            .join("fixtures")
            .join("character-packs")
    }

    #[test]
    fn validates_all_c1_positive_fixtures() {
        let root = fixtures_dir();
        for name in [
            "sprouts-full",
            "sprouts-variant",
            "zero-registration-omitted",
            "zero-registration-empty",
            "partial-members",
        ] {
            let dir = root.join(name);
            let manifest: Value =
                serde_json::from_str(&std::fs::read_to_string(dir.join("manifest.json")).unwrap())
                    .unwrap();
            let mut models = BTreeMap::new();
            for member in manifest["members"].as_array().unwrap() {
                let rel = member["model"].as_str().unwrap().to_string();
                let model: Value =
                    serde_json::from_str(&std::fs::read_to_string(dir.join(&rel)).unwrap())
                        .unwrap();
                models.insert(rel, model);
            }
            let validated = validate_vector_pack(manifest, models, None)
                .unwrap_or_else(|e| panic!("Positive fixture {name} failed: {e}"));
            assert_eq!(validated.summary.members.len(), 2);
            if name == "sprouts-full" {
                assert_eq!(validated.summary.id, "example.sprouts");
                assert_eq!(validated.summary.members[0].menu_actions.len(), 1);
                assert_eq!(validated.summary.members[0].menu_actions[0].id, "nod");
            }
            if name.starts_with("zero-registration") {
                assert!(validated.summary.members[0].menu_actions.is_empty());
                assert!(validated.summary.members[0].supported_triggers.is_empty());
            }
        }
    }

    #[test]
    fn rejects_all_c1_negative_fixtures_with_exact_codes_and_fields() {
        let root = fixtures_dir();
        let expected: Vec<Value> = serde_json::from_str(
            &std::fs::read_to_string(root.join("invalid").join("expected.json")).unwrap(),
        )
        .unwrap();
        assert!(expected.len() >= 13);

        for item in expected {
            let rel = item["file"].as_str().unwrap();
            let exp_code = item["expectedCode"].as_str().unwrap();
            let exp_field = item["expectedField"].as_str().unwrap();
            let payload: Value =
                serde_json::from_str(&std::fs::read_to_string(root.join(rel)).unwrap()).unwrap();
            let manifest = payload["manifest"].clone();
            let mut models = BTreeMap::new();
            if let Some(m_obj) = payload["models"].as_object() {
                for (k, v) in m_obj {
                    models.insert(k.clone(), v.clone());
                }
            }
            let err = validate_vector_pack(manifest, models, None)
                .expect_err(&format!("Negative fixture {rel} unexpectedly passed"));
            let matched = err
                .issues
                .iter()
                .any(|i| i.code == exp_code && i.field == exp_field);
            assert!(
                matched,
                "Fixture {rel} expected ({exp_code} @ {exp_field}), got: {:?}",
                err.issues
            );
        }
    }

    #[test]
    fn validates_stage_g_deformers_morphs_props_and_paired_handoffs_and_enforces_budgets() {
        let dir = fixtures_dir().join("sprouts-full");
        let mut model_a: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("characters/a.json")).unwrap())
                .unwrap();
        let model_b: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("characters/b.json")).unwrap())
                .unwrap();

        // Add G1 deformer + topology-paired morphTarget on head layer
        let head = model_a["layers"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|l| l["id"] == "head")
            .unwrap();
        let base_cmds = head["shapes"][0]["commands"].clone();
        head["shapes"][0]["morphTargets"] = serde_json::json!({ "puff": base_cmds });
        head["deformers"] = serde_json::json!([{
            "id": "cheek_pull",
            "shapeIndex": 0,
            "maxOffset": 45,
            "points": [{ "commandIndex": 0, "coordIndex": 0, "weightX": 1.0, "weightY": 1.0 }]
        }]);

        // Add G2 mouth anchor + cup prop
        model_a["anchors"]["mouth"] = serde_json::json!({ "x": 120, "y": 124 });
        model_a["props"] = serde_json::json!([{
            "id": "cup",
            "z": "overlay",
            "anchor": "rightHand",
            "defaultVisible": false,
            "shapes": [{
                "fill": "leaf",
                "commands": [["M", -8, -8], ["L", 8, -8], ["L", 6, 8], ["Z"]]
            }]
        }]);

        let manifest = serde_json::json!({
            "apiVersion": 1,
            "id": "example.stageg",
            "name": "阶段G校验包",
            "version": "1.0.0",
            "author": "Tester",
            "members": [
                {
                    "id": "leaf",
                    "name": "小叶",
                    "model": "characters/a.json",
                    "actions": [
                        {
                            "id": "soft_pull",
                            "triggers": [{ "type": "pointer", "area": "tip", "gesture": "drag" }],
                            "behavior": {
                                "bindings": [
                                    { "input": "drag.dx", "range": [-40, 40], "target": "head.deform.cheek_pull.dx", "values": [-30, 30] },
                                    { "input": "drag.distance", "range": [0, 40], "target": "head.morph.puff", "values": [0, 1] }
                                ],
                                "release": { "durationMs": 200, "easing": "spring" }
                            }
                        },
                        {
                            "id": "sip_cup",
                            "label": "喝口茶",
                            "triggers": [{ "type": "menu", "label": "喝口茶" }],
                            "behavior": {
                                "durationMs": 1400,
                                "tracks": [
                                    { "target": "prop.cup.visible", "keyframes": [[0, 1], [1400, 0]] },
                                    { "target": "hand.right.x", "keyframes": [[0, 148], [600, 130]] },
                                    { "target": "hand.right.y", "keyframes": [[0, 165], [600, 128]] },
                                    { "target": "hand.right.blend", "keyframes": [[0, 0], [300, 1], [1400, 0]] }
                                ]
                            }
                        },
                        {
                            "id": "leaf_exit",
                            "triggers": [{ "type": "exit" }],
                            "behavior": {
                                "durationMs": 1100,
                                "maxFrames": 40,
                                "holdIntervals": [[400, 650]],
                                "target": "head.y",
                                "keyframes": [[0, 0], [400, -16], [650, -16], [1100, 70]]
                            }
                        }
                    ]
                },
                { "id": "bud", "name": "小芽", "model": "characters/b.json" }
            ],
            "handoffs": [{
                "from": "leaf",
                "to": "bud",
                "durationMs": 1200,
                "maxFrames": 40,
                "holdIntervals": [[450, 750]],
                "mirrorOnFlip": true,
                "behavior": { "target": "head.x", "keyframes": [[0, 0], [1200, -100]] },
                "partnerBehavior": { "target": "head.x", "keyframes": [[0, 100], [1200, 0]] }
            }]
        });

        let mut models = BTreeMap::new();
        models.insert("characters/a.json".into(), model_a.clone());
        models.insert("characters/b.json".into(), model_b.clone());
        let ok = validate_vector_pack(manifest.clone(), models, None).unwrap();
        assert_eq!(ok.summary.id, "example.stageg");

        // Reject mismatched morph topology
        let mut bad_model = model_a.clone();
        let bad_head = bad_model["layers"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|l| l["id"] == "head")
            .unwrap();
        bad_head["shapes"][0]["morphTargets"]["puff"] =
            serde_json::json!([["M", 60, 100], ["L", 140, 100], ["Z"]]);
        let mut bad_models = BTreeMap::new();
        bad_models.insert("characters/a.json".into(), bad_model);
        bad_models.insert("characters/b.json".into(), model_b.clone());
        let morph_err = validate_vector_pack(manifest.clone(), bad_models, None).unwrap_err();
        assert!(morph_err
            .issues
            .iter()
            .any(|i| i.code == "ERR_MORPH_TOPOLOGY_MISMATCH"));

        // Reject G3 over-budget durationMs & maxFrames
        let mut bad_manifest = manifest;
        bad_manifest["handoffs"][0]["durationMs"] = serde_json::json!(20_000);
        bad_manifest["handoffs"][0]["maxFrames"] = serde_json::json!(999);
        let mut ok_models = BTreeMap::new();
        ok_models.insert("characters/a.json".into(), model_a);
        ok_models.insert("characters/b.json".into(), model_b);
        let budget_err = validate_vector_pack(bad_manifest, ok_models, None).unwrap_err();
        assert!(
            budget_err
                .issues
                .iter()
                .filter(|i| i.code == "ERR_LIMIT_EXCEEDED")
                .count()
                >= 2
        );
    }

    #[test]
    fn validates_custom_wearable_accessories_and_variants_in_external_packs() {
        let dir = fixtures_dir().join("sprouts-full");
        let mut model_a: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("characters/a.json")).unwrap())
                .unwrap();
        model_a["accessories"] = serde_json::json!([
            {
                "id": "sunglasses",
                "label": "墨镜",
                "z": "overlay",
                "defaultEnabled": true,
                "layerId": "head",
                "defaultVariant": "classic",
                "variants": [
                    { "id": "classic", "label": "经典黑", "swatch": "#222222", "palette": { "lens": "#1f242c" } },
                    { "id": "amber", "label": "琥珀橙", "swatch": "#ed9b6c", "palette": { "lens": "#d87b4a" } }
                ],
                "shapes": [
                    { "commands": [["M", 80, 95], ["L", 160, 95], ["L", 155, 115], ["L", 85, 115], ["Z"]], "fill": "lens", "stroke": "ink", "strokeWidth": 3 }
                ]
            },
            {
                "id": "bow",
                "label": "蝴蝶结",
                "z": "front",
                "layerId": "head",
                "shapes": [
                    { "commands": [["M", 110, 40], ["L", 130, 40], ["L", 120, 52], ["Z"]], "fill": "#ff7a90" }
                ]
            }
        ]);
        let model_b: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("characters/b.json")).unwrap())
                .unwrap();
        let manifest = serde_json::json!({
            "apiVersion": 1,
            "id": "example.accessories",
            "name": "配饰测试包",
            "version": "1.0.0",
            "author": "Tester",
            "members": [
                { "id": "m1", "name": "一号", "model": "characters/a.json" },
                { "id": "m2", "name": "二号", "model": "characters/b.json" }
            ]
        });
        let mut models = BTreeMap::new();
        models.insert("characters/a.json".into(), model_a.clone());
        models.insert("characters/b.json".into(), model_b.clone());
        let ok = validate_vector_pack(manifest.clone(), models, None).expect("valid accessories pack");
        assert_eq!(ok.summary.members[0].accessories.len(), 2);
        assert_eq!(ok.summary.members[0].accessories[0].id, "sunglasses");
        assert_eq!(ok.summary.members[0].accessories[0].variants.len(), 2);
        assert_eq!(ok.summary.members[0].accessories[1].id, "bow");
        assert!(ok.summary.members[0].accessories[1].variants.is_empty());
        let summary = serde_json::to_value(&ok.summary).unwrap();
        let accessories = &summary["members"][0]["accessories"];
        assert_eq!(accessories[0]["defaultEnabled"], true);
        assert_eq!(accessories[1]["defaultEnabled"], false);

        let mut incomplete = ok.models;
        let model = incomplete.get_mut("characters/a.json").unwrap();
        model["accessories"][0]["variants"][1].as_object_mut().unwrap().remove("palette");
        let err = validate_vector_pack(manifest.clone(), incomplete.clone(), None).unwrap_err();
        assert!(err.issues.iter().any(|i| i.code == "ERR_UNKNOWN_PALETTE_COLOR"
            && i.field.ends_with("accessories[0].shapes[0].fill")));
        incomplete.get_mut("characters/a.json").unwrap()["palette"]["lens"] = serde_json::json!("#345678");
        validate_vector_pack(manifest.clone(), incomplete, None).expect("model palette supplies lens");

        // Reject invalid layerId and invalid swatch color
        let mut bad_model = model_a;
        bad_model["accessories"][0]["layerId"] = serde_json::json!("missing_layer");
        bad_model["accessories"][0]["variants"][0]["swatch"] = serde_json::json!("not-hex");
        let mut bad_models = BTreeMap::new();
        bad_models.insert("characters/a.json".into(), bad_model);
        bad_models.insert("characters/b.json".into(), model_b);
        let err = validate_vector_pack(manifest, bad_models, None).unwrap_err();
        assert!(err.issues.iter().any(|i| i.field.contains("layerId")));
        assert!(err.issues.iter().any(|i| i.code == "ERR_INVALID_COLOR"));
    }
}
