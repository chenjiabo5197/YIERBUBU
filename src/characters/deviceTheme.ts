import type { DeviceTheme, DeviceThemePreset, LegacyCharacterName } from './types';

export const WARM_DEVICE_THEME: DeviceTheme = Object.freeze({
  id: 'warm',
  keyboard: 'warm',
  mouse: 'pink',
  projectionBeamFromKeycap: true,
});

export const COOL_DEVICE_THEME: DeviceTheme = Object.freeze({
  id: 'cool',
  keyboard: 'cool',
  mouse: 'teal',
  projectionBeamFromKeycap: false,
});

export type DeviceThemeInput = DeviceTheme | DeviceThemePreset | LegacyCharacterName;

export function deviceThemeForPreset(preset: DeviceThemePreset): DeviceTheme {
  return preset === 'cool' ? COOL_DEVICE_THEME : WARM_DEVICE_THEME;
}

export function resolveDeviceTheme(input: DeviceThemeInput): DeviceTheme {
  if (typeof input === 'object' && input !== null) return input;
  if (input === 'cool' || input === '布布') return COOL_DEVICE_THEME;
  return WARM_DEVICE_THEME;
}

export function deviceThemeForMemberIndex(index: 0 | 1): DeviceTheme {
  return index === 1 ? COOL_DEVICE_THEME : WARM_DEVICE_THEME;
}
