use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    archive::read_ybpack_file,
    validator::{is_builtin_pack_id, is_valid_model_path, is_valid_pack_id, validate_vector_pack},
    CharacterSelection, PackError, PackSummary, ValidatedPackPayload,
};

const INDEX_FILE: &str = "index.json";
const PACKS_SUBDIR: &str = "packs";
const TMP_PREFIX: &str = ".tmp-";

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstalledEntry {
    dir_name: String,
    summary: PackSummary,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct PackIndex {
    version: u32,
    packs: BTreeMap<String, InstalledEntry>,
}

fn allocate_dir_name(pack_id: &str) -> String {
    // A dot after the prefix separates new names from every legacy allocation.
    format!("pack_.{pack_id}")
}

fn owns_dir(pack_id: &str, name: &str) -> bool {
    // Existing indexes refer to directories with dots replaced by underscores.
    is_valid_pack_id(pack_id)
        && (name == allocate_dir_name(pack_id) || name == format!("pack_{}", pack_id.replace('.', "_")))
}

fn next_temp_suffix() -> String {
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{TMP_PREFIX}{}-{seq}", std::process::id())
}

fn write_file_atomic(target: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let temp = target.with_file_name(format!("{}{}", next_temp_suffix(), file_name));
    fs::write(&temp, bytes)?;
    if let Err(err) = fs::rename(&temp, target) {
        // On Windows, fs::rename fails if target exists; remove & retry atomically within same dir.
        #[cfg(windows)]
        {
            if target.exists() {
                let _ = fs::remove_file(target);
                if fs::rename(&temp, target).is_ok() {
                    return Ok(());
                }
            }
        }
        let _ = fs::remove_file(&temp);
        return Err(err);
    }
    Ok(())
}

pub struct CharacterPackStore {
    root: PathBuf,
}

impl CharacterPackStore {
    pub fn new(root: PathBuf) -> Self {
        let store = Self { root };
        store.cleanup_stale_temps();
        store
    }

    fn index_path(&self) -> PathBuf {
        self.root.join(INDEX_FILE)
    }

    fn packs_dir(&self) -> PathBuf {
        self.root.join(PACKS_SUBDIR)
    }

    pub fn cleanup_stale_temps(&self) {
        for dir in [self.root.as_path(), self.packs_dir().as_path()] {
            let Ok(entries) = fs::read_dir(dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let name = entry.file_name();
                let Some(name_str) = name.to_str() else {
                    continue;
                };
                if !name_str.starts_with(TMP_PREFIX) {
                    continue;
                }
                let path = entry.path();
                if path.is_dir() {
                    let _ = fs::remove_dir_all(&path);
                } else {
                    let _ = fs::remove_file(&path);
                }
            }
        }
    }

    fn read_index(&self) -> Result<PackIndex, PackError> {
        let path = self.index_path();
        match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|err| {
                PackError::single(
                    "ERR_STORE_CORRUPT",
                    "index.json",
                    format!("Installed pack index is corrupted: {err}"),
                )
            }),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(PackIndex {
                version: 1,
                packs: BTreeMap::new(),
            }),
            Err(err) => Err(PackError::single(
                "ERR_STORE_IO",
                "index.json",
                format!("Failed to read pack index: {err}"),
            )),
        }
    }

    fn write_index(&self, index: &PackIndex) -> Result<(), PackError> {
        let bytes = serde_json::to_vec_pretty(index).map_err(|err| {
            PackError::single(
                "ERR_STORE_IO",
                "index.json",
                format!("Failed to serialize pack index: {err}"),
            )
        })?;
        write_file_atomic(&self.index_path(), &bytes).map_err(|err| {
            PackError::single(
                "ERR_STORE_IO",
                "index.json",
                format!("Failed to write pack index: {err}"),
            )
        })
    }

    /// Returns lightweight summaries from index.json only (never loads full model JSONs).
    pub fn list_summaries(&self) -> Result<Vec<PackSummary>, PackError> {
        let index = self.read_index()?;
        Ok(index.packs.into_values().map(|e| e.summary).collect())
    }

    /// Validates, stages into a same-directory temp folder, renames into place, and registers in index.json.
    /// Never modifies or removes `source_path`.
    pub fn install_from_archive(&self, source_path: &Path) -> Result<PackSummary, PackError> {
        let payload = read_ybpack_file(source_path)?;
        self.install_validated(payload)
    }

    pub fn install_validated(&self, payload: ValidatedPackPayload) -> Result<PackSummary, PackError> {
        let pack_id = payload.summary.id.clone();
        if is_builtin_pack_id(&pack_id) {
            return Err(PackError::single(
                "ERR_RESERVED_PACK_ID",
                "manifest.id",
                "Cannot install pack using reserved builtin. namespace",
            ));
        }

        let mut index = self.read_index()?;
        if index.packs.contains_key(&pack_id) {
            return Err(PackError::single(
                "ERR_DUPLICATE_PACK_ID",
                "manifest.id",
                format!("角色包 \"{pack_id}\" 已安装，请先切出并卸载旧版本后再重新导入"),
            ));
        }

        let dir_name = allocate_dir_name(&pack_id);
        let packs_dir = self.packs_dir();
        fs::create_dir_all(&packs_dir).map_err(|err| {
            PackError::single(
                "ERR_STORE_IO",
                "packs",
                format!("Failed to create pack storage directory: {err}"),
            )
        })?;

        let final_dir = packs_dir.join(&dir_name);
        if final_dir.exists() || index.packs.values().any(|entry| entry.dir_name == dir_name) {
            return Err(PackError::single(
                "ERR_STORE_CONFLICT",
                "packs",
                "Pack directory already exists or is referenced by another pack",
            ));
        }

        let staging_dir = packs_dir.join(format!("{}{}", next_temp_suffix(), &dir_name));
        let write_result = (|| -> Result<(), PackError> {
            fs::create_dir_all(staging_dir.join("characters")).map_err(|err| {
                PackError::single("ERR_STORE_IO", "staging", format!("Stage mkdir failed: {err}"))
            })?;

            let manifest_bytes = serde_json::to_vec(&payload.manifest).map_err(|err| {
                PackError::single("ERR_STORE_IO", "manifest.json", err.to_string())
            })?;
            fs::write(staging_dir.join("manifest.json"), manifest_bytes).map_err(|err| {
                PackError::single("ERR_STORE_IO", "manifest.json", err.to_string())
            })?;

            for (rel_path, model_val) in &payload.models {
                let model_bytes = serde_json::to_vec(model_val)
                    .map_err(|err| PackError::single("ERR_STORE_IO", rel_path, err.to_string()))?;
                fs::write(staging_dir.join(rel_path), model_bytes)
                    .map_err(|err| PackError::single("ERR_STORE_IO", rel_path, err.to_string()))?;
            }

            if let Some(license) = &payload.license {
                fs::write(staging_dir.join("LICENSE.txt"), license.as_bytes()).map_err(|err| {
                    PackError::single("ERR_STORE_IO", "LICENSE.txt", err.to_string())
                })?;
            }

            fs::rename(&staging_dir, &final_dir).map_err(|err| {
                PackError::single(
                    "ERR_STORE_IO",
                    "packs",
                    format!("Failed to finalize installed pack directory: {err}"),
                )
            })?;

            index.version = 1;
            index.packs.insert(
                pack_id.clone(),
                InstalledEntry {
                    dir_name: dir_name.clone(),
                    summary: payload.summary.clone(),
                },
            );
            if let Err(err) = self.write_index(&index) {
                let _ = fs::remove_dir_all(&final_dir);
                return Err(err);
            }
            Ok(())
        })();

        if let Err(err) = write_result {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err);
        }

        Ok(payload.summary)
    }

    /// Loads and re-validates an installed pack strictly by pack_id from app-managed storage.
    pub fn load_pack_data(&self, pack_id: &str) -> Result<ValidatedPackPayload, PackError> {
        if !is_valid_pack_id(pack_id) {
            return Err(PackError::single(
                "ERR_INVALID_PACK_ID",
                "packId",
                format!("Invalid pack id \"{pack_id}\""),
            ));
        }
        let index = self.read_index()?;
        let Some(entry) = index.packs.get(pack_id) else {
            return Err(PackError::single(
                "ERR_PACK_NOT_FOUND",
                "packId",
                format!("Character pack \"{pack_id}\" is not installed"),
            ));
        };
        if !owns_dir(pack_id, &entry.dir_name) {
            return Err(PackError::single(
                "ERR_STORE_CORRUPT",
                "index.json",
                "Installed pack directory entry is invalid",
            ));
        }

        let pack_dir = self.packs_dir().join(&entry.dir_name);
        let manifest_bytes = fs::read(pack_dir.join("manifest.json")).map_err(|err| {
            PackError::single(
                "ERR_PACK_CORRUPT",
                "manifest.json",
                format!("Installed pack manifest missing or unreadable: {err}"),
            )
        })?;
        let manifest: Value = serde_json::from_slice(&manifest_bytes).map_err(|err| {
            PackError::single(
                "ERR_PACK_CORRUPT",
                "manifest.json",
                format!("Installed pack manifest JSON corrupted: {err}"),
            )
        })?;

        let mut models = BTreeMap::new();
        if let Some(members) = manifest.get("members").and_then(Value::as_array) {
            for member in members {
                if let Some(rel) = member.get("model").and_then(Value::as_str) {
                    if is_valid_model_path(rel) {
                        let bytes = fs::read(pack_dir.join(rel)).map_err(|err| {
                            PackError::single(
                                "ERR_PACK_CORRUPT",
                                rel,
                                format!("Installed pack model {rel} missing or unreadable: {err}"),
                            )
                        })?;
                        let model: Value = serde_json::from_slice(&bytes).map_err(|err| {
                            PackError::single(
                                "ERR_PACK_CORRUPT",
                                rel,
                                format!("Installed pack model {rel} JSON corrupted: {err}"),
                            )
                        })?;
                        models.insert(rel.to_string(), model);
                    }
                }
            }
        }
        let license = fs::read_to_string(pack_dir.join("LICENSE.txt")).ok();

        let payload = validate_vector_pack(manifest, models, license)?;
        if payload.summary.id != pack_id {
            return Err(PackError::single(
                "ERR_PACK_CORRUPT",
                "manifest.id",
                "Installed pack manifest ID does not match index record",
            ));
        }
        Ok(payload)
    }

    /// Removes an installed pack copy after confirming it is not builtin and not currently active.
    pub fn uninstall_pack(
        &self,
        pack_id: &str,
        active_selection: &CharacterSelection,
    ) -> Result<(), PackError> {
        if !is_valid_pack_id(pack_id) {
            return Err(PackError::single(
                "ERR_INVALID_PACK_ID",
                "packId",
                format!("Invalid pack id \"{pack_id}\""),
            ));
        }
        if is_builtin_pack_id(pack_id) {
            return Err(PackError::single(
                "ERR_CANNOT_UNINSTALL_BUILTIN",
                "packId",
                "内置角色包不支持卸载",
            ));
        }
        if active_selection.pack_id == pack_id {
            return Err(PackError::single(
                "ERR_PACK_IN_USE",
                "packId",
                "请先切换到其他角色包后再卸载当前包",
            ));
        }

        let mut index = self.read_index()?;
        let Some(entry) = index.packs.get(pack_id).cloned() else {
            return Err(PackError::single(
                "ERR_PACK_NOT_FOUND",
                "packId",
                format!("Character pack \"{pack_id}\" is not installed"),
            ));
        };
        if !owns_dir(pack_id, &entry.dir_name) {
            return Err(PackError::single(
                "ERR_STORE_CORRUPT",
                "index.json",
                "Invalid pack directory record",
            ));
        }

        // Remove directory first; if removal fails, index stays intact and recoverable.
        let pack_dir = self.packs_dir().join(&entry.dir_name);
        // A legacy index may contain two IDs pointing at the same directory.
        let shared = index.packs.iter().any(|(id, other)| {
            id != pack_id && other.dir_name == entry.dir_name
        });
        if !shared && pack_dir.exists() {
            fs::remove_dir_all(&pack_dir).map_err(|err| {
                PackError::single(
                    "ERR_STORE_IO",
                    "packs",
                    format!("Failed to remove pack files: {err}"),
                )
            })?;
        }
        index.packs.remove(pack_id);
        self.write_index(&index)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::character_packs::archive::build_test_zip;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "yierbubu-store-{tag}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_fixture_ybpack(fixture_name: &str, dest: &Path) {
        let src_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("tests")
            .join("fixtures")
            .join("character-packs")
            .join(fixture_name);
        let m = fs::read(src_dir.join("manifest.json")).unwrap();
        let a = fs::read(src_dir.join("characters/a.json")).unwrap();
        let b = fs::read(src_dir.join("characters/b.json")).unwrap();
        let bytes = build_test_zip(&[
            ("manifest.json", &m, None),
            ("characters/a.json", &a, None),
            ("characters/b.json", &b, None),
        ]);
        fs::write(dest, bytes).unwrap();
    }

    #[test]
    fn distinct_ids_and_named_models_survive_install_restart_and_uninstall() {
        let root = make_temp_dir("distinct");
        let store = CharacterPackStore::new(root.join("store"));
        let path = root.join("first.ybpack");
        write_fixture_ybpack("sprouts-full", &path);
        store.install_from_archive(&path).unwrap();

        // Simulate a pre-upgrade installation where dots were escaped as underscores.
        let mut index = store.read_index().unwrap();
        let first = index.packs.get_mut("example.sprouts").unwrap();
        let legacy = "pack_example_sprouts";
        fs::rename(store.packs_dir().join(&first.dir_name), store.packs_dir().join(legacy)).unwrap();
        first.dir_name = legacy.into();
        store.write_index(&index).unwrap();

        // Removing a stale alias in an already-collided index must preserve the owner.
        let mut alias = index.packs["example.sprouts"].clone();
        alias.summary.id = "example_sprouts".into();
        index.packs.insert(alias.summary.id.clone(), alias);
        store.write_index(&index).unwrap();
        store.uninstall_pack("example_sprouts", &CharacterSelection::builtin_yier()).unwrap();

        let original = store.load_pack_data("example.sprouts").unwrap();
        let mut manifest = original.manifest;
        manifest["id"] = "example_sprouts".into();
        manifest["members"][0]["model"] = "characters/leaf.json".into();
        let archive = build_test_zip(&[
            ("manifest.json", &serde_json::to_vec(&manifest).unwrap(), None),
            ("characters/leaf.json", &serde_json::to_vec(&original.models["characters/a.json"]).unwrap(), None),
            ("characters/b.json", &serde_json::to_vec(&original.models["characters/b.json"]).unwrap(), None),
        ]);
        let second = root.join("second.ybpack");
        fs::write(&second, archive).unwrap();
        store.install_from_archive(&second).unwrap();
        let store = CharacterPackStore::new(root.join("store"));
        assert_ne!(allocate_dir_name("example.sprouts"), allocate_dir_name("example_sprouts"));
        assert!(store.load_pack_data("example.sprouts").is_ok());
        store.uninstall_pack("example.sprouts", &CharacterSelection::builtin_yier()).unwrap();
        let loaded = store.load_pack_data("example_sprouts").unwrap();
        assert!(loaded.models.contains_key("characters/leaf.json"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn installs_lists_loads_rejects_duplicate_and_uninstalls_safely() {
        let root = make_temp_dir("full");
        let store_dir = root.join("character-packs");
        let user_file = root.join("user-sprouts.ybpack");
        write_fixture_ybpack("sprouts-full", &user_file);
        let original_bytes = fs::read(&user_file).unwrap();

        // Seed stale temp artifacts and confirm store startup cleans them up
        fs::create_dir_all(store_dir.join(PACKS_SUBDIR).join(".tmp-stale-dir")).unwrap();
        fs::write(store_dir.join(".tmp-stale-index"), b"junk").unwrap();

        let store = CharacterPackStore::new(store_dir.clone());
        assert!(!store_dir.join(PACKS_SUBDIR).join(".tmp-stale-dir").exists());
        assert!(!store_dir.join(".tmp-stale-index").exists());

        // Install valid pack
        let summary = store.install_from_archive(&user_file).unwrap();
        assert_eq!(summary.id, "example.sprouts");
        assert_eq!(store.list_summaries().unwrap().len(), 1);

        // Duplicate ID rejected without overwriting
        let dup_err = store.install_from_archive(&user_file).unwrap_err();
        assert_eq!(dup_err.code, "ERR_DUPLICATE_PACK_ID");

        // Load by ID returns full validated models
        let loaded = store.load_pack_data("example.sprouts").unwrap();
        assert_eq!(loaded.models.len(), 2);

        // Cannot uninstall builtin or currently active pack
        let builtin_err = store
            .uninstall_pack("builtin.yierbubu", &CharacterSelection::builtin_yier())
            .unwrap_err();
        assert_eq!(builtin_err.code, "ERR_CANNOT_UNINSTALL_BUILTIN");

        let active_sel = CharacterSelection {
            pack_id: "example.sprouts".into(),
            member_id: "leaf".into(),
        };
        let active_err = store.uninstall_pack("example.sprouts", &active_sel).unwrap_err();
        assert_eq!(active_err.code, "ERR_PACK_IN_USE");

        // Switch away to builtin -> uninstall succeeds
        store
            .uninstall_pack("example.sprouts", &CharacterSelection::builtin_yier())
            .unwrap();
        assert!(store.list_summaries().unwrap().is_empty());
        assert_eq!(
            store.load_pack_data("example.sprouts").unwrap_err().code,
            "ERR_PACK_NOT_FOUND"
        );

        // Original user file was NEVER modified or deleted
        assert_eq!(fs::read(&user_file).unwrap(), original_bytes);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn invalid_archive_never_enters_index_and_tampered_install_is_caught_on_load() {
        let root = make_temp_dir("corrupt");
        let store = CharacterPackStore::new(root.join("character-packs"));

        let bad_file = root.join("corrupt.ybpack");
        fs::write(&bad_file, b"definitely-not-a-zip").unwrap();
        assert!(store.install_from_archive(&bad_file).is_err());
        assert!(store.list_summaries().unwrap().is_empty());

        let ok_file = root.join("ok.ybpack");
        write_fixture_ybpack("zero-registration-omitted", &ok_file);
        store.install_from_archive(&ok_file).unwrap();

        // Simulate disk corruption of installed manifest
        let installed_manifest = root
            .join("character-packs")
            .join(PACKS_SUBDIR)
            .join(allocate_dir_name("example.zero.omitted"))
            .join("manifest.json");
        fs::write(&installed_manifest, b"{broken json").unwrap();
        let err = store.load_pack_data("example.zero.omitted").unwrap_err();
        assert_eq!(err.code, "ERR_PACK_CORRUPT");

        let _ = fs::remove_dir_all(&root);
    }

    fn build_limit_legal_model_json(member_seed: f64, device_theme: &str) -> Vec<u8> {
        // 128 layers * 155 commands = 19,840 path commands (+ 8 paw commands = 19,848 <= 20,000 budget).
        let mut layers = Vec::with_capacity(128);
        for i in 0..128usize {
            let mut commands = Vec::with_capacity(155);
            let bx = 40.0 + ((i % 16) as f64) * 9.0 + member_seed;
            let by = 24.0 + ((i / 16) as f64) * 18.0;
            commands.push(serde_json::json!(["M", bx, by]));
            for step in 1..154usize {
                let dx = (step % 7) as f64;
                let dy = ((step / 7) % 5) as f64;
                commands.push(serde_json::json!(["L", bx + dx, by + dy]));
            }
            commands.push(serde_json::json!(["Z"]));
            let z = if i % 2 == 0 { "behindDesk" } else { "front" };
            layers.push(serde_json::json!({
                "id": format!("layer_{i:03}"),
                "z": z,
                "pivot": [bx, by],
                "shapes": [{
                    "fill": if i % 2 == 0 { "primary" } else { "accent" },
                    "stroke": "outline",
                    "strokeWidth": 1.2,
                    "commands": commands
                }]
            }));
        }
        serde_json::to_vec(&serde_json::json!({
            "viewBox": [0, 0, 240, 200],
            "seat": { "x": 120, "y": 150 },
            "scale": 2,
            "deviceTheme": device_theme,
            "palette": {
                "primary": "#a8d8a0",
                "accent": "#6aa86f",
                "outline": "#2e4030",
                "shine": "#ffffff"
            },
            "layers": layers,
            "anchors": {
                "leftShoulder": { "x": 86, "y": 152 },
                "rightShoulder": { "x": 154, "y": 152 },
                "leftEye": { "x": 98, "y": 100 },
                "rightEye": { "x": 142, "y": 100 },
                "leftPalmOrigin": { "x": 0, "y": 0 },
                "rightPalmOrigin": { "x": 0, "y": 0 }
            },
            "arms": {
                "width": 16,
                "maxReach": 165,
                "fill": "primary",
                "stroke": "outline",
                "strokeWidth": 3.2,
                "pawRadius": 11,
                "leftPawShapes": [{
                    "fill": "primary",
                    "stroke": "outline",
                    "strokeWidth": 3.0,
                    "commands": [
                        ["M", -11, 0],
                        ["C", -11, -10, 11, -10, 11, 0],
                        ["C", 11, 10, -11, 10, -11, 0],
                        ["Z"]
                    ]
                }],
                "rightPawShapes": [{
                    "fill": "primary",
                    "stroke": "outline",
                    "strokeWidth": 3.0,
                    "commands": [
                        ["M", -11, 0],
                        ["C", -11, -10, 11, -10, 11, 0],
                        ["C", 11, 10, -11, 10, -11, 0],
                        ["Z"]
                    ]
                }]
            },
            "eyes": {
                "radiusX": 6.5,
                "radiusY": 7.5,
                "color": "outline",
                "highlightColor": "shine",
                "gazeRange": 3.5,
                "blinkIntervalMs": 3600,
                "blinkDurationMs": 140
            }
        }))
        .unwrap()
    }

    #[test]
    fn recovers_from_interrupted_install_and_handles_limit_sized_legal_pack() {
        let root = make_temp_dir("f2-limit");
        let store_dir = root.join("character-packs");

        // Install an existing healthy pack first.
        let store1 = CharacterPackStore::new(store_dir.clone());
        let existing_zip = root.join("existing.ybpack");
        write_fixture_ybpack("sprouts-full", &existing_zip);
        store1.install_from_archive(&existing_zip).unwrap();

        // Simulate an interrupted mid-install crash leaving partial temp dirs & files behind.
        let stale_pack_tmp = store_dir.join(PACKS_SUBDIR).join(".tmp-aborted-install");
        fs::create_dir_all(stale_pack_tmp.join("characters")).unwrap();
        fs::write(stale_pack_tmp.join("manifest.json"), b"{partial").unwrap();
        fs::write(store_dir.join(".tmp-index-aborted.json"), b"{partial-index").unwrap();

        // Restart store -> cleans all temp remnants while keeping existing healthy pack intact.
        let store2 = CharacterPackStore::new(store_dir.clone());
        assert!(!stale_pack_tmp.exists());
        assert!(!store_dir.join(".tmp-index-aborted.json").exists());
        assert_eq!(store2.list_summaries().unwrap().len(), 1);
        assert!(store2.load_pack_data("example.sprouts").is_ok());

        // Build & install a limit-sized legal .ybpack (128 layers, 19,848 path commands per member).
        let manifest = serde_json::to_vec(&serde_json::json!({
            "apiVersion": 1,
            "id": "example.limit",
            "name": "极限合法模型包",
            "version": "1.0.0",
            "author": "StressTester",
            "members": [
                { "id": "alpha", "name": "阿尔法", "model": "characters/a.json" },
                { "id": "beta", "name": "贝塔", "model": "characters/b.json" }
            ]
        }))
        .unwrap();
        let model_a = build_limit_legal_model_json(0.0, "warm");
        let model_b = build_limit_legal_model_json(2.0, "cool");
        let limit_zip_bytes = build_test_zip(&[
            ("manifest.json", &manifest, None),
            ("characters/a.json", &model_a, None),
            ("characters/b.json", &model_b, None),
        ]);
        assert!(limit_zip_bytes.len() < 4 * 1024 * 1024);
        let limit_zip_path = root.join("limit-legal.ybpack");
        fs::write(&limit_zip_path, limit_zip_bytes).unwrap();

        let summary = store2.install_from_archive(&limit_zip_path).unwrap();
        assert_eq!(summary.id, "example.limit");
        let loaded = store2.load_pack_data("example.limit").unwrap();
        assert_eq!(loaded.models["characters/a.json"]["layers"].as_array().unwrap().len(), 128);
        assert_eq!(loaded.models["characters/b.json"]["layers"].as_array().unwrap().len(), 128);

        store2
            .uninstall_pack("example.limit", &CharacterSelection::builtin_yier())
            .unwrap();
        assert_eq!(store2.list_summaries().unwrap().len(), 1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn installs_starter_example_pack_with_license_and_completes_lifecycle() {
        let root = make_temp_dir("f3-starter");
        let starter_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("examples")
            .join("character-packs")
            .join("sprouts-starter");
        let m = fs::read(starter_dir.join("manifest.json")).unwrap();
        let a = fs::read(starter_dir.join("characters/a.json")).unwrap();
        let b = fs::read(starter_dir.join("characters/b.json")).unwrap();
        let lic = fs::read(starter_dir.join("LICENSE.txt")).unwrap();
        let zip_bytes = build_test_zip(&[
            ("manifest.json", &m, None),
            ("characters/a.json", &a, None),
            ("characters/b.json", &b, None),
            ("LICENSE.txt", &lic, None),
        ]);
        let ybpack_path = root.join("sprouts-starter.ybpack");
        fs::write(&ybpack_path, zip_bytes).unwrap();

        let store = CharacterPackStore::new(root.join("character-packs"));
        let summary = store.install_from_archive(&ybpack_path).unwrap();
        assert_eq!(summary.id, "example.sprouts");
        assert_eq!(summary.members.len(), 2);

        let loaded = store.load_pack_data("example.sprouts").unwrap();
        assert_eq!(loaded.models.len(), 2);

        store
            .uninstall_pack("example.sprouts", &CharacterSelection::builtin_yier())
            .unwrap();
        assert!(store.list_summaries().unwrap().is_empty());

        let _ = fs::remove_dir_all(&root);
    }
}
