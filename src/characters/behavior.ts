import type {
  ActionRegistration, Behavior, HoldInterval, KeyframePoint, PointerBehavior, ReleaseSpec, TimelineBehavior, Trigger,
} from './types';

export interface LayerTransformDelta {
  x: number;
  y: number;
  rotationDeg: number;
  scaleX: number;
  scaleY: number;
  opacity: number;
  visible?: number;
  deformers?: Record<string, { dx: number; dy: number }>;
  morphs?: Record<string, number>;
}

export interface HandOverrideDelta {
  x?: number;
  y?: number;
  blend: number;
}

export interface BehaviorSample {
  readonly layers: Map<string, LayerTransformDelta>;
  readonly props: Map<string, LayerTransformDelta>;
  readonly hands: {
    left?: HandOverrideDelta;
    right?: HandOverrideDelta;
  };
}

export interface DragInput {
  readonly dx: number;
  readonly dy: number;
}

function neutralLayerDelta(): LayerTransformDelta {
  return { x: 0, y: 0, rotationDeg: 0, scaleX: 1, scaleY: 1, opacity: 1 };
}

export function emptyBehaviorSample(): BehaviorSample {
  return { layers: new Map(), props: new Map(), hands: {} };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function getOrCreateDelta(map: Map<string, LayerTransformDelta>, id: string): LayerTransformDelta {
  let delta = map.get(id);
  if (!delta) {
    delta = neutralLayerDelta();
    map.set(id, delta);
  }
  return delta;
}

function applyBasicProp(delta: LayerTransformDelta, prop: string, value: number): void {
  switch (prop) {
    case 'x':
      delta.x = value;
      break;
    case 'y':
      delta.y = value;
      break;
    case 'rotationDeg':
      delta.rotationDeg = value;
      break;
    case 'scaleX':
      delta.scaleX = value;
      break;
    case 'scaleY':
      delta.scaleY = value;
      break;
    case 'opacity':
      delta.opacity = clamp01(value);
      break;
    case 'visible':
      delta.visible = clamp01(value);
      break;
  }
}

function applySampleTargetValue(sample: BehaviorSample, target: string, value: number): void {
  const parts = target.split('.');
  if (parts.length < 2) return;

  // G2 prop target: "prop.<propId>.<x|y|rotationDeg|scaleX|scaleY|opacity|visible>"
  if (parts[0] === 'prop' && parts.length === 3) {
    const delta = getOrCreateDelta(sample.props, parts[1]);
    applyBasicProp(delta, parts[2], value);
    return;
  }

  // G2 hand override target: "hand.<left|right>.<x|y|blend>"
  if (parts[0] === 'hand' && parts.length === 3 && (parts[1] === 'left' || parts[1] === 'right')) {
    const side = parts[1];
    const hand = sample.hands[side] ?? (sample.hands[side] = { blend: 0 });
    if (parts[2] === 'x') hand.x = value;
    else if (parts[2] === 'y') hand.y = value;
    else if (parts[2] === 'blend') hand.blend = clamp01(value);
    return;
  }

  // G1 layer deformer target: "<layerId>.deform.<deformerId>.<dx|dy>"
  if (parts.length === 4 && parts[1] === 'deform' && (parts[3] === 'dx' || parts[3] === 'dy')) {
    const delta = getOrCreateDelta(sample.layers, parts[0]);
    const deformers = delta.deformers ?? (delta.deformers = {});
    const entry = deformers[parts[2]] ?? (deformers[parts[2]] = { dx: 0, dy: 0 });
    entry[parts[3]] = value;
    return;
  }

  // G1 layer morph target: "<layerId>.morph.<morphName>"
  if (parts.length === 3 && parts[1] === 'morph') {
    const delta = getOrCreateDelta(sample.layers, parts[0]);
    const morphs = delta.morphs ?? (delta.morphs = {});
    morphs[parts[2]] = clamp01(value);
    return;
  }

  // Standard v1 layer transform target: "<layerId>.<x|y|rotationDeg|scaleX|scaleY|opacity>"
  if (parts.length === 2) {
    const delta = getOrCreateDelta(sample.layers, parts[0]);
    applyBasicProp(delta, parts[1], value);
  }
}

function isPointerBehavior(behavior: Behavior): behavior is PointerBehavior {
  return 'bindings' in behavior && Array.isArray(behavior.bindings);
}

export function isTimelineBehavior(behavior: Behavior): behavior is TimelineBehavior {
  return 'keyframes' in behavior || 'tracks' in behavior;
}

export function timelineDurationMs(behavior: TimelineBehavior): number {
  let maxKey = 0;
  if (behavior.tracks && behavior.tracks.length > 0) {
    for (const tr of behavior.tracks) {
      const last = tr.keyframes[tr.keyframes.length - 1]?.[0] ?? 0;
      if (last > maxKey) maxKey = last;
    }
  } else if (behavior.keyframes && behavior.keyframes.length > 0) {
    maxKey = behavior.keyframes[behavior.keyframes.length - 1][0];
  }
  return behavior.durationMs !== undefined ? Math.max(behavior.durationMs, maxKey) : maxKey;
}

export const maxTransitionDurationMs = 10_000;

export function requiresCompletion(action: ActionRegistration | undefined): boolean {
  if (action?.interruptible !== false) return false;
  const { behavior } = action;
  if (behavior.kind === 'builtin') return Boolean(behavior.durationMs);
  // External tracks can loop independently or have keyframes beyond durationMs.
  return isTimelineBehavior(behavior) && !behavior.loop && !behavior.tracks?.some(track => track.loop)
    && timelineDurationMs(behavior) <= maxTransitionDurationMs;
}

export function holdDeadlineInIntervals(
  intervals: readonly HoldInterval[] | undefined,
  elapsedMs: number,
): number {
  if (!intervals || intervals.length === 0) return 0;
  for (const [startMs, endMs] of intervals) {
    if (elapsedMs >= startMs && elapsedMs < endMs) {
      return endMs;
    }
  }
  return 0;
}

function evaluatePointerBehaviorSample(
  behavior: PointerBehavior,
  drag: DragInput,
): BehaviorSample {
  const sample = emptyBehaviorSample();
  const distance = Math.hypot(drag.dx, drag.dy);
  for (const binding of behavior.bindings) {
    let raw = 0;
    if (binding.input === 'drag.dx') raw = drag.dx;
    else if (binding.input === 'drag.dy') raw = drag.dy;
    else if (binding.input === 'drag.distance') raw = distance;

    const [minIn, maxIn] = binding.range;
    const clamped = Math.max(minIn, Math.min(maxIn, raw));
    const t = maxIn > minIn ? (clamped - minIn) / (maxIn - minIn) : 0;
    const value = lerp(binding.values[0], binding.values[1], t);
    applySampleTargetValue(sample, binding.target, value);
  }
  return sample;
}

export function evaluatePointerBehavior(
  behavior: PointerBehavior,
  drag: DragInput,
): Map<string, LayerTransformDelta> {
  return evaluatePointerBehaviorSample(behavior, drag).layers;
}

function easingProgress(easing: ReleaseSpec['easing'], tRaw: number): number {
  const t = clamp01(tRaw);
  if (easing === 'linear') return t;
  if (easing === 'easeOut') return 1 - (1 - t) ** 3;
  // Critically/underdamped spring settling cleanly at 1 when t=1.
  if (t >= 1) return 1;
  return 1 - Math.exp(-6 * t) * Math.cos(Math.PI * 2.5 * t);
}

function interpolateLayerDelta(start: LayerTransformDelta, progress: number): LayerTransformDelta {
  const out: LayerTransformDelta = {
    x: lerp(start.x, 0, progress),
    y: lerp(start.y, 0, progress),
    rotationDeg: lerp(start.rotationDeg, 0, progress),
    scaleX: lerp(start.scaleX, 1, progress),
    scaleY: lerp(start.scaleY, 1, progress),
    opacity: clamp01(lerp(start.opacity, 1, progress)),
  };
  if (start.visible !== undefined) {
    out.visible = clamp01(lerp(start.visible, 0, progress));
  }
  if (start.deformers) {
    const deformers: Record<string, { dx: number; dy: number }> = {};
    for (const [id, vec] of Object.entries(start.deformers)) {
      deformers[id] = { dx: lerp(vec.dx, 0, progress), dy: lerp(vec.dy, 0, progress) };
    }
    out.deformers = deformers;
  }
  if (start.morphs) {
    const morphs: Record<string, number> = {};
    for (const [id, weight] of Object.entries(start.morphs)) {
      morphs[id] = clamp01(lerp(weight, 0, progress));
    }
    out.morphs = morphs;
  }
  return out;
}

function evaluateReleaseSample(
  fromSample: BehaviorSample,
  release: ReleaseSpec | undefined,
  elapsedMs: number,
): { readonly sample: BehaviorSample; readonly done: boolean } {
  const duration = release?.durationMs ?? 0;
  if (duration <= 0 || elapsedMs >= duration) {
    return { sample: emptyBehaviorSample(), done: true };
  }
  const progress = easingProgress(release?.easing ?? 'easeOut', elapsedMs / duration);
  const sample = emptyBehaviorSample();
  for (const [id, start] of fromSample.layers) {
    sample.layers.set(id, interpolateLayerDelta(start, progress));
  }
  for (const [id, start] of fromSample.props) {
    sample.props.set(id, interpolateLayerDelta(start, progress));
  }
  for (const side of ['left', 'right'] as const) {
    const h = fromSample.hands[side];
    if (h) {
      sample.hands[side] = { x: h.x, y: h.y, blend: clamp01(lerp(h.blend, 0, progress)) };
    }
  }
  return { sample, done: false };
}

function sampleKeyframes(
  keyframes: readonly KeyframePoint[],
  elapsedMs: number,
  loop: boolean,
): { readonly value: number; readonly done: boolean } {
  if (!keyframes.length) return { value: 0, done: true };
  if (keyframes.length === 1) return { value: keyframes[0][1], done: !loop };
  const lastTime = keyframes[keyframes.length - 1][0];
  let t = Math.max(0, elapsedMs);
  let done = false;
  if (lastTime <= 0) {
    return { value: keyframes[keyframes.length - 1][1], done: !loop };
  }
  if (loop) {
    t = t % lastTime;
  } else if (t >= lastTime) {
    return { value: keyframes[keyframes.length - 1][1], done: true };
  }

  if (t <= keyframes[0][0]) return { value: keyframes[0][1], done };
  for (let i = 1; i < keyframes.length; i++) {
    const [t0, v0] = keyframes[i - 1];
    const [t1, v1] = keyframes[i];
    if (t <= t1) {
      const span = t1 - t0;
      const alpha = span > 0 ? (t - t0) / span : 1;
      return { value: lerp(v0, v1, alpha), done };
    }
  }
  return { value: keyframes[keyframes.length - 1][1], done };
}

export function evaluateTimelineBehaviorSample(
  behavior: TimelineBehavior,
  elapsedMs: number,
): { readonly sample: BehaviorSample; readonly done: boolean } {
  const sample = emptyBehaviorSample();
  // Quantize elapsed time when maxFrames + durationMs budget is declared (G3 low-power/frame budget).
  let effectiveElapsed = Math.max(0, elapsedMs);
  const totalDuration = timelineDurationMs(behavior);
  if (behavior.maxFrames && behavior.maxFrames > 0 && totalDuration > 0) {
    const stepMs = totalDuration / behavior.maxFrames;
    if (stepMs > 0) {
      effectiveElapsed = Math.floor(effectiveElapsed / stepMs) * stepMs;
    }
  }

  if (behavior.tracks && behavior.tracks.length > 0) {
    let allDone = true;
    for (const track of behavior.tracks) {
      const loop = Boolean(track.loop ?? behavior.loop);
      const sampled = sampleKeyframes(track.keyframes, effectiveElapsed, loop);
      applySampleTargetValue(sample, track.target, sampled.value);
      if (!sampled.done) allDone = false;
    }
    const done = behavior.loop ? false : (allDone && (behavior.durationMs === undefined || elapsedMs >= behavior.durationMs));
    return { sample, done };
  }
  if (behavior.target && behavior.keyframes) {
    const sampled = sampleKeyframes(behavior.keyframes, effectiveElapsed, Boolean(behavior.loop));
    applySampleTargetValue(sample, behavior.target, sampled.value);
    const done = behavior.loop ? false : (sampled.done && (behavior.durationMs === undefined || elapsedMs >= behavior.durationMs));
    return { sample, done };
  }
  return { sample, done: true };
}

export function evaluateTimelineBehavior(
  behavior: TimelineBehavior,
  elapsedMs: number,
): { readonly deltas: Map<string, LayerTransformDelta>; readonly done: boolean } {
  const res = evaluateTimelineBehaviorSample(behavior, elapsedMs);
  return { deltas: res.sample.layers, done: res.done };
}

interface ActivePointerState {
  readonly action: ActionRegistration;
  readonly behavior: PointerBehavior;
  drag: DragInput;
  releasingFrom?: { readonly sample: BehaviorSample; readonly startedAtMs: number };
}

interface ActiveTimelineState {
  readonly action: ActionRegistration;
  readonly behavior: TimelineBehavior;
  readonly startedAtMs: number;
  readonly requiresCompletion: boolean;
}

export class BehaviorController {
  private pointerState: ActivePointerState | null = null;
  private timelineState: ActiveTimelineState | null = null;

  get activePointerActionId(): string | null {
    return this.pointerState?.action.id ?? null;
  }

  get activeTimelineActionId(): string | null {
    return this.timelineState?.action.id ?? null;
  }

  get isTimelineLocked(): boolean {
    return this.timelineState?.requiresCompletion ?? false;
  }

  get isPointerActive(): boolean {
    return this.pointerState !== null && !this.pointerState.releasingFrom;
  }

  get isAnimating(): boolean {
    return this.pointerState !== null || this.timelineState !== null;
  }

  startPointer(action: ActionRegistration): boolean {
    if (this.isTimelineLocked || !isPointerBehavior(action.behavior)) return false;
    // Gesture preempts competing automatic timeline actions.
    this.timelineState = null;
    this.pointerState = {
      action,
      behavior: action.behavior,
      drag: { dx: 0, dy: 0 },
    };
    return true;
  }

  updatePointer(drag: DragInput): boolean {
    if (!this.pointerState || this.pointerState.releasingFrom) return false;
    this.pointerState.drag = { dx: drag.dx, dy: drag.dy };
    return true;
  }

  releasePointer(nowMs: number): boolean {
    if (!this.pointerState || this.pointerState.releasingFrom) return false;
    const currentSample = evaluatePointerBehaviorSample(this.pointerState.behavior, this.pointerState.drag);
    if (!this.pointerState.behavior.release || this.pointerState.behavior.release.durationMs <= 0) {
      this.pointerState = null;
      return true;
    }
    this.pointerState.releasingFrom = { sample: currentSample, startedAtMs: nowMs };
    return true;
  }

  cancelPointer(): void {
    this.pointerState = null;
  }

  startTimeline(action: ActionRegistration, nowMs: number, source?: Trigger['type']): boolean {
    if (this.isTimelineLocked || !isTimelineBehavior(action.behavior)) return false;
    // Do not interrupt an active pointer drag.
    if (this.isPointerActive) return false;
    this.timelineState = {
      action,
      behavior: action.behavior,
      startedAtMs: nowMs,
      requiresCompletion: (source === 'menu' || source === 'random') && requiresCompletion(action),
    };
    return true;
  }

  stopTimeline(): void {
    if (!this.isTimelineLocked) this.timelineState = null;
  }

  reset(): void {
    this.pointerState = null;
    this.timelineState = null;
  }

  sampleFull(nowMs: number): BehaviorSample {
    if (this.pointerState) {
      if (this.pointerState.releasingFrom) {
        const { sample, done } = evaluateReleaseSample(
          this.pointerState.releasingFrom.sample,
          this.pointerState.behavior.release,
          nowMs - this.pointerState.releasingFrom.startedAtMs,
        );
        if (done) this.pointerState = null;
        return sample;
      }
      return evaluatePointerBehaviorSample(this.pointerState.behavior, this.pointerState.drag);
    }

    if (this.timelineState) {
      const { sample, done } = evaluateTimelineBehaviorSample(
        this.timelineState.behavior,
        nowMs - this.timelineState.startedAtMs,
      );
      if (done) {
        this.timelineState = null;
        return emptyBehaviorSample();
      }
      return sample;
    }

    return emptyBehaviorSample();
  }

  sample(nowMs: number): ReadonlyMap<string, LayerTransformDelta> {
    return this.sampleFull(nowMs).layers;
  }
}
