// Run with: node scripts/check-character-catalog.mjs
// Verifies B1: pure types, builtin catalog, legacy conversion, partner lookup,
// duplicate display names, invalid IDs, and same memberId across different packs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'esbuild';

async function loadTsModule(entryPoint) {
  const { outputFiles } = await build({
    entryPoints: [entryPoint],
    bundle: true,
    format: 'esm',
    write: false,
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
}

// 1. Verify types.ts stays pure (no drawing module imports and zero runtime output)
const typesSource = fs.readFileSync('src/characters/types.ts', 'utf8');
assert(!typesSource.includes('bearScene'), 'types.ts must not import bearScene');
assert(!typesSource.includes('CanvasRenderingContext2D') || !typesSource.includes('document.'), 'types.ts must stay pure');
const typesBundle = await build({
  entryPoints: ['src/characters/types.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
assert.equal(typesBundle.outputFiles[0].text.trim(), '', 'types.ts should emit zero runtime JS');

const catalogMod = await loadTsModule('src/characters/catalog.ts');
const builtinMod = await loadTsModule('src/characters/builtin/catalog.ts');

const {
  isValidPackId,
  isValidMemberId,
  isBuiltinPackId,
  isValidCharacterRef,
  sameCharacterRef,
  characterRefKey,
  isValidPackSummary,
  findPartner,
  resolveCharacter,
  createCharacterCatalog,
} = catalogMod;

const {
  BUILTIN_PACK_ID,
  BUILTIN_MEMBER_YIER,
  BUILTIN_MEMBER_BUBU,
  YIER_REF,
  BUBU_REF,
  DEFAULT_CHARACTER_REF,
  BUILTIN_PACK_SUMMARY,
  isLegacyCharacterName,
  legacyCharacterToRef,
  tryLegacyCharacterToRef,
  refToLegacyCharacter,
  resolveSelectionWithFallback,
} = builtinMod;

// 2. Builtin catalog & legacy value conversion
assert.equal(BUILTIN_PACK_ID, 'builtin.yierbubu');
assert.equal(isBuiltinPackId(BUILTIN_PACK_ID), true);
assert.equal(isBuiltinPackId('example.sprouts'), false);
assert.equal(isValidPackSummary(BUILTIN_PACK_SUMMARY), true);
assert.equal(sameCharacterRef(DEFAULT_CHARACTER_REF, YIER_REF), true);

assert.equal(isLegacyCharacterName('一二'), true);
assert.equal(isLegacyCharacterName('布布'), true);
assert.equal(isLegacyCharacterName('yier'), false);
assert.equal(isLegacyCharacterName('小叶'), false);

assert.deepEqual(legacyCharacterToRef('一二'), { packId: 'builtin.yierbubu', memberId: 'yier' });
assert.deepEqual(legacyCharacterToRef('布布'), { packId: 'builtin.yierbubu', memberId: 'bubu' });
assert.equal(tryLegacyCharacterToRef('unknown'), undefined);
assert.equal(refToLegacyCharacter(YIER_REF), '一二');
assert.equal(refToLegacyCharacter(BUBU_REF), '布布');

// External pack using identical memberId "yier" must NEVER map to legacy enum!
assert.equal(refToLegacyCharacter({ packId: 'example.sprouts', memberId: 'yier' }), undefined);
assert.equal(refToLegacyCharacter({ packId: 'builtin.yierbubu', memberId: 'other' }), undefined);
assert.equal(refToLegacyCharacter(null), undefined);

// 3. Build multi-pack catalog covering duplicate display names & cross-pack same memberId
const sameNamePack = {
  id: 'example.twins',
  name: '一二和布布', // Intentionally duplicates builtin pack display name!
  version: '1.0.0',
  author: 'Test',
  members: [
    { id: 'twin_a', name: '一二' }, // Both members intentionally share display name "一二"!
    { id: 'twin_b', name: '一二' },
  ],
};

const crossPackSameMemberId = {
  id: 'example.cross',
  name: '跨包同名成员ID测试',
  version: '1.0.0',
  author: 'Test',
  members: [
    { id: BUILTIN_MEMBER_YIER, name: '小叶' }, // Same memberId as builtin yier!
    { id: BUILTIN_MEMBER_BUBU, name: '小芽' }, // Same memberId as builtin bubu!
  ],
};

const packs = [BUILTIN_PACK_SUMMARY, sameNamePack, crossPackSameMemberId];
const catalog = createCharacterCatalog(packs);
assert.equal(catalog.list().length, 3);

// 4. Partner swap twice returns exact original ref for every member in every pack
for (const pack of packs) {
  for (const member of pack.members) {
    const start = { packId: pack.id, memberId: member.id };
    const firstSwap = catalog.partnerOf(start);
    assert(firstSwap, `Partner must exist for ${characterRefKey(start)}`);
    assert.equal(firstSwap.packId, pack.id, 'Partner must stay in same pack');
    assert.notEqual(firstSwap.memberId, member.id, 'Partner must be the other member');
    const secondSwap = catalog.partnerOf(firstSwap);
    assert(secondSwap, 'Second swap must succeed');
    assert.equal(sameCharacterRef(secondSwap, start), true, `Swap twice must return original for ${characterRefKey(start)}`);
    assert.deepEqual(findPartner(packs, start), firstSwap);
  }
}

// 5. Same display name with different IDs resolve distinctly by (packId, memberId)
const twinA = catalog.resolve({ packId: 'example.twins', memberId: 'twin_a' });
const twinB = catalog.resolve({ packId: 'example.twins', memberId: 'twin_b' });
assert(twinA && twinB);
assert.equal(twinA.member.name, '一二');
assert.equal(twinB.member.name, '一二');
assert.equal(twinA.member.id, 'twin_a');
assert.equal(twinB.member.id, 'twin_b');
assert.equal(sameCharacterRef(twinA.ref, YIER_REF), false);
assert.deepEqual(catalog.partnerOf(twinA.ref), { packId: 'example.twins', memberId: 'twin_b' });
assert.deepEqual(catalog.partnerOf(twinB.ref), { packId: 'example.twins', memberId: 'twin_a' });

// 6. Cross-pack identical memberId stays strictly isolated per pack
const crossYier = { packId: 'example.cross', memberId: 'yier' };
const crossBubu = { packId: 'example.cross', memberId: 'bubu' };
assert.equal(sameCharacterRef(crossYier, YIER_REF), false);
assert.equal(catalog.resolve(crossYier)?.member.name, '小叶');
assert.equal(catalog.resolve(YIER_REF)?.member.name, '一二');
assert.deepEqual(catalog.partnerOf(crossYier), crossBubu);
assert.deepEqual(catalog.partnerOf(YIER_REF), BUBU_REF);

// 7. Invalid IDs & malformed packs
for (const badPackId of ['', ' ', '../evil', 'a/b', 'a\\b', 'Upper.Case', 'a..b', '.leading', 'trailing.', '-start', 'a'.repeat(65)]) {
  assert.equal(isValidPackId(badPackId), false, `Pack ID should be rejected: ${JSON.stringify(badPackId)}`);
}
for (const badMemberId of ['', ' ', 'a.b', '../x', 'a/b', 'Upper', '-x', 'a'.repeat(33)]) {
  assert.equal(isValidMemberId(badMemberId), false, `Member ID should be rejected: ${JSON.stringify(badMemberId)}`);
}
assert.equal(isValidCharacterRef({ packId: '../bad', memberId: 'yier' }), false);
assert.equal(isValidCharacterRef({ packId: 'example.ok', memberId: 'bad/id' }), false);
assert.equal(isValidCharacterRef(null), false);
assert.equal(catalog.resolve({ packId: 'missing.pack', memberId: 'yier' }), undefined);
assert.equal(catalog.resolve({ packId: BUILTIN_PACK_ID, memberId: 'nonexistent' }), undefined);
assert.equal(catalog.partnerOf({ packId: 'missing.pack', memberId: 'yier' }), undefined);
assert.equal(resolveCharacter(packs, { packId: '../evil', memberId: 'yier' }), undefined);

// Duplicate member IDs or wrong member count must fail pack validation
assert.equal(
  isValidPackSummary({
    id: 'example.dup',
    name: 'Dup',
    version: '1.0.0',
    author: 'A',
    members: [{ id: 'same', name: 'A' }, { id: 'same', name: 'B' }],
  }),
  false,
);
assert.equal(
  isValidPackSummary({
    id: 'example.one',
    name: 'One',
    version: '1.0.0',
    author: 'A',
    members: [{ id: 'only', name: 'A' }],
  }),
  false,
);
assert.throws(() => createCharacterCatalog([BUILTIN_PACK_SUMMARY, BUILTIN_PACK_SUMMARY]), /Duplicate character pack id/);

// 8. Selection fallback behavior (previewing 4.1 contract)
assert.deepEqual(resolveSelectionWithFallback(packs, undefined, '布布'), { ref: BUBU_REF, fellBack: false });
assert.deepEqual(resolveSelectionWithFallback(packs, crossYier, '一二'), { ref: crossYier, fellBack: false });
assert.deepEqual(
  resolveSelectionWithFallback(packs, { packId: '../bad', memberId: 'yier' }, '布布'),
  { ref: BUBU_REF, fellBack: true, reason: 'invalid_ref' },
);
assert.deepEqual(
  resolveSelectionWithFallback(packs, { packId: 'deleted.pack', memberId: 'leaf' }, '布布'),
  { ref: BUBU_REF, fellBack: true, reason: 'pack_not_found' },
);
assert.deepEqual(
  resolveSelectionWithFallback(packs, { packId: 'example.cross', memberId: 'missing' }, '一二'),
  { ref: YIER_REF, fellBack: true, reason: 'member_not_found' },
);

console.log('PASS B1 character identity, builtin catalog, legacy conversion, partner lookup, and edge cases');
