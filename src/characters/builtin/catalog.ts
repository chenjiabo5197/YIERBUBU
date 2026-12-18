import { builtinAccessoriesFor } from '../../accessories';
import { isValidCharacterRef, resolveCharacter } from '../catalog';
import type { CharacterRef, LegacyCharacterName, MemberSummary, PackSummary } from '../types';

export const BUILTIN_PACK_ID = 'builtin.yierbubu';
export const BUILTIN_MEMBER_YIER = 'yier';
export const BUILTIN_MEMBER_BUBU = 'bubu';

export const YIER_REF: CharacterRef = Object.freeze({
  packId: BUILTIN_PACK_ID,
  memberId: BUILTIN_MEMBER_YIER,
});

export const BUBU_REF: CharacterRef = Object.freeze({
  packId: BUILTIN_PACK_ID,
  memberId: BUILTIN_MEMBER_BUBU,
});

export const DEFAULT_CHARACTER_REF: CharacterRef = YIER_REF;

export const BUILTIN_PACK_SUMMARY: PackSummary = Object.freeze({
  id: BUILTIN_PACK_ID,
  name: '一二和布布',
  version: '1.0.0',
  author: 'YIERBUBU',
  builtin: true,
  members: Object.freeze([
    Object.freeze({ id: BUILTIN_MEMBER_YIER, name: '一二', accessories: builtinAccessoriesFor('一二') }),
    Object.freeze({ id: BUILTIN_MEMBER_BUBU, name: '布布', accessories: builtinAccessoriesFor('布布') }),
  ]) as readonly [MemberSummary, MemberSummary],
});

export function isLegacyCharacterName(value: unknown): value is LegacyCharacterName {
  return value === '一二' || value === '布布';
}

export function legacyCharacterToRef(character: LegacyCharacterName): CharacterRef {
  return character === '布布' ? BUBU_REF : YIER_REF;
}

export function tryLegacyCharacterToRef(value: unknown): CharacterRef | undefined {
  return isLegacyCharacterName(value) ? legacyCharacterToRef(value) : undefined;
}

export function refToLegacyCharacter(ref: CharacterRef | null | undefined): LegacyCharacterName | undefined {
  if (!ref || ref.packId !== BUILTIN_PACK_ID) return undefined;
  if (ref.memberId === BUILTIN_MEMBER_YIER) return '一二';
  if (ref.memberId === BUILTIN_MEMBER_BUBU) return '布布';
  return undefined;
}

export type FallbackReason = 'invalid_ref' | 'pack_not_found' | 'member_not_found';

export interface SelectionResolution {
  readonly ref: CharacterRef;
  readonly fellBack: boolean;
  readonly reason?: FallbackReason;
}

export function resolveSelectionWithFallback(
  packs: readonly PackSummary[],
  selection: CharacterRef | null | undefined,
  legacyFallback: LegacyCharacterName = '一二',
): SelectionResolution {
  const fallbackRef = legacyCharacterToRef(legacyFallback);
  if (selection === null || selection === undefined) {
    return { ref: fallbackRef, fellBack: false };
  }
  if (!isValidCharacterRef(selection)) {
    return { ref: fallbackRef, fellBack: true, reason: 'invalid_ref' };
  }
  const resolved = resolveCharacter(packs, selection);
  if (resolved) {
    return { ref: resolved.ref, fellBack: false };
  }
  const packExists = packs.some((pack) => pack.id === selection.packId);
  return {
    ref: fallbackRef,
    fellBack: true,
    reason: packExists ? 'member_not_found' : 'pack_not_found',
  };
}
