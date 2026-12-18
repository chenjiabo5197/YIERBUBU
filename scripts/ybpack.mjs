#!/usr/bin/env node
/**
 * YIERBUBU Character Pack (.ybpack) Offline Validator & Packer CLI.
 *
 * Zero extra npm dependencies: uses Node 24 built-in zlib + local esbuild to load the
 * exact TypeScript v1 schema validator (src/characters/vector/schema.ts), plus full
 * ZIP whitelist / size-budget / safety checks matching Rust src-tauri/src/character_packs/archive.rs.
 *
 * Usage:
 *   node scripts/ybpack.mjs validate <source-dir | pack.ybpack>
 *   node scripts/ybpack.mjs pack <source-dir> [-o <output.ybpack>]
 */

import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const MAX_ARCHIVE_BYTES = 4 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;

// Precomputed IEEE 802.3 CRC-32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function isAllowedEntryName(name) {
  if (name === 'manifest.json' || name === 'LICENSE.txt') return true;
  return /^characters\/[a-z0-9_-]+\.json$/.test(name);
}

function validateEntryPath(rawName) {
  if (!rawName || rawName.includes('\0') || rawName.includes('\\')) {
    return { code: 'ERR_ARCHIVE_ENTRY', field: rawName, message: `Illegal archive entry path: ${rawName}` };
  }
  if (rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName)) {
    return { code: 'ERR_ARCHIVE_ENTRY', field: rawName, message: `Absolute path is forbidden: ${rawName}` };
  }
  const segments = rawName.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) {
    return { code: 'ERR_ARCHIVE_ENTRY', field: rawName, message: `Path traversal or empty segment is forbidden: ${rawName}` };
  }
  const lower = rawName.toLowerCase();
  if (lower.endsWith('.zip') || lower.endsWith('.ybpack')) {
    return { code: 'ERR_ARCHIVE_ENTRY', field: rawName, message: `Nested archive is forbidden: ${rawName}` };
  }
  if (!isAllowedEntryName(rawName)) {
    return { code: 'ERR_ARCHIVE_ENTRY', field: rawName, message: `Entry "${rawName}" is outside the v1 whitelist (manifest.json, characters/<id>.json, LICENSE.txt)` };
  }
  return null;
}

/**
 * Minimal strict ZIP reader (supports STORED=0 and DEFLATED=8, rejects symlinks,
 * encryption, extra unexpected paths, duplicates/case collisions, and size limit violations).
 */
function readRestrictedZip(filePath) {
  const stat = fs.statSync(filePath);
  if (stat.size > MAX_ARCHIVE_BYTES) {
    return {
      ok: false,
      errors: [{ code: 'ERR_LIMIT_EXCEEDED', field: 'archive', message: `Archive size ${stat.size} exceeds ${MAX_ARCHIVE_BYTES} bytes` }],
    };
  }
  const buf = fs.readFileSync(filePath);
  if (buf.length < 22) {
    return { ok: false, errors: [{ code: 'ERR_ARCHIVE_CORRUPT', field: 'archive', message: 'File is too small to be a valid ZIP archive' }] };
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minEocd = Math.max(0, buf.length - 65557);
  let eocdOff = -1;
  for (let i = buf.length - 22; i >= minEocd; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff < 0) {
    return { ok: false, errors: [{ code: 'ERR_ARCHIVE_CORRUPT', field: 'archive', message: 'Missing ZIP End of Central Directory record' }] };
  }

  const totalEntries = buf.readUInt16LE(eocdOff + 10);
  const cdSize = buf.readUInt32LE(eocdOff + 12);
  const cdOffset = buf.readUInt32LE(eocdOff + 16);
  if (cdOffset + cdSize > eocdOff) {
    return { ok: false, errors: [{ code: 'ERR_ARCHIVE_CORRUPT', field: 'archive', message: 'Central directory extends past archive bounds' }] };
  }

  const entries = new Map();
  const seenLower = new Set();
  const errors = [];
  let totalExtracted = 0;
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize || buf.readUInt32LE(cursor) !== 0x02014b50) {
      return { ok: false, errors: [{ code: 'ERR_ARCHIVE_CORRUPT', field: 'archive', message: `Corrupt central directory entry #${i}` }] };
    }
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const externalAttr = buf.readUInt32LE(cursor + 38);
    const localHeaderOff = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    // Ignore pure directory entries matching "characters/"
    if (name === 'characters/' && uncompSize === 0) continue;

    // Reject symlinks (Unix mode 0120000 in upper 16 bits of external attributes)
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      errors.push({ code: 'ERR_ARCHIVE_ENTRY', field: name, message: `Symlink entry is forbidden: ${name}` });
      continue;
    }
    if ((flags & 0x1) !== 0) {
      errors.push({ code: 'ERR_ARCHIVE_CORRUPT', field: name, message: `Encrypted ZIP entry is not supported: ${name}` });
      continue;
    }

    const pathErr = validateEntryPath(name);
    if (pathErr) {
      errors.push(pathErr);
      continue;
    }
    const lower = name.toLowerCase();
    if (seenLower.has(lower)) {
      errors.push({ code: 'ERR_ARCHIVE_ENTRY', field: name, message: `Duplicate or case-colliding archive entry: ${name}` });
      continue;
    }
    seenLower.add(lower);

    if (localHeaderOff + 30 > buf.length || buf.readUInt32LE(localHeaderOff) !== 0x04034b50) {
      errors.push({ code: 'ERR_ARCHIVE_CORRUPT', field: name, message: `Invalid local file header for ${name}` });
      continue;
    }
    const lhNameLen = buf.readUInt16LE(localHeaderOff + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOff + 28);
    const dataStart = localHeaderOff + 30 + lhNameLen + lhExtraLen;
    if (dataStart + compSize > buf.length) {
      errors.push({ code: 'ERR_ARCHIVE_CORRUPT', field: name, message: `Compressed data overflows archive bounds for ${name}` });
      continue;
    }

    const compressed = buf.subarray(dataStart, dataStart + compSize);
    let data;
    try {
      if (method === 0) {
        data = Buffer.from(compressed);
      } else if (method === 8) {
        data = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_EXTRACTED_BYTES - totalExtracted + 1 });
      } else {
        errors.push({ code: 'ERR_ARCHIVE_CORRUPT', field: name, message: `Unsupported ZIP compression method ${method} for ${name}` });
        continue;
      }
    } catch (err) {
      const code = err?.code === 'ERR_BUFFER_TOO_LARGE' ? 'ERR_LIMIT_EXCEEDED' : 'ERR_ARCHIVE_CORRUPT';
      errors.push({ code, field: name, message: `Failed to decompress ${name}: ${err.message}` });
      continue;
    }

    if (crc32(data) !== expectedCrc) {
      errors.push({ code: 'ERR_ARCHIVE_CORRUPT', field: name, message: `CRC-32 mismatch for ${name}` });
      continue;
    }
    totalExtracted += data.length;
    if (totalExtracted > MAX_EXTRACTED_BYTES) {
      errors.push({ code: 'ERR_LIMIT_EXCEEDED', field: 'archive', message: `Extracted total bytes exceed ${MAX_EXTRACTED_BYTES}` });
      break;
    }
    if (name === 'manifest.json' && data.length > MAX_MANIFEST_BYTES) {
      errors.push({ code: 'ERR_LIMIT_EXCEEDED', field: 'manifest.json', message: `manifest.json (${data.length} B) exceeds ${MAX_MANIFEST_BYTES} B` });
      continue;
    }
    entries.set(name, data);
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, entries, archiveBytes: buf.length, extractedBytes: totalExtracted };
}

function readSourceDirectory(dirPath) {
  const entries = new Map();
  const seenLower = new Set();
  const errors = [];
  let totalExtracted = 0;

  function walk(absDir, relPrefix) {
    const items = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
      const full = path.join(absDir, item.name);
      if (item.isSymbolicLink()) {
        errors.push({ code: 'ERR_ARCHIVE_ENTRY', field: rel, message: `Symlink is forbidden in pack directory: ${rel}` });
        continue;
      }
      if (item.isDirectory()) {
        if (rel !== 'characters') {
          errors.push({ code: 'ERR_ARCHIVE_ENTRY', field: rel, message: `Unexpected subdirectory "${rel}" (only "characters/" is allowed)` });
          continue;
        }
        walk(full, rel);
        continue;
      }
      if (!item.isFile()) {
        errors.push({ code: 'ERR_ARCHIVE_ENTRY', field: rel, message: `Unsupported file type: ${rel}` });
        continue;
      }
      const pathErr = validateEntryPath(rel);
      if (pathErr) {
        errors.push(pathErr);
        continue;
      }
      const lower = rel.toLowerCase();
      if (seenLower.has(lower)) {
        errors.push({ code: 'ERR_ARCHIVE_ENTRY', field: rel, message: `Case-colliding filename: ${rel}` });
        continue;
      }
      seenLower.add(lower);
      const data = fs.readFileSync(full);
      totalExtracted += data.length;
      if (totalExtracted > MAX_EXTRACTED_BYTES) {
        errors.push({ code: 'ERR_LIMIT_EXCEEDED', field: 'archive', message: `Total files exceed ${MAX_EXTRACTED_BYTES} bytes` });
        return;
      }
      if (rel === 'manifest.json' && data.length > MAX_MANIFEST_BYTES) {
        errors.push({ code: 'ERR_LIMIT_EXCEEDED', field: 'manifest.json', message: `manifest.json (${data.length} B) exceeds ${MAX_MANIFEST_BYTES} B` });
        continue;
      }
      entries.set(rel, data);
    }
  }

  walk(dirPath, '');
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, entries, extractedBytes: totalExtracted };
}

/**
 * Deterministic standard ZIP writer (DEFLATE level 9, UTF-8 flag bit 11).
 */
function buildZipArchive(entries) {
  const names = [...entries.keys()].sort((a, b) => a.localeCompare(b));
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const name of names) {
    const raw = entries.get(name);
    const nameBuf = Buffer.from(name, 'utf8');
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = compressed.length < raw.length;
    const payload = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(raw);

    // Local File Header (30 bytes + name)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed 2.0
    lh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10); // mod time (deterministic 0)
    lh.writeUInt16LE(0x21, 12); // mod date 1980-01-01
    lh.writeUInt32LE(checksum, 14);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, payload);

    // Central Directory Header (46 bytes + name)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE((3 << 8) | 20, 4); // Unix + v2.0
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(checksum, 16);
    ch.writeUInt32LE(payload.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file 0644
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += 30 + nameBuf.length + payload.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

async function loadSchemaValidator() {
  const { outputFiles } = await build({
    entryPoints: [path.join(REPO_ROOT, 'src/characters/vector/schema.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    write: false,
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
}

function countPathCommands(model) {
  let count = 0;
  for (const layer of model.layers ?? []) {
    for (const shape of layer.shapes ?? []) {
      count += shape.commands?.length ?? 0;
    }
  }
  for (const shape of model.arms?.leftPawShapes ?? []) count += shape.commands?.length ?? 0;
  for (const shape of model.arms?.rightPawShapes ?? []) count += shape.commands?.length ?? 0;
  for (const area of model.hitAreas ?? []) count += area.commands?.length ?? 0;
  return count;
}

async function validateEntries(entries) {
  const manifestRaw = entries.get('manifest.json');
  if (!manifestRaw) {
    return { ok: false, errors: [{ code: 'ERR_MISSING_MANIFEST', field: 'manifest.json', message: 'Missing required manifest.json' }] };
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestRaw.toString('utf8'));
  } catch (err) {
    return { ok: false, errors: [{ code: 'ERR_INVALID_JSON', field: 'manifest.json', message: `Invalid JSON in manifest.json: ${err.message}` }] };
  }

  const models = {};
  const declaredModels = new Set();
  if (Array.isArray(manifest?.members)) {
    for (const member of manifest.members) {
      if (typeof member?.model === 'string') declaredModels.add(member.model);
    }
  }

  // Ensure every character JSON file in the pack is declared by a member (no orphaned files)
  for (const name of entries.keys()) {
    if (name.startsWith('characters/') && !declaredModels.has(name)) {
      return {
        ok: false,
        errors: [{ code: 'ERR_ARCHIVE_ENTRY', field: name, message: `Undeclared character model file "${name}" is not referenced by manifest.members` }],
      };
    }
  }

  for (const modelPath of declaredModels) {
    const raw = entries.get(modelPath);
    if (!raw) continue; // validator will report ERR_MISSING_MODEL
    try {
      models[modelPath] = JSON.parse(raw.toString('utf8'));
    } catch (err) {
      return { ok: false, errors: [{ code: 'ERR_INVALID_JSON', field: modelPath, message: `Invalid JSON in ${modelPath}: ${err.message}` }] };
    }
  }

  const { validateVectorPack } = await loadSchemaValidator();
  const res = validateVectorPack(manifest, models);
  if (!res.ok) return { ok: false, errors: res.issues ?? [] };
  const memberStats = manifest.members.map((m) => {
    const model = models[m.model];
    return {
      id: m.id,
      name: m.name,
      model: m.model,
      layers: model.layers.length,
      commands: countPathCommands(model),
      actions: m.actions?.length ?? 0,
    };
  });
  return { ok: true, manifest, models, memberStats };
}

function printErrors(errors) {
  for (const err of errors) {
    console.error(`  - [${err.code}] ${err.field}: ${err.message}`);
  }
}

function printUsage() {
  console.log(`Usage:
  node scripts/ybpack.mjs validate <pack-dir | file.ybpack>
  node scripts/ybpack.mjs pack <pack-dir> [-o <output.ybpack>]`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
    process.exit(0);
  }

  if (cmd === 'validate') {
    const target = rest[0];
    if (!target) {
      printUsage();
      process.exit(2);
    }
    const resolved = path.resolve(target);
    if (!fs.existsSync(resolved)) {
      console.error(`ERROR: Path does not exist: ${resolved}`);
      process.exit(1);
    }
    const stat = fs.statSync(resolved);
    const loaded = stat.isDirectory() ? readSourceDirectory(resolved) : readRestrictedZip(resolved);
    if (!loaded.ok) {
      console.error(`FAIL validation (${target}):`);
      printErrors(loaded.errors);
      process.exit(1);
    }
    const checked = await validateEntries(loaded.entries);
    if (!checked.ok) {
      console.error(`FAIL validation (${target}):`);
      printErrors(checked.errors);
      process.exit(1);
    }
    const m = checked.manifest;
    const sizeInfo = loaded.archiveBytes != null
      ? `archive=${loaded.archiveBytes}B, extracted=${loaded.extractedBytes}B`
      : `files=${loaded.entries.size}, raw=${loaded.extractedBytes}B`;
    console.log(`PASS ybpack validate: ${m.id} v${m.version} "${m.name}" by ${m.author} (${sizeInfo})`);
    for (const s of checked.memberStats) {
      console.log(`  member ${s.id} ("${s.name}"): ${s.layers}/128 layers, ${s.commands}/20000 cmds, ${s.actions} actions`);
    }
    process.exit(0);
  }

  if (cmd === 'pack') {
    const srcArg = rest[0];
    if (!srcArg) {
      printUsage();
      process.exit(2);
    }
    let outArg = null;
    for (let i = 1; i < rest.length; i += 1) {
      if ((rest[i] === '-o' || rest[i] === '--out') && rest[i + 1]) {
        outArg = rest[++i];
      }
    }
    const srcDir = path.resolve(srcArg);
    if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
      console.error(`ERROR: Source must be an existing directory: ${srcDir}`);
      process.exit(1);
    }
    const loaded = readSourceDirectory(srcDir);
    if (!loaded.ok) {
      console.error(`FAIL pack (${srcArg}):`);
      printErrors(loaded.errors);
      process.exit(1);
    }
    const checked = await validateEntries(loaded.entries);
    if (!checked.ok) {
      console.error(`FAIL pack (${srcArg}):`);
      printErrors(checked.errors);
      process.exit(1);
    }

    const zipBuf = buildZipArchive(loaded.entries);
    if (zipBuf.length > MAX_ARCHIVE_BYTES) {
      console.error(`FAIL pack: Output archive (${zipBuf.length} B) exceeds ${MAX_ARCHIVE_BYTES} B limit`);
      process.exit(1);
    }
    const defaultName = `${checked.manifest.id}-${checked.manifest.version}.ybpack`;
    const outPath = path.resolve(outArg ?? defaultName);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, zipBuf);

    // Self-verify the generated archive through the restricted ZIP reader
    const verify = readRestrictedZip(outPath);
    if (!verify.ok) {
      fs.rmSync(outPath, { force: true });
      console.error('FAIL pack: Generated archive failed self-verification:');
      printErrors(verify.errors);
      process.exit(1);
    }
    console.log(`PASS ybpack pack: wrote ${outPath} (${zipBuf.length} B compressed, ${loaded.extractedBytes} B raw, ${loaded.entries.size} entries)`);
    process.exit(0);
  }

  console.error(`Unknown command: ${cmd}`);
  printUsage();
  process.exit(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
