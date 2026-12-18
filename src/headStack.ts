import {
  bubuHead, bubuHeadStrokeClip, colors, drawBearScene, drawBubuEar, ink, outlineWidth,
  sideHead, smile, type Character, type Workstation,
} from './bearScene';
import { bell, clipAboveKeyboard, mix, oval, smoothStep } from './drawUtils';
import { drawFlyingBack, drawFlyingPaw, drawStackPose } from './headStackFrames';
import { headphoneFlightMs, type HeadStackPose } from './headStackMotion';
import type { AirPodsMaxColor } from './accessories';
import { drawAirPodsMaxCups, drawAirPodsMaxHeadband } from './airpodsMax';

const wallX = 287;
const restRub = { x: 0, y: 0, amount: 0 };

// 以肩为轴带动整段躯干，末端与落地首帧共用背部曲线和脚尖。
const landingZoom = 0.932;
const landingScale = (250 / 240) / landingZoom;
function drawBody(ctx: CanvasRenderingContext2D, guest: Character, pose: HeadStackPose): void {
  const { jump, squat } = pose;
  const turn = smoothStep((jump - 0.09) / 0.62);
  ctx.save();
  ctx.translate(mix(2 - 10 * squat, 32 * landingScale, turn), mix(39, 32 * landingScale, turn));
  ctx.rotate(0.76 * (1 - turn));
  ctx.scale(landingScale, landingScale);
  ctx.translate(-152, -92);
  drawFlyingBack(ctx, guest);
  ctx.restore();
}

const tongue = new Path2D('M 105 110 Q 111 115 117 110 C 121 123 117 128 111 128 C 105 128 102 123 105 110 Z');
const grin = new Path2D('M 104 108 Q 106 115 111 109 Q 116 115 118 108');

function drawWall(ctx: CanvasRenderingContext2D, amount: number): void {
  if (!amount) return;
  ctx.save();
  ctx.globalAlpha *= amount;
  const edge = ctx.createLinearGradient(0, 0, 0, 250);
  edge.addColorStop(0, 'rgba(72,36,28,0)');
  edge.addColorStop(0.28, 'rgba(72,36,28,0.65)');
  edge.addColorStop(0.82, 'rgba(72,36,28,0.65)');
  edge.addColorStop(1, 'rgba(72,36,28,0)');
  ctx.fillStyle = edge;
  ctx.fillRect(wallX - 1.2, 0, 2.4, 250);
  ctx.restore();
}

// 镜像参考里贴着窗沿的圆爪，掌根向肩膀敞开。握住时外沿不随探头滑动。
const hookedPaw = new Path2D('M-10 -10 C4 -13 11 -8 11 0 C11 8 5 12 -6 11');
const roundPaw = new Path2D(hookedPaw);
roundPaw.bezierCurveTo(-17, 8, -17, -6, -10, -10);

function drawGrip(
  ctx: CanvasRenderingContext2D, fur: string, pose: HeadStackPose, x: number, y: number, scale: number, unhook: number,
): void {
  const { grip, peek, squat, jump } = pose;
  if (!grip && !jump) return;
  const flying = jump > 0;
  // 同一只手从窗沿收至下巴下方，退场沿原路伸回去。
  const freeX = flying ? x - 41 * scale : wallX + 28;
  const freeY = flying ? y + (49 + 15 * Math.sin(jump * Math.PI)) * scale : 157;
  const size = mix(flying ? 1.17 * scale : 1, 1, grip);
  ctx.save();
  ctx.translate(mix(freeX, wallX - 10 * unhook, grip), mix(freeY, 152 + 5 * squat, grip));
  ctx.scale(size, size);
  ctx.fillStyle = fur;
  const wrap = 1 - smoothStep((peek * grip - 0.89) / 0.1) * (1 - unhook);
  ctx.fill(wrap > 0 ? roundPaw : hookedPaw);
  if (wrap < 1) ctx.stroke(hookedPaw);
  if (wrap > 0) {
    ctx.globalAlpha *= wrap;
    ctx.stroke(roundPaw);
  }
  ctx.restore();
}

function drawGuestHead(ctx: CanvasRenderingContext2D, guest: Character, pose: HeadStackPose): void {
  const bubu = guest === '布布';
  const { fur, blush } = colors[guest];
  const { outline } = bubu ? bubuHead : sideHead;
  ctx.translate(-122, -88);
  if (bubu) {
    drawBubuEar(ctx, 66, -0.32, 40);
    drawBubuEar(ctx, 173, 0.35, 40);
  } else {
    ctx.fillStyle = ink;
    oval(ctx, 67, 41, 15.2, 15.8, -0.32);
  }
  ctx.fillStyle = fur;
  ctx.fill(outline);
  ctx.save();
  ctx.clip(outline);
  ctx.fillStyle = blush;
  oval(ctx, 56.5, 129, 14.2, 14.8, -0.19);
  oval(ctx, 155.5, 131 + 7 * pose.jump, 14.7, 14.6);
  ctx.restore();
  ctx.save();
  if (bubu) ctx.clip(bubuHeadStrokeClip, 'evenodd');
  ctx.stroke(outline);
  ctx.restore();
  ctx.fillStyle = ink;
  if (!bubu) oval(ctx, 173, 40, 16.6, 16.1, 0.35);

  ctx.translate(-3 * (1 - pose.jump), 4 * pose.jump);
  oval(ctx, 84.5, 108.5, 6.9, mix(7.2, 1.7, pose.blink));
  oval(ctx, 137.5, 109.5, 7.1, mix(7.2, 1.7, pose.blink));
  ctx.lineWidth = 2.9;
  if (pose.jump < 0.18) {
    ctx.stroke(smile);
  } else {
    ctx.fillStyle = '#ff918c';
    ctx.fill(tongue);
    ctx.stroke(tongue);
    ctx.stroke(grin);
  }
}

const shoulderShift = 21;
const retractStartMs = 94;
const gripReturnMs = 243;

// 松爪和收爪时只有一部分手臂露出来。挥拍时长度、粗细固定，绕肩转动。
function drawSwat(ctx: CanvasRenderingContext2D, fur: string, pose: HeadStackPose, reach: number): void {
  const { swatMs: ms, squat } = pose;
  const roll = smoothStep(1 - (gripReturnMs - ms) / 60);
  const angle = 1.05 * bell(ms, -172, -42, 88) - 0.09 * smoothStep(ms / 88) * (1 - roll);
  const radius = 12.5 - 1.5 * roll;
  const lift = Math.sin(angle);
  const shoulderX = wallX - 10 - shoulderShift * reach + 5 * lift - 2 * squat * (1 - roll);
  const shoulderY = 152 - 3 * lift + 5 * squat;
  const length = 50 * reach + 2 * roll;
  ctx.save();
  ctx.translate(shoulderX, shoulderY);
  ctx.rotate(angle);
  ctx.fillStyle = fur;
  ctx.beginPath();
  // 两侧平行，掌端为半圆。上缘止于下巴，根部保留开口，填色时与身体相接。
  ctx.moveTo(-5 * lift, -radius);
  ctx.arc(-length, 0, radius, -Math.PI / 2, Math.PI / 2, true);
  ctx.lineTo(-2 * reach, radius);
  if (roll) {
    // 掌心收进下巴下方后，沿半圆逐渐露出扣向窗沿的那一侧。
    ctx.arc(0, 0, radius, Math.PI / 2, Math.PI / 2 - Math.PI * roll, true);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  const flash = bell(ms, 0, 48, 140);
  if (!flash) return;
  ctx.save();
  ctx.translate(205, 95);
  ctx.globalAlpha *= flash;
  ctx.scale(flash, flash);
  ctx.strokeStyle = '#e49142';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-5, -11);
  ctx.lineTo(-9, -22);
  ctx.moveTo(4, -9);
  ctx.lineTo(10, -17);
  ctx.stroke();
  ctx.restore();
}

function drawVisitor(ctx: CanvasRenderingContext2D, guest: Character, pose: HeadStackPose, swat: boolean): void {
  const { grip, peek, jump, squat, swatMs: ms } = pose;
  const { fur } = colors[guest];
  const travel = smoothStep((jump - 0.24) / 0.76);
  const x = mix(382 - 94 * peek + 10 * squat, 143.5, travel);
  const y = mix(86 - 10 * peek + 10 * squat, 63, 1 - (1 - jump) ** 3)
    + 6 * bell(jump, 0, 0.28, 0.66);
  const scale = mix(1, landingZoom, travel) - 0.084 * bell(jump, 0.06, 0.51, 1);
  ctx.save();
  ctx.scale(2, 2);
  ctx.strokeStyle = ink;
  ctx.lineWidth = outlineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // 窗沿只遮住身体和头，爪尖可以越过边缘。
  const edge = wallX + 13 * (1 - grip);
  const behindWall = () => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, edge - grip, 250);
    ctx.clip();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
  };
  const reach = swat
    ? smoothStep((ms + 175) / 122) * smoothStep((gripReturnMs - ms) / (gripReturnMs - retractStartMs))
    : 0;
  behindWall();
  ctx.translate(-shoulderShift * reach, 0);
  drawBody(ctx, guest, pose);
  ctx.restore();
  drawWall(ctx, grip);
  // 手臂落到下巴下方时换层，收手全程由下巴遮住掌根。
  const retracting = ms >= retractStartMs;
  if (!reach) {
    const unhook = swat ? smoothStep((ms + 215) / 40) * (1 - smoothStep((ms - gripReturnMs) / 44)) : 0;
    drawGrip(ctx, fur, pose, x, y, scale, unhook);
  } else if (retracting) {
    drawSwat(ctx, fur, pose, reach);
  }
  behindWall();
  ctx.save();
  ctx.translate(6 * reach, -6 * reach);
  ctx.rotate(-0.19 * (1 - travel) * peek);
  drawGuestHead(ctx, guest, pose);
  ctx.restore();
  if (jump > 0.12) {
    const lift = smoothStep((jump - 0.16) / 0.61);
    ctx.translate(0, 32 * (1 - lift));
    ctx.scale(landingScale, landingScale);
    ctx.translate(-120, -60);
    drawFlyingPaw(ctx, guest);
  }
  ctx.restore();
  if (reach && !retracting) drawSwat(ctx, fur, pose, reach);
  ctx.restore();
}

// 先在桌面坐标系裁到键盘后沿，再沿头部坐标让被拍到的一侧先落下。
function drawFallingHeadphones(
  ctx: CanvasRenderingContext2D, color: AirPodsMaxColor, head: DOMMatrix, t: number, turn: number,
): void {
  const shrink = 1 - 0.29 * smoothStep(t / 0.57);
  ctx.save();
  clipAboveKeyboard(ctx);
  ctx.setTransform(head);
  ctx.translate(122 + 19 * smoothStep(t / 0.42), 94 + 128 * t + 67 * t * t);
  ctx.rotate(0.38 * smoothStep(t / 0.55));
  ctx.scale(shrink, shrink);
  ctx.translate(-122, -94);
  const spread = 0.75 * bell(t, 0, 0.18, 0.67);
  drawAirPodsMaxHeadband(ctx, color, spread, turn);
  drawAirPodsMaxCups(ctx, color, spread, false, turn);
  ctx.restore();
}

export function drawHeadStackFrame(
  ctx: CanvasRenderingContext2D, workstation: Workstation, host: Character, pose: HeadStackPose,
  headphones: AirPodsMaxColor | null,
): void {
  if (pose.frame !== null) {
    drawStackPose(ctx, host, pose);
    return;
  }

  const { peek, jump, swatMs } = pose;
  const air = bell(jump, 0.16, 0.55, 1);
  const pan = smoothStep(jump / 0.45) + 0.22 * air;
  const lean = peek * (1 - smoothStep(jump / 0.88));
  const zoom = mix(1, landingZoom, smoothStep(jump / 0.7)) - 0.084 * air;
  ctx.save();
  ctx.translate(310, 194 + 155 * pan);
  ctx.scale(zoom, zoom);
  ctx.translate(-310, -194);
  const worn = headphones !== null && swatMs <= 0;
  const space = headphones ? 1 - smoothStep((swatMs - 90) / (headphoneFlightMs - 90)) : 0;
  const flinch = headphones ? bell(swatMs, 0, 75, 235) : 0;
  const head = drawBearScene(ctx, null, null, workstation, host, 'left', restRub, null, undefined,
    1 - smoothStep(jump / 0.55), null, false,
    { x: 18 * lean, y: -8 * Math.sin(Math.PI * jump) },
    { x: -(24 + 14 * space) * lean, y: 4 * flinch }, false, worn, headphones);
  if (headphones && swatMs > 0 && swatMs < headphoneFlightMs) {
    drawFallingHeadphones(ctx, headphones, head.transform, swatMs / headphoneFlightMs, 0.9 * lean);
  }
  ctx.restore();
  drawStackPose(ctx, host, pose);
  drawVisitor(ctx, host === '一二' ? '布布' : '一二', pose, headphones !== null);
}
