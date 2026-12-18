import { resolveAirPodsMaxColor, type AirPodsMaxColor } from './accessories';
import { drawAirPodsMaxCups, drawAirPodsMaxHeadband } from './airpodsMax';
import {
  beginKeyboard, drawKeyboard, finishKeyboard, keyboardCenterX, keyboardLeftAt, referenceKeyPoint,
  releaseKeyboardLayer, type Facing, type Hand, type KeyboardLayout, type KeyPlacement,
} from './keyboard';
import { drawMouse, mouseHome, type MouseButtonDepths, type MousePosition } from './mouse';
import { drawSwivelChair, type ChairMotion } from './swivelChair';
import { drawChairFeet, drawChairHands, drawChairTorso, seatedWeight } from './chairLimbs';
import { clipAboveDesk, deskBackY, drawFishingDesk, drawFishingFeet, drawScoopingFish } from './fishing';
import {
  drawBobaCupAndArms, drawBobaEye, drawMorphEye, drawPhoneAndPaws, drawPhoneBrows, drawRightFoldedForearm,
  drawShockSparks, drawSleepMouth, drawSleepTorsoAndLeftArm, drawTeaEye, drawTeaMouth, drawTeaMugAndArms, drawZzz,
  type BearIdlePose,
} from './idleActions';
import { clamp, clipAboveKeyboard, keyboardBackY, mix, oval, smoothStep } from './drawUtils';
import { drawWhistleEye, drawWhistleMouth, drawWhistleNotes } from './whistle';
import { drawNosePickEye, drawNosePickMouth, drawNosePickPaw } from './nosePick';
import { drawNoodleCupAndArms, drawNoodleEye, drawNoodleTorso } from './noodle';
import { drawDrumstickOverlay } from './drumstick';

export type TypingExpression = 'classic' | 'focus' | 'eyeRoll';

export const scene = { width: 600, height: 500 };

export const ink = '#48241c';
export const colors = {
  一二: { fur: '#fffefd', blush: '#ffc2bb' },
  布布: { fur: '#e4ad92', blush: '#feca8c' },
};
export type Character = keyof typeof colors;
export const outlineWidth = 3.6;
export const bearToScene = new DOMMatrix()
  .translate(keyboardCenterX - 7, 318)
  .scale(2)
  .translate(-120, -150);
const sceneToBear = bearToScene.inverse();

interface Point {
  x: number;
  y: number;
}

export interface PawMotion {
  aim: Point;
  swing: number;
  pressDepth: number;
  mouseGrip?: number;
}

// 空闲爪跟着上身平移，为正在按中间一列的爪子留出空间。
export function typingHover(side: Hand, shift: number, brace: number): Point {
  const x = side === 'left' ? 78 : 162;
  return bearToScene.transformPoint({ x: mix(x + shift, 125, brace), y: 179 });
}

export interface HeadRubMotion extends Point {
  amount: number;
}

interface SweatMotion {
  elapsedMs: number;
  opacity: number;
}

export interface HeadHitArea {
  path: Path2D;
  cheek?: Path2D;
  transform: DOMMatrix;
}

interface HeadPaths {
  outline: Path2D;
  cheeks: Path2D;
  chin: Path2D;
}

interface PawPose {
  palm: Point;
  shoulder: Point;
  outerControl: Point;
  armpit: Point;
  innerShoulder: Point;
  innerControl: Point;
  chest: Point;
  reach: number;
  angle: number;
  palmRadius: number;
  outerTangent: number;
  innerTangent: number;
  pressDepth: number;
  headTurn: number;
  headDip: number;
  forwardReach: number;
  mouseReach: number;
}

const mixPoint = (from: Point, to: Point, weight: number): Point => ({
  x: mix(from.x, to.x, weight), y: mix(from.y, to.y, weight),
});
const offset = (point: Point, direction: Point, length: number): Point => ({
  x: point.x + direction.x * length, y: point.y + direction.y * length,
});

function makeHeadPaths(segments: readonly number[][]): HeadPaths {
  const cheeks = `M ${segments[0].join(' ')} C ${segments.slice(1, -2).flat().join(' ')}`;
  const chinStart = segments[segments.length - 3].slice(-2).join(' ');
  const chin = ` C ${segments.slice(-2).flat().join(' ')}`;
  return {
    outline: new Path2D(cheeks + chin + ' Z'),
    cheeks: new Path2D(cheeks),
    chin: new Path2D(`M ${chinStart}${chin}`),
  };
}

// 揉头时共用一二的侧脸。最后两段曲线单独绘制，让布布的下巴线接到肩部。
const sideHeadSegments = [
  [57, 142],
  [47, 137, 44, 125, 49, 111],
  [46, 91, 49, 72, 58, 57],
  [70, 36, 92, 26, 117, 26],
  [148, 25, 170, 35, 183, 55],
  [194, 71, 199, 92, 195, 113],
  [192, 129, 184, 140, 169, 145],
  [155, 150, 132, 151, 111, 151],
  [90, 151, 69, 149, 57, 142],
];
const bubuHeadSegments = [
  [78, 149],
  [54, 147, 41, 136, 48, 111],
  [45, 88, 49, 69, 59, 55],
  [71, 35, 94, 25, 117, 25],
  [146, 24, 169, 35, 183, 54],
  [194, 71, 199, 93, 196, 111],
  [202, 135, 191, 146, 166, 149],
  [155.5, 150.5, 138.75, 151.25, 122, 151.25],
  [105.25, 151.25, 88.5, 150.5, 78, 149],
];
// During a full head rub the near blush is entirely inside the face.
// Only the far cheek needs the original curved outline as its mask.
const leftRubMask = new Path2D(
  'M ' + sideHeadSegments[0].join(' ') + ' C ' + sideHeadSegments.slice(1, 3).flat().join(' ') +
  ' L ' + sideHeadSegments[7].slice(-2).join(' ') + ' C ' + sideHeadSegments[8].join(' ') + ' Z',
);

export const sideHead = makeHeadPaths(sideHeadSegments);
export const bubuHead = makeHeadPaths(bubuHeadSegments);

// 从原画右下颌反向沿轮廓取点。镜像后，每段仍对应左侧脸的同一处耳根、腮帮或下巴。
const headMirrorWidth = 244;
function mirrorHeadSegments(left: readonly number[][]) {
  const [jawX, jawY] = left[6].slice(-2);
  return [
    [headMirrorWidth - jawX, jawY],
    ...[6, 5, 4, 3, 2, 1, 8, 7].map(index => {
      const [x1, y1, x2, y2] = left[index];
      const [startX, startY] = left[index - 1].slice(-2);
      return [headMirrorWidth - x2, y2, headMirrorWidth - x1, y1, headMirrorWidth - startX, startY];
    }),
  ];
}
const rightHeadSegments = { 一二: mirrorHeadSegments(sideHeadSegments), 布布: mirrorHeadSegments(bubuHeadSegments) };

const swivelLeftEar = { x: 85, y: 35 };
const swivelRightEar = { x: 187, y: 50 };

function makeTypingTurnPose(character: Character, t: number, rub = 0, gather = 0, align = 0) {
  const bubu = character === '布布';
  const left = bubu ? bubuHeadSegments : sideHeadSegments;
  const right = rightHeadSegments[character];
  const segments = t === 0 ? left : left.map((segment, i) => segment.map((value, j) => mix(value, right[i][j], t)));
  const paths = bubu && rub ? bubuHeadWhileRubbing(rub, segments)
    : t === 0 ? (bubu ? bubuHead : sideHead) : makeHeadPaths(segments);
  // 转头经过正中时，耳根线平滑过渡，避免缩小裁剪把耳底细线截成半截。
  const exposure = smoothStep(Math.abs(1 - 2 * t));
  // 摸鱼唤醒时，头部转向与椅子回转会重叠。耳廓、裁剪和命中区域共用同一对耳心。
  const farX = bubu ? 66 : 67;
  const leftEar = mixPoint({
    x: mix(mix(farX, 67, rub), headMirrorWidth - nearEarX, t),
    y: bubu ? 40 : mix(41, 40, t),
  }, swivelLeftEar, gather);
  const rightEar = mixPoint({
    x: mix(nearEarX, headMirrorWidth - farX, t),
    y: bubu ? 40 : mix(40, 41, t),
  }, swivelRightEar, gather);
  rightEar.x += 2 * align;
  rightEar.y += 2 * align;
  const leftTilt = mix(-0.32, -nearEarTilt, t);
  const rightTilt = mix(nearEarTilt, 0.32, t);
  if (bubu) {
    const near = t < 0.5 ? rightEar : leftEar;
    const nearTilt = t < 0.5 ? rightTilt : leftTilt;
    const clip = makeEarClip(near.x, near.y, nearTilt);
    const nearEarMask = new Path2D();
    nearEarMask.ellipse(near.x, near.y, earFurRadiusX, earFurRadiusY, nearTilt, 0, Math.PI * 2);
    const hitPath = headWithEars(paths.outline, leftEar, rightEar, leftTilt, rightTilt, 16);
    return { paths, hitPath, bubuEars: { leftEar, rightEar, leftTilt, rightTilt, clip, nearEarMask, baseAlpha: 1 - exposure } };
  }
  const ears = new Path2D();
  let frontClip: Path2D | undefined;
  let frontEar: Path2D | undefined;
  function addEar({ x, y }: Point, rx: number, ry: number, angle: number, isFront: boolean, isLeft: boolean) {
    const ear = new Path2D();
    ear.ellipse(x, y, rx, ry, angle, 0, 2 * Math.PI);
    ears.addPath(ear);
    if (isFront && exposure > 0.01) {
      frontClip = ear;
      // 沿额头法线方向将耳廓外移并裁切在原耳廓内，使耳底始终以圆润凸弧平滑显隐，避免内凹咬缺或半透明发灰。
      const shift = 11 * (1 - exposure);
      frontEar = new Path2D();
      frontEar.ellipse(x + (isLeft ? -shift : shift), y - shift, rx, ry, angle, 0, 2 * Math.PI);
    }
  }
  addEar(leftEar, mix(15.2, 16.6, t), mix(15.8, 16.1, t), leftTilt, t >= 0.5, true);
  addEar(rightEar, mix(16.6, 15.2, t), mix(16.1, 15.8, t), rightTilt, t < 0.5, false);
  const hitPath = new Path2D(paths.outline);
  hitPath.addPath(ears);
  return { paths, yierEars: { ears, frontEar, frontClip }, hitPath };
}

// 只缓存实际画过的角度；长按和反复换键可以复用同一组轮廓及命中区域。
const turnSteps = 128;
const typingTurnPoses: Record<Character, ReturnType<typeof makeTypingTurnPose>[]> = { 一二: [], 布布: [] };

function getTypingTurnPose(character: Character, turn: number, rub: number, gather: number, align: number) {
  // 转椅每帧的耳位不同，不能复用只按转头角度缓存的常规坐姿。
  if (gather || align) return makeTypingTurnPose(character, turn, rub, gather, align);
  const index = Math.round(turn * turnSteps);
  if (index === 0) return undefined;
  if (character === '布布' && rub > 0) return makeTypingTurnPose(character, turn, rub);
  const poses = typingTurnPoses[character];
  return poses[index] ??= makeTypingTurnPose(character, index / turnSteps);
}

function puffHeadCheeks(base: readonly number[][], puff: number): HeadPaths {
  if (puff <= 0.003) return base === sideHeadSegments ? sideHead : bubuHead;
  const lx = puff * 2.5;
  const rx = puff * 1.8;
  const ly = puff * 0.7;
  const segs = base.map((seg, i) => {
    if (i === 0) return [seg[0] - lx * 0.35, seg[1] + ly * 0.3];
    if (i === 1) return [seg[0] - lx, seg[1] + ly, seg[2] - lx * 1.15, seg[3] + ly * 0.5, seg[4] - lx * 0.25, seg[5]];
    if (i === 5) return [seg[0], seg[1], seg[2] + rx * 0.25, seg[3], seg[4] + rx * 0.45, seg[5] + ly * 0.2];
    if (i === 6) return [seg[0] + rx * 1.15, seg[1] + ly * 0.5, seg[2] + rx, seg[3] + ly, seg[4] + rx * 0.25, seg[5] + ly * 0.3];
    if (i === 8) return [seg[0], seg[1], seg[2] - lx * 0.2, seg[3] + ly * 0.2, seg[4] - lx * 0.35, seg[5] + ly * 0.3];
    return seg;
  });
  return makeHeadPaths(segs);
}

export function bubuHeadWhileRubbing(amount: number, from = bubuHeadSegments): HeadPaths {
  if (amount === 0 && from === bubuHeadSegments) return bubuHead;
  if (amount === 1) return sideHead;
  return makeHeadPaths(from.map((values, segment) =>
    values.map((value, coordinate) => mix(value, sideHeadSegments[segment][coordinate], amount)),
  ));
}

export const collar = new Path2D(`
  M 74 145 Q 118 157 167 145 Q 154 154 126 156
  C 130 161 127 168 121 168 C 117 168 114 165 113 162
  C 111 168 105 170 102 165 Q 99 161 102 156 Q 83 153 74 145 Z
`);
export const smile = new Path2D(`
  M 103 113 C 104 117 109 117 111 113 C 113 117 118 117 119 113
`);
const eyeRollMouth = new Path2D('M 106.5 116 Q 111 117.2 115.5 116');
const nearEarX = 173;
const nearEarTilt = 0.35;
const earFurRadiusX = 13;
const earFurRadiusY = 13.5;
// 头线延伸到耳廓的内沿，只在耳内留白。
function makeEarClip(x: number, y: number, tilt = nearEarTilt): Path2D {
  const clip = new Path2D();
  clip.rect(0, 0, 240, 200);
  clip.ellipse(x, y, earFurRadiusX, earFurRadiusY, tilt, 0, Math.PI * 2);
  return clip;
}

export const bubuHeadStrokeClip = makeEarClip(nearEarX, 40);

function headWithEars(outline: Path2D, leftEar: Point, rightEar: Point, leftTilt = -0.32, rightTilt = nearEarTilt, radiusX = 16.5): Path2D {
  const path = new Path2D(outline);
  for (const center of [leftEar, rightEar]) {
    const ear = new Path2D();
    ear.ellipse(center.x, center.y, radiusX, 16.5, center === leftEar ? leftTilt : rightTilt, 0, Math.PI * 2);
    path.addPath(ear);
  }
  return path;
}

const restingNearEar = { x: nearEarX, y: 40 };
const frontHeadHitArea = headWithEars(bubuHead.outline, { x: 69, y: 40 }, { x: 175, y: 40 });
const sideHeadHitArea = headWithEars(sideHead.outline, { x: 67, y: 40 }, restingNearEar);
const bubuSideHitArea = headWithEars(bubuHead.outline, { x: 66, y: 40 }, restingNearEar);
function makeCheekHitArea(x: number, y: number): Path2D {
  const path = new Path2D();
  path.ellipse(x, y, 24, 23, -0.15, 0, Math.PI * 2);
  return path;
}
const leftCheekHitArea = makeCheekHitArea(57, 124);
const frontCheekHitArea = makeCheekHitArea(72, 129);

const rubPaw = new Path2D(`
  M -34 -20 C -24 -18 -13 -14 -5 -13
  C 1 -12 6 -14 10 -13 C 15 -12 15 -9 13 -6
  C 11 -3 16 -3 17 0 C 20 4 16 6 13 8
  C 11 10 16 12 15 16 C 14 19 10 19 6 19
  C 3 19 4 24 0 25 C -4 26 -8 22 -13 22
  C -20 22 -26 23 -34 24
`);
const rubEyes = new Path2D(`
  M 66.6 97.7 C 70.1 97.5 74.4 98.8 77.8 100.3
  Q 79.1 101.1 77.8 101.9 C 74.6 103.4 70.4 104.5 67.3 104.1
  Q 66.3 103.9 67.3 103.2 L 71.7 101.3 L 66.6 99
  Q 65.6 98.2 66.6 97.7 Z
  M 130.4 97.9 C 126.8 97.5 122.5 98.5 118.6 100.2
  Q 117.2 101 118.6 101.8 C 122 103.2 126 104.3 129.3 103.9
  Q 130.3 103.6 129.3 103 L 125.1 101.1 L 130.5 99
  Q 131.5 98.2 130.4 97.9 Z
`);
const rubMouth = new Path2D('M 94 106.8 C 96 104.7 98.5 104.7 100.6 106.7');
const sweatDrop = new Path2D('M -2.5 -1.8 C -3.1 0.5 -1.8 3.3 0.3 3.3 C 2.5 3.3 3.2 0.8 1.8 -2.3');

export function drawBubuEar(ctx: CanvasRenderingContext2D, x: number, tilt: number, y: number): void {
  ctx.fillStyle = ink;
  oval(ctx, x, y, 16, 16.5, tilt);
  ctx.fillStyle = colors.布布.fur;
  oval(ctx, x, y, earFurRadiusX, earFurRadiusY, tilt);
  ctx.fillStyle = ink;
  oval(ctx, x, y + 1, 9.5, 10, tilt);
}

let pawPaint: { character: Character; fill: CanvasGradient; edge: CanvasGradient } | undefined;

function drawRubbingPaw(ctx: CanvasRenderingContext2D, rub: HeadRubMotion, character: Character): void {
  const pawColor = character === '布布' ? colors.一二.fur : '#dba88e';
  ctx.save();
  ctx.globalAlpha *= rub.amount;
  ctx.translate(77 + rub.x * 0.09 - rub.y * 0.06 - 6 * (1 - rub.amount), 43 + rub.y * 0.12);
  ctx.rotate(-0.1 + rub.y * 0.0035 - rub.x * 0.001);
  ctx.scale(1, 0.76 + rub.y * 0.0013);
  // 只保留贴着额头的爪尖和一小段斜向前臂，淡出截短的腕部。
  if (pawPaint?.character !== character) {
    const fill = ctx.createLinearGradient(-34, 0, -23, 0);
    fill.addColorStop(0, `${pawColor}00`);
    fill.addColorStop(1, pawColor);
    const edge = ctx.createLinearGradient(-34, 0, -23, 0);
    edge.addColorStop(0, `${ink}00`);
    edge.addColorStop(1, ink);
    pawPaint = { character, fill, edge };
  }
  ctx.fillStyle = pawPaint.fill;
  ctx.strokeStyle = pawPaint.edge;
  ctx.lineWidth = 2.6;
  ctx.fill(rubPaw);
  ctx.stroke(rubPaw);
  ctx.restore();
}

function drawFocusEye(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  oval(ctx, x, y, 6.6, 7.2);
}

function drawFocusBrows(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.strokeStyle = ink;
  ctx.beginPath();
  ctx.moveTo(74, 96.5);
  ctx.lineTo(82.5, 99.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(139.5, 99.5);
  ctx.lineTo(148, 96.5);
  ctx.stroke();
  ctx.restore();
}

function drawEyeRollEye(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const left = x - 9.6;
  const top = y - 6.2;
  const width = 19.2;
  const height = 12.4;
  const radius = 4.8;

  ctx.save();
  ctx.fillStyle = '#fffefd';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, radius);
  ctx.fill();
  ctx.stroke();

  // 黑色眼球是上方一个圆，被眼眶裁掉顶部；不要铺满整个眼眶宽度。
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, radius);
  ctx.clip();
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.ellipse(x, y - 4.4, 6.8, 3.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.roundRect(left, top, width, height, radius);
  ctx.stroke();
  ctx.restore();
}

function drawSweatDrop(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, opacity: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.globalAlpha *= opacity;
  ctx.fillStyle = '#a9e0f4';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.9;
  ctx.fill(sweatDrop);
  ctx.stroke(sweatDrop);
  ctx.restore();
}

function drawSweat(ctx: CanvasRenderingContext2D, { elapsedMs, opacity }: SweatMotion): void {
  const phase = (elapsedMs % 1_500) / 1_500;
  const slide = smoothStep(phase / 0.88);
  drawSweatDrop(ctx, 156 + 12 * slide, 72 + 16 * slide, mix(0.8, 1.3, slide),
    opacity * (1 - smoothStep((phase - 0.82) / 0.18)));

  // 第一滴滑到太阳穴时，额头上又冒出一颗小汗滴。
  if (phase > 0.62) {
    const next = (phase - 0.62) / 0.38;
    drawSweatDrop(ctx, 148 + 4 * next, 68 + 6 * next, 0.8, opacity * Math.sin(Math.PI * next));
  }
}

function drawPhoneSweat(ctx: CanvasRenderingContext2D, beat: number, opacity: number): void {
  if (opacity <= 0.01) return;
  if (beat === 0) {
    drawSweatDrop(ctx, 152, 74, 0.90, opacity);
  } else if (beat === 1) {
    drawSweatDrop(ctx, 156, 80, 0.96, opacity);
  } else {
    drawSweatDrop(ctx, 146, 70, 0.86, opacity);
    drawSweatDrop(ctx, 161, 83, 0.96, opacity);
  }
}

interface HeadRenderResult {
  hitArea: HeadHitArea;
  transform: DOMMatrix;
  paths: HeadPaths;
}

function drawHead(
  ctx: CanvasRenderingContext2D, left: PawPose, right: PawPose | null,
  bothExtended: number, neckLift: number, character: Character, facing: Facing, rub: HeadRubMotion,
  sweat: SweatMotion | null, bodyPaths: readonly Path2D[] | undefined, gather = 0, align = 0,
  deskIdle?: BearIdlePose | null, gazeOffset?: Point, typingTurn?: number,
  wearingHeadphones = false, headphoneColor?: AirPodsMaxColor | null,
  typingExpression: TypingExpression = 'classic',
): HeadRenderResult {
  const steadyFace = typingExpression !== 'classic';
  const focusFace = typingExpression === 'focus';
  const eyeRollFace = typingExpression === 'eyeRoll';
  const rightReach = right?.reach ?? 0;
  const rightTurn = rightReach * (right?.headTurn ?? 0);
  const rightDip = rightReach * mix(0.22, 0.78, right?.headDip ?? 0);
  const rightPress = right?.pressDepth ?? 0;
  const leftKeyReach = left.reach - left.mouseReach;
  const leftTurn = leftKeyReach * (1 - 0.48 * rightReach);
  const leftPress = left.pressDepth * (1 - 0.48 * rightReach);
  const dip = Math.max(leftKeyReach, 0.2 * left.mouseReach, rightDip);
  const centered = facing === 'center';
  const lookingDown = facing !== 'left';
  const headDrop = Math.max(3 * leftKeyReach, 1.2 * left.mouseReach, rightReach * mix(0.7, 5.8, right?.headDip ?? 0));
  const rightForward = right?.forwardReach ?? 0;
  const lean = 4 * Math.max(left.forwardReach, rightForward) + 2 * Math.min(left.forwardReach, rightForward);
  const pressDrop = 1.5 * Math.max(left.pressDepth, 0.53 * rightPress);
  // 双爪伸出时由躯干撑高颈部。触键时头仍然会跟着按键深度轻点。
  const pairedNod = 1 + 1.4 * Math.max(left.forwardReach, rightForward) + 0.8 * Math.max(left.pressDepth, rightPress);
  const keyNod = lookingDown ? 2 * Math.max(leftKeyReach, rightReach) : 0;
  // 严肃认真 / 翻白眼表情下头部完全静止：不随按键点头/侧转，只有爪子在动。
  const drop = steadyFace ? 3 - neckLift
    : mix(headDrop + lean + pressDrop, pairedNod, bothExtended) - neckLift + keyNod;
  // 右爪敲近键时只轻点头，越往外够才略微侧转，颈部仍贴着身体。
  const angle = steadyFace ? 0
    : -0.035 * leftTurn - 0.018 * leftPress + 0.021 * rightTurn + 0.005 * rightPress * (right?.headTurn ?? 0);
  const squeeze = rub.amount * clamp(0.30 + rub.y / 115, 0, 1);

  const phone = deskIdle?.kind === 'phone' ? deskIdle.pose : null;
  const tea = deskIdle?.kind === 'tea' ? deskIdle.pose : null;
  const boba = deskIdle?.kind === 'boba' ? deskIdle.pose : null;
  const noodle = deskIdle?.kind === 'noodle' ? deskIdle.pose : null;
  const drumstick = deskIdle?.kind === 'drumstick' ? deskIdle.pose : null;
  const eatPose = noodle ?? drumstick;
  const sleep = deskIdle?.kind === 'sleep' ? deskIdle.pose : null;
  const whistle = deskIdle?.kind === 'whistle' ? deskIdle.pose : null;
  const nosePick = deskIdle?.kind === 'nosePick' && deskIdle.pose.expression > 0.003 ? deskIdle.pose : null;
  const idleDx = phone ? phone.hunch * 1.4 + phone.headExtraX : tea ? tea.headDx : boba ? boba.headDx : sleep ? sleep.headDx : 0;
  const idleDy = phone ? phone.hunch * 10.2 + phone.headExtraY : tea ? tea.headDy : boba ? boba.headDy
    : eatPose ? eatPose.headNod * 1.2 : sleep ? sleep.headDy : whistle?.headRise ?? 0;
  const idleRot = phone ? phone.hunch * 0.02 + phone.headExtraRot : tea ? tea.headRot : boba ? boba.headRot : sleep ? sleep.headRot : 0;
  const idleScaleX = phone ? 1 - phone.headSquash : boba ? boba.headSquashX : sleep ? sleep.headSquashX : 1;
  const idleScaleY = phone ? 1 + phone.headSquash : boba ? boba.headSquashY : sleep ? sleep.headSquashY : 1;

  const isBubu = character === '布布';
  const turn = typingTurn ?? 0;
  const cheekDip = typingTurn === undefined ? 0 : (gazeOffset?.y ?? 0) * 0.8;
  const faceTurn = Math.max(0, turn) * (1 - rub.amount);
  const turnedHead = typingTurn === undefined ? undefined
    : getTypingTurnPose(character, faceTurn, rub.amount, gather, align);
  const transform = new DOMMatrix();
  if (align) {
    transform.translateSelf(120 + 1.5 * align, 84 - 2.6 * align)
      .scaleSelf(1 - 0.012 * align, 1 - 0.045 * align).translateSelf(-120, -84);
  }
  transform.translateSelf(
    120 + (steadyFace ? 0 : mix(-2.5 * leftTurn + 2 * rightTurn, -1.6, rub.amount)) + rub.x * 0.13 + idleDx * (1 - rub.amount),
    145 + (steadyFace ? 3 : mix(drop, -neckLift, rub.amount)) + rub.y * 0.075 + idleDy * (1 - rub.amount),
  ).rotateSelf(((angle + idleRot) * (1 - rub.amount) + rub.x * 0.00065) * 180 / Math.PI);
  if (squeeze || idleScaleX !== 1 || idleScaleY !== 1) {
    transform.scaleSelf((1 + 0.014 * squeeze) * mix(idleScaleX, 1, rub.amount),
      (1 - 0.028 * squeeze) * mix(idleScaleY, 1, rub.amount));
  }
  transform.translateSelf(-120, -145);
  if (facing === 'right') transform.translateSelf(headMirrorWidth, 0).scaleSelf(-1, 1);

  ctx.save();
  ctx.transform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f);
  const paths = turnedHead?.paths ?? (centered ? bubuHead
    : eatPose && eatPose.cheekPuff > 0.003 ? puffHeadCheeks(isBubu ? bubuHeadSegments : sideHeadSegments, eatPose.cheekPuff)
    : isBubu ? bubuHeadWhileRubbing(rub.amount) : sideHead);
  const { outline } = paths;
  const bubuLeftEarX = mix(66, 67, rub.amount);
  const hitPath = turnedHead?.hitPath ?? (centered ? frontHeadHitArea
    : paths === sideHead ? sideHeadHitArea
    : paths === bubuHead ? bubuSideHitArea
    : headWithEars(outline, { x: bubuLeftEarX, y: 40 }, restingNearEar));
  // 抬爪时按朝左的原帧排列耳朵、脸颊和视线。
  const mirrored = facing === 'right';
  const leftEarX = mirrored ? 57 : swivelLeftEar.x;
  const leftEarY = mirrored ? 50 : swivelLeftEar.y;
  const rightEarX = mix(centered ? 175 : nearEarX, mirrored ? 159 : swivelRightEar.x, gather) + 2 * align;
  const rightEarY = mix(40, mirrored ? 35 : swivelRightEar.y, gather) + 2 * align;
  const eatEarL = eatPose ? eatPose.earLift * 2.5 : 0;
  const eatEarR = eatPose ? eatPose.earLift * 1.7 : 0;
  const eatEarTilt = eatPose ? eatPose.earLift * 0.055 : 0;
  const hpTurn = centered ? 0.5 : faceTurn;
  const resolvedHpColor = wearingHeadphones ? resolveAirPodsMaxColor(character, headphoneColor) : null;
  if (resolvedHpColor) drawAirPodsMaxHeadband(ctx, resolvedHpColor, 0, hpTurn);
  if (turnedHead?.bubuEars) {
    const { leftEar, rightEar, leftTilt, rightTilt } = turnedHead.bubuEars;
    drawBubuEar(ctx, leftEar.x, leftTilt, leftEar.y);
    drawBubuEar(ctx, rightEar.x, rightTilt, rightEar.y);
  } else if (turnedHead?.yierEars) {
    ctx.fillStyle = ink;
    ctx.fill(turnedHead.yierEars.ears);
  } else if (isBubu) {
    drawBubuEar(ctx, mix(centered ? 69 : bubuLeftEarX, leftEarX, gather) - eatEarL * 0.25, -0.32 - eatEarTilt, mix(40, leftEarY, gather) - eatEarL);
    drawBubuEar(ctx, rightEarX + eatEarR * 0.2, (centered ? 0.32 : nearEarTilt) + eatEarTilt, rightEarY - eatEarR);
  } else {
    ctx.fillStyle = ink;
    oval(ctx, mix(centered ? 69 : 67, leftEarX, gather) - eatEarL * 0.25, mix(41, leftEarY, gather) - eatEarL, centered ? 15.6 : 15.2, 15.8, -0.32 - eatEarTilt);
    if (centered) oval(ctx, rightEarX + eatEarR * 0.2, rightEarY + 1 - eatEarR, 15.6, 15.8, 0.32 + eatEarTilt);
  }

  ctx.fillStyle = colors[character].fur;
  ctx.fill(outline);
  const rubMask = rub.amount === 1 && paths === sideHead && !deskIdle && !align && !gather && !centered && Math.abs(rub.y) <= 90;
  ctx.fillStyle = colors[character].blush;
  ctx.save();
  ctx.clip(rubMask ? leftRubMask : outline);
  const idleBlushDrop = phone ? phone.hunch * 1.6 : boba ? -boba.suck * 0.8 : sleep ? sleep.sleepPose * 2.2 : 0;
  const blushX = (phone?.gazeX ?? 0) * 0.18 + (typingTurn !== undefined ? 24 * turn : (gazeOffset?.x ?? 0) * 0.18);
  const bobaBlushIn = boba ? boba.suck * 1.4 : eatPose ? -eatPose.cheekPuff * 1.35 : 0;
  const blushDrop = (lookingDown ? 2.5 : 0) + idleBlushDrop;
  const rubFaceY = rub.y * 0.045;
  const leftBlush = centered ? { x: 72.5, y: 129.5 + blushDrop } : {
    x: mix(56.5 + blushX + bobaBlushIn, 53, rub.amount),
    y: mix(128 + blushDrop + cheekDip + 2 * turn, 120, rub.amount) + rubFaceY,
  };
  const rightBlush = centered ? { x: 171.5, y: 129.5 + blushDrop } : {
    x: mix(155.5 + blushX - bobaBlushIn * 0.7, 144, rub.amount),
    y: mix(130.5 + blushDrop + cheekDip - 2 * turn, 117, rub.amount) + rubFaceY,
  };
  const cheekTurn = turn * (1 - rub.amount);
  // 严肃认真 / 翻白眼表情下腮红更大更圆，与参考图一致。
  const blushRx = steadyFace ? 20 : centered ? 14.5 : 14.2 + 1.4 * cheekTurn;
  const blushRy = steadyFace ? 19 : centered ? 14.7 : 14.8;
  // 转向画面右侧时，左脸颊逐渐完整露出，右脸颊沿脸侧收窄。
  oval(ctx, mix(leftBlush.x, mirrored ? 82 : 65, gather) - 7 * align,
    mix(leftBlush.y, mirrored ? 124 : 112, gather) - 0.5 * align,
    blushRx, blushRy, centered ? 0 : -0.19 * (1 - cheekTurn));
  if (rubMask) ctx.restore();
  oval(ctx, mix(rightBlush.x, mirrored ? 179 : 162, gather) - 7 * align,
    mix(rightBlush.y, mirrored ? 112 : 124, gather) + 3 * align,
    steadyFace ? 20 : centered ? 14.5 : 14.7 - 3.1 * cheekTurn, steadyFace ? 19 : centered ? 14.7 : 14.6, 0.19 * cheekTurn);
  if (!rubMask) ctx.restore();
  ctx.fillStyle = colors[character].fur;
  const cheekPath = mirrored ? undefined : centered ? frontCheekHitArea
    : turn || cheekDip ? makeCheekHitArea(leftBlush.x + 0.5, leftBlush.y - 4) : leftCheekHitArea;
  const hitArea: HeadHitArea = { path: hitPath, cheek: cheekPath, transform: ctx.getTransform() };
  if (isBubu) {
    ctx.save();
    if (!centered) {
      ctx.clip(
        turnedHead?.bubuEars?.clip ?? (gather > 0 || eatEarR > 0.01 ? makeEarClip(rightEarX + eatEarR * 0.2, rightEarY - eatEarR) : bubuHeadStrokeClip),
        'evenodd',
      );
    }
    ctx.stroke(paths.cheeks);
    // 下巴描边保持同一宽度，进入胸口或手臂的部分由身体轮廓裁掉。
    if (!sleep || sleep.pawFold < 0.7) {
      const toHead = transform.inverse();
      for (const body of bodyPaths ?? []) {
        const outside = new Path2D();
        outside.rect(0, 0, 240, 220);
        outside.addPath(body, toHead);
        ctx.clip(outside, 'evenodd');
      }
    }
    ctx.stroke(paths.chin);
    ctx.restore();
    if (turnedHead?.bubuEars && turnedHead.bubuEars.baseAlpha > 0.01) {
      ctx.save();
      ctx.clip(turnedHead.bubuEars.nearEarMask);
      ctx.globalAlpha *= turnedHead.bubuEars.baseAlpha;
      ctx.stroke(paths.cheeks);
      ctx.restore();
    }
  } else {
    ctx.stroke(outline);
  }

  ctx.fillStyle = ink;
  if (turnedHead?.yierEars) {
    const { frontClip, frontEar } = turnedHead.yierEars;
    if (frontClip && frontEar) {
      ctx.save();
      ctx.clip(frontClip);
      ctx.fill(frontEar);
      ctx.restore();
    }
  }
  else if (!isBubu && !centered) oval(ctx, rightEarX + eatEarR * 0.2, rightEarY - eatEarR, 16.6, 16.1, 0.35 + eatEarTilt);
  if (rub.amount < 1) {
    ctx.save();
    ctx.globalAlpha *= 1 - rub.amount;
    const baseGazeX = steadyFace ? 11 : centered ? 11 : -2 * leftTurn - 2.4 * left.mouseReach + 1.2 * rightTurn;
    const baseGazeY = steadyFace ? 6 : 2.5 * dip + left.mouseReach + (lookingDown ? 6 : 0);
    // 左侧原画的嘴心在 x=111，右侧镜像在 x=133；眼睛和嘴共用这段位移。
    const gazeX = baseGazeX + (phone?.gazeX ?? 0) + (steadyFace ? 0 : (gazeOffset?.x ?? 0)) + 2 * faceTurn;
    const gazeY = baseGazeY + (phone?.gazeY ?? sleep?.gazeY ?? 0) + (steadyFace ? 0 : (gazeOffset?.y ?? 0));
    ctx.translate(mix(gazeX, mirrored ? 20 : 4, gather) - 7 * align, mix(gazeY, -7, gather) - align);
    if (gather > 0) {
      ctx.translate(111, 109);
      ctx.rotate((mirrored ? -0.12 : 0.12) * gather);
      ctx.translate(-111, -109);
    }
    ctx.lineWidth = 2.9;
    if (whistle) {
      drawWhistleEye(ctx, 84.5, centered ? 109 : 108.5, whistle);
      drawWhistleEye(ctx, 137.5, centered ? 109 : 109.5, whistle);
    } else if (nosePick) {
      drawNosePickEye(ctx, 84.5, 108.5, false, nosePick);
      drawNosePickEye(ctx, 137.5, 109.5, true, nosePick);
    } else if (sleep && sleep.eyeOpen < 0.99) {
      drawMorphEye(ctx, 84.5, centered ? 109 : 108.5, sleep.eyeOpen);
      drawMorphEye(ctx, 137.5, centered ? 109 : 109.5, sleep.eyeOpen);
    } else if (tea && tea.eyeDash > 0.04) {
      drawTeaEye(ctx, 84.5, centered ? 109 : 108.5, tea.eyeDash, true);
      drawTeaEye(ctx, 137.5, centered ? 109 : 109.5, tea.eyeDash, false);
    } else if (boba) {
      drawBobaEye(ctx, 84.5, centered ? 109 : 108.5, boba.blink, boba.suck);
      drawBobaEye(ctx, 137.5, centered ? 109 : 109.5, boba.blink, boba.suck);
    } else if (eatPose) {
      drawNoodleEye(ctx, 84.5, centered ? 109 : 108.5, eatPose.blink);
      drawNoodleEye(ctx, 137.5, centered ? 109 : 109.5, eatPose.blink);
    } else if (focusFace) {
      drawFocusEye(ctx, 84.5, centered ? 109 : 108.5);
      drawFocusEye(ctx, 137.5, centered ? 109 : 109.5);
      drawFocusBrows(ctx);
    } else if (eyeRollFace) {
      drawEyeRollEye(ctx, 84.5, centered ? 109 : 108.5);
      drawEyeRollEye(ctx, 137.5, centered ? 109 : 109.5);
    } else {
      oval(ctx, 84.5, centered ? 109 : 108.5 + faceTurn, centered ? 7 : mix(6.9, 7.1, faceTurn), 7.2);
      oval(ctx, 137.5, centered ? 109 : 109.5 - faceTurn, centered ? 7 : mix(7.1, 6.9, faceTurn), 7.2);
    }
    if (phone && phone.browAlpha > 0.01) drawPhoneBrows(ctx, phone.browAlpha);
    if (whistle) {
      drawWhistleMouth(ctx, smile, whistle);
    } else if (nosePick) {
      drawNosePickMouth(ctx, smile, nosePick.expression);
    } else if (sleep && sleep.sleepMouth > 0.01) {
      if (sleep.sleepMouth < 0.99) {
        ctx.save();
        ctx.globalAlpha *= 1 - sleep.sleepMouth;
        ctx.stroke(smile);
        ctx.restore();
      }
      drawSleepMouth(ctx, sleep.sleepMouth, sleep.mouthScale);
    } else if (tea) {
      drawTeaMouth(ctx, tea.mouthMode, tea.mouthBlend, smile);
    } else if (eyeRollFace) {
      ctx.stroke(eyeRollMouth);
    } else if ((!boba || boba.mouthLatch < 0.5) && (!eatPose || eatPose.mouthLatch < 0.45)) {
      ctx.stroke(smile);
    }
    ctx.restore();
  }
  if (resolvedHpColor) drawAirPodsMaxCups(ctx, resolvedHpColor, 0, true, hpTurn);
  if (sweat && sweat.opacity > 0) drawSweat(ctx, sweat);
  if (phone && phone.sweatOpacity > 0.01) drawPhoneSweat(ctx, phone.sweatBeat, phone.sweatOpacity);
  const shockAlpha = phone?.shockAlpha ?? sleep?.shockAlpha ?? 0;
  if (shockAlpha > 0.01) drawShockSparks(ctx, shockAlpha);
  if (rub.amount > 0) {
    ctx.save();
    ctx.globalAlpha *= rub.amount;
    ctx.translate(0, rubFaceY);
    ctx.fill(rubEyes);
    ctx.lineWidth = 1.65;
    ctx.stroke(rubMouth);
    ctx.restore();
    drawRubbingPaw(ctx, rub, character);
  }
  if (whistle) drawWhistleNotes(ctx, whistle, 1 - rub.amount);
  ctx.restore();
  return { hitArea, transform, paths };
}

function shoulderUnderHead(shoulder: Point, control: Point, overlap: number): Point {
  const length = Math.hypot(shoulder.x - control.x, shoulder.y - control.y);
  return mixPoint(shoulder, control, -overlap * Math.min(1, 15 / length));
}

interface Silhouette {
  edge: Path2D;
  fill: Path2D;
}

function torsoPaths(
  left: PawPose, right: PawPose | null, neckLift: number, overlap: number,
): Silhouette {
  const { armpit } = left;
  const edge = new Path2D();
  const leftBottom = Math.max(75, armpit.x - 3);
  edge.moveTo(armpit.x, armpit.y);
  edge.bezierCurveTo(armpit.x - 1, armpit.y + 7, leftBottom, 196, Math.max(80, leftBottom + 5), 201);
  edge.lineTo(148, 201);
  if (right) {
    const x = 240 - right.armpit.x;
    const y = right.armpit.y;
    const rightBottom = 240 - Math.max(75, right.armpit.x - 3);
    edge.bezierCurveTo(rightBottom, 196, x + 1, y + 7, x, y);
  } else {
    const rest = 1 - (left.reach - left.mouseReach);
    const shoulder = { x: 157, y: 145 };
    const shoulderControl = { x: 173 - 6 * rest, y: 148 + 2 * rest };
    edge.bezierCurveTo(155, 191, 158 - 8 * rest, 177 + 9 * rest, 158 - 11 * rest, 164 + 16 * rest);
    edge.bezierCurveTo(164 - 12 * rest, 172 + 15 * rest, 177 - 6 * rest, 171 + 16 * rest, 179 - 8 * rest, 163 + 14 * rest);
    edge.bezierCurveTo(182 - 10 * rest, 155 + 10 * rest, shoulderControl.x, shoulderControl.y, shoulder.x, shoulder.y);
    if (overlap > 0) {
      const underHead = shoulderUnderHead(shoulder, shoulderControl, overlap);
      edge.lineTo(underHead.x, underHead.y);
    }
  }

  // 胸腹顶部与前爪相接的边缘藏在角色内部，只填色；控制点伸入臂根中线以无缝衔接截断后的手臂填色。
  const torso = new Path2D(edge);
  if (right) {
    torso.bezierCurveTo(
      240 - right.innerShoulder.x, right.innerShoulder.y,
      240 - (right.shoulder.x + right.innerShoulder.x) * 0.5, (right.shoulder.y + right.innerShoulder.y) * 0.5,
      157, 145 - neckLift,
    );
  }
  torso.bezierCurveTo(134, 139 - neckLift, 104, 139 - neckLift, 82, 145 - neckLift);
  torso.bezierCurveTo(
    (left.shoulder.x + left.innerShoulder.x) * 0.5, (left.shoulder.y + left.innerShoulder.y) * 0.5,
    left.innerShoulder.x, left.innerShoulder.y,
    armpit.x, armpit.y,
  );
  return { edge, fill: torso };
}

const palmRadius = 11.5;
const gripRadius = 10.5;
const crossover = 0.5; // 抬爪越过键盘后沿时切换前后绘制层。
// 弯曲角用弧度表示。抬起时屈臂，接触键帽或按下鼠标时略微伸直。
const keyBend = { rest: 0.28, lift: 0.14, press: 0.08, across: 0.06 };
const mouseBend = { rest: 0.15, lift: 0.10, press: 0.08 };
const aRestPoint = sceneToBear.transformPoint(referenceKeyPoint(0));

function pawPaths(pose: PawPose, overlap: number): Silhouette {
  const { palm, shoulder, outerControl, innerShoulder, innerControl, chest, angle, palmRadius } = pose;
  const across = { x: Math.cos(angle), y: Math.sin(angle) };
  const back = { x: across.y, y: -across.x };
  const outer = offset(palm, across, -palmRadius);
  const inner = offset(palm, across, palmRadius);
  const outerWrist = offset(outer, back, pose.outerTangent);
  const innerWrist = offset(inner, back, pose.innerTangent);

  const arm = new Path2D();
  const underHead = shoulderUnderHead(shoulder, outerControl, overlap);
  arm.moveTo(underHead.x, underHead.y);
  if (overlap > 0) arm.lineTo(shoulder.x, shoulder.y);
  arm.bezierCurveTo(outerControl.x, outerControl.y, outerWrist.x, outerWrist.y, outer.x, outer.y);
  arm.arc(palm.x, palm.y, palmRadius, angle - Math.PI, angle, true);
  arm.bezierCurveTo(innerWrist.x, innerWrist.y, innerControl.x, innerControl.y, innerShoulder.x, innerShoulder.y);

  // 填色延伸到胸口内部，抬爪过程中肩部和胸口也会相接。
  const filledArm = new Path2D(arm);
  filledArm.lineTo(chest.x, chest.y);
  filledArm.closePath();
  return { edge: arm, fill: filledArm };
}

function posePaw(
  motion: PawMotion | null, reach: number, mirrored: boolean, neckLift: number, toBear: DOMMatrix,
): PawPose {
  const pressDepth = motion?.pressDepth ?? 0;
  const mouseGrip = motion?.mouseGrip ?? 0;
  const mouseReach = mouseGrip * reach;
  const lift = Math.sin(Math.PI * reach);
  const lowered = Math.max(0, 1 - reach / crossover) ** 2;
  const key = motion ? toBear.transformPoint(motion.aim) : aRestPoint;
  const x = mirrored ? 240 - key.x : key.x;
  const radius = mix(palmRadius, gripRadius, mouseReach);
  // 抬起时先屈臂，掌尖沿弧线移到键帽上方。够鼠标时肩膀先行，掌心随后搭上去。
  const weight = smoothStep(reach / crossover);
  const tipRadius = radius * weight * (1 - mouseGrip);
  const readyY = aRestPoint.y - 10;
  const target = {
    x: mix(79, x, mix(reach, reach ** 1.25, mouseGrip)) - lift * mix(4, 8, mouseGrip),
    y: mix(155, readyY, reach) + (key.y - readyY - tipRadius) * reach ** 3
      + tipRadius - mix(10, 6, mouseGrip) * lift + 28 * lowered,
  };
  const rootX = mix(78 + clamp((x - 78) * 0.46, -10, 19) * reach, 68, mouseReach);
  const baseRootY = 143 - neckLift - 3 * mouseReach;
  // 手臂向外侧摆开时，肩根随外摆正弦下沉，使肩上缘保持在真实肩颈高度，不从后脑勺/脸颊中部伸出，
  // 同时让腋下自然落到键盘后沿附近，避免露出多余的躯干侧边线。
  const outwardSin = Math.sin(Math.max(0, Math.atan2(rootX - target.x, Math.max(12, target.y - baseRootY))));
  const root = {
    x: rootX,
    y: baseRootY + mix(12.5, 9.5, mouseReach) * outwardSin * weight,
  };
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const distance = Math.hypot(dx, dy);
  // 前臂是一段等宽的弧，bend 是弧的半角。距离越短，弯曲上限越小，避免内缘折回。
  const acrossChest = smoothStep((dx - 5) / 36);
  const keyFlex = keyBend.rest + keyBend.lift * lift - keyBend.press * pressDepth - keyBend.across * acrossChest;
  const gripFlex = mouseBend.rest + mouseBend.lift * lift - mouseBend.press * pressDepth;
  const flex = mix(keyFlex, gripFlex, mouseGrip);
  const bend = Math.min(flex, Math.max(0, distance - tipRadius) / (2 * (radius + 5))) * weight;
  // 弯腕改变了掌尖的方向。由按键反解掌心，握鼠标时目标本身就是掌心。
  const wrist = Math.atan2(-dx, dy) - bend + Math.asin(tipRadius * Math.sin(bend) / Math.max(1, distance));
  const angle = mix(-1.05, wrist, weight);
  const palm = offset(target, { x: Math.sin(angle), y: -Math.cos(angle) }, tipRadius);
  const shoulderAngle = angle + 2 * bend;
  const across = { x: Math.cos(shoulderAngle), y: Math.sin(shoulderAngle) };
  const along = { x: -across.y, y: across.x };
  const shoulder = offset(root, across, -radius);
  const rawInnerShoulder = offset(root, across, radius);

  // 两侧同心圆弧的弦长相差 4r·sin(bend)。将圆弧转成三次贝塞尔，末端与圆掌相切。
  const length = Math.hypot(palm.x - root.x, palm.y - root.y);
  const spread = 2 * radius * Math.sin(bend);
  const tangentScale = 2 / (3 * (1 + Math.cos(bend)));
  const outerTangent = (length + spread) * tangentScale;
  const rawInnerTangent = (length - spread) * tangentScale;
  const rawInnerControl = offset(rawInnerShoulder, along, rawInnerTangent);

  // 外探时截断内侧圆弧到自然腋下高度；仅当掌心内缘明显低于肩根且未大幅横向外伸时截断，
  // 避免后排短臂（如 Pause / PgDn）或横向外伸（如握鼠标）将躯干边线外拉或断开。
  const wristAcross = { x: Math.cos(angle), y: Math.sin(angle) };
  const innerPalm = offset(palm, wristAcross, radius);
  const outward = smoothStep((90 - rawInnerShoulder.x) / 12);
  const sideReach = Math.max(mouseReach, smoothStep((46 - innerPalm.x) / 18));
  const innerDrop = innerPalm.y - rawInnerShoulder.y;
  let innerShoulder = rawInnerShoulder;
  let innerControl = rawInnerControl;
  let innerTangent = rawInnerTangent;
  if (outward > 0 && sideReach < 1 && innerDrop > 8) {
    const wristBack = { x: wristAcross.y, y: -wristAcross.x };
    const trim = outward * (1 - sideReach) * smoothStep((innerDrop - 8) / 10)
      * clamp((170 - rawInnerShoulder.y) / innerDrop, 0, 0.62);
    if (trim > 0) {
      const rawInnerWrist = offset(innerPalm, wristBack, rawInnerTangent);
      const p01 = mixPoint(rawInnerShoulder, rawInnerControl, trim);
      const p12 = mixPoint(rawInnerControl, rawInnerWrist, trim);
      const p23 = mixPoint(rawInnerWrist, innerPalm, trim);
      const p012 = mixPoint(p01, p12, trim);
      innerControl = mixPoint(p12, p23, trim);
      innerShoulder = mixPoint(p012, innerControl, trim);
      innerTangent = rawInnerTangent * (1 - trim);
    }
  }
  // 敲键时将躯干侧边锚点沉到键盘后沿下方，避免在手臂内侧露出竖直躯干边线；
  // 握鼠标时仍贴紧 innerShoulder，保持鼠标侧躯干轮廓闭合。
  const hiddenArmpit = { x: Math.max(82, shoulder.x + 5), y: 171 };
  const mixedArmpit = mixPoint(hiddenArmpit, innerShoulder, outward);
  const armpit = { x: mixedArmpit.x, y: mix(Math.max(mixedArmpit.y, 171), mixedArmpit.y, mouseReach) };
  return {
    palm, reach, angle, pressDepth, mouseReach,
    palmRadius: radius,
    shoulder: mixPoint({ x: 73, y: 141 }, shoulder, weight),
    outerControl: mixPoint({ x: 61, y: 148 }, offset(shoulder, along, outerTangent), weight),
    armpit: mixPoint({ x: 86, y: 171 }, armpit, weight),
    innerShoulder: mixPoint({ x: 86, y: 171 }, innerShoulder, weight),
    innerControl: mixPoint({ x: 83, y: 168 }, innerControl, weight),
    chest: mixPoint({ x: 100, y: 146 }, { x: Math.max(87, root.x), y: 138 - neckLift }, weight),
    outerTangent: mix(8, outerTangent, weight),
    innerTangent: mix(8, innerTangent, weight),
    headTurn: clamp((115 - x) / 84, 0, 1),
    headDip: clamp((key.y - 165) / 43, 0, 1),
    forwardReach: smoothStep((key.y - 193) / 5) * (reach - mouseReach),
  };
}

// 没有左爪目标时，颈部抬升为零，待机姿势与身体倾斜无关。
const restingPaw = posePaw(null, 0, false, 0, sceneToBear);
// WebKit can round a reused path differently under a moving camera.
// Reuse only the untransformed resting pose on the regular desk.
const restingTorso = torsoPaths(restingPaw, null, 0, 0);
const restingArm = pawPaths(restingPaw, 0);
const restingCollar = new Path2D();
restingCollar.addPath(restingTorso.fill);
restingCollar.addPath(restingArm.fill);

function paintSilhouette(ctx: CanvasRenderingContext2D, shape: Silhouette): Path2D {
  ctx.fill(shape.fill);
  ctx.stroke(shape.edge);
  return shape.fill;
}

const rightPawMirror = new DOMMatrix([-1, 0, 0, 1, 240, 0]);

function drawPaws(
  ctx: CanvasRenderingContext2D, left: PawPose, right: PawPose | null, above: boolean, overlap: number,
  bodyPaths: Path2D[] | undefined, opacity = 1,
): void {
  if (opacity !== 1) {
    ctx.save();
    ctx.globalAlpha *= opacity;
  }
  if ((left.reach >= crossover) === above) {
    // 握鼠标时肩位向外打开，把轮廓延伸到脸颊后方，转头够键时也能接上身体。
    const paw = paintSilhouette(ctx, bodyPaths?.[0] === restingTorso.fill
      ? restingArm : pawPaths(left, Math.max(overlap, left.mouseReach)));
    bodyPaths?.push(paw);
  }
  if (right && (right.reach >= crossover) === above) {
    ctx.save();
    ctx.translate(240, 0);
    ctx.scale(-1, 1);
    const paw = paintSilhouette(ctx, pawPaths(right, overlap));
    ctx.restore();
    if (bodyPaths) {
      const mirrored = new Path2D();
      mirrored.addPath(paw, rightPawMirror);
      bodyPaths.push(mirrored);
    }
  }
  if (opacity !== 1) ctx.restore();
}

function applyBearStyle(ctx: CanvasRenderingContext2D, transform: DOMMatrix, character: Character): void {
  ctx.transform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f);
  ctx.fillStyle = colors[character].fur;
  ctx.strokeStyle = ink;
  ctx.lineWidth = outlineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

export function drawSceneChair(
  ctx: CanvasRenderingContext2D, character: Character,
  { camera, swivel = 0 }: Partial<Pick<ChairMotion, 'camera' | 'swivel'>> = {},
): void {
  ctx.save();
  clipAboveDesk(ctx);
  const matrix = camera ? camera.multiply(bearToScene) : bearToScene;
  ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
  drawSwivelChair(ctx, swivel, character === '一二');
  ctx.restore();
}

export interface Workstation {
  pressDepths: ReadonlyMap<KeyPlacement, number>;
  mouse: MousePosition;
  mouseButtons?: MouseButtonDepths;
  devicesFacePet: boolean;
  keyboardLayout: KeyboardLayout;
}

export function drawWorkstation(
  ctx: CanvasRenderingContext2D, { pressDepths, mouse, mouseButtons, devicesFacePet, keyboardLayout }: Workstation,
  character: Character, opacity = 1,
): void {
  if (opacity === 0) return;
  ctx.save();
  ctx.globalAlpha *= opacity;
  drawKeyboard(ctx, pressDepths, character, devicesFacePet, keyboardLayout);
  drawMouse(ctx, mouse, character === '一二', devicesFacePet, mouseButtons);
  ctx.restore();
}

const identityScale = new DOMMatrix();

// 只复用最近一次打字姿势的矩阵；握鼠标时另算重心。
let typingPose: { x: number; y: number; body: DOMMatrix; inverse: DOMMatrix } | undefined;

// Chair and mouse are separated on the empty canvas, but belong on opposite
// sides of the bear in paint order. Keep both in one compact, pixel-aligned
// strip and blit them at their original depths.
interface DeskStrip {
  bitmap: HTMLCanvasElement;
  width: number;
  height: number;
  character: Character;
  shift: number;
  x: number;
  y: number;
  reversed: boolean;
  layout: KeyboardLayout;
  chairX: number;
  chairY: number;
  mouseX: number;
  mouseY: number;
  mouseWidth: number;
  mouseHeight: number;
}

let deskStrip: DeskStrip | undefined;

function releaseDeskStrip(): void {
  if (!deskStrip) return;
  deskStrip.bitmap.width = 0;
  deskStrip = undefined;
}

export function releaseInteractionLayers(keepKeyboard = false): void {
  releaseDeskStrip();
  releaseKeyboardLayer(keepKeyboard);
}

function stationaryProps(
  ctx: CanvasRenderingContext2D, character: Character, shift: number, { mouse, devicesFacePet, keyboardLayout }: Workstation,
): DeskStrip | undefined {
  const { width, height } = ctx.canvas;
  const old = deskStrip;
  if (old && old.width === width && old.height === height && old.character === character &&
      old.layout === keyboardLayout && old.shift === shift && old.x === mouse.x && old.y === mouse.y &&
      old.reversed === devicesFacePet) {
    return old;
  }

  // Bounds in scene coordinates include outlines, the chair's desk clip
  // and both mouse rotations. Round outwards once in device pixels.
  const sx = width / scene.width;
  const sy = height / scene.height;
  // Flattening the mouse onto transparency changes rounding when it overlaps
  // the deck. Project its rotated outline onto the deck normal, with two
  // device pixels for the antialiased edges of both shapes.
  const mouseRight = mouse.x + (devicesFacePet ? 23 : 28);
  if (mouseRight + 2 / Math.min(sx, sy) >= keyboardLeftAt(keyboardLayout, mouse.y)) return;
  // The seat and wheels to the left of the backrest are below the desk.
  const chairX = Math.floor((270 + 2 * shift) * sx) - 1;
  const chairY = Math.floor(238 * sy) - 1;
  const chairWidth = Math.ceil((472 + 2 * shift) * sx) + 1 - chairX;
  const mouseX = Math.floor((mouse.x - 35) * sx) - 1;
  const mouseY = Math.floor((mouse.y - 41) * sy) - 1;
  const mouseWidth = Math.ceil((mouse.x + 35) * sx) + 1 - mouseX;
  const mouseHeight = Math.ceil((mouse.y + 41) * sy) + 1 - mouseY;
  if (mouseX + mouseWidth >= chairX || mouseX < 0 || mouseY < 0 || mouseY + mouseHeight > height ||
      chairY < 0 || chairX + chairWidth > width) return;
  const bitmap = old?.bitmap ?? document.createElement('canvas');
  const stripWidth = mouseWidth + chairWidth;
  const stripHeight = Math.ceil(398 * sy) + 1 - chairY;
  if (bitmap.width !== stripWidth) bitmap.width = stripWidth;
  if (bitmap.height !== stripHeight) bitmap.height = stripHeight;
  const layer = bitmap.getContext('2d');
  if (!layer) return;
  layer.clearRect(0, 0, stripWidth, stripHeight);
  drawSceneChair(ctx, character, shift ? { camera: new DOMMatrix().translate(shift * 2, 0) } : undefined);
  drawMouse(ctx, mouse, character === '一二', devicesFacePet);
  layer.drawImage(ctx.canvas, chairX, chairY, chairWidth, bitmap.height, mouseWidth, 0, chairWidth, bitmap.height);
  layer.drawImage(ctx.canvas, mouseX, mouseY, mouseWidth, mouseHeight, 0, 0, mouseWidth, mouseHeight);
  ctx.save();
  ctx.resetTransform();
  ctx.clearRect(mouseX, mouseY, mouseWidth, mouseHeight);
  ctx.clearRect(chairX, chairY, chairWidth, stripHeight);
  ctx.restore();
  deskStrip = {
    bitmap, width, height, character, shift, x: mouse.x, y: mouse.y, reversed: devicesFacePet, layout: keyboardLayout,
    chairX, chairY, mouseX, mouseY, mouseWidth, mouseHeight,
  };
  return deskStrip;
}

const torsoOverlap = 20;
const backgroundBottom = (x: number): number => Math.max(keyboardBackY(x) + torsoOverlap, deskBackY(x));

export function drawBearScene(
  ctx: CanvasRenderingContext2D, leftMotion: PawMotion | null, rightMotion: PawMotion | null,
  workstation: Workstation, character: Character, facing: Facing, rub: HeadRubMotion,
  sweat: SweatMotion | null, chair?: ChairMotion, workstationOpacity = 1, deskIdle?: BearIdlePose | null,
  characterOnly = false, gazeOffset?: Point, typingOffset?: Point, cleanFrame = false,
  wearingHeadphones = false, headphoneColor?: AirPodsMaxColor | null,
  typingExpression: TypingExpression = 'classic',
): HeadHitArea {
  const steadyFace = typingExpression !== 'classic';
  const { mouse } = workstation;
  const seatBlend = chair?.seatBlend ?? 0;
  const phone = deskIdle?.kind === 'phone' ? deskIdle.pose : null;
  const tea = deskIdle?.kind === 'tea' ? deskIdle.pose : null;
  const boba = deskIdle?.kind === 'boba' ? deskIdle.pose : null;
  const noodle = deskIdle?.kind === 'noodle' ? deskIdle.pose : null;
  const drumstick = deskIdle?.kind === 'drumstick' ? deskIdle.pose : null;
  const sleep = deskIdle?.kind === 'sleep' ? deskIdle.pose : null;
  const nosePick = deskIdle?.kind === 'nosePick' ? deskIdle.pose : null;
  const idleBusy = phone ? phone.pawBlend : tea ? tea.armReach : boba ? boba.armReach : noodle ? noodle.armReach : drumstick ? drumstick.armReach : sleep ? sleep.pawFold : 0;
  const pawFree = 1 - idleBusy;
  const leftReach = smoothStep(leftMotion?.swing ?? 0) * pawFree;
  // 抠鼻的爪子收回来时，画面右侧的爪子才逐渐接过按键。
  const rightReach = smoothStep(rightMotion?.swing ?? 0) * pawFree * (1 - (nosePick?.lift ?? 0));
  const mouseReach = steadyFace ? 0 : leftReach * (leftMotion?.mouseGrip ?? 0);
  const leftKeyReach = leftReach - mouseReach;
  const bothExtended = smoothStep(Math.min(leftKeyReach, rightReach) / 0.86);
  const neckLift = steadyFace ? 0 : 1.6 * bothExtended;

  // 上身绕坐姿下方倾向鼠标或长键盘的主打字区，双爪用新坐标换算落点，仍能对准鼠标和键帽。
  // 握鼠标同时右手向远端按键伸出时进一步回正重心，避免身体过度左倾导致右臂拉直变形。
  const rightOut = rightMotion && rightReach > 0 && mouseReach > 0
    ? smoothStep((sceneToBear.transformPoint(rightMotion.aim).x - 140) / 65) : 0;
  const lean = (mouseReach + 0.35 * mouseReach * (1 - mouseReach)) * (1 - (0.38 + 0.50 * rightOut) * rightReach);
  const towardMouse = 33 + (mouseHome.x - mouse.x) * 0.42;
  const leanDrop = 4.5 * Math.max(lean, mouseReach * rightReach) + (mouse.y - mouseHome.y) * 0.17 * lean;
  let bodyTransform = (lean > 0 || leanDrop > 0) ? bearToScene
    .translate(-towardMouse * lean, leanDrop)
    .translate(120, 172).rotate(-5.5 * lean).translate(-120, -172) : bearToScene;
  const typingWeight = steadyFace ? 0 : pawFree * (1 - seatBlend) * (1 - mouseReach);
  const typingShiftX = (typingOffset?.x ?? 0) * typingWeight;
  const typingShiftY = (typingOffset?.y ?? 0) * typingWeight;
  // 侧移和点头的进度可以不同，只有两个方向都不变时才复用变换。
  let toBear = sceneToBear;
  const cached = !lean && typingPose?.x === typingShiftX && typingPose.y === typingShiftY ? typingPose : undefined;
  if (cached) {
    bodyTransform = cached.body;
    toBear = cached.inverse;
  } else {
    if (typingShiftX || typingShiftY) {
      bodyTransform = bodyTransform
        .translate(typingShiftX, typingShiftY + Math.abs(typingShiftX) * 0.05)
        .translateSelf(120, 178).rotateSelf(typingShiftX * 0.10).translateSelf(-120, -178);
    }
    if (bodyTransform !== bearToScene) toBear = bodyTransform.inverse();
    if (!lean && (typingShiftX || typingShiftY)) {
      typingPose = { x: typingShiftX, y: typingShiftY, body: bodyTransform, inverse: toBear };
    }
  }
  const left = leftMotion ? posePaw(leftMotion, leftReach, false, neckLift, toBear) : restingPaw;
  const right = rightMotion && rightReach > 0 ? posePaw(rightMotion, rightReach, true, neckLift, toBear) : null;
  const headFacing = steadyFace ? 'center' : rub.amount > 0 || deskIdle ? 'left' : facing;
  const typingTurn = !steadyFace && headFacing === 'left' && !deskIdle && gazeOffset
    ? clamp(gazeOffset.x / 20, -1, 1) * (1 - (chair?.swivel ?? 0)) : undefined;
  // 揉头抬起或转脸露出下颌时，将肩线接到头部轮廓后方。
  const shoulderOverlap = Math.max(rub.amount * clamp(-rub.y / 55, 0, 1), (typingTurn ?? 0) * (1 - rub.amount));
  const bodyInScene = chair && (!chair.camera.isIdentity || chair.weightShift || chair.hipsForward)
    ? chair.camera.multiply(bodyTransform).multiply(seatedWeight(chair))
    : bodyTransform;
  const seatedScale = chair && chair.bodyScale !== 1
    ? new DOMMatrix().translate(132, 190).scale(chair.bodyScale).translate(-132, -190)
    : identityScale;
  const tabletop = seatBlend > 0 ? ctx.getTransform().multiply(bearToScene) : null;

  const torsoDx = phone ? phone.hunch * 1.2 + phone.headExtraX * 0.25
    : tea ? tea.headDx * 0.25 : boba ? boba.headDx * 0.25 : sleep ? sleep.headDx * 0.22 : 0;
  const torsoDy = phone ? phone.hunch * 7.2 + phone.headExtraY * 0.35
    : tea ? tea.mugLift * 1.5 + Math.min(0, tea.headDy) * 0.25
    : boba ? boba.cupLift * 1.2
    : sleep ? sleep.sleepPose * 4.2 + Math.min(0, sleep.headDy) * 0.3 : 0;
  const chairShiftX = (phone ? phone.hunch * 1.0 : tea ? tea.mugLift * 0.8 : boba ? boba.cupLift * 0.6 : sleep ? sleep.sleepPose * 2.0 : 0)
    + typingShiftX * 0.9 - towardMouse * lean * 0.58;
  const chairShiftY = phone ? phone.hunch * 2.2 : tea ? tea.mugLift * 1.2 : boba ? boba.cupLift * 0.9 : sleep ? sleep.sleepPose * 2.5 : 0;
  const buttons = workstation.mouseButtons;
  const interactive = leftMotion || rightMotion || rub.amount;
  if (!interactive) releaseDeskStrip();
  // Only the live scene starts from a blank canvas. Transitions and previews
  // can already contain background art, so they preserve the usual paint order.
  const plainDesk = cleanFrame && !characterOnly && workstationOpacity === 1 && !chair && !deskIdle;
  const strip = plainDesk && interactive && !mouseReach && (!typingShiftX || cached)
    && !buttons?.left && !buttons?.right && !buttons?.middle
    ? stationaryProps(ctx, character, chairShiftX, workstation) : undefined;
  const earlyKeys = plainDesk
    ? beginKeyboard(ctx, workstation.pressDepths, character, workstation.devicesFacePet, workstation.keyboardLayout, backgroundBottom)
    : undefined;
  if (strip) {
    const { bitmap, chairX, chairY, mouseWidth } = strip;
    const w = bitmap.width - mouseWidth;
    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(bitmap, mouseWidth, 0, w, bitmap.height, chairX, chairY, w, bitmap.height);
    ctx.restore();
  } else if (!characterOnly) {
    const chairOverlay = !chair && (chairShiftX !== 0 || chairShiftY !== 0)
      ? { camera: new DOMMatrix().translate(chairShiftX * 2, chairShiftY * 2) }
      : chair;
    drawSceneChair(ctx, character, chairOverlay);
  }
  ctx.save();
  // 常规坐姿下将键盘后方的躯干裁在键盘高度内，避免 104/108 布局向鼠标极限前倾时躯干底边从键盘下方露出。
  if (!characterOnly && workstationOpacity > 0 && !chair) clipAboveKeyboard(ctx, torsoOverlap);
  applyBearStyle(ctx, bodyInScene, character);
  let bodyPaths: Path2D[] | undefined;
  if (seatBlend < 1) {
    ctx.save();
    ctx.globalAlpha *= 1 - seatBlend;
    if (torsoDx !== 0 || torsoDy !== 0) ctx.translate(torsoDx, torsoDy);
    const localBodies: Path2D[] | undefined = character === '布布' || (character === '一二' && (rub.amount > 0 || noodle !== null))
      ? [] : undefined;
    if (sleep && sleep.pawFold > 0.005) {
      const torso = drawSleepTorsoAndLeftArm(ctx, sleep);
      localBodies?.push(torso);
    } else if (noodle && noodle.armReach > 0.005) {
      const torso = drawNoodleTorso(ctx, noodle.armReach);
      localBodies?.push(torso);
      const idleLeftFade = 1 - smoothStep(noodle.armReach / 0.42);
      if (idleLeftFade > 0.01) drawPaws(ctx, left, right, false, shoulderOverlap, localBodies, idleLeftFade);
    } else {
      const torso = paintSilhouette(ctx, plainDesk && left === restingPaw && !right && !shoulderOverlap
        ? restingTorso : torsoPaths(left, right, neckLift, shoulderOverlap));
      localBodies?.push(torso);
      const restFade = phone ? pawFree : 1;
      if (restFade > 0.01) drawPaws(ctx, left, right, false, shoulderOverlap, localBodies, restFade);
    }
    if (localBodies) {
      if (torsoDx !== 0 || torsoDy !== 0) {
        const shift = new DOMMatrix().translate(torsoDx, torsoDy);
        bodyPaths = localBodies.map((path) => {
          const shifted = new Path2D();
          shifted.addPath(path, shift);
          return shifted;
        });
      } else {
        bodyPaths = localBodies;
      }
    }
    ctx.restore();
  }
  if (chair && tabletop) {
    ctx.save();
    ctx.transform(seatedScale.a, 0, 0, seatedScale.d, seatedScale.e, seatedScale.f);
    ctx.globalAlpha *= seatBlend;
    const seatedTorso = drawChairTorso(ctx, character);
    if (character === '布布' && seatBlend >= 0.5) {
      const occlusion = new Path2D();
      occlusion.addPath(seatedTorso, seatedScale);
      bodyPaths = [occlusion];
    }
    drawChairFeet(ctx, character, chair, tabletop, false);
    ctx.restore();
  }
  const collarVis = sleep ? 1 - smoothStep((sleep.sleepPose - 0.55) / 0.30) : 1;
  if (character === '一二' && collarVis > 0.01) {
    ctx.save();
    if ((rub.amount > 0 || noodle !== null) && bodyPaths) {
      if (bodyPaths[0] === restingTorso.fill && bodyPaths[1] === restingArm.fill) {
        ctx.clip(restingCollar);
      } else {
        const collarClip = new Path2D();
        for (const path of bodyPaths) collarClip.addPath(path);
        ctx.clip(collarClip);
      }
    }
    ctx.globalAlpha *= collarVis;
    ctx.fillStyle = ink;
    const align = chair?.headAlign ?? 0;
    if (align > 0) {
      ctx.translate(120 + 1.5 * align, 84 - 2.6 * align);
      ctx.scale(1 - 0.012 * align, 1 - 0.045 * align);
      ctx.translate(-120, -84);
    }
    if (seatBlend > 0) {
      const collarScale = 1 - 0.15 * seatBlend;
      ctx.translate(114 - 8 * seatBlend, 151);
      ctx.scale(collarScale, collarScale);
      ctx.translate(-114, -151);
    }
    const idleCollarLift = sleep ? Math.min(0, sleep.headDy) * 0.65
      : tea ? Math.min(0, tea.headDy) * 0.65
      : boba ? Math.min(0, boba.headDy) * 0.55 : 0;
    ctx.translate(rub.x * 0.065 + torsoDx, -neckLift + Math.min(0, rub.y * 0.075) + torsoDy + idleCollarLift);
    ctx.fill(collar);
    ctx.restore();
  }
  if (chair && seatBlend > 0 && chair.scoop < 0.44) {
    ctx.save();
    ctx.transform(seatedScale.a, 0, 0, seatedScale.d, seatedScale.e, seatedScale.f);
    ctx.globalAlpha *= seatBlend * (1 - smoothStep((chair.scoop - 0.12) / 0.32));
    drawChairHands(ctx, character, chair);
    ctx.restore();
  }
  ctx.restore();

  // 桌面固定在键盘所在的位置，椅子带着角色移动，脚抬过桌沿才画到前面。
  if (!characterOnly) {
    if (chair && chair.desk > 0) drawFishingDesk(ctx, chair.desk);
    // Complete the keyboard before the mouse, front paws and head are drawn.
    if (earlyKeys) finishKeyboard(ctx, earlyKeys);
    if (strip) {
      if (!earlyKeys) drawKeyboard(ctx, workstation.pressDepths, character, workstation.devicesFacePet, workstation.keyboardLayout);
      const { bitmap, mouseX, mouseY, mouseWidth, mouseHeight } = strip;
      ctx.save();
      ctx.resetTransform();
      ctx.drawImage(bitmap, 0, 0, mouseWidth, mouseHeight, mouseX, mouseY, mouseWidth, mouseHeight);
      ctx.restore();
    } else if (earlyKeys) {
      drawMouse(ctx, mouse, character === '一二', workstation.devicesFacePet, buttons);
    } else {
      drawWorkstation(ctx, workstation, character, workstationOpacity * (1 - (chair?.desk ?? 0)));
    }
  }

  ctx.save();
  applyBearStyle(ctx, bodyInScene, character);
  if (seatBlend < 1 && pawFree > 0.01) {
    drawPaws(ctx, left, right, true, shoulderOverlap, bodyPaths, (1 - seatBlend) * pawFree);
  }
  const footContact = chair ? smoothStep((chair.tableReach - 0.79) / 0.21) : 0;
  if (chair && tabletop && footContact < 1) {
    ctx.save();
    ctx.transform(seatedScale.a, 0, 0, seatedScale.d, seatedScale.e, seatedScale.f);
    ctx.globalAlpha *= 1 - footContact;
    drawChairFeet(ctx, character, chair, tabletop, true);
    ctx.restore();
  }
  // 肩膀探向前排时，头只跟进一部分，留出键帽上方的视线。
  const head = drawHead(ctx, left, right, bothExtended, neckLift + typingShiftY * 0.55, character, headFacing, rub, sweat, bodyPaths,
    chair?.swivel ?? 0, chair?.headAlign, deskIdle, gazeOffset, typingTurn, wearingHeadphones, headphoneColor, typingExpression);
  ctx.restore();
  if (nosePick) {
    ctx.save();
    if (!characterOnly && workstationOpacity > 0) clipAboveKeyboard(ctx, -1);
    applyBearStyle(ctx, bodyInScene.multiply(head.transform), character);
    drawNosePickPaw(ctx, nosePick);
    ctx.restore();
  }
  if (footContact > 0) drawFishingFeet(ctx, character, footContact);
  if (chair && chair.scoop > 0) {
    drawScoopingFish(ctx, character, chair.scoop);
  }
  if (phone) {
    drawPhoneAndPaws(ctx, character, phone, torsoDx, torsoDy, bearToScene);
  } else if (tea) {
    drawTeaMugAndArms(ctx, character, tea, bearToScene);
  } else if (boba) {
    drawBobaCupAndArms(ctx, character, boba, head.transform, bearToScene, wearingHeadphones);
  } else if (noodle) {
    drawNoodleCupAndArms(ctx, character, noodle, head.transform, bearToScene);
  } else if (drumstick) {
    drawDrumstickOverlay(ctx, character, drumstick, head.transform, bearToScene);
  } else if (sleep) {
    drawRightFoldedForearm(ctx, character, sleep, torsoDx, torsoDy, bearToScene);
    // 用原头轮廓在颈肩交界处精准重描右脸颊下沿，避免右脸边缘露白点或双线。
    if (sleep.pawFold > 0.01) {
      ctx.save();
      applyBearStyle(ctx, bodyInScene, character);
      ctx.transform(head.transform.a, head.transform.b, head.transform.c, head.transform.d, head.transform.e, head.transform.f);
      ctx.beginPath();
      ctx.rect(134, 134, 72, 26);
      ctx.clip();
      ctx.fillStyle = colors[character].fur;
      ctx.fill(head.paths.outline);
      ctx.save();
      ctx.clip(head.paths.outline);
      ctx.fillStyle = colors[character].blush;
      oval(ctx, 155.5, 130.5 + sleep.sleepPose * 2.2, 14.7, 14.6);
      ctx.restore();
      ctx.stroke(head.paths.outline);
      ctx.restore();
    }
    drawZzz(ctx, sleep.zzzTime, sleep.zzzFade, bearToScene);
  }
  return head.hitArea;
}
