import type { AirPodsMaxColor } from './accessories';
import { clamp, mix, smoothStep } from './drawUtils';

export interface HeadphonePalette {
  readonly cupTop: string;
  readonly cupMid: string;
  readonly cupBottom: string;
  readonly cupShade: string;
  readonly cupHighlight: string;
  readonly cupRim: string;
  readonly cushionMain: string;
  readonly cushionEdge: string;
  readonly cushionHighlight: string;
  readonly bandOuter: string;
  readonly bandTopLight: string;
  readonly canopyFill: string;
  readonly canopyShadow: string;
  readonly canopyWeave: string;
  readonly stemBase: string;
  readonly stemHighlight: string;
  readonly crownFill: string;
  readonly crownHighlight: string;
  readonly stroke: string;
}

// 参考苹果官网 AirPods Max 阳极氧化铝耳罩、透气穹网与记忆海绵耳垫分层色系。
const airpodsMaxPalettes: Record<AirPodsMaxColor, HeadphonePalette> = {
  silver: {
    cupTop: '#ffffff', cupMid: '#eef1f6', cupBottom: '#d6dce6',
    cupShade: '#c2cad8', cupHighlight: '#ffffff', cupRim: '#ffffff',
    cushionMain: '#e5e9f0', cushionEdge: '#cfd5e1', cushionHighlight: '#ffffff',
    bandOuter: '#f2f4f8', bandTopLight: '#ffffff',
    canopyFill: '#dfe4ee', canopyShadow: '#cfd6e3',
    canopyWeave: 'rgba(115, 126, 148, 0.28)',
    stemBase: '#c2cad7', stemHighlight: '#ffffff',
    crownFill: '#dce2ec', crownHighlight: '#ffffff',
    stroke: '#48241c',
  },
  midnight: {
    cupTop: '#3e424d', cupMid: '#2b2e36', cupBottom: '#1d1f25',
    cupShade: '#14161b', cupHighlight: '#7a8294', cupRim: '#5c6373',
    cushionMain: '#23252c', cushionEdge: '#323640', cushionHighlight: '#4f5566',
    bandOuter: '#2c2f37', bandTopLight: '#636a7a',
    canopyFill: '#3b404c', canopyShadow: '#2a2d36',
    canopyWeave: 'rgba(180, 190, 214, 0.24)',
    stemBase: '#787f90', stemHighlight: '#c6cee0',
    crownFill: '#535966', crownHighlight: '#adb5c9',
    stroke: '#2b1814',
  },
  starlight: {
    cupTop: '#fcf9f3', cupMid: '#ede4d4', cupBottom: '#d8cbb7',
    cupShade: '#c5b59d', cupHighlight: '#fffdf8', cupRim: '#fffaf0',
    cushionMain: '#eee7db', cushionEdge: '#dcd2c1', cushionHighlight: '#fffdf9',
    bandOuter: '#f5efe5', bandTopLight: '#ffffff',
    canopyFill: '#e6ddce', canopyShadow: '#d6cab8',
    canopyWeave: 'rgba(138, 124, 104, 0.28)',
    stemBase: '#cfc6b6', stemHighlight: '#fffdf7',
    crownFill: '#e4dac9', crownHighlight: '#ffffff',
    stroke: '#48241c',
  },
  blue: {
    cupTop: '#bfd4e6', cupMid: '#8faec9', cupBottom: '#6f8fae',
    cupShade: '#5b7a98', cupHighlight: '#e8f3fc', cupRim: '#d4e6f5',
    cushionMain: '#9eb8cf', cushionEdge: '#85a2bc', cushionHighlight: '#d8e8f6',
    bandOuter: '#b4c9dc', bandTopLight: '#e4f0fa',
    canopyFill: '#9db6cc', canopyShadow: '#86a2bc',
    canopyWeave: 'rgba(66, 92, 118, 0.28)',
    stemBase: '#b5c4d2', stemHighlight: '#edf5fc',
    crownFill: '#9cb7cf', crownHighlight: '#e3f0fa',
    stroke: '#362220',
  },
  purple: {
    cupTop: '#e3d8f2', cupMid: '#bfb0da', cupBottom: '#9e8ec0',
    cupShade: '#8876ab', cupHighlight: '#f6f1fc', cupRim: '#ebe3f7',
    cushionMain: '#cdc0e3', cushionEdge: '#b5a5d1', cushionHighlight: '#efe8fa',
    bandOuter: '#dcd1ed', bandTopLight: '#f6f1fc',
    canopyFill: '#c8bade', canopyShadow: '#b3a3ce',
    canopyWeave: 'rgba(104, 86, 136, 0.28)',
    stemBase: '#c6bed4', stemHighlight: '#f5f1fb',
    crownFill: '#c4b6dd', crownHighlight: '#f1eaf9',
    stroke: '#3c2224',
  },
  orange: {
    cupTop: '#fbc8a6', cupMid: '#ed9b6c', cupBottom: '#d87b4a',
    cupShade: '#c26538', cupHighlight: '#ffede0', cupRim: '#ffe0c9',
    cushionMain: '#f3b38c', cushionEdge: '#e39a70', cushionHighlight: '#ffe5d4',
    bandOuter: '#f8c6a6', bandTopLight: '#ffede0',
    canopyFill: '#f0b38e', canopyShadow: '#e19c73',
    canopyWeave: 'rgba(154, 86, 52, 0.26)',
    stemBase: '#d9c2b2', stemHighlight: '#fff3ea',
    crownFill: '#efa479', crownHighlight: '#ffe5d4',
    stroke: '#48241c',
  },
};

const headMirrorWidth = 244;

function headbandGeo(spread = 0, turn = 0) {
  const t = clamp(turn, 0, 1);
  // 与 bearScene 的 headMirrorWidth=244 镜像轴精确对齐：左脸 119 -> 正脸 122 -> 右转 125。
  const cx = mix(119, headMirrorWidth - 119, t);
  const cy = 91;
  const rx = 83.5 + spread * 9;
  const ry = 87.5 + spread * 1.5;
  const startA = -Math.PI * 0.905;
  const endA = -Math.PI * 0.095;
  return {
    cx, cy, rx, ry, inRx: rx - 7.5, inRy: ry - 13.5, inDy: 2.0,
    startA, endA,
    lJoin: { x: cx + rx * Math.cos(startA), y: cy + ry * Math.sin(startA) },
    rJoin: { x: cx + rx * Math.cos(endA), y: cy + ry * Math.sin(endA) },
  };
}

function drawSquircleCup(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, Math.min(r, w / 2, h / 2));
}

export function drawAirPodsMaxHeadband(
  ctx: CanvasRenderingContext2D,
  color: AirPodsMaxColor,
  spread = 0,
  turn = 0,
): void {
  const pal = airpodsMaxPalettes[color];
  const g = headbandGeo(spread, turn);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.ellipse(g.cx, g.cy, g.rx, g.ry, 0, g.startA, g.endA, false);
  ctx.ellipse(g.cx, g.cy + g.inDy, g.inRx, g.inRy, 0, g.endA - 0.03, g.startA + 0.03, true);
  ctx.closePath();

  const meshGrad = ctx.createLinearGradient(g.cx, g.cy - g.ry, g.cx, g.cy - g.ry + 24);
  meshGrad.addColorStop(0, pal.canopyFill);
  meshGrad.addColorStop(1, pal.canopyShadow);
  ctx.fillStyle = meshGrad;
  ctx.fill();

  ctx.save();
  ctx.clip();
  ctx.strokeStyle = pal.canopyWeave;
  ctx.lineWidth = 1.15;
  for (const frac of [0.38, 0.68]) {
    ctx.beginPath();
    ctx.ellipse(g.cx, g.cy + frac * g.inDy, g.rx - frac * 7.5, g.ry - frac * 13.5, 0, g.startA, g.endA, false);
    ctx.stroke();
  }
  ctx.restore();

  ctx.beginPath();
  ctx.ellipse(g.cx, g.cy + g.inDy, g.inRx, g.inRy, 0, g.startA + 0.05, g.endA - 0.05, false);
  ctx.strokeStyle = pal.stroke;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(g.cx, g.cy, g.rx, g.ry, 0, g.startA, g.endA, false);
  ctx.strokeStyle = pal.stroke;
  ctx.lineWidth = 11.4;
  ctx.stroke();
  ctx.strokeStyle = pal.bandOuter;
  ctx.lineWidth = 6.0;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(g.cx, g.cy - 1.2, g.rx, g.ry, 0, -Math.PI * 0.68, -Math.PI * 0.32, false);
  ctx.strokeStyle = pal.bandTopLight;
  ctx.lineWidth = 1.75;
  ctx.globalAlpha *= 0.72;
  ctx.stroke();
  ctx.restore();
}

function drawTurnableCup(
  ctx: CanvasRenderingContext2D,
  pal: HeadphonePalette,
  side: -1 | 1,
  near: number,
  cupX: number,
  cupY: number,
  join: { x: number; y: number },
  spread: number,
  showShadow: boolean,
  hasCrown: boolean,
): void {
  const u = clamp(near, 0, 1);
  const nearFace = u >= 0.5;
  const a = clamp(u * 2, 0, 1);
  const b = clamp((u - 0.5) * 2, 0, 1);

  const stemOut = mix(4.0, 3.2, u);
  const rotOut = mix(0.07, 0.08, u) + spread * 0.11;

  const cushX = nearFace ? mix(-8.0, -9.2, b) : mix(-4.6, -8.0, a);
  const cushW = nearFace ? mix(14.2, 24.0, b) : mix(17.8, 14.2, a);
  const cushH = mix(53.0, 54.0, u);
  const cushR = nearFace ? mix(7.2, 11.4, b) : mix(8.8, 7.2, a);

  const shellX = nearFace ? mix(8.0, 4.2, b) : mix(6.8, 8.0, a);
  const shellW = nearFace ? mix(19.5, 34.5, b) : mix(24.5, 19.5, a);
  const shellH = mix(50.0, 51.0, u);
  const shellR = nearFace ? mix(9.5, 14.5, b) : mix(11.8, 9.5, a);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const shadowVis = showShadow && spread < 0.25 ? (1 - spread / 0.25) * smoothStep((u - 0.45) / 0.45) : 0;
  if (shadowVis > 0.01) {
    ctx.save();
    ctx.globalAlpha *= shadowVis;
    ctx.translate(cupX, cupY);
    ctx.scale(side, 1);
    ctx.rotate(rotOut);
    ctx.beginPath();
    ctx.ellipse(-17.5, 1.5, 6.8, 25.5, 0.04, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(72, 36, 28, 0.13)';
    ctx.fill();
    ctx.restore();
  }

  const stemEndX = cupX + side * stemOut;
  const stemEndY = cupY - 23.5;
  ctx.beginPath();
  ctx.moveTo(join.x, join.y);
  ctx.lineTo(stemEndX, stemEndY);
  ctx.strokeStyle = pal.stroke;
  ctx.lineWidth = mix(6.4, 6.6, u);
  ctx.stroke();
  ctx.strokeStyle = pal.stemBase;
  ctx.lineWidth = mix(2.9, 3.0, u);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(join.x - 0.7, join.y + 1.0);
  ctx.lineTo(stemEndX - 0.75, stemEndY);
  ctx.strokeStyle = pal.stemHighlight;
  ctx.lineWidth = mix(1.05, 1.1, u);
  ctx.stroke();

  ctx.save();
  ctx.translate(cupX, cupY);
  ctx.scale(side, 1);
  ctx.rotate(rotOut);

  const drawCushion = () => {
    drawSquircleCup(ctx, cushX, 0, cushW, cushH, cushR);
    ctx.fillStyle = pal.cushionMain;
    ctx.fill();
    if (b > 0.05) {
      ctx.save();
      ctx.clip();
      ctx.globalAlpha *= b;
      ctx.fillStyle = pal.cushionEdge;
      ctx.fillRect(cushX - cushW / 2 - 1, -28, 8.2, 56);
      ctx.strokeStyle = pal.cushionHighlight;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha *= 0.48;
      ctx.beginPath();
      ctx.moveTo(cushX - 5.4, -18.5);
      ctx.quadraticCurveTo(cushX - 8.0, 0, cushX - 5.4, 18.5);
      ctx.stroke();
      ctx.restore();
    }
    ctx.strokeStyle = pal.stroke;
    ctx.lineWidth = mix(3.2, 3.3, u);
    ctx.stroke();
  };

  const drawControls = () => {
    const ctrlVis = hasCrown ? smoothStep((u - 0.40) / 0.45) : 0;
    if (ctrlVis <= 0.01) return;
    ctx.save();
    ctx.globalAlpha *= ctrlVis;
    const btnX = mix(shellX - 2, -2.4, b);
    ctx.beginPath();
    ctx.roundRect(btnX, -27.2, 7.0, 3.2, 1.5);
    ctx.fillStyle = pal.crownFill;
    ctx.fill();
    ctx.strokeStyle = pal.stroke;
    ctx.lineWidth = 1.85;
    ctx.stroke();

    ctx.save();
    ctx.translate(mix(shellX + 5.5, 12.2, b), -21.2);
    ctx.rotate(0.54);
    ctx.beginPath();
    ctx.roundRect(-4.2, -2.5, 8.4, 5.0, 2.2);
    ctx.fillStyle = pal.crownFill;
    ctx.fill();
    ctx.fillStyle = pal.crownHighlight;
    ctx.globalAlpha *= 0.78;
    ctx.fillRect(-2.4, -1.7, 4.8, 1.4);
    ctx.globalAlpha /= 0.78;
    ctx.strokeStyle = pal.stroke;
    ctx.lineWidth = 1.9;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  };

  const drawShell = () => {
    const grad = ctx.createLinearGradient(shellX - shellW / 2, -24, shellX + shellW / 2, 24);
    grad.addColorStop(0, pal.cupTop);
    grad.addColorStop(0.55, pal.cupMid);
    grad.addColorStop(1, pal.cupBottom);
    drawSquircleCup(ctx, shellX, 0, shellW, shellH, shellR);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.save();
    ctx.clip();
    if (nearFace) {
      ctx.fillStyle = pal.cupShade;
      ctx.beginPath();
      ctx.ellipse(shellX + shellW * 0.41, 9.5, shellW * 0.50, 30.0, 0.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.cupHighlight;
      ctx.lineWidth = mix(2.8, 4.2, b);
      ctx.globalAlpha *= 0.82;
      const hx = shellX - shellW * 0.26;
      ctx.beginPath();
      ctx.moveTo(hx, -16.2);
      ctx.quadraticCurveTo(hx - 2.4, 0, hx + 0.3, 16.2);
      ctx.stroke();
      if (b > 0.2) {
        ctx.strokeStyle = pal.cupRim;
        ctx.lineWidth = 1.6;
        ctx.globalAlpha *= (0.56 / 0.82) * b;
        ctx.beginPath();
        ctx.moveTo(shellX - 2.4, -21.5);
        ctx.quadraticCurveTo(shellX + 3.3, -21.2, shellX + 7.2, -18.5);
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = pal.cupShade;
      ctx.fillRect(shellX - shellW / 2 - 2, 11, shellW + 4, 18);
      ctx.strokeStyle = pal.cupHighlight;
      ctx.lineWidth = 2.8;
      ctx.globalAlpha *= 0.80;
      const hx = shellX + shellW * 0.24;
      ctx.beginPath();
      ctx.moveTo(hx, -15.5);
      ctx.quadraticCurveTo(hx + 1.4, 0, hx - 0.4, 15.5);
      ctx.stroke();
    }
    ctx.restore();

    drawSquircleCup(ctx, shellX, 0, shellW, shellH, shellR);
    ctx.strokeStyle = pal.stroke;
    ctx.lineWidth = mix(3.3, 3.4, u);
    ctx.stroke();

    const capVis = smoothStep((u - 0.45) / 0.35);
    if (capVis > 0.01) {
      ctx.save();
      ctx.globalAlpha *= capVis;
      ctx.beginPath();
      ctx.ellipse(mix(shellX, 2.0, b), -24.2, 3.6, 1.85, 0, 0, Math.PI * 2);
      ctx.fillStyle = pal.stemBase;
      ctx.fill();
      ctx.strokeStyle = pal.stroke;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();
    }
  };

  if (nearFace) {
    drawCushion();
    drawControls();
    drawShell();
  } else {
    drawShell();
    drawCushion();
  }

  ctx.restore();
  ctx.restore();
}

export function drawAirPodsMaxCups(
  ctx: CanvasRenderingContext2D,
  color: AirPodsMaxColor,
  spread = 0,
  showShadow = true,
  turn = 0,
): void {
  const pal = airpodsMaxPalettes[color];
  const t = clamp(turn, 0, 1);
  const g = headbandGeo(spread, t);

  const lCupX = mix(41.5, headMirrorWidth - 192.5, t) - spread * 9;
  const rCupX = mix(192.5, headMirrorWidth - 41.5, t) + spread * 9;
  const lCupY = mix(100.5, 100.0, t);
  const rCupY = mix(100.0, 100.5, t);

  const nearL = t;
  const nearR = 1 - t;

  if (nearL <= nearR) {
    drawTurnableCup(ctx, pal, -1, nearL, lCupX, lCupY, g.lJoin, spread, showShadow, false);
    drawTurnableCup(ctx, pal, 1, nearR, rCupX, rCupY, g.rJoin, spread, showShadow, true);
  } else {
    drawTurnableCup(ctx, pal, 1, nearR, rCupX, rCupY, g.rJoin, spread, showShadow, true);
    drawTurnableCup(ctx, pal, -1, nearL, lCupX, lCupY, g.lJoin, spread, showShadow, false);
  }
}
