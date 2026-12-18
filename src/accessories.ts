import type { AccessorySummary, AccessoryVariantSummary, LegacyCharacterName } from './characters/types';

export const BUILTIN_AIRPODS_MAX_ID = 'airpodsMax';

export type AirPodsMaxColor =
  | 'silver'
  | 'midnight'
  | 'starlight'
  | 'blue'
  | 'purple'
  | 'orange';

export interface AirPodsMaxColorSpec extends AccessoryVariantSummary {
  readonly id: AirPodsMaxColor;
  readonly label: string;
  readonly swatch: string;
}

// 苹果官网 AirPods Max 配色（经典银白 + USB-C 午夜黑 / 星光色 / 蓝色 / 紫色 / 橙色）。
export const AIRPODS_MAX_COLORS: readonly AirPodsMaxColorSpec[] = Object.freeze([
  Object.freeze({ id: 'silver', label: '银白色', swatch: '#eef1f6' }),
  Object.freeze({ id: 'midnight', label: '午夜黑', swatch: '#2b2e36' }),
  Object.freeze({ id: 'starlight', label: '星光色', swatch: '#ede4d4' }),
  Object.freeze({ id: 'blue', label: '蓝色', swatch: '#8faec9' }),
  Object.freeze({ id: 'purple', label: '紫色', swatch: '#bfb0da' }),
  Object.freeze({ id: 'orange', label: '橙色', swatch: '#ed9b6c' }),
]);

const AIRPODS_MAX_COLOR_SET = new Set<string>(AIRPODS_MAX_COLORS.map((c) => c.id));

export function isAirPodsMaxColor(value: string | null | undefined): value is AirPodsMaxColor {
  return typeof value === 'string' && AIRPODS_MAX_COLOR_SET.has(value);
}

export function defaultAirPodsMaxColorFor(character: LegacyCharacterName): AirPodsMaxColor {
  return character === '布布' ? 'midnight' : 'silver';
}

export function resolveAirPodsMaxColor(
  character: LegacyCharacterName,
  configuredColor?: string | null,
): AirPodsMaxColor {
  return isAirPodsMaxColor(configuredColor) ? configuredColor : defaultAirPodsMaxColorFor(character);
}

export const AIRPODS_MAX_MODELS = Object.freeze([
  Object.freeze({ id: BUILTIN_AIRPODS_MAX_ID, label: 'AirPods Max' }),
]);

export function builtinAccessoriesFor(character: LegacyCharacterName): readonly AccessorySummary[] {
  return Object.freeze([
    Object.freeze({
      id: BUILTIN_AIRPODS_MAX_ID,
      label: '佩戴耳机',
      defaultModel: BUILTIN_AIRPODS_MAX_ID,
      models: AIRPODS_MAX_MODELS,
      defaultVariant: defaultAirPodsMaxColorFor(character),
      variants: AIRPODS_MAX_COLORS,
    }),
  ]);
}

export interface SavedAccessoryState {
  readonly enabled: boolean;
  readonly model?: string | null;
  readonly variant?: string | null;
}

export function accessoryStorageKey(packId: string, memberId: string, accessoryId: string): string {
  return packId === 'builtin' || packId === 'builtin.yierbubu'
    ? `builtin:${accessoryId}`
    : `${packId}:${memberId}:${accessoryId}`;
}
