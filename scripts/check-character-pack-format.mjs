// Run with: node scripts/check-character-pack-format.mjs
// Verifies C1: validates all positive & negative fixtures against src/characters/vector/schema.ts
// and confirms production source files never import tests/fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/characters/vector/schema.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const { validateVectorPack } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

const fixtureRoot = path.resolve('tests/fixtures/character-packs');

// 1. Validate all 5 positive packs
const positivePacks = [
  'sprouts-full',
  'sprouts-variant',
  'zero-registration-omitted',
  'zero-registration-empty',
  'partial-members',
];

for (const dirName of positivePacks) {
  const packDir = path.join(fixtureRoot, dirName);
  const manifest = JSON.parse(fs.readFileSync(path.join(packDir, 'manifest.json'), 'utf8'));
  const models = {};
  for (const member of manifest.members) {
    models[member.model] = JSON.parse(fs.readFileSync(path.join(packDir, member.model), 'utf8'));
  }
  const result = validateVectorPack(manifest, models);
  assert.equal(
    result.ok,
    true,
    `Positive pack "${dirName}" failed validation: ${JSON.stringify(result.ok ? null : result.issues)}`,
  );
  // Check two distinct silhouettes in sprouts-full
  if (dirName === 'sprouts-full') {
    const aLayers = result.value.models['characters/a.json'].layers.map((l) => l.id);
    const bLayers = result.value.models['characters/b.json'].layers.map((l) => l.id);
    assert.notDeepEqual(aLayers, bLayers, 'sprouts-full members must have distinct layer silhouettes');
    const invalid = structuredClone(manifest);
    invalid.members[0].actions[0].interruptible = 'false';
    const rejected = validateVectorPack(invalid, models);
    assert(!rejected.ok && rejected.issues.some(issue => issue.code === 'ERR_INVALID_TYPE'
      && issue.field === 'manifest.members[0].actions[0].interruptible'));
  }
}

// 2. Validate all negative cases against expected code and exact field path
const expectedCases = JSON.parse(fs.readFileSync(path.join(fixtureRoot, 'invalid/expected.json'), 'utf8'));
assert(expectedCases.length >= 13, 'Expected at least 13 negative fixture cases');

for (const item of expectedCases) {
  const payload = JSON.parse(fs.readFileSync(path.join(fixtureRoot, item.file), 'utf8'));
  const result = validateVectorPack(payload.manifest, payload.models);
  assert.equal(result.ok, false, `Negative fixture "${item.file}" unexpectedly passed validation`);
  const matched = result.issues.some(
    (issue) => issue.code === item.expectedCode && issue.field === item.expectedField,
  );
  assert.equal(
    matched,
    true,
    `Negative fixture "${item.file}" expected (${item.expectedCode} @ ${item.expectedField}), got: ${JSON.stringify(result.issues)}`,
  );
}

// 3. Ensure production src/ never imports test fixtures
function walkTsFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkTsFiles(full));
    else if (/\.(ts|js|html)$/.test(entry.name)) files.push(full);
  }
  return files;
}
for (const file of walkTsFiles('src')) {
  const content = fs.readFileSync(file, 'utf8');
  assert(!content.includes('tests/fixtures'), `Production file "${file}" must not reference tests/fixtures`);
}

console.log(
  `PASS C1 format validation: ${positivePacks.length} positive packs, ${expectedCases.length} negative cases (exact code & field), 0 test assets in production src/`,
);
