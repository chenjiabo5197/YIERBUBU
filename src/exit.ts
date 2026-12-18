import { bearToScene, colors, drawBearScene, drawWorkstation, ink, type Character, type Workstation } from './bearScene';
import { clamp, easeOutCubic, smoothStep } from './drawUtils';
import { exitFrames } from './exitPoses';
import { drawKeyboard } from './keyboard';
import { drawMouse } from './mouse';

// 还原 697.gif（一二）与 698.gif（布布）的「蹬桌下班」退场动作：
// 0–160ms 静默态实心微沉起势 + 皱眉，160–2700ms 播放 #3–#23 蹬远旋转退场，
// 并在 #9 蹬桌瞬间同步触发键盘被蹬走滑动，#10 起以纯矢量笔触绘制「下班」。
export const exitMs = 2_700;

const startFrame = 3;
const endFrame = 23;
const trembleFrame = 6;
const kickFrame = 9;
const prepMs = 160;
const frameDurationMs = (exitMs - prepMs) / (endFrame - startFrame + 1);

const gifScale = 2.06;
const originX = 96;
const originY = 2;
const poseScale = gifScale * 240 / 640;

const noRub = { x: 0, y: 0, amount: 0 };

// 矢量「下班」手写笔触（在原始 240×240 GIF 坐标系中定位，避免低清位图白边与闪烁）。
const xiabanStrokes = new Path2D([
  // 下
  'M 14 49 Q 29 48 45 48',
  'M 29.5 49 Q 29.8 65 30.2 80',
  'M 35 59 Q 39.5 61.5 43.5 65',
  // 班：左「王」
  'M 10 101 Q 16.5 100.5 23 100',
  'M 11 113 Q 17 113 23 113',
  'M 17 101 L 17.5 126.5',
  'M 11 128 Q 17.5 127 24.5 125.5',
  // 班：中「丶」与竖撇
  'M 28.5 107.5 L 28.5 115.5',
  'M 35 94 Q 34 114 32 130.5',
  // 班：右「王」
  'M 39.5 101.5 Q 46.5 101 52.5 100.5',
  'M 39 113.5 Q 46.5 113 53.5 113',
  'M 46.5 102 Q 46.2 114 45.5 127',
  'M 38.5 128 Q 47 127.5 55.5 127.5',
].join(' '));

// #3–#5 按姿态定时刷新，从 #6 起连续绘制桌面抖动、滑出和文字。
export function exitHoldUntil(time: number): number {
  const frame = Math.floor((time - prepMs) / frameDurationMs);
  if (frame < 0 || startFrame + frame >= trembleFrame) return 0;
  return prepMs + (frame + 1) * frameDurationMs;
}

function drawTransitionBrows(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3.0;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(82, 95);
  ctx.lineTo(90, 99);
  ctx.moveTo(140, 95);
  ctx.lineTo(132, 99);
  ctx.stroke();
  ctx.restore();
}

function drawExitPose(
  ctx: CanvasRenderingContext2D,
  character: Character,
  rawFrame: number,
): void {
  const isBubu = character === '布布';
  // #22、#23 角色已离开画面，桌面和文字继续播放。
  const frame = exitFrames[Math.floor(rawFrame) - startFrame];
  if (!frame) return;
  const pose = frame[character];

  // #14–#17 把原画的右边界移到画布外，避免出画时提前截断。
  const exitSlideX = 10 * smoothStep((rawFrame - 14) / 3);
  ctx.save();
  ctx.translate(originX + exitSlideX, originY);
  ctx.scale(poseScale, poseScale);
  ctx.fillStyle = ink;
  ctx.fill(pose.outline, 'evenodd');
  ctx.fillStyle = colors[character].fur;
  ctx.fill(pose.fur, 'evenodd');
  if (frame.limbs) {
    ctx.lineWidth = frame.limbs.width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = ink;
    ctx.stroke(frame.limbs.folds);
  }
  ctx.fillStyle = ink;
  if (pose.pads) ctx.fill(pose.pads);
  if (pose.bow) ctx.fill(pose.bow);
  if (pose.cheeks) {
    ctx.fillStyle = colors[character].blush;
    ctx.fill(pose.cheeks);
  }
  if (pose.mouth) {
    ctx.fillStyle = '#fd7673';
    ctx.fill(pose.mouth);
  }

  const shell = ctx.createLinearGradient(0, frame.chairTop, 0, frame.chairBottom);
  shell.addColorStop(0, isBubu ? '#8b7570' : '#ffc1c3');
  shell.addColorStop(1, isBubu ? '#796764' : '#f2b3b5');
  ctx.fillStyle = shell;
  ctx.fill(isBubu && frame.bubuChair ? frame.bubuChair : frame.chair);
  if (pose.base) {
    ctx.fillStyle = '#d4cecc';
    ctx.fill(pose.base);
  }
  ctx.restore();
}

function drawXiabanText(ctx: CanvasRenderingContext2D, rawFrame: number): void {
  if (rawFrame < 10) return;
  const enter = clamp((rawFrame - 10) / 0.85);
  const pop = 0.84 + 0.16 * easeOutCubic(enter) + 0.04 * Math.sin(enter * Math.PI);
  const bobY = Math.sin((rawFrame - 10) * 0.95) * 1.1;

  ctx.save();
  ctx.globalAlpha *= smoothStep(enter * 1.4);
  ctx.translate(originX + 29 * gifScale, originY + 90 * gifScale + bobY);
  ctx.scale(gifScale * pop, gifScale * pop);
  ctx.translate(-32, -90);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // 保留原画风格的细白描边（纯矢量渲染，深色桌面上清晰且无闪烁）
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4.6 + 3.0;
  ctx.stroke(xiabanStrokes);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 4.6;
  ctx.stroke(xiabanStrokes);
  ctx.restore();
}

function drawKickedWorkstation(
  ctx: CanvasRenderingContext2D,
  rawFrame: number,
  character: Character,
  { pressDepths, mouse, devicesFacePet, keyboardLayout }: Workstation,
): void {
  const isBubu = character === '布布';
  let kbDx = 0;
  let kbDy = 0;
  let kbRot = 0;
  let mouseDx = 0;
  let mouseDy = 0;

  if (rawFrame >= trembleFrame && rawFrame < kickFrame) {
    const p = (rawFrame - trembleFrame) / (kickFrame - trembleFrame);
    const tremble = Math.sin(p * Math.PI * 5) * 1.4;
    kbDx = -2 * p + tremble * 0.5;
    kbDy = 2 * p + tremble * 0.4;
  } else if (rawFrame >= kickFrame) {
    const kick = easeOutCubic((rawFrame - kickFrame) / 4.2);
    kbDx = -2 - 34 * kick;
    kbDy = 2 + 22 * kick;
    kbRot = (-6.5 * kick * Math.PI) / 180;
    mouseDx = -12 * kick;
    mouseDy = 7 * kick;
  }

  ctx.save();
  ctx.translate(300 + kbDx, 395 + kbDy);
  ctx.rotate(kbRot);
  ctx.translate(-300, -395);
  drawKeyboard(ctx, pressDepths, character, devicesFacePet, keyboardLayout);
  ctx.restore();

  ctx.save();
  ctx.translate(mouseDx, mouseDy);
  drawMouse(ctx, mouse, !isBubu, devicesFacePet);
  ctx.restore();
}

export function drawExit(
  ctx: CanvasRenderingContext2D,
  elapsedMs: number,
  character: Character,
  workstation: Workstation,
): void {
  const t = clamp(elapsedMs, 0, exitMs);

  if (t < prepMs) {
    const p = easeOutCubic(t / prepMs);
    ctx.save();
    ctx.translate(0, 4 * p);
    drawBearScene(ctx, null, null, workstation, character, 'left', noRub, null, undefined, 0);
    if (t >= 60) drawTransitionBrows(ctx);
    ctx.restore();

    drawWorkstation(ctx, workstation, character);
    return;
  }

  const rawFrame = startFrame + (t - prepMs) / frameDurationMs;
  drawExitPose(ctx, character, rawFrame);
  drawXiabanText(ctx, rawFrame);
  drawKickedWorkstation(ctx, rawFrame, character, workstation);
}
