use std::{
    collections::{BTreeMap, HashSet},
    fs::File,
    io::{Read, Seek},
    path::Path,
};
#[cfg(test)]
use std::io;

use serde_json::Value;
use zip::ZipArchive;

use super::{
    validator::{is_valid_model_path, validate_vector_pack},
    PackError, ValidatedPackPayload,
};

const MAX_ARCHIVE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_EXTRACTED_BYTES: u64 = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_LICENSE_BYTES: u64 = 64 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 16;

fn is_whitelisted_file(name: &str) -> bool {
    matches!(name, "manifest.json" | "LICENSE.txt") || is_valid_model_path(name)
}

fn is_whitelisted_dir(name: &str) -> bool {
    name == "characters"
}

fn is_nested_archive_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".zip")
        || lower.ends_with(".ybpack")
        || lower.ends_with(".tar")
        || lower.ends_with(".gz")
        || lower.ends_with(".tgz")
        || lower.ends_with(".7z")
        || lower.ends_with(".rar")
}

fn normalize_and_check_entry_name(raw: &str) -> Result<(String, bool), PackError> {
    if raw.is_empty() || raw.contains('\0') {
        return Err(PackError::single(
            "ERR_ARCHIVE_FORBIDDEN_ENTRY",
            "archive",
            "Archive contains empty or NUL entry name",
        ));
    }
    if raw.contains('\\') || raw.starts_with('/') || raw.contains(':') {
        return Err(PackError::single(
            "ERR_ARCHIVE_FORBIDDEN_ENTRY",
            raw,
            format!("Forbidden path in archive: \"{raw}\""),
        ));
    }
    let is_dir = raw.ends_with('/');
    let trimmed = raw.trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(PackError::single(
            "ERR_ARCHIVE_FORBIDDEN_ENTRY",
            raw,
            "Invalid empty directory entry",
        ));
    }
    let mut segments = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(PackError::single(
                "ERR_ARCHIVE_FORBIDDEN_ENTRY",
                raw,
                format!("Path traversal or non-canonical segment in \"{raw}\""),
            ));
        }
        segments.push(seg);
    }
    let normalized = segments.join("/");
    if is_nested_archive_name(&normalized) {
        return Err(PackError::single(
            "ERR_ARCHIVE_FORBIDDEN_ENTRY",
            &normalized,
            format!("Nested archive is not allowed: \"{normalized}\""),
        ));
    }
    Ok((normalized, is_dir))
}

fn read_bounded<R: Read>(mut reader: R, limit: u64, field: &str) -> Result<Vec<u8>, PackError> {
    let mut buf = Vec::new();
    let mut limited = reader.by_ref().take(limit + 1);
    limited.read_to_end(&mut buf).map_err(|err| {
        PackError::single(
            "ERR_ARCHIVE_INVALID",
            field,
            format!("Failed to decompress entry: {err}"),
        )
    })?;
    if (buf.len() as u64) > limit {
        return Err(PackError::single(
            "ERR_LIMIT_EXCEEDED",
            field,
            format!("Entry exceeds maximum allowed size ({limit} bytes)"),
        ));
    }
    Ok(buf)
}

pub fn read_ybpack_file(path: &Path) -> Result<ValidatedPackPayload, PackError> {
    let meta = std::fs::metadata(path).map_err(|err| {
        PackError::single(
            "ERR_ARCHIVE_IO",
            "archive",
            format!("Cannot read pack file: {err}"),
        )
    })?;
    if !meta.is_file() {
        return Err(PackError::single(
            "ERR_ARCHIVE_INVALID",
            "archive",
            "Pack path is not a regular file",
        ));
    }
    if meta.len() > MAX_ARCHIVE_BYTES {
        return Err(PackError::single(
            "ERR_ARCHIVE_TOO_LARGE",
            "archive",
            format!("Archive exceeds {MAX_ARCHIVE_BYTES} bytes limit"),
        ));
    }
    let file = File::open(path).map_err(|err| {
        PackError::single(
            "ERR_ARCHIVE_IO",
            "archive",
            format!("Failed to open pack file: {err}"),
        )
    })?;
    read_ybpack_reader(file, meta.len())
}

fn read_ybpack_reader<R: Read + Seek>(
    reader: R,
    archive_len: u64,
) -> Result<ValidatedPackPayload, PackError> {
    if archive_len > MAX_ARCHIVE_BYTES {
        return Err(PackError::single(
            "ERR_ARCHIVE_TOO_LARGE",
            "archive",
            format!("Archive exceeds {MAX_ARCHIVE_BYTES} bytes limit"),
        ));
    }
    let mut archive = ZipArchive::new(reader).map_err(|err| {
        PackError::single(
            "ERR_ARCHIVE_INVALID",
            "archive",
            format!("Invalid ZIP archive: {err}"),
        )
    })?;
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(PackError::single(
            "ERR_LIMIT_EXCEEDED",
            "archive",
            format!("Archive contains too many entries (max {MAX_ARCHIVE_ENTRIES})"),
        ));
    }

    let mut seen_normalized = HashSet::new();
    let mut total_extracted: u64 = 0;
    let mut manifest_bytes: Option<Vec<u8>> = None;
    let mut model_bytes: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut license_text: Option<String> = None;

    for idx in 0..archive.len() {
        let entry = archive.by_index(idx).map_err(|err| {
            PackError::single(
                "ERR_ARCHIVE_INVALID",
                "archive",
                format!("Failed to inspect archive entry #{idx}: {err}"),
            )
        })?;

        let raw_name = entry
            .name()
            .map_err(|err| {
                PackError::single(
                    "ERR_ARCHIVE_INVALID",
                    "archive",
                    format!("Invalid entry name in archive: {err}"),
                )
            })?
            .to_string();
        if entry.is_symlink() {
            return Err(PackError::single(
                "ERR_ARCHIVE_SYMLINK",
                &raw_name,
                format!("Symbolic links are forbidden in pack: \"{raw_name}\""),
            ));
        }
        if let Some(mode) = entry.unix_mode() {
            if (mode & 0o170000) == 0o120000 {
                return Err(PackError::single(
                    "ERR_ARCHIVE_SYMLINK",
                    &raw_name,
                    format!("Symbolic links are forbidden in pack: \"{raw_name}\""),
                ));
            }
        }

        let (normalized, is_dir) = normalize_and_check_entry_name(&raw_name)?;
        let dedup_key = normalized.to_ascii_lowercase();
        if !seen_normalized.insert(dedup_key) {
            return Err(PackError::single(
                "ERR_ARCHIVE_DUPLICATE_ENTRY",
                &normalized,
                format!("Duplicate archive entry (case-insensitive): \"{normalized}\""),
            ));
        }

        if is_dir || entry.is_dir() {
            if !is_whitelisted_dir(&normalized) {
                return Err(PackError::single(
                    "ERR_ARCHIVE_FORBIDDEN_ENTRY",
                    &normalized,
                    format!("Unexpected directory in archive: \"{normalized}\""),
                ));
            }
            continue;
        }

        if !is_whitelisted_file(&normalized) {
            return Err(PackError::single(
                "ERR_ARCHIVE_FORBIDDEN_ENTRY",
                &normalized,
                format!("Unexpected file in archive: \"{normalized}\""),
            ));
        }

        let remaining = MAX_EXTRACTED_BYTES.saturating_sub(total_extracted);
        let entry_limit = match normalized.as_str() {
            "manifest.json" => remaining.min(MAX_MANIFEST_BYTES),
            "LICENSE.txt" => remaining.min(MAX_LICENSE_BYTES),
            _ => remaining,
        };
        let bytes = read_bounded(entry, entry_limit, &normalized)?;
        total_extracted = total_extracted.saturating_add(bytes.len() as u64);
        if total_extracted > MAX_EXTRACTED_BYTES {
            return Err(PackError::single(
                "ERR_LIMIT_EXCEEDED",
                "archive",
                format!("Total extracted size exceeds {MAX_EXTRACTED_BYTES} bytes"),
            ));
        }

        match normalized.as_str() {
            "manifest.json" => manifest_bytes = Some(bytes),
            "LICENSE.txt" => {
                let text = String::from_utf8(bytes).map_err(|_| {
                    PackError::single(
                        "ERR_INVALID_TYPE",
                        "LICENSE.txt",
                        "LICENSE.txt must be valid UTF-8 plain text",
                    )
                })?;
                license_text = Some(text);
            }
            model_path => {
                model_bytes.insert(model_path.to_string(), bytes);
            }
        }
    }

    let Some(m_bytes) = manifest_bytes else {
        return Err(PackError::single(
            "ERR_ARCHIVE_INVALID",
            "manifest.json",
            "Archive is missing required manifest.json",
        ));
    };

    let manifest: Value = serde_json::from_slice(&m_bytes).map_err(|err| {
        PackError::single(
            "ERR_INVALID_TYPE",
            "manifest.json",
            format!("Invalid manifest JSON: {err}"),
        )
    })?;

    let mut models = BTreeMap::new();
    let members = manifest.get("members").and_then(Value::as_array);
    for (rel, bytes) in model_bytes {
        if !members.is_some_and(|items| items.iter().any(|member| {
            member.get("model").and_then(Value::as_str) == Some(rel.as_str())
        })) {
            return Err(PackError::single(
                "ERR_ARCHIVE_FORBIDDEN_ENTRY",
                &rel,
                "Model is not declared by a member",
            ));
        }
        let model: Value = serde_json::from_slice(&bytes).map_err(|err| {
            PackError::single(
                "ERR_INVALID_TYPE",
                &rel,
                format!("Invalid model JSON in {rel}: {err}"),
            )
        })?;
        models.insert(rel, model);
    }

    validate_vector_pack(manifest, models, license_text)
}

#[cfg(test)]
pub(crate) fn build_test_zip(entries: &[(&str, &[u8], Option<u32>)]) -> Vec<u8> {
    use std::io::Write;
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

    let mut cursor = io::Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut cursor);
        for (name, data, mode) in entries {
            let mut opts =
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            if let Some(m) = mode {
                opts = opts.unix_permissions(*m);
            }
            writer.start_file(*name, opts).unwrap();
            writer.write_all(data).unwrap();
        }
        writer.finish().unwrap();
    }
    cursor.into_inner()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn load_fixture_bytes(pack: &str) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("tests")
            .join("fixtures")
            .join("character-packs")
            .join(pack);
        (
            std::fs::read(dir.join("manifest.json")).unwrap(),
            std::fs::read(dir.join("characters/a.json")).unwrap(),
            std::fs::read(dir.join("characters/b.json")).unwrap(),
        )
    }

    #[test]
    fn reads_valid_ybpack_archive_with_optional_license() {
        let (m, a, b) = load_fixture_bytes("sprouts-full");
        let zip_bytes = build_test_zip(&[
            ("manifest.json", &m, None),
            ("characters/a.json", &a, None),
            ("characters/b.json", &b, None),
            ("LICENSE.txt", b"MIT License", None),
        ]);
        let len = zip_bytes.len() as u64;
        let payload = read_ybpack_reader(io::Cursor::new(zip_bytes), len).unwrap();
        assert_eq!(payload.summary.id, "example.sprouts");
        assert_eq!(payload.license.as_deref(), Some("MIT License"));
    }

    #[test]
    fn rejects_path_traversal_absolute_extra_nested_symlink_and_duplicates() {
        let (m, a, b) = load_fixture_bytes("zero-registration-omitted");

        // Path traversal
        let z = build_test_zip(&[("../evil.json", b"{}", None)]);
        let err = read_ybpack_reader(io::Cursor::new(&z), z.len() as u64).unwrap_err();
        assert_eq!(err.code, "ERR_ARCHIVE_FORBIDDEN_ENTRY");

        // Absolute path
        let z = build_test_zip(&[("/etc/passwd", b"x", None)]);
        let err = read_ybpack_reader(io::Cursor::new(&z), z.len() as u64).unwrap_err();
        assert_eq!(err.code, "ERR_ARCHIVE_FORBIDDEN_ENTRY");

        // Unexpected script file
        let z = build_test_zip(&[
            ("manifest.json", &m, None),
            ("characters/a.json", &a, None),
            ("characters/b.json", &b, None),
            ("evil.js", b"alert(1)", None),
        ]);
        let err = read_ybpack_reader(io::Cursor::new(&z), z.len() as u64).unwrap_err();
        assert_eq!(err.code, "ERR_ARCHIVE_FORBIDDEN_ENTRY");

        let z = build_test_zip(&[
            ("manifest.json", &m, None),
            ("characters/a.json", &a, None),
            ("characters/b.json", &b, None),
            ("characters/extra.json", &b, None),
        ]);
        let err = read_ybpack_reader(io::Cursor::new(&z), z.len() as u64).unwrap_err();
        assert_eq!(err.code, "ERR_ARCHIVE_FORBIDDEN_ENTRY");
        assert_eq!(err.field, "characters/extra.json");

        // Nested zip
        let z = build_test_zip(&[("nested.ybpack", b"PK\x03\x04", None)]);
        let err = read_ybpack_reader(io::Cursor::new(&z), z.len() as u64).unwrap_err();
        assert_eq!(err.code, "ERR_ARCHIVE_FORBIDDEN_ENTRY");

        // Symlink created via ZipWriter::add_symlink
        {
            use zip::{write::SimpleFileOptions, ZipWriter};
            let mut cursor = io::Cursor::new(Vec::new());
            {
                let mut writer = ZipWriter::new(&mut cursor);
                writer
                    .add_symlink("manifest.json", "/etc/passwd", SimpleFileOptions::default())
                    .unwrap();
                writer.finish().unwrap();
            }
            let z = cursor.into_inner();
            let err = read_ybpack_reader(io::Cursor::new(&z), z.len() as u64).unwrap_err();
            assert_eq!(err.code, "ERR_ARCHIVE_SYMLINK");
        }

        // Case-insensitive duplicate normalized entry
        let z = build_test_zip(&[
            ("manifest.json", &m, None),
            ("MANIFEST.JSON", &m, None),
        ]);
        let err = read_ybpack_reader(io::Cursor::new(&z), z.len() as u64).unwrap_err();
        assert_eq!(err.code, "ERR_ARCHIVE_DUPLICATE_ENTRY");

        // Corrupted archive bytes
        let err = read_ybpack_reader(io::Cursor::new(b"not a zip at all"), 16).unwrap_err();
        assert_eq!(err.code, "ERR_ARCHIVE_INVALID");
    }

    #[test]
    fn enforces_manifest_and_extracted_size_budgets() {
        // Manifest > 64 KiB (even though compressed size is tiny!)
        let huge_manifest = vec![b' '; (MAX_MANIFEST_BYTES as usize) + 128];
        let z = build_test_zip(&[("manifest.json", &huge_manifest, None)]);
        assert!((z.len() as u64) < MAX_ARCHIVE_BYTES);
        let err = read_ybpack_reader(io::Cursor::new(&z), z.len() as u64).unwrap_err();
        assert_eq!(err.code, "ERR_LIMIT_EXCEEDED");
        assert_eq!(err.field, "manifest.json");

        // Archive length > 4 MiB rejected before opening
        let err = read_ybpack_reader(io::Cursor::new(Vec::<u8>::new()), MAX_ARCHIVE_BYTES + 1)
            .unwrap_err();
        assert_eq!(err.code, "ERR_ARCHIVE_TOO_LARGE");
    }
}
