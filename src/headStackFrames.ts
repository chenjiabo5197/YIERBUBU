import { colors, ink, outlineWidth, type Character } from './bearScene';
import { clamp, oval, smoothStep } from './drawUtils';
import type { HeadStackPose } from './headStackMotion';

type Ctx = CanvasRenderingContext2D;

// 在两个参考动作水平翻转后的 240×240 坐标中画。下压和回弹的背、爪子分别描线。
const paths = (...curves: string[]) => curves.map(curve => new Path2D(curve));
const heads = paths(
  'M55 84 C48 34 72 4.5 121 4.5 C162 4.5 193 34 186 83 C182 111 161 116 121 116 C75 116 46 113 55 84Z',
  'M54 107 C49 57 74 27.5 117 27.5 C162 26 191 55 187 99 C184 132 162 139 125 139 C73 139 47 138 54 107Z',
  'M52 116 C48 66 73 38 117 38 C163 37 193 63 189.5 108 C186 139 164 148.5 123 148.5 C74 148.5 39 147 52 116Z',
  'M55 108 C49 57 75 27.5 118 27.5 C162 27 191 55 187 99 C184 132 161 139 121 139 C74 139 46 136 55 108Z',
  'M55 86 C49 36 73 7.5 119 7.5 C163 7.5 193 36 187 83 C182 115 159 119 121 119 C74 119 46 117 55 86Z',
);
const backCurve = 'M170 72 C196 69 215 87 214.5 114 Q222 124 219 135 Q217 143 201 137';
const backs = paths(
  backCurve + ' Q191 137 184 135 Q172 119 157 116',
  'M171 105 C191 104 210 121 209.5 149 Q218 171 200 173 Q196 155 187 145',
  'M173 106 C202 102 215 123 214 153 Q213 171 200 172 Q196 157 188 150',
  'M175 79 C204 78 216 96 215 127 C214 149 202 162 188 143 L169 135',
  'M175 67 C199 67 215 86 215.5 110 C225 136 219 137 193 134 Q174 114 156 117',
);
const farPaws = paths(
  'M64 127 C60 150 80 156 91 137',
  'M62 136 C55 156 76 163 87 147',
  'M68 128 C64 149 81 155 91 137',
);
const paws = paths(
  'M192 91 L186 83 C166 73 158 99 176 107.5',
  'M161 134 C149 152 180 160 189 142',
  'M159 145 C156 161 182 163 189 147',
  'M176 124 C148 129 169 164 188 144 Q189 142 190 139',
  'M189.5 96 C175 82 153 98 172 114',
);
const tips = paths(
  'M201 137 Q216 138 219 121 Q229 149 201 137',
  'M196 166 Q208 171 211 155 Q218 177 199 173Z',
  'M196 163 Q208 169 213 158 Q210 174 199 173Z',
  'M189 142 Q203 150 211 140 Q203 163 189 150Z',
  'M201 134 Q220 134 218 116 Q228 146 201 134',
);

// 下巴和身子分层。布布的下巴留空，一二的领结只平移，内侧两个圆瓣始终等大。
const chins = paths(
  'M95.5 219.5 C74 218 59 211 65 190 C58 132 94 115 126 115 C171 115 202 139 198 183 Q196 214 165 219',
  'M94 222 C71 221 57 215 63.5 191 C56 137 97 118 127 118 C170 118 201 142 199.5 186 Q198 221 162 222',
  'M93.5 226 C70 225 51 220 62 196 C54 145 86 124 127 124 C173 124 204 147 201 197 Q200 225 163 226.5',
  'M95 222 C72 220 59 214 65.5 191 C59 137 98 118 127 118 C170 118 200 142 198.5 186 Q197 220 162 222',
  'M96 219 C73 217 61 211 66 188 C60 130 94 114 126 114 C171 114 200 140 197 181 Q195 212 165 218',
);
const necks = paths(
  'M95.5 219.5 Q127 226 165 219',
  'M94 222 Q124 229 162 222',
  'M93.5 226 Q125 232 163 226.5',
  'M95 222 Q127 228 162 222',
  'M96 219 Q130 222 165 218',
);
const halfPressedTorso = new Path2D('M81 248 Q71 232 87 220 L171 219 Q190 231 184 242 M86 243 L89 231 M164 245 L162 240');
const torsos = [
  new Path2D('M81 248 Q76 229 89 218 L170 216 Q186 228 183 242 M90 243 L92 231 M164 244 L162 237'),
  halfPressedTorso,
  new Path2D('M80 245 Q71 235 80 224 L179 222 Q190 230 186 242 M86 242 L87.5 231'),
  halfPressedTorso,
  new Path2D('M81 247 Q76 229 89 217 L170 215 Q186 228 183 242 M90 243 L92 230 M164 243 L161.5 235'),
];
const nearEar = new Path2D('M-12 -3 C-5 -20 14 -13 13 0 Q13 7 4 12');
const innerEar = new Path2D('M-10 0 C-2 -13 14 -6 0 11 Q-4 5 -10 0');
const collar = new Path2D('M-9 -1 C-12 6 -5 13 0 7 C6 12 12 8 9 -1Z');
const smile = new Path2D('M-6 -1 Q-4 3 0 -0.5 Q4 3 6 -1');
const tongue = new Path2D('M-5 2 C-7 13 -4 17 2 17 C9 17 6 7 5 2 Q2 3 0 0 Q-2 3 -5 2Z');
const lip = new Path2D('M-6 -0.5 Q-5 4 0 0 Q5 4 6 -0.5');
const heart = new Path2D('M0 -6 C-16 -18 -24 6 -1 11 Q4 12 7 8 C24 -9 9 -20 0 -6');

function paint(ctx: Ctx, path: Path2D, fill: string): void {
  ctx.fillStyle = fill;
  ctx.fill(path);
  ctx.stroke(path);
}

function eyes(ctx: Ctx, x: number, y: number, gap: number, height: number): void {
  ctx.fillStyle = ink;
  for (let i = 0; i < 2; i++) {
    const cx = x + i * gap, cy = y + i * 0.6;
    if (height === 0) {
      ctx.beginPath();
      ctx.moveTo(cx - 5.5, cy);
      ctx.lineTo(cx + 5.5, cy);
      ctx.stroke();
    } else oval(ctx, cx, cy, 6.2, height);
  }
}

// 飞行时延长首帧轮廓到下巴后，转身时肩背仍连成一体。
const flyingBack = new Path2D(backCurve + ' C167 136 142 127 127 94 Q130 66 170 72Z');

export function drawFlyingBack(ctx: Ctx, guest: Character): void {
  paint(ctx, flyingBack, colors[guest].fur);
  if (guest === '一二') {
    ctx.fillStyle = ink;
    ctx.fill(tips[0]);
  }
}

export function drawFlyingPaw(ctx: Ctx, guest: Character): void {
  ctx.fillStyle = colors[guest].fur;
  oval(ctx, 186, 100, 9, 10);
  paint(ctx, paws[0], colors[guest].fur);
}

function drawHost(ctx: Ctx, host: Character, i: number, frame: number): void {
  const { fur, blush } = colors[host];
  const white = host === '一二';
  const deep = i === 2;
  const y = [184.3, 190.2, 195.5, 190, 182.8][i];
  paint(ctx, torsos[i], fur);
  if (white) {
    ctx.save();
    ctx.translate([129.5, 126, 127, 125, 129][i], [223, 225, 229, 225, 220][i]);
    ctx.fillStyle = ink;
    ctx.fill(collar);
    ctx.restore();
  }
  ctx.save();
  ctx.fillStyle = fur;
  ctx.fill(chins[i]);
  ctx.clip(chins[i]);
  ctx.fillStyle = blush;
  oval(ctx, [72, 70, 67, 71, 72][i], y + 17, 13.3, 12.5);
  oval(ctx, [162, 164, 168, 164, 162][i], y + 17.5, 13, 12.6);
  ctx.restore();
  ctx.stroke(chins[i]);
  if (white) ctx.stroke(necks[i]);
  const brow = [159.5, 166.5, 173.5, 166.5, 157.5][i];
  ctx.beginPath();
  ctx.moveTo(deep ? 88.5 : 89.5, brow + 1);
  ctx.lineTo(deep ? 94 : 95, brow - 1);
  ctx.moveTo(deep ? 143 : 142, brow - 1);
  ctx.lineTo(deep ? 148.5 : 147.5, brow + 1.3);
  ctx.stroke();
  const blink = frame === 2 ? 0 : frame === 1 || frame === 3 ? 5.2 : 6.2;
  eyes(ctx, [93.8, 93, 91.6, 93, 93.8][i], y, [48.6, 50, 53.2, 50, 48.6][i], blink);
  ctx.save();
  ctx.translate(117.8, y + 1);
  ctx.lineWidth = 3;
  ctx.stroke(smile);
  ctx.restore();
}

function drawTop(ctx: Ctx, guest: Character, i: number, frame: number): void {
  const { fur, blush } = colors[guest];
  const white = guest === '一二';
  const deep = i === 2;
  const eyeY = [86.4, 109.8, 121.4, 109.3, 89][i];
  if (i === 1 || i === 2) {
    const dy = i === 2 ? 6.5 : 0;
    ctx.fillStyle = ink;
    oval(ctx, 183, 148 + dy, 7, 5.8);
    ctx.fillStyle = fur;
    oval(ctx, 177, 133 + dy, 15.2, 12);
  }
  paint(ctx, backs[i], fur);
  if (white) {
    ctx.fillStyle = ink;
    ctx.fill(tips[i]);
  }
  if (i > 0 && i < 4) paint(ctx, farPaws[i - 1], fur);
  const earY = [19.5, 43, 51.5, 42.5, 22.5][i];
  const x = deep ? 68 : 70.5;
  ctx.fillStyle = white ? ink : fur;
  oval(ctx, x, earY, 12.3, 11.9);
  ctx.stroke();
  if (!white) {
    ctx.fillStyle = ink;
    oval(ctx, x, earY + 1, 7.8, 7.8);
  }
  ctx.save();
  ctx.fillStyle = fur;
  ctx.fill(heads[i]);
  ctx.clip(heads[i]);
  ctx.fillStyle = blush;
  oval(ctx, deep ? 59 : 62, eyeY + 18, 13, 13);
  oval(ctx, 151.5, eyeY + 18.5, 13.2, 13);
  ctx.restore();
  ctx.stroke(heads[i]);
  if (white) {
    ctx.fillStyle = ink;
    oval(ctx, deep ? 168 : 167, earY, 14.2, 13.6, 0.35);
  } else {
    ctx.save();
    const earX = frame === 5 ? 166.5 : [166, 166, 168, 166, 168][i];
    ctx.translate(earX, earY);
    paint(ctx, nearEar, fur);
    ctx.fillStyle = ink;
    ctx.fill(innerEar);
    ctx.restore();
  }
  const blink = frame === 11 ? 0 : frame === 10 || frame === 12 ? 5 : 6.2;
  eyes(ctx, deep ? 81.2 : 83, eyeY, deep ? 49.8 : 48.2, blink);
  ctx.save();
  ctx.translate(deep || i === 1 ? 106.6 : 107, eyeY + 0.6);
  ctx.lineWidth = 3;
  paint(ctx, tongue, '#ff918c');
  ctx.stroke(lip);
  ctx.restore();
  paint(ctx, paws[i], fur);
  if (i === 0 || i === 4) {
    ctx.fillStyle = white ? colors.布布.fur : ink;
    const dy = i === 4 ? -1.5 : 0;
    oval(ctx, 82, 130 + dy, 15.8, 6.9, -0.72);
    ctx.stroke();
    oval(ctx, 178, 132 + dy, 15.5, 7.3, 0.72);
    ctx.stroke();
  }
}

// 主动作和入退场的爱心共用参考坐标，进出时由场景单独绘制角色。
export function drawStackPose(ctx: Ctx, host: Character, { frame, hearts }: HeadStackPose): void {
  if (frame === null && !hearts.amount) return;
  ctx.save();
  ctx.translate(37, 0);
  ctx.scale(500 / 240, 500 / 240);
  if (frame !== null) {
    // 640 的三次弹跳各有眨眼细节，641 的第六帧回到第一帧姿势。
    const i = frame % heads.length;
    ctx.lineWidth = outlineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ink;
    drawHost(ctx, host, i, frame);
    drawTop(ctx, host === '一二' ? '布布' : '一二', i, frame);
  }
  drawStackHearts(ctx, hearts);
  ctx.restore();
}

// 对应抬起、下落、压低、弹起、回稳。两颗心随身体一起落下，回弹时向外摆。
const heartBeats = [
  { dx: 0,   dy: 0,    width: 1,    height: 1,    tilt: 0 },
  { dx: 0.6, dy: 2,    width: 1.02, height: 0.98, tilt: 0.07 },
  { dx: 1,   dy: 4.5,  width: 0.97, height: 0.81, tilt: 0.16 },
  { dx: 0,   dy: -2,   width: 1.12, height: 1.15, tilt: -0.08 },
  { dx: 0.7, dy: -3.5, width: 1.02, height: 1.04, tilt: 0.05 },
];

function drawStackHearts(ctx: Ctx, { frame, amount }: HeadStackPose['hearts']): void {
  const beat = heartBeats[frame % heartBeats.length];
  ctx.fillStyle = '#ff6b6d';
  for (const left of [true, false]) {
    // 右侧稍迟展开，让开跳进来的脑袋。退场时按相反顺序收拢。
    const t = clamp((amount - (left ? 0 : 0.15)) / 0.85);
    if (!t) continue;
    const visible = smoothStep(t);
    const size = visible * (1 + 1.2 * (1 - t) * t);
    const side = left ? -1 : 1;
    const x = (left ? 23.5 : 212.5) + side * (beat.dx + (left ? -6 : 20) * (1 - visible));
    const y = (left ? 113.5 : 52.5) + beat.dy + 9 * (1 - visible);
    ctx.save();
    ctx.globalAlpha *= smoothStep(t / 0.75);
    ctx.translate(x, y);
    ctx.rotate((left ? -0.22 : 0.49) + side * (beat.tilt + 0.25 * (1 - visible)));
    ctx.scale(size * beat.width * (left ? 1 : 1.08), size * beat.height * (left ? 1 : 1.18));
    ctx.fill(heart);
    ctx.restore();
  }
}
