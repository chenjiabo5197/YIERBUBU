import type { Character } from './bearScene';
import {
  bell, clamp, clipAboveKeyboard, easeInOutCubic, easeOutCubic, fillRoundRect, mix, oval, plateau, smoothStep,
} from './drawUtils';

export const noodleEnterMs = 1_650;
const noodleCycleMs = 300; // 还原 676.gif 3 帧 × 100ms 嗦面循环节拍
const noodleCycles = 15;
const noodleExitMs = 950;
export const noodleDurationMs = noodleEnterMs + noodleCycleMs * noodleCycles;

export interface NoodlePose {
  armReach: number;
  cupLift: number;
  forkScoopX: number;
  forkScoopY: number;
  forkAngle: number;
  noodleToMouth: number;
  noodleAlpha: number;
  noodleTailPull: number;
  mouthLatch: number;
  wavePhase: number;
  earLift: number;
  cheekPuff: number;
  blink: number;
  headNod: number;
  tickAlpha: number;
  tickStep: number;
}

const ink = '#48241c';
const furColors: Record<Character, string> = {
  一二: '#fffefd',
  布布: '#e4ad92',
};

const cupYellow = '#fed275';
const cupLabelSalmon = '#feab88';
const noodleYellow = '#fdde88';
const forkCyan = '#a1ecf9';
const narutoPink = '#f29b9c';
const eggYellow = '#fee17c';
const scallionGreen = '#9eb67e';

const cupTopHW = 25.0;
const cupBotHW = 19.6;
const cupTopY = -12.8;
const cupBotY = 14.0;

const cupBodyPath = new Path2D();
cupBodyPath.moveTo(-cupTopHW, cupTopY);
cupBodyPath.quadraticCurveTo(0, cupTopY + 3.6, cupTopHW, cupTopY);
cupBodyPath.lineTo(cupBotHW + 1.2, cupBotY - 3.6);
cupBodyPath.quadraticCurveTo(cupBotHW, cupBotY + 0.5, cupBotHW - 4.6, cupBotY + 1.5);
cupBodyPath.quadraticCurveTo(0, cupBotY + 3.0, -cupBotHW + 4.6, cupBotY + 1.5);
cupBodyPath.quadraticCurveTo(-cupBotHW, cupBotY + 0.5, -cupBotHW - 1.2, cupBotY - 3.6);
cupBodyPath.closePath();

const cupRimBackPath = new Path2D();
cupRimBackPath.moveTo(-cupTopHW, cupTopY);
cupRimBackPath.quadraticCurveTo(0, cupTopY - 4.6, cupTopHW, cupTopY);
cupRimBackPath.quadraticCurveTo(0, cupTopY + 3.6, -cupTopHW, cupTopY);
cupRimBackPath.closePath();

const forkPath = new Path2D(`
  M 17.2 -4.5
  C 21.2 -4.5 21.4 4.5 17.2 4.5
  L -5.0 4.2
  C -6.4 9.4 -11.6 11.4 -17.4 10.6
  C -21.2 10.0 -24.0 8.2 -23.8 5.8
  C -23.6 4.5 -22.0 3.6 -20.0 3.2
  C -23.2 3.0 -25.6 1.5 -25.4 -0.4
  C -25.2 -2.3 -23.0 -3.6 -20.0 -3.9
  C -22.0 -4.3 -23.6 -5.2 -23.8 -6.5
  C -24.0 -8.9 -21.0 -10.3 -17.2 -10.6
  C -11.4 -11.0 -6.4 -8.6 -5.0 -4.0
  Z
`);
const forkTipLocal = { x: -19.2, y: 0 };

const leftHugPawPath = new Path2D(`
  M 74.8 144.2
  C 69.2 144.2 65.2 149.4 65.2 155.4
  C 65.2 161.2 69.2 165.4 75.4 165.4
  C 81.2 165.4 84.4 161.4 84.4 155.6
  C 84.4 149.2 80.6 144.2 74.8 144.2 Z
`);

function buildNoodleTorsoPaths(armReach: number): { edge: Path2D; torso: Path2D } {
  const k = smoothStep(armReach);
  const leftTopX = mix(82.0, 76.5, k);
  const leftTopY = mix(149.0, 147.5, k);
  const rightTopX = mix(157.0, 168.5, k);
  const rightTopY = mix(145.5, 148.0, k);

  const edge = new Path2D();
  edge.moveTo(leftTopX, leftTopY);
  edge.bezierCurveTo(
    mix(80.5, 75.8, k), mix(159.0, 157.0, k),
    mix(76.0, 75.4, k), mix(182.0, 174.0, k),
    mix(79.5, 75.2, k), 200.0,
  );
  edge.lineTo(mix(150.0, 176.8, k), 200.0);
  edge.bezierCurveTo(
    mix(166.0, 175.8, k), mix(182.0, 178.0, k),
    mix(171.0, 172.8, k), mix(158.0, 161.0, k),
    rightTopX, rightTopY,
  );

  const torso = new Path2D(edge);
  torso.bezierCurveTo(136.0, 140.0, 102.0, 140.0, leftTopX, leftTopY);
  torso.closePath();
  return { edge, torso };
}

const fullNoodleTorso = buildNoodleTorsoPaths(1);

export function drawNoodleTorso(ctx: CanvasRenderingContext2D, armReach: number): Path2D {
  const { edge, torso } = armReach >= 0.999 ? fullNoodleTorso : buildNoodleTorsoPaths(armReach);
  ctx.fill(torso);
  ctx.stroke(edge);
  return torso;
}

export function noodlePoseAt(elapsedMs: number): NoodlePose {
  if (elapsedMs < noodleEnterMs) {
    const p = clamp(elapsedMs / noodleEnterMs, 0, 1);
    const armReach = easeInOutCubic(p / 0.34);
    const cupLift = easeOutCubic((p - 0.08) / 0.30);
    const dip = easeInOutCubic((p - 0.36) / 0.19);
    const liftUp = easeInOutCubic((p - 0.55) / 0.25);
    const settle = easeInOutCubic((p - 0.80) / 0.20);

    const scoopToCupX = mix(0, -10.0, dip);
    const scoopToMouthX = mix(scoopToCupX, -8.5, liftUp);
    const forkScoopX = mix(scoopToMouthX, 0, settle);

    const scoopToCupY = mix(0, -1.5, dip);
    const scoopToMouthY = mix(scoopToCupY, -17.0, liftUp);
    const forkScoopY = mix(scoopToMouthY, 0, settle);

    const angleDip = mix(-0.38, -0.52, dip);
    const angleLift = mix(angleDip, 0.26, liftUp);
    const forkAngle = mix(angleLift, -0.38, settle);

    return {
      armReach,
      cupLift,
      forkScoopX,
      forkScoopY,
      forkAngle,
      noodleToMouth: smoothStep((p - 0.77) / 0.14),
      noodleAlpha: smoothStep((p - 0.54) / 0.09),
      noodleTailPull: 0,
      mouthLatch: smoothStep((p - 0.76) / 0.12),
      wavePhase: liftUp * 1.4,
      earLift: 0,
      cheekPuff: 0,
      blink: 0,
      headNod: bell(p, 0.36, 0.69, 0.88),
      tickAlpha: smoothStep((p - 0.88) / 0.12),
      tickStep: 0,
    };
  }

  const activeMs = elapsedMs - noodleEnterMs;
  const wavePhase = 1.4 + (activeMs / noodleCycleMs) * Math.PI * 2;
  const cyclePhase = (activeMs % noodleCycleMs) / noodleCycleMs;
  const pulse = bell(cyclePhase, 0.12, 0.48, 0.86);
  const blinkCycle = activeMs % 1_600;
  const blink = plateau(blinkCycle, 1_240, 1_285, 1_355, 1_405);
  const tickStep = Math.floor(activeMs / 100) % 3;
  const forkBob = Math.sin(wavePhase);

  return {
    armReach: 1,
    cupLift: 1,
    forkScoopX: -forkBob * 0.3,
    forkScoopY: -forkBob * 0.35,
    forkAngle: -0.38 - forkBob * 0.02,
    noodleToMouth: 1,
    noodleAlpha: 1,
    noodleTailPull: 0,
    mouthLatch: 1,
    wavePhase,
    earLift: pulse,
    cheekPuff: pulse,
    blink,
    headNod: 0,
    tickAlpha: 1,
    tickStep,
  };
}

export function noodleExitPoseAt(exitElapsedMs: number, from: NoodlePose): NoodlePose | null {
  const lifted = from.cupLift > 0.12;
  const duration = lifted ? noodleExitMs : 260;
  if (exitElapsedMs >= duration) return null;

  const p = clamp(exitElapsedMs / duration, 0, 1);
  if (!lifted) {
    const keep = 1 - smoothStep(p);
    return {
      ...from,
      armReach: from.armReach * keep,
      cupLift: from.cupLift * keep,
      noodleAlpha: 0,
      mouthLatch: 0,
      earLift: 0,
      cheekPuff: 0,
      blink: 0,
      headNod: 0,
      tickAlpha: 0,
    };
  }

  const hasNoodles = from.noodleAlpha > 0.05 && from.noodleToMouth > 0.4;
  const tailPull = hasNoodles ? easeInOutCubic(p / 0.36) : 1;
  const noodleAlpha = hasNoodles ? from.noodleAlpha * (1 - smoothStep((p - 0.30) / 0.08)) : 0;
  const latchFade = hasNoodles ? 1 - smoothStep((p - 0.30) / 0.12) : 1 - smoothStep(p / 0.22);
  const tickFade = 1 - smoothStep(p / 0.26);
  const pulseFade = 1 - smoothStep(p / 0.32);

  const dropStart = hasNoodles ? 0.32 : 0.06;
  const dropSpan = 1.0 - dropStart;
  const cupLift = from.cupLift * (1 - easeInOutCubic((p - dropStart) / (dropSpan * 0.80)));
  const armReach = from.armReach * (1 - easeInOutCubic((p - dropStart - 0.04) / (dropSpan * 0.94)));
  const forkReset = 1 - smoothStep(p / 0.28);

  return {
    armReach,
    cupLift,
    forkScoopX: from.forkScoopX * forkReset,
    forkScoopY: from.forkScoopY * forkReset,
    forkAngle: mix(-0.38, from.forkAngle, forkReset),
    noodleToMouth: from.noodleToMouth,
    noodleAlpha,
    noodleTailPull: Math.max(from.noodleTailPull, tailPull),
    mouthLatch: from.mouthLatch * latchFade,
    wavePhase: from.wavePhase + p * 7.5,
    earLift: from.earLift * pulseFade,
    cheekPuff: from.cheekPuff * pulseFade,
    blink: 0,
    headNod: from.headNod * pulseFade,
    tickAlpha: from.tickAlpha * tickFade,
    tickStep: from.tickStep,
  };
}

function drawNarutomaki(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = narutoPink;
  ctx.lineWidth = Math.max(1.0, r * 0.28);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= 22; i++) {
    const t = i / 22;
    const angle = t * Math.PI * 3.3 + 0.4;
    const rr = t * r * 0.68;
    const px = Math.cos(angle) * rr;
    const py = Math.sin(angle) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();
}

function drawCupLabelToppings(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = cupLabelSalmon;
  oval(ctx, -0.4, 3.2, 14.5, 6.5);

  ctx.fillStyle = eggYellow;
  oval(ctx, 2.8, 0.0, 2.6, 2.3);
  oval(ctx, -3.1, 1.2, 2.8, 2.5);

  drawNarutomaki(ctx, 5.4, 3.8, 3.4);
  drawNarutomaki(ctx, 1.8, 5.2, 3.5);

  ctx.fillStyle = scallionGreen;
  oval(ctx, -2.2, 4.2, 1.15, 1.0);
  oval(ctx, -7.2, 5.4, 1.05, 0.92);
  oval(ctx, -8.6, 1.8, 0.92, 0.85);
  oval(ctx, 5.2, 7.2, 0.85, 0.78);
}

function drawNoodleStrands(
  ctx: CanvasRenderingContext2D,
  topX: number,
  topY: number,
  botX: number,
  botY: number,
  phase: number,
  tailPull: number,
  alpha: number,
): void {
  if (alpha <= 0.02) return;
  const effectiveBotY = mix(botY, topY + 1.5, tailPull);
  const effectiveBotX = mix(botX, topX, tailPull);
  const height = effectiveBotY - topY;
  if (height <= 2.2) return;

  ctx.save();
  ctx.globalAlpha *= alpha;

  const steps = 18;
  const halfWidthTop = 6.6;
  const halfWidthBot = mix(8.2, 4.2, tailPull);
  const offsets = [-1, -1 / 3, 1 / 3, 1];
  const waveCycles = Math.max(0.45, 1.45 * (height / 23));

  const sampleX = (t: number, slot: number): number => {
    const cx = mix(topX, effectiveBotX, t);
    const hw = mix(halfWidthTop, halfWidthBot, t);
    const env = smoothStep(t / 0.18) * (0.76 + 0.24 * Math.sin(t * Math.PI));
    const amp = 2.05 * env * Math.min(1, height / 14);
    const wave = -Math.sin(t * Math.PI * 2 * waveCycles + phase) * amp;
    const extra = slot > 0.5 ? -Math.sin(t * Math.PI * 2 * waveCycles + phase - 0.35) * 0.45 * env : 0;
    return cx + slot * hw + wave + extra;
  };

  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = sampleX(t, offsets[0]);
    const y = mix(topY, effectiveBotY, t);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const x = sampleX(t, offsets[3]);
    const y = mix(topY, effectiveBotY, t);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = noodleYellow;
  ctx.fill();

  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let s = 0; s < offsets.length; s++) {
    const slot = offsets[s];
    ctx.lineWidth = s === 0 || s === 3 ? 2.65 : 2.05;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = sampleX(t, slot);
      const y = mix(topY, effectiveBotY, t);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawLeftCupHuggingArm(
  ctx: CanvasRenderingContext2D,
  fur: string,
  lift: number,
  cupLiftY: number,
): void {
  const alpha = smoothStep(lift / 0.34);
  if (alpha <= 0.01) return;

  ctx.save();
  ctx.translate(0, cupLiftY);
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = fur;
  ctx.fill(leftHugPawPath);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(leftHugPawPath);
  ctx.restore();
}

function drawRightForkHuggingArm(
  ctx: CanvasRenderingContext2D,
  fur: string,
  lift: number,
  scoopX: number,
  scoopY: number,
): void {
  const alpha = smoothStep(lift / 0.42);
  if (alpha <= 0.01) return;

  const liftOffset = (1 - lift) * 28;
  const raise = Math.max(0, -scoopY);
  const raiseRatio = clamp(raise / 18);

  const shX = 169.0;
  const shY = 148.2;

  const frontX = 134.2 + scoopX;
  const frontY = 151.2 + scoopY + liftOffset;
  const apexX = 146.8 + scoopX * 0.92;
  const apexY = 138.8 + scoopY + liftOffset;
  const endX = 149.0 + scoopX * 0.72;
  const endY = 163.8 + scoopY * 0.90 + liftOffset;

  const dipX = mix(162.2, 159.8 + scoopX * 0.3, raiseRatio);
  const dipY = mix(148.6, 145.0 + scoopY * 0.42, raiseRatio) + liftOffset * 0.45;

  ctx.save();
  ctx.globalAlpha *= alpha;

  // 共享轮廓曲线：先铺满右侧胸腹与胖爪底色（严格收在躯干外描边内侧），再单次描出开放外边线。
  const traceArmContour = (startX: number, startY: number) => {
    ctx.moveTo(startX, startY);
    ctx.bezierCurveTo(shX - 2.6, shY + 1.0 * (1 - raiseRatio), dipX + 2.4, dipY + 1.0 * (1 - raiseRatio), dipX - 2.0, dipY - 1.2);
    ctx.bezierCurveTo(dipX - 6.8, dipY - 4.0, apexX + 6.4, apexY, apexX, apexY);
    ctx.bezierCurveTo(apexX - 7.8, apexY, frontX - 0.8, frontY - 7.4, frontX, frontY);
    ctx.bezierCurveTo(frontX + 0.8, frontY + 8.4, endX - 8.2, endY + 0.6, endX, endY);
  };

  ctx.beginPath();
  traceArmContour(shX, shY);
  ctx.lineTo(shX - 0.6, Math.max(168, endY + 2));
  ctx.lineTo(shX - 0.6, shY + 1.5);
  ctx.closePath();
  ctx.fillStyle = fur;
  ctx.fill();

  ctx.beginPath();
  traceArmContour(shX - 0.4, shY + 0.4);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

export function drawNoodleEye(ctx: CanvasRenderingContext2D, cx: number, cy: number, blink: number): void {
  ctx.fillStyle = ink;
  if (blink > 0.4) {
    fillRoundRect(ctx, cx - 7.6, cy - 1.55, 15.2, 3.1, 1.55);
    return;
  }
  const rx = mix(6.9, 7.5, blink * 2);
  const ry = mix(7.2, 2.2, blink * 2);
  oval(ctx, cx, cy, rx, ry);
}

export function drawNoodleCupAndArms(
  ctx: CanvasRenderingContext2D,
  character: Character,
  pose: NoodlePose,
  headTransform: DOMMatrix,
  bearToScene: DOMMatrix,
): void {
  if (pose.cupLift <= 0.005) return;
  const fur = furColors[character];
  const { cupLift: lift } = pose;

  ctx.save();
  clipAboveKeyboard(ctx, -0.8);
  ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);

  const cupLiftY = (1 - lift) * 34;
  const armLiftY = (1 - lift) * 28;
  const cupX = 106.0;
  const cupY = 149.2 + cupLiftY;
  const cupRot = 0.012;

  const forkGripX = 139.0 + pose.forkScoopX;
  const forkGripY = 147.2 + armLiftY + pose.forkScoopY;
  const forkRot = pose.forkAngle;

  const cosF = Math.cos(forkRot);
  const sinF = Math.sin(forkRot);
  const forkTipX = forkGripX + forkTipLocal.x * cosF - forkTipLocal.y * sinF;
  const forkTipY = forkGripY + forkTipLocal.x * sinF + forkTipLocal.y * cosF;

  const mouthWorld = headTransform.transformPoint({ x: 111.0, y: 112.8 });
  const noodleTopX = mix(forkTipX, mouthWorld.x, pose.noodleToMouth);
  const noodleTopY = mix(forkTipY, mouthWorld.y + 0.5, pose.noodleToMouth);
  const noodleBotX = cupX + 4.4;
  const noodleBotY = cupY + cupTopY + 1.8;

  const drawFork = () => {
    ctx.save();
    ctx.globalAlpha *= smoothStep(lift / 0.32);
    ctx.translate(forkGripX, forkGripY);
    ctx.rotate(forkRot);
    ctx.fillStyle = forkCyan;
    ctx.fill(forkPath);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(forkPath);
    ctx.restore();
  };

  if (lift > 0.005) {
    ctx.save();
    ctx.translate(cupX, cupY);
    ctx.rotate(cupRot);
    ctx.fillStyle = '#ffffff';
    ctx.fill(cupRimBackPath);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(cupRimBackPath);
    ctx.restore();

    const scoopingNoodles = pose.noodleAlpha > 0.02 && pose.noodleToMouth < 0.85;
    if (scoopingNoodles) drawFork();

    drawNoodleStrands(
      ctx,
      noodleTopX,
      noodleTopY,
      noodleBotX,
      noodleBotY,
      pose.wavePhase,
      pose.noodleTailPull,
      pose.noodleAlpha,
    );

    ctx.save();
    ctx.translate(cupX, cupY);
    ctx.rotate(cupRot);
    ctx.fillStyle = cupYellow;
    ctx.fill(cupBodyPath);

    ctx.save();
    ctx.clip(cupBodyPath);
    drawCupLabelToppings(ctx);
    ctx.restore();

    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(cupBodyPath);
    ctx.restore();

    if (!scoopingNoodles) drawFork();
  }

  drawLeftCupHuggingArm(ctx, fur, lift, cupLiftY);
  drawRightForkHuggingArm(ctx, fur, lift, pose.forkScoopX, pose.forkScoopY);

  ctx.restore();

  if (pose.mouthLatch >= 0.45) {
    ctx.save();
    ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);
    ctx.transform(headTransform.a, headTransform.b, headTransform.c, headTransform.d, headTransform.e, headTransform.f);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.0;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const pinch = pose.cheekPuff * 0.7;
    const my = 112.6;
    ctx.beginPath();
    ctx.moveTo(118.6 - pinch, my - 2.6);
    ctx.quadraticCurveTo(117.8 - pinch, my + 0.6, 118.9 - pinch, my + 3.0);
    ctx.moveTo(118.0 - pinch, my + 0.1);
    ctx.quadraticCurveTo(114.5, my + 1.3, 111.0, my - 0.6);
    ctx.quadraticCurveTo(107.5, my + 1.3, 104.0 + pinch, my - 0.2);
    ctx.quadraticCurveTo(103.0 + pinch, my - 1.0, 103.2 + pinch, my - 2.2);
    ctx.stroke();
    ctx.restore();
  }

  if (pose.tickAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha *= pose.tickAlpha;
    ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);
    ctx.transform(headTransform.a, headTransform.b, headTransform.c, headTransform.d, headTransform.e, headTransform.f);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    const puff = pose.cheekPuff;
    const jiggle = pose.tickStep === 1 ? -0.9 : pose.tickStep === 2 ? 0.6 : 0;
    const isBubu = character === '布布';
    const lx = (isBubu ? 37.5 : 39.2) - puff * 2.0;
    const rx = (isBubu ? 208.0 : 200.5) + puff * 1.6;

    ctx.beginPath();
    ctx.moveTo(lx + jiggle * 0.4, 130.5 - jiggle * 0.6);
    ctx.lineTo(lx + 2.8 + jiggle * 0.4, 135.2 - jiggle * 0.6);
    ctx.moveTo(rx - jiggle * 0.4, 129.0 + jiggle);
    ctx.lineTo(rx - 3.3 - jiggle * 0.4, 134.8 + jiggle);
    ctx.moveTo(rx + 4.4 - jiggle * 0.5, 132.2 + jiggle);
    ctx.lineTo(rx + 0.9 - jiggle * 0.5, 138.0 + jiggle);
    ctx.stroke();
    ctx.restore();
  }
}
