import type { CharacterRef, MemberSummary, PackSummary } from './types';

const BUILTIN_PACK_PREFIX = 'builtin.';

// Short lowercase ASCII identifiers without path segments or consecutive dots.
const PACK_ID_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const MEMBER_ID_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])?$/;

export function isValidPackId(packId: unknown): packId is string {
  return typeof packId === 'string' && PACK_ID_PATTERN.test(packId) && !packId.includes('..');
}

export function isValidMemberId(memberId: unknown): memberId is string {
  return typeof memberId === 'string' && MEMBER_ID_PATTERN.test(memberId);
}

export function isBuiltinPackId(packId: string): boolean {
  return packId.startsWith(BUILTIN_PACK_PREFIX);
}

export function isValidCharacterRef(ref: unknown): ref is CharacterRef {
  if (!ref || typeof ref !== 'object') return false;
  const candidate = ref as Partial<CharacterRef>;
  return isValidPackId(candidate.packId) && isValidMemberId(candidate.memberId);
}

export function sameCharacterRef(
  a: CharacterRef | null | undefined,
  b: CharacterRef | null | undefined,
): boolean {
  if (!a || !b) return false;
  return a.packId === b.packId && a.memberId === b.memberId;
}

export function characterRefKey(ref: CharacterRef): string {
  return `${ref.packId}/${ref.memberId}`;
}

export function isValidPackSummary(pack: unknown): pack is PackSummary {
  if (!pack || typeof pack !== 'object') return false;
  const candidate = pack as Partial<PackSummary>;
  if (!isValidPackId(candidate.id)) return false;
  if (typeof candidate.name !== 'string' || !candidate.name.trim()) return false;
  if (typeof candidate.version !== 'string' || !candidate.version.trim()) return false;
  if (typeof candidate.author !== 'string' || !candidate.author.trim()) return false;
  if (!Array.isArray(candidate.members) || candidate.members.length !== 2) return false;

  const [first, second] = candidate.members;
  if (!first || !second || typeof first !== 'object' || typeof second !== 'object') return false;
  if (!isValidMemberId(first.id) || !isValidMemberId(second.id)) return false;
  if (first.id === second.id) return false;
  if (typeof first.name !== 'string' || !first.name.trim()) return false;
  if (typeof second.name !== 'string' || !second.name.trim()) return false;
  return true;
}

export interface ResolvedCharacter {
  readonly ref: CharacterRef;
  readonly pack: PackSummary;
  readonly member: MemberSummary;
  readonly partner: MemberSummary;
}

function findPack(packs: readonly PackSummary[], packId: string): PackSummary | undefined {
  if (!isValidPackId(packId)) return undefined;
  return packs.find((pack) => pack.id === packId);
}

export function resolveCharacter(
  packs: readonly PackSummary[],
  ref: CharacterRef | null | undefined,
): ResolvedCharacter | undefined {
  if (!isValidCharacterRef(ref)) return undefined;
  const pack = findPack(packs, ref.packId);
  if (!pack || !isValidPackSummary(pack)) return undefined;
  const [first, second] = pack.members;
  if (first.id === ref.memberId) {
    return { ref: { packId: pack.id, memberId: first.id }, pack, member: first, partner: second };
  }
  if (second.id === ref.memberId) {
    return { ref: { packId: pack.id, memberId: second.id }, pack, member: second, partner: first };
  }
  return undefined;
}

export function findPartner(
  packs: readonly PackSummary[],
  ref: CharacterRef | null | undefined,
): CharacterRef | undefined {
  const resolved = resolveCharacter(packs, ref);
  if (!resolved) return undefined;
  return { packId: resolved.pack.id, memberId: resolved.partner.id };
}

export interface CharacterCatalog {
  list(): readonly PackSummary[];
  getPack(packId: string): PackSummary | undefined;
  has(ref: CharacterRef | null | undefined): boolean;
  resolve(ref: CharacterRef | null | undefined): ResolvedCharacter | undefined;
  partnerOf(ref: CharacterRef | null | undefined): CharacterRef | undefined;
}

export function createCharacterCatalog(packs: readonly PackSummary[]): CharacterCatalog {
  const byId = new Map<string, PackSummary>();
  const ordered: PackSummary[] = [];
  for (const pack of packs) {
    if (!isValidPackSummary(pack)) {
      throw new Error(`Invalid character pack summary: ${JSON.stringify((pack as Partial<PackSummary>)?.id)}`);
    }
    if (byId.has(pack.id)) {
      throw new Error(`Duplicate character pack id: ${pack.id}`);
    }
    byId.set(pack.id, pack);
    ordered.push(pack);
  }

  const resolve = (ref: CharacterRef | null | undefined): ResolvedCharacter | undefined => {
    if (!isValidCharacterRef(ref)) return undefined;
    const pack = byId.get(ref.packId);
    if (!pack) return undefined;
    const [first, second] = pack.members;
    if (first.id === ref.memberId) {
      return { ref: { packId: pack.id, memberId: first.id }, pack, member: first, partner: second };
    }
    if (second.id === ref.memberId) {
      return { ref: { packId: pack.id, memberId: second.id }, pack, member: second, partner: first };
    }
    return undefined;
  };

  return {
    list: () => ordered,
    getPack: (packId) => (isValidPackId(packId) ? byId.get(packId) : undefined),
    has: (ref) => resolve(ref) !== undefined,
    resolve,
    partnerOf: (ref) => {
      const resolved = resolve(ref);
      return resolved ? { packId: resolved.pack.id, memberId: resolved.partner.id } : undefined;
    },
  };
}
