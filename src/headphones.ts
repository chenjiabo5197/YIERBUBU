import { resolveAirPodsMaxColor, type AirPodsMaxColor } from './accessories';
import { drawAirPodsMaxCups, drawAirPodsMaxHeadband } from './airpodsMax';
import {
  bearToScene, bubuHead, bubuHeadStrokeClip, collar, colors, drawSceneChair, drawWorkstation,
  ink, outlineWidth, sideHead, smile, type Character, type HeadHitArea, type Workstation,
} from './bearScene';
import { clamp, clipAboveKeyboard, easeInOutCubic, mix, oval, smoothStep } from './drawUtils';

const torsoBottomY = 202;
const pawTorsoSwitchLift = 0.38;

// 精准沿一二 / 布布各自真实下颌弧线的上方裁切区：手臂内侧线只在下颌线上方显示，绝不伸入下颌线下方。
const yierAboveJawClip = new Path2D(
  'M 0 0 L 240 0 L 240 113 L 195 113 '
  + 'C 192 129 184 140 169 145 '
  + 'C 155 150 132 151 111 151 '
  + 'C 90 151 69 149 57 142 '
  + 'C 47 137 44 125 49 111 L 0 111 Z',
);
const bubuAboveJawClip = new Path2D(
  'M 0 0 L 240 0 L 240 111 L 196 111 '
  + 'C 202 135 191 146 166 149 '
  + 'C 155.5 150.5 138.75 151.25 122 151.25 '
  + 'C 105.25 151.25 88.5 150.5 78 149 '
  + 'C 54 147 41 136 48 111 L 0 111 Z',
);

const restingTorsoEdge = new Path2D(
  'M 86 171 C 85 178 83 196 88 202 L 148 202 '
  + 'C 155 191 150 186 147 180 C 152 187 171 187 171 177 '
  + 'C 172 165 167 150 157 145',
);
const restingTorsoFill = (() => {
  const f = new Path2D(restingTorsoEdge);
  f.bezierCurveTo(134, 139, 104, 139, 82, 145);
  f.bezierCurveTo(78, 153, 88, 166, 86, 171);
  f.closePath();
  return f;
})();
const restingLeftArmEdge = (() => {
  const p = new Path2D();
  p.moveTo(73, 141);
  p.bezierCurveTo(61, 148, 59, 163, 62, 173);
  p.bezierCurveTo(65, 182, 79, 184, 86, 171);
  return p;
})();
const restingLeftArmFill = (() => {
  const f = new Path2D(restingLeftArmEdge);
  f.lineTo(100, 146);
  f.closePath();
  return f;
})();

interface CylinderPaw {
  outerAndCapStroke: Path2D;
  innerStroke: Path2D;
  fillPath: Path2D;
  baseX: number;
  outerCapX: number;
  outerCapY: number;
  outerC1X: number;
  outerC1Y: number;
  outerC2X: number;
  outerC2Y: number;
  capX: number;
  capY: number;
  innerEndX: number;
}

function buildCylinderPaw(
  torsoX: number,
  capX: number,
  capY: number,
  r: number,
  tilt: number,
  isLeft: boolean,
): CylinderPaw {
  const ux = Math.sin(tilt);
  const uy = -Math.cos(tilt);
  const nx = Math.cos(tilt);
  const ny = Math.sin(tilt);
  const outSign = isLeft ? -1 : 1;
  const inSign = -outSign;

  const outerCapX = capX + outSign * nx * r;
  const outerCapY = capY + outSign * ny * r;
  const innerCapX = capX + inSign * nx * r;
  const innerCapY = capY + inSign * ny * r;

  const dyBase = Math.max(18, torsoBottomY - outerCapY);
  const outerC1X = torsoX;
  const outerC1Y = torsoBottomY - dyBase * 0.42;
  const outerC2X = outerCapX - ux * (dyBase * 0.44);
  const outerC2Y = outerCapY - uy * (dyBase * 0.44);

  const innerBaseX = torsoX + inSign * (r * 1.92);
  const dyInner = Math.max(18, torsoBottomY - innerCapY);
  const innerC1X = innerCapX - ux * (dyInner * 0.44);
  const innerC1Y = innerCapY - uy * (dyInner * 0.44);
  const innerC2X = innerBaseX;
  const innerC2Y = torsoBottomY - dyInner * 0.42;

  const startAngle = Math.atan2(outerCapY - capY, outerCapX - capX);
  const endAngle = Math.atan2(innerCapY - capY, innerCapX - capX);
  const anticlockwise = !isLeft;

  const outerAndCapStroke = new Path2D();
  outerAndCapStroke.moveTo(torsoX, torsoBottomY);
  outerAndCapStroke.bezierCurveTo(outerC1X, outerC1Y, outerC2X, outerC2Y, outerCapX, outerCapY);
  outerAndCapStroke.arc(capX, capY, r, startAngle, endAngle, anticlockwise);

  const innerStroke = new Path2D();
  innerStroke.moveTo(innerCapX, innerCapY);
  innerStroke.bezierCurveTo(innerC1X, innerC1Y, innerC2X, innerC2Y, innerBaseX, torsoBottomY);

  const fillPath = new Path2D(outerAndCapStroke);
  fillPath.bezierCurveTo(innerC1X, innerC1Y, innerC2X, innerC2Y, innerBaseX, torsoBottomY);
  fillPath.closePath();

  return {
    outerAndCapStroke,
    innerStroke,
    fillPath,
    baseX: torsoX,
    outerCapX,
    outerCapY,
    outerC1X,
    outerC1Y,
    outerC2X,
    outerC2Y,
    capX,
    capY,
    innerEndX: innerBaseX,
  };
}

function buildChestCorePath(l: CylinderPaw, r: CylinderPaw, headDy: number): Path2D {
  const topY = 140 + headDy * 0.35;
  const p = new Path2D();
  p.moveTo(l.baseX + 2, torsoBottomY);
  p.bezierCurveTo(l.outerC1X + 2, l.outerC1Y, l.outerC2X + 4, l.outerC2Y, l.capX, l.capY);
  p.lineTo(l.innerEndX, topY);
  p.lineTo(r.innerEndX, topY);
  p.lineTo(r.capX, r.capY);
  p.bezierCurveTo(r.outerC2X - 4, r.outerC2Y, r.outerC1X - 2, r.outerC1Y, r.baseX - 2, torsoBottomY);
  p.closePath();
  return p;
}

function buildUnifiedTorsoSilhouette(l: CylinderPaw, r: CylinderPaw, headDy: number): Path2D {
  const topY = 138 + headDy * 0.35;
  const p = new Path2D();
  p.moveTo(l.baseX, torsoBottomY);
  p.bezierCurveTo(l.outerC1X, l.outerC1Y, l.outerC2X, l.outerC2Y, l.outerCapX, l.outerCapY);
  p.lineTo(l.capX, topY);
  p.lineTo(r.capX, topY);
  p.lineTo(r.outerCapX, r.outerCapY);
  p.bezierCurveTo(r.outerC2X, r.outerC2Y, r.outerC1X, r.outerC1Y, r.baseX, torsoBottomY);
  p.closePath();
  return p;
}

function drawBubuEar(ctx: CanvasRenderingContext2D, x: number, tilt: number, y: number): void {
  ctx.fillStyle = ink;
  oval(ctx, x, y, 16, 16.5, tilt);
  ctx.fillStyle = colors.布布.fur;
  oval(ctx, x, y, 13, 13.5, tilt);
  ctx.fillStyle = ink;
  oval(ctx, x, y + 1, 9.5, 10, tilt);
}

// 戴上（reverse=false, progress 0→1）与摘下（reverse=true, progress 1→0）专用帧渲染。
export function drawHeadphoneTransitionFrame(
  ctx: CanvasRenderingContext2D,
  workstation: Workstation,
  character: Character,
  progressRaw: number,
  reverse: boolean,
  color?: AirPodsMaxColor | null,
): HeadHitArea {
  const p = clamp(progressRaw, 0, 1);
  const isBubu = character === '布布';
  const hpColor = resolveAirPodsMaxColor(character, color);
  const paths = isBubu ? bubuHead : sideHead;
  const fur = colors[character].fur;

  const headDip = Math.sin(clamp((p - 0.10) / 0.76) * Math.PI) * 4.5;
  const inFront = p < 0.56;
  const enter = smoothStep((p - 0.14) / 0.22);
  const exit = 1 - smoothStep((p - 0.82) / 0.17);
  const armLift = enter * exit;

  let hpDy: number;
  let hpScale: number;
  let hpRot: number;
  let spread: number;
  if (inFront) {
    const lift = easeInOutCubic(clamp(p / 0.56));
    hpDy = mix(104, -9, lift);
    hpScale = mix(0.42, 1.00, lift);
    hpRot = mix(-0.045, 0.012, lift);
    spread = mix(-0.05, 0.26, smoothStep((p - 0.24) / 0.32));
  } else {
    const settle = easeInOutCubic(clamp((p - 0.56) / 0.28));
    hpDy = mix(-9, 0, settle);
    hpScale = 1.0;
    hpRot = mix(0.012, 0, settle);
    spread = mix(0.26, 0, settle);
  }

  const lCupX = 119 + ((43.5 - spread * 8.5) - 119) * hpScale;
  const rCupX = 119 + ((194.5 + spread * 8.5) - 119) * hpScale;
  const holdOffset = mix(14, 24, smoothStep((p - 0.22) / 0.34));
  const cupHoldY = headDip + 100 + hpDy + holdOffset * hpScale;

  const drop = easeInOutCubic(clamp((p - 0.82) / 0.18));
  const lCapX = mix(lCupX, 72, drop);
  const lCapY = mix(cupHoldY, 179, drop);
  const rCapX = mix(rCupX, 164, drop);
  const rCapY = mix(cupHoldY, 181, drop);

  let leftPaw: CylinderPaw | undefined;
  let rightPaw: CylinderPaw | undefined;
  if (armLift > 0.02 && lCapY < 178) {
    const reachH = clamp((176 - lCapY) / 52);
    const outTilt = mix(0.06, 0.42, smoothStep(reachH));
    leftPaw = buildCylinderPaw(mix(64, 62, reachH), lCapX, lCapY, 12.2, -outTilt, true);
    rightPaw = buildCylinderPaw(mix(171, 173, reachH), rCapX, rCapY, 12.2, outTilt, false);
  }

  const settleBounce = (!reverse && p > 0.78 && p < 0.94)
    ? Math.sin(((p - 0.78) / 0.16) * Math.PI) * 1.4 : 0;
  const headDy = headDip + settleBounce;
  const headRot = inFront ? 0.01 : 0.006 * (1 - clamp((p - 0.56) / 0.28));
  const lookDownY = inFront ? mix(4.0, 2.0, clamp(p / 0.56)) : 0;
  const showHp = p > 0.03;

  const headTransform = new DOMMatrix()
    .translate(120, 145 + headDy)
    .rotate((headRot * 180) / Math.PI)
    .translate(-120, -145);

  // 1) 转椅
  drawSceneChair(ctx, character);

  // 2) 躯干底层（低抬臂时用原版静息躯干托底，高抬臂无缝切换到一体化胸芯）
  const useUnifiedChest = !!(leftPaw && rightPaw && armLift >= pawTorsoSwitchLift);
  const bodyPaths: Path2D[] = [];
  ctx.save();
  clipAboveKeyboard(ctx, 20);
  ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);
  ctx.fillStyle = fur;
  ctx.strokeStyle = ink;
  ctx.lineWidth = outlineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (useUnifiedChest) {
    const chestCore = buildChestCorePath(leftPaw!, rightPaw!, headDy);
    ctx.fill(chestCore);
    bodyPaths.push(chestCore, leftPaw!.fillPath, rightPaw!.fillPath);
  } else {
    ctx.fill(restingTorsoFill);
    ctx.stroke(restingTorsoEdge);
    ctx.fill(restingLeftArmFill);
    ctx.stroke(restingLeftArmEdge);
    bodyPaths.push(restingTorsoFill, restingLeftArmFill);
  }

  if (!isBubu) {
    ctx.save();
    ctx.clip(useUnifiedChest ? buildUnifiedTorsoSilhouette(leftPaw!, rightPaw!, headDy) : restingTorsoFill);
    ctx.fillStyle = ink;
    ctx.fill(collar);
    ctx.restore();
  }
  ctx.restore();

  // 3) 键盘与鼠标（自适应当前配列与正反方向）
  drawWorkstation(ctx, workstation, character);

  // 4) 头部层 + 佩戴态耳机（耳朵始终在圆拱横梁前）
  ctx.save();
  ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);
  ctx.transform(headTransform.a, headTransform.b, headTransform.c, headTransform.d, headTransform.e, headTransform.f);
  const headCanvasTransform = ctx.getTransform();
  ctx.fillStyle = fur;
  ctx.strokeStyle = ink;
  ctx.lineWidth = outlineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (showHp && !inFront) {
    ctx.save();
    ctx.translate(119, 100 + hpDy);
    ctx.rotate(hpRot);
    ctx.scale(hpScale, hpScale);
    ctx.translate(-119, -100);
    drawAirPodsMaxHeadband(ctx, hpColor, spread, 0);
    ctx.restore();
  }

  if (isBubu) {
    drawBubuEar(ctx, 66, -0.32, 40);
    drawBubuEar(ctx, 173, 0.35, 40);
  } else {
    ctx.fillStyle = ink;
    oval(ctx, 67, 41, 15.2, 15.8, -0.32);
  }

  ctx.fillStyle = fur;
  ctx.fill(paths.outline);
  ctx.save();
  ctx.clip(paths.outline);
  ctx.fillStyle = colors[character].blush;
  oval(ctx, 56.5, 128, 14.2, 14.8, -0.19);
  oval(ctx, 155.5, 130.5, 14.7, 14.6, 0);
  ctx.restore();

  if (isBubu) {
    ctx.save();
    ctx.clip(bubuHeadStrokeClip, 'evenodd');
    ctx.stroke(paths.cheeks);
    const toHead = headTransform.inverse();
    for (const body of bodyPaths) {
      const outside = new Path2D();
      outside.rect(0, 0, 240, 220);
      outside.addPath(body, toHead);
      ctx.clip(outside, 'evenodd');
    }
    ctx.stroke(paths.chin);
    ctx.restore();
  } else {
    ctx.stroke(paths.outline);
  }

  if (!isBubu) {
    ctx.fillStyle = ink;
    oval(ctx, 173, 40, 16.6, 16.1, 0.35);
  }

  ctx.fillStyle = ink;
  oval(ctx, 84.5, 108.5 + lookDownY, 6.9, 7.2);
  oval(ctx, 137.5, 109.5 + lookDownY, 7.1, 7.2);
  ctx.lineWidth = 2.9;
  ctx.strokeStyle = ink;
  ctx.stroke(smile);

  if (showHp && !inFront) {
    ctx.save();
    ctx.translate(119, 100 + hpDy);
    ctx.rotate(hpRot);
    ctx.scale(hpScale, hpScale);
    ctx.translate(-119, -100);
    drawAirPodsMaxCups(ctx, hpColor, spread, true, 0);
    ctx.restore();
  }
  ctx.restore();

  // 5) 从桌下拿出 / 放回桌下阶段：由小变大在键盘后沿上方升起
  if (showHp && inFront) {
    ctx.save();
    clipAboveKeyboard(ctx, -0.8);
    ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);
    ctx.translate(119, headDy + 100 + hpDy);
    ctx.rotate(hpRot);
    ctx.scale(hpScale, hpScale);
    ctx.translate(-119, -100);
    drawAirPodsMaxHeadband(ctx, hpColor, spread, 0);
    drawAirPodsMaxCups(ctx, hpColor, spread, false, 0);
    ctx.restore();
  }

  // 6) 圆柱形胖熊双臂：外侧与圆爪连续描边，内侧手臂线严格裁切在下颌线上方
  if (leftPaw && rightPaw) {
    ctx.save();
    clipAboveKeyboard(ctx, -0.8);
    ctx.transform(bearToScene.a, bearToScene.b, bearToScene.c, bearToScene.d, bearToScene.e, bearToScene.f);
    ctx.fillStyle = fur;
    ctx.fill(leftPaw.fillPath);
    ctx.fill(rightPaw.fillPath);
    ctx.strokeStyle = ink;
    ctx.lineWidth = outlineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(leftPaw.outerAndCapStroke);
    ctx.stroke(rightPaw.outerAndCapStroke);

    ctx.save();
    const jawClip = new Path2D();
    jawClip.addPath(isBubu ? bubuAboveJawClip : yierAboveJawClip, headTransform);
    ctx.clip(jawClip);
    ctx.stroke(leftPaw.innerStroke);
    ctx.stroke(rightPaw.innerStroke);
    ctx.restore();
    ctx.restore();
  }

  return { path: paths.outline, transform: headCanvasTransform };
}
