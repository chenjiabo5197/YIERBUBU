import { clamp, clipAboveKeyboard, mix, oval, smoothStep } from '../../drawUtils';
import { drawKeyboard, releaseKeyboardLayer, type KeyPlacement } from '../../keyboard';
import { drawMouse, emptyMouseButtonDepths } from '../../mouse';
import {
  BehaviorController, emptyBehaviorSample, evaluateTimelineBehaviorSample, holdDeadlineInIntervals,
  isTimelineBehavior, type BehaviorSample, type HandOverrideDelta, type LayerTransformDelta,
} from '../behavior';
import { allocateRuntimeInstanceId } from '../runtime';
import type {
  DeviceTheme, HitRegion, MemberFrame, MemberInfo, MemberTransitionFrame, PackRuntime, ScenePoint,
} from '../types';
import {
  compileVectorPack, pathCommandsToSvg, type CompiledAccessory, type CompiledLayer, type CompiledMember,
  type CompiledProp, type CompiledShape, type CompiledVectorPack,
} from './compiler';
import type { LayerDeformer, PathCommand, VectorPackData } from './schema';

export interface VectorPackRuntime extends PackRuntime {
  readonly controller: BehaviorController;
  readonly disposed: boolean;
  modelScale(memberId: string): number;
  nextBlinkDelay(memberId: string, nowMs: number): number;
  lastSampledDeltas(): ReadonlyMap<string, LayerTransformDelta>;
  lastSampledBehavior(): BehaviorSample;
}

function buildLayerMatrix(
  modelToScene: DOMMatrix,
  layer: CompiledLayer | undefined,
  delta: LayerTransformDelta | undefined,
  mirrorX = false,
): DOMMatrix {
  if (!layer || !delta) return modelToScene;
  const dx = mirrorX ? -delta.x : delta.x;
  const rot = mirrorX ? -delta.rotationDeg : delta.rotationDeg;
  if (
    dx === 0 &&
    delta.y === 0 &&
    rot === 0 &&
    delta.scaleX === 1 &&
    delta.scaleY === 1
  ) {
    return modelToScene;
  }
  return modelToScene
    .translate(layer.pivotX + dx, layer.pivotY + delta.y)
    .rotate(rot)
    .scale(delta.scaleX, delta.scaleY)
    .translate(-layer.pivotX, -layer.pivotY);
}

/**
 * Evaluates G1 morphTargets + local control-point deformers for a single shape.
 * Fast-path returns the precompiled static Path2D with zero allocations when inactive.
 */
function resolveShapePath(
  shape: CompiledShape,
  shapeDeformers: readonly LayerDeformer[] | undefined,
  delta: LayerTransformDelta | undefined,
  mirrorX = false,
): Path2D {
  const hasMorphs = Boolean(delta?.morphs && shape.morphTargets);
  const hasDeformers = Boolean(delta?.deformers && shapeDeformers && shapeDeformers.length > 0);
  if (!hasMorphs && !hasDeformers) return shape.path;

  let activeMorphEntries: Array<[readonly PathCommand[], number]> | null = null;
  if (hasMorphs && delta?.morphs && shape.morphTargets) {
    for (const [name, weight] of Object.entries(delta.morphs)) {
      const targetCmds = shape.morphTargets[name];
      if (targetCmds && weight > 0) {
        if (!activeMorphEntries) activeMorphEntries = [];
        activeMorphEntries.push([targetCmds, clamp(weight, 0, 1)]);
      }
    }
  }

  let activeDeformers: Array<{ def: LayerDeformer; dx: number; dy: number }> | null = null;
  if (hasDeformers && delta?.deformers && shapeDeformers) {
    for (const def of shapeDeformers) {
      const vec = delta.deformers[def.id];
      if (vec && (vec.dx !== 0 || vec.dy !== 0)) {
        const limit = def.maxOffset ?? 80;
        const rawDx = mirrorX ? -vec.dx : vec.dx;
        const dx = clamp(rawDx, -limit, limit);
        const dy = clamp(vec.dy, -limit, limit);
        if (dx !== 0 || dy !== 0) {
          if (!activeDeformers) activeDeformers = [];
          activeDeformers.push({ def, dx, dy });
        }
      }
    }
  }

  if (!activeMorphEntries && !activeDeformers) return shape.path;

  // Clone base commands into mutable numeric arrays
  const mutable: Array<(string | number)[]> = shape.commands.map((cmd) => [...cmd]);

  // 1. Apply topology-paired morph target interpolation
  if (activeMorphEntries) {
    for (const [targetCmds, weight] of activeMorphEntries) {
      for (let ci = 0; ci < mutable.length; ci += 1) {
        const dst = mutable[ci];
        const base = shape.commands[ci];
        const tgt = targetCmds[ci];
        for (let k = 1; k < dst.length; k += 1) {
          dst[k] = (dst[k] as number) + ((tgt[k] as number) - (base[k] as number)) * weight;
        }
      }
    }
  }

  // 2. Apply local control-point deformers (8-direction flexible pulling)
  if (activeDeformers) {
    for (const { def, dx, dy } of activeDeformers) {
      for (const pt of def.points) {
        const dst = mutable[pt.commandIndex];
        if (!dst) continue;
        const xIdx = 1 + pt.coordIndex * 2;
        const yIdx = xIdx + 1;
        if (yIdx >= dst.length) continue;
        dst[xIdx] = (dst[xIdx] as number) + dx * (pt.weightX ?? 1);
        dst[yIdx] = (dst[yIdx] as number) + dy * (pt.weightY ?? 1);
      }
    }
  }

  return new Path2D(pathCommandsToSvg(mutable as unknown as readonly PathCommand[]));
}

function paintShapes(
  ctx: CanvasRenderingContext2D,
  shapes: readonly CompiledShape[],
  deformersByShape?: ReadonlyMap<number, readonly LayerDeformer[]>,
  delta?: LayerTransformDelta,
  mirrorX = false,
): void {
  for (let i = 0; i < shapes.length; i += 1) {
    const shape = shapes[i];
    const path = resolveShapePath(shape, deformersByShape?.get(i), delta, mirrorX);
    ctx.save();
    if (shape.opacity < 1) ctx.globalAlpha *= shape.opacity;
    if (shape.fill) {
      ctx.fillStyle = shape.fill;
      ctx.fill(path, shape.fillRule);
    }
    if (shape.stroke && shape.strokeWidth > 0) {
      ctx.strokeStyle = shape.stroke;
      ctx.lineWidth = shape.strokeWidth;
      ctx.lineCap = shape.lineCap;
      ctx.lineJoin = shape.lineJoin;
      ctx.stroke(path);
    }
    ctx.restore();
  }
}

function paintLayer(
  ctx: CanvasRenderingContext2D,
  member: CompiledMember,
  layer: CompiledLayer,
  deltas: ReadonlyMap<string, LayerTransformDelta>,
  mirrorX = false,
): DOMMatrix {
  const delta = deltas.get(layer.id);
  const matrix = buildLayerMatrix(member.modelToScene, layer, delta, mirrorX);
  ctx.save();
  if (delta && delta.opacity < 1) ctx.globalAlpha *= delta.opacity;
  ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
  paintShapes(ctx, layer.shapes, layer.deformersByShape, delta, mirrorX);
  ctx.restore();
  return matrix;
}

function resolvePropAnchorMatrix(
  member: CompiledMember,
  prop: { readonly anchor: string },
  layerDeltas: ReadonlyMap<string, LayerTransformDelta>,
  palmPoints: { left?: ScenePoint; right?: ScenePoint },
  mirrorX: boolean,
): DOMMatrix {
  if (prop.anchor === 'leftHand' && palmPoints.left) {
    return new DOMMatrix()
      .translate(palmPoints.left.x, palmPoints.left.y)
      .scale(member.scale);
  }
  if (prop.anchor === 'rightHand' && palmPoints.right) {
    return new DOMMatrix()
      .translate(palmPoints.right.x, palmPoints.right.y)
      .scale(member.scale);
  }
  if (prop.anchor === 'mouth' && member.anchors.mouth) {
    const headLayer = member.layersById.get('head');
    const headMatrix = buildLayerMatrix(member.modelToScene, headLayer, headLayer ? layerDeltas.get(headLayer.id) : undefined, mirrorX);
    return headMatrix.translate(member.anchors.mouth.x, member.anchors.mouth.y);
  }
  if (prop.anchor !== 'seat' && member.anchors.custom?.[prop.anchor]) {
    const pt = member.anchors.custom[prop.anchor];
    return member.modelToScene.translate(pt.x, pt.y);
  }
  return member.modelToScene;
}

function paintProp(
  ctx: CanvasRenderingContext2D,
  member: CompiledMember,
  prop: CompiledProp,
  sample: BehaviorSample,
  palmPoints: { left?: ScenePoint; right?: ScenePoint },
  mirrorX = false,
): void {
  const delta = sample.props.get(prop.id);
  const visible = delta?.visible !== undefined ? delta.visible >= 0.5 : prop.defaultVisible;
  if (!visible) return;
  if (delta && delta.opacity <= 0.001) return;

  const baseMatrix = resolvePropAnchorMatrix(member, prop, sample.layers, palmPoints, mirrorX);
  const dx = delta ? (mirrorX ? -delta.x : delta.x) : 0;
  const dy = delta ? delta.y : 0;
  const rot = delta ? (mirrorX ? -delta.rotationDeg : delta.rotationDeg) : 0;
  const sx = delta ? delta.scaleX : 1;
  const sy = delta ? delta.scaleY : 1;
  const matrix = baseMatrix
    .translate(prop.pivotX + dx, prop.pivotY + dy)
    .rotate(rot)
    .scale(sx, sy)
    .translate(-prop.pivotX, -prop.pivotY);

  ctx.save();
  if (delta && delta.opacity < 1) ctx.globalAlpha *= delta.opacity;
  ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
  paintShapes(ctx, prop.shapes);
  ctx.restore();
}

function paintAccessory(
  ctx: CanvasRenderingContext2D,
  member: CompiledMember,
  accessory: CompiledAccessory,
  selections: MemberFrame['accessories'],
  sample: BehaviorSample,
  palmPoints: { left?: ScenePoint; right?: ScenePoint },
  mirrorX = false,
): void {
  const override = selections?.[accessory.id];
  const enabled = override ? override.enabled : accessory.defaultEnabled;
  if (!enabled) return;

  const variantId = override?.variant ?? accessory.defaultVariant;
  const shapes = (variantId ? accessory.variantShapes.get(variantId) : undefined) ?? accessory.defaultShapes;

  let baseMatrix: DOMMatrix;
  if (accessory.layerId) {
    const targetLayer = member.layersById.get(accessory.layerId);
    const layerDelta = targetLayer ? sample.layers.get(targetLayer.id) : undefined;
    baseMatrix = buildLayerMatrix(member.modelToScene, targetLayer, layerDelta, mirrorX);
    if (accessory.anchor === 'mouth' && member.anchors.mouth) {
      baseMatrix = baseMatrix.translate(member.anchors.mouth.x, member.anchors.mouth.y);
    } else if (accessory.anchor !== 'seat' && member.anchors.custom?.[accessory.anchor]) {
      const pt = member.anchors.custom[accessory.anchor];
      baseMatrix = baseMatrix.translate(pt.x, pt.y);
    }
  } else {
    baseMatrix = resolvePropAnchorMatrix(member, accessory, sample.layers, palmPoints, mirrorX);
  }

  ctx.save();
  ctx.transform(baseMatrix.a, baseMatrix.b, baseMatrix.c, baseMatrix.d, baseMatrix.e, baseMatrix.f);
  paintShapes(ctx, shapes);
  ctx.restore();
}

function blinkOpennessAt(nowMs: number, intervalMs: number, durationMs: number): number {
  if (intervalMs <= 0 || durationMs <= 0) return 1;
  const phase = ((nowMs % intervalMs) + intervalMs) % intervalMs;
  if (phase >= durationMs) return 1;
  const half = durationMs * 0.5;
  return phase < half ? 1 - phase / half : (phase - half) / half;
}

function paintEyes(
  ctx: CanvasRenderingContext2D,
  member: CompiledMember,
  frame: MemberFrame,
  deltas: ReadonlyMap<string, LayerTransformDelta>,
  mirrorX = false,
): void {
  const headLayer = member.layersById.get('head');
  const headDelta = headLayer ? deltas.get(headLayer.id) : undefined;
  const matrix = buildLayerMatrix(member.modelToScene, headLayer, headDelta, mirrorX);
  const { eyes, anchors } = member;
  const open = blinkOpennessAt(frame.nowMs, eyes.blinkIntervalMs, eyes.blinkDurationMs);
  const gazeX = clamp((frame.gazeOffset?.x ?? 0) * 0.15, -eyes.gazeRange, eyes.gazeRange);
  const gazeY = clamp((frame.gazeOffset?.y ?? 0) * 0.2, -eyes.gazeRange, eyes.gazeRange);

  ctx.save();
  if (headDelta && headDelta.opacity < 1) ctx.globalAlpha *= headDelta.opacity;
  ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
  for (const pt of [anchors.leftEye, anchors.rightEye]) {
    const cx = pt.x + gazeX;
    const cy = pt.y + gazeY;
    if (open <= 0.12) {
      ctx.strokeStyle = eyes.color;
      ctx.lineWidth = Math.max(1.8, eyes.radiusX * 0.45);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - eyes.radiusX, cy);
      ctx.lineTo(cx + eyes.radiusX, cy);
      ctx.stroke();
    } else {
      const ry = Math.max(1.2, eyes.radiusY * open);
      ctx.fillStyle = eyes.color;
      oval(ctx, cx, cy, eyes.radiusX, ry);
      if (eyes.highlightColor && open > 0.55) {
        ctx.fillStyle = eyes.highlightColor;
        oval(ctx, cx - eyes.radiusX * 0.3, cy - ry * 0.32, eyes.radiusX * 0.32, ry * 0.3);
      }
    }
  }
  ctx.restore();
}

function clampReach(shoulder: ScenePoint, target: ScenePoint, maxReach: number): ScenePoint {
  const dx = target.x - shoulder.x;
  const dy = target.y - shoulder.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= maxReach || dist === 0) return target;
  const ratio = maxReach / dist;
  return { x: shoulder.x + dx * ratio, y: shoulder.y + dy * ratio };
}

function paintArm(
  ctx: CanvasRenderingContext2D,
  member: CompiledMember,
  side: 'left' | 'right',
  aimScene: ScenePoint | null,
  swing: number,
  handOverride?: HandOverrideDelta,
  mirrorX = false,
): ScenePoint {
  const { anchors, arms, modelToScene, scale } = member;
  const shoulderLocal = side === 'left' ? anchors.leftShoulder : anchors.rightShoulder;
  const restLocal = { x: shoulderLocal.x + (side === 'left' ? -8 : 8), y: shoulderLocal.y + 22 };
  const shoulder = modelToScene.transformPoint(shoulderLocal);
  const rest = modelToScene.transformPoint(restLocal);

  const reach = smoothStep(swing);
  let rawPalm = aimScene && reach > 0
    ? { x: mix(rest.x, aimScene.x, reach), y: mix(rest.y, aimScene.y, reach) }
    : rest;

  // G2: blend paw toward action-driven local hand target (e.g. lifting cup to mouth)
  if (handOverride && handOverride.blend > 0 && handOverride.x !== undefined && handOverride.y !== undefined) {
    const localX = mirrorX ? (member.seatX * 2 - handOverride.x) : handOverride.x;
    const overrideScene = modelToScene.transformPoint({ x: localX, y: handOverride.y });
    rawPalm = {
      x: mix(rawPalm.x, overrideScene.x, handOverride.blend),
      y: mix(rawPalm.y, overrideScene.y, handOverride.blend),
    };
  }

  const palm = clampReach(shoulder, rawPalm, arms.maxReach * scale);

  const armWidth = arms.width * scale;
  const strokeWidth = arms.strokeWidth * scale;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (arms.stroke && strokeWidth > 0) {
    ctx.strokeStyle = arms.stroke;
    ctx.lineWidth = armWidth + strokeWidth * 2;
    ctx.beginPath();
    ctx.moveTo(shoulder.x, shoulder.y);
    ctx.lineTo(palm.x, palm.y);
    ctx.stroke();
  }
  ctx.strokeStyle = arms.fill;
  ctx.lineWidth = armWidth;
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y);
  ctx.lineTo(palm.x, palm.y);
  ctx.stroke();

  // Draw paw silhouette at palm origin
  const pawShapes = side === 'left' ? arms.leftPawShapes : arms.rightPawShapes;
  const palmOrigin = side === 'left' ? anchors.leftPalmOrigin : anchors.rightPalmOrigin;
  ctx.translate(palm.x, palm.y);
  ctx.scale(scale, scale);
  ctx.translate(-palmOrigin.x, -palmOrigin.y);
  if (pawShapes && pawShapes.length > 0) {
    paintShapes(ctx, pawShapes);
  } else {
    ctx.fillStyle = arms.fill;
    oval(ctx, 0, 0, arms.pawRadius, arms.pawRadius * 0.9);
    if (arms.stroke && arms.strokeWidth > 0) {
      ctx.strokeStyle = arms.stroke;
      ctx.lineWidth = arms.strokeWidth;
      ctx.beginPath();
      ctx.ellipse(0, 0, arms.pawRadius, arms.pawRadius * 0.9, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
  return palm;
}

export function createVectorPackRuntime(packData: VectorPackData): VectorPackRuntime {
  const compiled: CompiledVectorPack = compileVectorPack(packData);
  const instanceId = allocateRuntimeInstanceId();
  const controller = new BehaviorController();
  let disposed = false;
  let lastSample: BehaviorSample = emptyBehaviorSample();
  let lastDrawnMemberId: string = compiled.members[0].id;

  let activeMembers: readonly [CompiledMember, CompiledMember] | null = compiled.members;
  const membersInfo: readonly [MemberInfo, MemberInfo] = [
    { id: compiled.members[0].id, name: compiled.members[0].name, actions: compiled.members[0].actions },
    { id: compiled.members[1].id, name: compiled.members[1].name, actions: compiled.members[1].actions },
  ];

  function requireCompiledMember(memberId: string): CompiledMember {
    if (!activeMembers) throw new Error(`VectorPackRuntime "${compiled.id}" has been disposed`);
    const found = activeMembers[0].id === memberId ? activeMembers[0]
      : activeMembers[1].id === memberId ? activeMembers[1] : null;
    if (!found) throw new Error(`Unknown memberId "${memberId}" in pack "${compiled.id}"`);
    return found;
  }

  function deviceThemeFor(memberId: string): DeviceTheme {
    return requireCompiledMember(memberId).deviceTheme;
  }

  function transitionHoldUntil(transition: MemberTransitionFrame): number {
    if (transition.kind === 'handoff') {
      const matched = compiled.handoffs.find(
        (h) => h.from === transition.fromMemberId && h.to === transition.toMemberId,
      );
      if (!matched) return 0;
      const intervals = matched.holdIntervals
        ?? (isTimelineBehavior(matched.behavior) ? matched.behavior.holdIntervals : undefined);
      return holdDeadlineInIntervals(intervals, transition.elapsedMs);
    }
    const member = requireCompiledMember(transition.memberId ?? lastDrawnMemberId);
    const lifecycle = member.actions.find((a) => a.triggers.some((t) => t.type === transition.kind));
    if (lifecycle && isTimelineBehavior(lifecycle.behavior)) {
      return holdDeadlineInIntervals(lifecycle.behavior.holdIntervals, transition.elapsedMs);
    }
    return 0;
  }

  interface ResolvedFramePlan {
    readonly primarySample: BehaviorSample;
    readonly mirrorX: boolean;
    readonly partner?: {
      readonly member: CompiledMember;
      readonly sample: BehaviorSample;
    };
  }

  function resolveFramePlan(member: CompiledMember, frame: MemberFrame): ResolvedFramePlan {
    const flipped = frame.facing === 'right';
    if (frame.transition) {
      if (frame.transition.kind === 'handoff') {
        const { fromMemberId, toMemberId, elapsedMs } = frame.transition;
        const matched = compiled.handoffs.find(
          (h) => h.from === fromMemberId && h.to === toMemberId,
        );
        if (matched && isTimelineBehavior(matched.behavior)) {
          const mirrorX = flipped && matched.mirrorOnFlip !== false && matched.behavior.mirrorOnFlip !== false;
          const primarySample = evaluateTimelineBehaviorSample(matched.behavior, elapsedMs).sample;
          if (matched.partnerBehavior) {
            const partnerMember = requireCompiledMember(toMemberId);
            const partnerSample = evaluateTimelineBehaviorSample(matched.partnerBehavior, elapsedMs).sample;
            return {
              primarySample,
              mirrorX,
              partner: { member: partnerMember, sample: partnerSample },
            };
          }
          return { primarySample, mirrorX };
        }
        return { primarySample: emptyBehaviorSample(), mirrorX: false };
      }
      const triggerType = frame.transition.kind;
      const lifecycle = member.actions.find((a) => a.triggers.some((t) => t.type === triggerType));
      if (lifecycle && isTimelineBehavior(lifecycle.behavior)) {
        const mirrorX = flipped && lifecycle.behavior.mirrorOnFlip !== false;
        return {
          primarySample: evaluateTimelineBehaviorSample(lifecycle.behavior, frame.transition.elapsedMs).sample,
          mirrorX,
        };
      }
      return { primarySample: emptyBehaviorSample(), mirrorX: false };
    }

    if (frame.activeAction) {
      const action = member.actions.find((a) => a.id === frame.activeAction!.id);
      if (action && isTimelineBehavior(action.behavior)) {
        const mirrorX = flipped && action.behavior.mirrorOnFlip === true;
        return {
          primarySample: evaluateTimelineBehaviorSample(action.behavior, frame.activeAction.elapsedMs).sample,
          mirrorX,
        };
      }
    }

    return { primarySample: controller.sampleFull(frame.nowMs), mirrorX: false };
  }

  function drawMember(ctx: CanvasRenderingContext2D, frame: MemberFrame): readonly HitRegion[] {
    lastDrawnMemberId = frame.memberId;
    const primaryMember = frame.transition?.kind === 'handoff'
      ? requireCompiledMember(frame.transition.fromMemberId)
      : requireCompiledMember(frame.memberId);
    const plan = resolveFramePlan(primaryMember, frame);
    const { primarySample: sample, mirrorX, partner } = plan;
    lastSample = sample;

    const sceneTransform = ctx.getTransform();
    const layerMatrices = new Map<string, DOMMatrix>();
    const theme = primaryMember.deviceTheme;
    const { workstation } = frame;
    const primaryPalms: { left?: ScenePoint; right?: ScenePoint } = {};
    const partnerPalms: { left?: ScenePoint; right?: ScenePoint } = {};

    // 1. Behind-desk layers & behind-desk props (clipped cleanly above keyboard back edge)
    ctx.save();
    clipAboveKeyboard(ctx, 20);
    for (const layer of primaryMember.behindDeskLayers) {
      layerMatrices.set(layer.id, paintLayer(ctx, primaryMember, layer, sample.layers, mirrorX));
    }
    for (const prop of primaryMember.behindDeskProps) {
      paintProp(ctx, primaryMember, prop, sample, primaryPalms, mirrorX);
    }
    for (const acc of primaryMember.behindDeskAccessories) {
      paintAccessory(ctx, primaryMember, acc, frame.accessories, sample, primaryPalms, mirrorX);
    }
    if (partner) {
      for (const layer of partner.member.behindDeskLayers) {
        paintLayer(ctx, partner.member, layer, partner.sample.layers, mirrorX);
      }
      for (const prop of partner.member.behindDeskProps) {
        paintProp(ctx, partner.member, prop, partner.sample, partnerPalms, mirrorX);
      }
      for (const acc of partner.member.behindDeskAccessories) {
        paintAccessory(ctx, partner.member, acc, frame.partnerAccessories, partner.sample, partnerPalms, mirrorX);
      }
    }
    ctx.restore();

    // 2. Host-shared workstation (keyboard + mouse using DeviceTheme, zero bear renderer calls)
    drawKeyboard(
      ctx,
      workstation.pressDepths as ReadonlyMap<KeyPlacement, number>,
      theme,
      workstation.devicesFacePet,
      workstation.keyboardLayout,
    );
    drawMouse(
      ctx,
      workstation.mouse,
      theme.mouse === 'pink',
      workstation.devicesFacePet,
      workstation.mouseButtons ?? emptyMouseButtonDepths,
    );

    // 3. Front layers + eyes + front props
    for (const layer of primaryMember.frontLayers) {
      layerMatrices.set(layer.id, paintLayer(ctx, primaryMember, layer, sample.layers, mirrorX));
    }
    paintEyes(ctx, primaryMember, frame, sample.layers, mirrorX);
    for (const prop of primaryMember.frontProps) {
      paintProp(ctx, primaryMember, prop, sample, primaryPalms, mirrorX);
    }
    for (const acc of primaryMember.frontAccessories) {
      paintAccessory(ctx, primaryMember, acc, frame.accessories, sample, primaryPalms, mirrorX);
    }
    if (partner) {
      for (const layer of partner.member.frontLayers) {
        paintLayer(ctx, partner.member, layer, partner.sample.layers, mirrorX);
      }
      paintEyes(ctx, partner.member, frame, partner.sample.layers, mirrorX);
      for (const prop of partner.member.frontProps) {
        paintProp(ctx, partner.member, prop, partner.sample, partnerPalms, mirrorX);
      }
      for (const acc of partner.member.frontAccessories) {
        paintAccessory(ctx, partner.member, acc, frame.partnerAccessories, partner.sample, partnerPalms, mirrorX);
      }
    }

    // 4. Arms & paws above desk/keyboard (clamped to maxReach, supporting G2 hand overrides)
    primaryPalms.left = paintArm(ctx, primaryMember, 'left', frame.leftPaw?.aim ?? null, frame.leftPaw?.swing ?? 0, sample.hands.left, mirrorX);
    primaryPalms.right = paintArm(ctx, primaryMember, 'right', frame.rightPaw?.aim ?? null, frame.rightPaw?.swing ?? 0, sample.hands.right, mirrorX);
    if (partner) {
      partnerPalms.left = paintArm(ctx, partner.member, 'left', null, 0, partner.sample.hands.left, mirrorX);
      partnerPalms.right = paintArm(ctx, partner.member, 'right', null, 0, partner.sample.hands.right, mirrorX);
    }

    // 5. Overlay layers + overlay props (props can anchor to leftHand / rightHand / mouth / seat)
    for (const layer of primaryMember.overlayLayers) {
      layerMatrices.set(layer.id, paintLayer(ctx, primaryMember, layer, sample.layers, mirrorX));
    }
    for (const prop of primaryMember.overlayProps) {
      paintProp(ctx, primaryMember, prop, sample, primaryPalms, mirrorX);
    }
    for (const acc of primaryMember.overlayAccessories) {
      paintAccessory(ctx, primaryMember, acc, frame.accessories, sample, primaryPalms, mirrorX);
    }
    if (partner) {
      for (const layer of partner.member.overlayLayers) {
        paintLayer(ctx, partner.member, layer, partner.sample.layers, mirrorX);
      }
      for (const prop of partner.member.overlayProps) {
        paintProp(ctx, partner.member, prop, partner.sample, partnerPalms, mirrorX);
      }
      for (const acc of partner.member.overlayAccessories) {
        paintAccessory(ctx, partner.member, acc, frame.partnerAccessories, partner.sample, partnerPalms, mirrorX);
      }
    }

    // 6. Build HitRegion[] ONLY for hitAreas bound to registered pointer triggers
    if (frame.transition || primaryMember.registeredPointerAreas.size === 0) {
      return [];
    }
    const regions: HitRegion[] = [];
    for (const area of primaryMember.hitAreas) {
      if (!primaryMember.registeredPointerAreas.has(area.id)) continue;
      const localToScene = area.layerId
        ? (layerMatrices.get(area.layerId) ?? buildLayerMatrix(primaryMember.modelToScene, primaryMember.layersById.get(area.layerId), sample.layers.get(area.layerId), mirrorX))
        : primaryMember.modelToScene;
      regions.push({
        id: area.id,
        path: area.path,
        transform: sceneTransform.multiply(localToScene),
      });
    }
    return regions;
  }

  return {
    id: compiled.id,
    instanceId,
    members: membersInfo,
    handoffs: compiled.handoffs,
    controller,
    get disposed() {
      return disposed;
    },
    lastSampledDeltas() {
      return lastSample.layers;
    },
    lastSampledBehavior() {
      return lastSample;
    },
    deviceThemeFor,
    modelScale: (memberId) => requireCompiledMember(memberId).scale,
    nextBlinkDelay(memberId, nowMs) {
      const { blinkIntervalMs: interval, blinkDurationMs: duration } = requireCompiledMember(memberId).eyes;
      const phase = nowMs % interval;
      // Sleep between blinks, then sample both halves and the final open frame.
      if (phase >= duration) return interval - phase;
      return Math.min(24, duration / 3, duration - phase);
    },
    drawMember,
    transitionHoldUntil,
    releaseLayers(keepKeyboard = false) {
      releaseKeyboardLayer(keepKeyboard);
    },
    dispose() {
      disposed = true;
      controller.reset();
      lastSample = emptyBehaviorSample();
      activeMembers = null;
      releaseKeyboardLayer(false);
    },
  };
}
