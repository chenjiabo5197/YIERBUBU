import type { SavedAccessoryState } from './accessories';
import type { Character, TypingExpression } from './bearScene';
import type { CharacterRef, PackSummary } from './characters/types';
import type { VectorPackData } from './characters/vector/schema';
import type { KeyboardLayout } from './keyboard';

interface PetWindow {
  listen<T>(event: string, callback: (event: { payload: T }) => void): Promise<() => void>;
}

export type UpdateMode = 'manual' | 'auto';

export type { TypingExpression } from './bearScene';

export function isTypingExpression(value: string): value is TypingExpression {
  return value === 'classic' || value === 'focus' || value === 'eyeRoll';
}

export interface RestReminderPreferences {
  enabled: boolean;
  minutes: number;
  condition: 'noFishing' | 'interval';
}

export const defaultRestReminder: Readonly<RestReminderPreferences> = {
  enabled: false,
  minutes: 30,
  condition: 'noFishing',
};

export interface PetPreferences {
  character: Character;
  scale: number;
  opacity: number;
  alwaysOnTop: boolean;
  keyProjection: boolean;
  headphones?: boolean;
  accessories?: Readonly<Record<string, SavedAccessoryState>>;
  devicesFacePet: boolean;
  keyboardLayout: KeyboardLayout;
  typingExpression: TypingExpression;
  updateMode: UpdateMode;
  restReminder: RestReminderPreferences;
}

export interface AccessoryPreferenceChange {
  accessoryId: string;
  enabled: boolean;
  model?: string;
  variant?: string;
}

export type PreferenceChange =
  | {
      [Name in keyof PetPreferences]: { kind: Name; value: PetPreferences[Name] };
    }[keyof PetPreferences]
  | { kind: 'accessory'; value: AccessoryPreferenceChange }
  | { kind: 'overFullscreen'; value: boolean };

export interface AutostartState {
  enabled: boolean;
  gameMode?: boolean;
}

export interface PassThroughCursor {
  x: number;
  y: number;
}

export type CharacterSelection = CharacterRef;

export interface CharacterSelectionSnapshot {
  requestSeq?: number;
  selection: CharacterSelection;
  version: number;
}

export interface CharacterActivationRequest {
  selection: CharacterSelection;
  requestSeq: number;
}

export interface CharacterActivationResponse {
  status: 'requested' | 'deferred';
  selection: CharacterSelection;
  requestSeq: number;
}

export interface PackValidationIssue {
  code: string;
  field: string;
  message: string;
}

export interface PackError {
  code: string;
  field: string;
  message: string;
  issues?: PackValidationIssue[];
}

export interface ValidatedPackPayload extends VectorPackData {
  summary: PackSummary;
  license?: string;
}

export interface PetSettings {
  appVersion: string;
  preferences: PetPreferences;
  characterSelection?: CharacterSelection;
  selectionVersion?: number;
  selectionFallbackReason?: string;
  inputEnabled: boolean;
  autostart: boolean;
  autostartGameMode?: boolean;
  passThroughCursor?: PassThroughCursor | null;
  gameMode?: boolean;
  macosInput?: MacosInputStatus;
  lowPowerMode?: boolean;
  overFullscreen?: boolean;
  linuxInput?: LinuxInputStatus;
}

export type ManualCheckResult =
  | { status: 'upToDate' }
  | { status: 'available'; version: string }
  | { status: 'failed'; message: string };

export type UpdatePhase = 'available' | 'downloading' | 'installing' | 'error';

export interface UpdatePromptState {
  currentVersion: string;
  version: string;
  notes: string;
  allowIgnoreVersion: boolean;
  phase: UpdatePhase;
  downloaded: number;
  total: number | null;
  error: string | null;
}

export type MacosInputStatus = 'running' | 'paused' | 'needsPermission' | 'unavailable' | 'unsupported';
export type LinuxInputStatus = 'running' | 'wayland' | 'unavailable';

declare global {
  interface Window {
    __TAURI__?: {
      window: { getCurrentWindow(): PetWindow };
      core: { invoke<T>(command: string, args?: Record<string, unknown> | ArrayBuffer): Promise<T> };
    };
  }
}

export const tauri = window.__TAURI__;

export function formatVersion(version: string): string {
  const trimmed = version.trim();
  return trimmed.startsWith('v') || trimmed.startsWith('V') ? trimmed : `v${trimmed}`;
}
