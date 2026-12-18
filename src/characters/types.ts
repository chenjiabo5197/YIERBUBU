/**
 * Pure character plugin identity, metadata, action, and runtime types.
 *
 * Keep this module free of Canvas drawing imports or runtime side effects so
 * lightweight windows (such as settings and custom menus) can import it safely.
 */

export type LegacyCharacterName = '一二' | '布布';

export interface CharacterRef {
  readonly packId: string;
  readonly memberId: string;
}

export type PointerGestureKind = 'click' | 'hold' | 'drag';

export type Trigger =
  | { readonly type: 'pointer'; readonly area: string; readonly gesture: PointerGestureKind }
  | { readonly type: 'menu'; readonly label?: string }
  | { readonly type: 'idle'; readonly afterMs: number; readonly priority?: number; readonly loop?: boolean }
  | {
      readonly type: 'random';
      readonly intervalMs: number;
      readonly chance: number;
      readonly weight?: number;
      readonly cooldownMs?: number;
    }
  | { readonly type: 'restReminder'; readonly phase: 'start' | 'acknowledge' }
  | { readonly type: 'entrance' }
  | { readonly type: 'exit' };

export type PointerBindingInput = 'drag.dx' | 'drag.dy' | 'drag.distance';

export interface PointerBinding {
  readonly input: PointerBindingInput;
  readonly range: readonly [number, number];
  readonly target: string;
  readonly values: readonly [number, number];
}

export interface ReleaseSpec {
  readonly durationMs: number;
  readonly easing: 'linear' | 'easeOut' | 'spring';
}

export type KeyframePoint = readonly [number, number];

export interface KeyframeTrack {
  readonly target: string;
  readonly keyframes: readonly KeyframePoint[];
  readonly loop?: boolean;
}

export interface PointerBehavior {
  readonly kind?: 'pointer';
  readonly bindings: readonly PointerBinding[];
  readonly release?: ReleaseSpec;
}

export type HoldInterval = readonly [number, number];

export interface TimelineBehavior {
  readonly kind?: 'timeline';
  readonly target?: string;
  readonly keyframes?: readonly KeyframePoint[];
  readonly tracks?: readonly KeyframeTrack[];
  readonly loop?: boolean;
  readonly durationMs?: number;
  readonly maxFrames?: number;
  readonly holdIntervals?: readonly HoldInterval[];
  readonly mirrorOnFlip?: boolean;
}

export interface BuiltinBehavior {
  readonly kind: 'builtin';
  readonly handler: string;
  readonly durationMs?: number;
}

export type Behavior = PointerBehavior | TimelineBehavior | BuiltinBehavior;

export interface ActionRegistration {
  readonly id: string;
  readonly label?: string;
  /** Set to false to finish a finite menu or random action before yielding. */
  readonly interruptible?: boolean;
  readonly triggers: readonly Trigger[];
  readonly behavior: Behavior;
}

export interface MemberInfo {
  readonly id: string;
  readonly name: string;
  readonly actions?: readonly ActionRegistration[];
}

export interface MenuActionSummary {
  readonly id: string;
  readonly label: string;
}

export interface AccessoryModelSummary {
  readonly id: string;
  readonly label: string;
}

export interface AccessoryVariantSummary {
  readonly id: string;
  readonly label: string;
  readonly swatch?: string;
}

export interface AccessorySummary {
  readonly id: string;
  readonly label: string;
  readonly defaultEnabled?: boolean;
  readonly defaultModel?: string;
  readonly models?: readonly AccessoryModelSummary[];
  readonly defaultVariant?: string;
  readonly variants?: readonly AccessoryVariantSummary[];
}

export interface MemberSummary {
  readonly id: string;
  readonly name: string;
  readonly menuActions?: readonly MenuActionSummary[];
  readonly accessories?: readonly AccessorySummary[];
  readonly supportedTriggers?: readonly Trigger['type'][];
}

export interface PackSummary {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly builtin?: boolean;
  readonly members: readonly [MemberSummary, MemberSummary];
}

export interface Handoff {
  readonly from: string;
  readonly to: string;
  readonly behavior: Behavior;
  readonly partnerBehavior?: TimelineBehavior;
  readonly durationMs?: number;
  readonly maxFrames?: number;
  readonly holdIntervals?: readonly HoldInterval[];
  readonly mirrorOnFlip?: boolean;
}

export interface HitRegion {
  readonly id: string;
  readonly path: Path2D;
  readonly transform: DOMMatrix;
}

export type DeviceThemePreset = 'warm' | 'cool';

export interface DeviceTheme {
  readonly id: DeviceThemePreset;
  readonly keyboard: DeviceThemePreset;
  readonly mouse: 'pink' | 'teal';
  readonly projectionBeamFromKeycap: boolean;
}

export type FrameFacing = 'left' | 'center' | 'right';
export type FrameKeyboardLayout = '87' | '98' | '104' | '108';

export interface ScenePoint {
  readonly x: number;
  readonly y: number;
}

export interface FramePawMotion {
  readonly aim: ScenePoint;
  readonly swing: number;
  readonly pressDepth: number;
  readonly mouseGrip?: number;
}

export interface FrameHeadRubMotion extends ScenePoint {
  readonly amount: number;
}

export interface FrameSweatMotion {
  readonly elapsedMs: number;
  readonly opacity: number;
}

export interface FrameCheekPinchMotion extends ScenePoint {
  readonly amount: number;
  readonly returning: boolean;
}

export interface FrameFishingMotion {
  readonly amount: number;
  readonly elapsedMs: number;
  readonly exiting: boolean;
}

export interface FrameWorkstation {
  readonly mouse: ScenePoint;
  readonly mouseButtons?: { readonly left: number; readonly right: number; readonly middle: number };
  readonly keyboardLayout: FrameKeyboardLayout;
  readonly devicesFacePet: boolean;
  readonly pressDepths: ReadonlyMap<unknown, number>;
}

export type MemberTransitionFrame =
  | { readonly kind: 'entrance'; readonly elapsedMs: number; readonly memberId?: string }
  | { readonly kind: 'exit'; readonly elapsedMs: number; readonly memberId?: string }
  | { readonly kind: 'handoff'; readonly fromMemberId: string; readonly toMemberId: string; readonly elapsedMs: number };

export interface ActiveActionFrame {
  readonly id: string;
  readonly elapsedMs: number;
  readonly phase: 'enter' | 'active' | 'exit';
  readonly pointer?: { readonly x: number; readonly y: number; readonly amount: number };
}

export type FrameHeadphonesState =
  | { readonly kind: 'wearing'; readonly color?: string | null }
  | { readonly kind: 'transition'; readonly progress: number; readonly reverse: boolean; readonly color?: string | null };

export interface FrameAccessorySelection {
  readonly enabled: boolean;
  readonly variant?: string | null;
}

export interface MemberFrame {
  readonly memberId: string;
  readonly nowMs: number;
  readonly facing: FrameFacing;
  readonly workstation: FrameWorkstation;
  readonly leftPaw: FramePawMotion | null;
  readonly rightPaw: FramePawMotion | null;
  readonly headRub: FrameHeadRubMotion;
  readonly sweat: FrameSweatMotion | null;
  readonly gazeOffset?: ScenePoint;
  readonly typingOffset?: ScenePoint;
  /** 打字表情；仅内置角色支持，固定动作期间由调用方重置为 classic。 */
  readonly typingExpression?: 'classic' | 'focus' | 'eyeRoll';
  readonly cleanFrame?: boolean;
  readonly cheekPinch?: FrameCheekPinchMotion | null;
  readonly deskIdle?: unknown;
  readonly fishing?: FrameFishingMotion | null;
  readonly sceneOffsetY?: number;
  readonly transition?: MemberTransitionFrame | null;
  readonly activeAction?: ActiveActionFrame | null;
  readonly headphones?: FrameHeadphonesState | null;
  /** During a handoff the primary member is the outgoing character. */
  readonly accessories?: Readonly<Record<string, FrameAccessorySelection>> | null;
  readonly partnerAccessories?: Readonly<Record<string, FrameAccessorySelection>> | null;
}

export interface PackRuntime {
  readonly id: string;
  readonly instanceId: number;
  readonly members: readonly [MemberInfo, MemberInfo];
  deviceThemeFor(memberId: string): DeviceTheme;
  drawMember(ctx: CanvasRenderingContext2D, frame: MemberFrame): readonly HitRegion[];
  transitionHoldUntil?(transition: MemberTransitionFrame): number;
  releaseLayers?(keepKeyboard?: boolean): void;
  readonly handoffs?: readonly Handoff[];
  dispose(): void;
}
