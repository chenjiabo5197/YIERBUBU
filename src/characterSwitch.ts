import { colors, drawBearScene, drawSceneChair, type Character, type Workstation } from './bearScene';
import { clamp, mix, smoothStep } from './drawUtils';
import { fishingChairMotion, fishingEnterMs } from './fishingChairMotion';
import type { Facing } from './keyboard';
import {
  bubuHop, bubuLeave, bubuWalk, handoff, yierHop, yierLeave, yierWalk, type SwitchPose,
} from './switchPoses';

export const characterSwitchMs = 4_720;
const retreatDuration = 640;
const parkedChair = fishingChairMotion(retreatDuration / fishingEnterMs);
const jumpOffStart = 850;
const jumpOffEnd = 1_150;
const pairStart = 1_540;
const pairEnd = 2_980;
const pairFade = 115;
const poseMs = 90;
const hopTravel = [0, 0.18, 0.37, 0.62, 0.87, 1, 1, 1, 1];
const hopLift = [0, 0, 10, 20, 13, 0, 0, 0];
const lastPairFrame = handoff.length - 1;
const floor = 387;

const hops = { 一二: yierHop, 布布: bubuHop };
const walks = { 一二: yierWalk, 布布: bubuWalk };
const departures = { 一二: yierLeave, 布布: bubuLeave };
// 离场共走两个六步循环，第二轮用眨眼姿态替换第 4、5 步。
const departureSteps = [0, 1, 2, 3, 4, 5, 0, 1, 2, 6, 7, 5];
const stepFeet = [211, 210];
const noRub = { x: 0, y: 0, amount: 0 };

const between = (time: number, start: number, end: number) => smoothStep((time - start) / (end - start));

interface Placement {
  x: number;
  y: number;
  pivotX: number;
  pivotY: number;
  scale: number;
  scaleY?: number;
  alpha: number;
  mirror?: boolean;
  tilt?: number;
}

const fadePoses = new WeakMap<SwitchPose, SwitchPose>();

// 淡入淡出时按奇偶规则挖掉色块下的底色，避免多层半透明填充让白毛变暗。
function poseForFade(pose: SwitchPose): SwitchPose {
  const cached = fadePoses.get(pose);
  if (cached) return cached;
  const outline = new Path2D(pose.outline);
  for (const fill of [pose.white, pose.brown, pose.mouth, pose.gold, pose.bag, pose.badge?.card]) {
    if (fill) outline.addPath(fill);
  }
  const faded = { ...pose, outline };
  if (pose.white && pose.blush) {
    faded.white = new Path2D(pose.white);
    faded.white.addPath(pose.blush);
  }
  if (pose.brown && pose.cheek) {
    faded.brown = new Path2D(pose.brown);
    faded.brown.addPath(pose.cheek);
  }
  fadePoses.set(pose, faded);
  return faded;
}

function fillPart(ctx: CanvasRenderingContext2D, path: Path2D | undefined, color: string): void {
  if (!path) return;
  ctx.fillStyle = color;
  ctx.fill(path, 'evenodd');
}

function paint(ctx: CanvasRenderingContext2D, source: SwitchPose, {
  x, y, pivotX, pivotY, scale, scaleY = scale, alpha, mirror = false, tilt = 0,
}: Placement): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(mirror ? -scale : scale, scaleY);
  ctx.translate(-pivotX, -pivotY);
  ctx.scale(0.25, 0.25);

  const pose = alpha < 1 ? poseForFade(source) : source;
  fillPart(ctx, pose.outline, '#4a251f');
  fillPart(ctx, pose.white, '#fff');
  if (pose.brown) {
    if (pose.shadeY !== undefined) {
      const coat = ctx.createLinearGradient(0, pose.shadeY, 0, pose.shadeY + 32);
      coat.addColorStop(0, colors.布布.fur);
      coat.addColorStop(1, '#dca68a');
      ctx.fillStyle = coat;
    } else {
      ctx.fillStyle = pose.warm ? colors.布布.fur : '#dca68b';
    }
    ctx.fill(pose.brown, 'evenodd');
  }
  fillPart(ctx, pose.blush, colors.一二.blush);
  fillPart(ctx, pose.cheek, pose.warm ? colors.布布.blush : '#f9c286');
  fillPart(ctx, pose.mouth, pose.badge ? '#ff9393' : '#ff9797');
  fillPart(ctx, pose.gold, pose.badge ? '#fddc77' : '#ffe479');
  fillPart(ctx, pose.bag, '#feadd1');
  if (pose.badge) {
    fillPart(ctx, pose.badge.card, '#83d8f8');
    fillPart(ctx, pose.badge.label, '#fff');
    fillPart(ctx, pose.badge.marks, '#5faadc');
  }
  ctx.restore();
}

function shadow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, alpha: number): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = '#503b32';
  ctx.beginPath();
  ctx.ellipse(x, y, radius, radius * 0.135, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHop(ctx: CanvasRenderingContext2D, character: Character, elapsed: number,
  x0: number, x1: number, alpha: number,
): void {
  // 两次跳跃各有八个姿态。落地后保持位置，直到下一跳或击掌。
  const tick = elapsed / poseMs;
  const index = Math.min(Math.floor(tick), hopLift.length - 1);
  const x = mix(x0, x1, mix(hopTravel[index], hopTravel[index + 1], tick - index));
  const lift = hopLift[index];
  shadow(ctx, x, floor + 4, 58 - lift * 0.7, (0.13 - lift * 0.002) * alpha);
  paint(ctx, hops[character][index], { x, y: floor, pivotX: 101, pivotY: 228, scale: 1.08, alpha });
}

function drawJumpOff(ctx: CanvasRenderingContext2D, time: number, character: Character, landingX: number, alpha: number): void {
  const progress = clamp((time - jumpOffStart) / (jumpOffEnd - jumpOffStart));
  const x = mix(503, landingX, 1 - (1 - progress) ** 2);
  const y = mix(284, floor, progress ** 2) - 28 * Math.sin(Math.PI * progress);
  const scale = mix(1.36, 1.08, progress);
  const frame = progress > 0.12 && progress < 0.87 ? 1 : 0;
  const compression = Math.sin(Math.PI * clamp((time - jumpOffEnd) / 110));
  shadow(ctx, x, floor + 3, 44, 0.12 * alpha * between(time, 960, jumpOffEnd));
  const bubu = character === '布布';
  // 跳离椅子复用走路的第 1、5 个姿态，落地时沿脚底压缩。
  paint(ctx, walks[character][frame * 4], {
    x, y, scale, scaleY: scale * (1 - 0.055 * compression), alpha,
    mirror: !bubu, tilt: -0.105 * Math.sin(Math.PI * progress), pivotX: 121, pivotY: bubu ? 222 : stepFeet[frame],
  });
}

function drawDeparture(ctx: CanvasRenderingContext2D, time: number, from: Character, startX: number, alpha: number): void {
  const walk = clamp((time - pairEnd) / 1_050);
  if (walk === 1) return;
  const x = mix(startX, -137, 0.2 * walk + 0.8 * walk ** 1.36);
  const y = mix(floor, 460, between(time, pairEnd, pairEnd + 640));
  const stride = Math.min(departureSteps.length - 1, Math.floor((time - pairEnd) / poseMs));
  shadow(ctx, x, y + 5, 60, 0.1 * alpha);
  paint(ctx, departures[from][departureSteps[stride]], {
    x, y, scale: from === '一二' ? 1.09 : 1.07, alpha,
    pivotX: 116, pivotY: 205,
  });
}

function upright(ctx: CanvasRenderingContext2D, character: Character, x: number, y: number,
  scale: number, alpha: number, walkTime: number,
): void {
  const bubu = character === '布布';
  const stride = Math.floor(walkTime / 40);
  const poses = walks[character];
  paint(ctx, poses[stride % poses.length], {
    x, y, scale, alpha, pivotX: 121, pivotY: bubu ? 222 : stepFeet[0],
    mirror: bubu,
  });
}

function pairFrameAt(time: number): number {
  return Math.min(lastPairFrame, Math.floor((time - pairStart) / poseMs));
}

// 击掌中段只有姿态切换。淡入淡出、转椅和镜头移动时仍逐帧绘制。
export function switchHoldUntil(time: number): number {
  if (time < pairStart + pairFade || time >= pairEnd) return 0;
  const frame = pairFrameAt(time);
  return frame === lastPairFrame ? pairEnd : pairStart + (frame + 1) * poseMs;
}

function drawParkedChair(ctx: CanvasRenderingContext2D, character: Character, dx: number, dy: number, alpha: number): void {
  ctx.save();
  ctx.translate(50 + dx, -10 + dy);
  ctx.globalAlpha *= alpha;
  drawSceneChair(ctx, character, parkedChair);
  ctx.restore();
}

function drawSeated(ctx: CanvasRenderingContext2D, character: Character, facing: Facing, retreatTime: number,
  workstation: Workstation, dx = 0, dy = 0,
): void {
  const motion = retreatTime >= retreatDuration ? parkedChair : fishingChairMotion(retreatTime / fishingEnterMs);
  ctx.save();
  ctx.translate(50 + dx, -10 + dy);
  drawBearScene(ctx, null, null, workstation, character, facing, noRub, null,
    motion, 1 - between(retreatTime, 120, 550));
  ctx.restore();
}

export function drawCharacterSwitch(ctx: CanvasRenderingContext2D, time: number, from: Character, to: Character,
  facing: Facing, workstation: Workstation,
): void {
  const oldX = from === '一二' ? 423 : 418;
  const newX = from === '一二' ? 239 : 258;
  // 站立段的构图比桌前更宽，等接班角色坐好后再回到原比例。
  const wide = between(time, retreatDuration, jumpOffStart) * (1 - between(time, 3_640, 4_040));
  const scale = 1 - 0.16 * wide;
  ctx.save();
  ctx.translate(310, 397);
  ctx.scale(scale, scale);
  ctx.translate(-360, -387);

  if (time >= 4_040) {
    // 接班角色和椅子沿摸鱼退椅的同一段轨迹倒着滑回桌前。
    drawSeated(ctx, to, facing, characterSwitchMs - time, workstation);
    ctx.restore();
    return;
  }

  const offChair = time >= jumpOffStart;
  const sharedDrift = 122 * between(time, retreatDuration, jumpOffStart);
  const parkDistance = 196;
  const park = sharedDrift + (parkDistance - 122) * between(time, jumpOffStart, 1_080);
  const unpark = 1 - between(time, 3_370, 3_830);
  const chairColor = between(time, 3_510, 3_780);
  const chairY = -4 * park / parkDistance * unpark;
  if (!offChair) {
    drawSeated(ctx, from, facing, time, workstation, sharedDrift, chairY);
  } else {
    if (chairColor < 1) drawParkedChair(ctx, from, park * unpark, chairY, 1);
    if (chairColor > 0) drawParkedChair(ctx, to, park * unpark, chairY, chairColor);
  }

  const meetIn = between(time, pairStart, pairStart + pairFade);
  const meetOut = between(time, pairEnd, pairEnd + 110);
  if (time < pairStart + pairFade) {
    if (offChair) drawJumpOff(ctx, time, from, oldX, 1 - meetIn);
    if (time >= 820) drawHop(ctx, to, time - 820, 139, newX, 1 - meetIn);
    else if (time >= 100) drawHop(ctx, to, time - 100, -75, 139, 1 - meetIn);
  }
  if (time >= pairStart && time < pairEnd + 110) {
    const alpha = meetIn * (1 - meetOut);
    const frame = pairFrameAt(time);
    const mirror = from === '一二';
    shadow(ctx, newX, 386, 64, 0.1 * alpha);
    shadow(ctx, oldX, 386, 68, 0.1 * alpha);
    paint(ctx, handoff[frame], { x: mirror ? 507 : 152, y: 22, pivotX: 0, pivotY: 0, scale: 1.6, alpha, mirror });
  }
  if (time >= pairEnd) {
    const approach = between(time, 3_260, 3_800);
    const mount = between(time, 3_800, 4_040);
    const x = mix(mix(newX, 343, approach), 381, mount);
    const y = mix(floor, 284, mount) - 12 * Math.sin(Math.PI * mount);
    shadow(ctx, x, floor + 4, 59, 0.1 * (1 - mount) * meetOut);
    const walkTime = time >= 3_260 && time < 3_800 ? time - 3_260 : 0;
    upright(ctx, to, x, y, mix(1.08, 1.31, mount), meetOut, walkTime);
    drawDeparture(ctx, time, from, oldX, meetOut);
  }
  ctx.restore();
}
