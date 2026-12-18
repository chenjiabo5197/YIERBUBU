import { fillRoundRect } from './drawUtils';
import { resolveDeviceTheme, type DeviceThemeInput } from './characters/deviceTheme';
import type { DeviceThemePreset } from './characters/types';

type KeyColor = 'base' | 'primary' | 'secondary' | 'accent';
export type Hand = 'left' | 'right';
export type Facing = 'left' | 'center' | 'right';
export type KeyboardLayout = '87' | '98' | '104' | '108';
export const defaultKeyboardLayout: KeyboardLayout = '87';

interface KeySpec {
  label: string;
  code: string;
  units?: number;
  heightUnits?: number;
  fill?: KeyColor;
}

type RowItem = KeySpec | { gap: number };

interface KeyPosition {
  x: number;
  y: number;
  hand: Hand;
  facing: Facing;
}

export interface KeyPlacement extends Omit<KeySpec, 'units' | 'heightUnits'> {
  width: number;
  height: number;
  normal: KeyPosition;
  reversed: KeyPosition;
}

interface LayoutSpec {
  totalUnits: number;
  scale: number;
  rows: readonly (readonly RowItem[])[];
  aliases?: Readonly<Record<string, string>>;
}

interface BuiltLayout {
  deckWidth: number;
  deckHeight: number;
  projection: DOMMatrix;
  sceneToKeyboard: DOMMatrix;
  positions: KeyPlacement[];
  keysByCode: Map<string, KeyPlacement>;
}

const secondaryHighlight = { released: '#b7dfdf', pressed: '#87cacb' };

const palettes = {
  warm: {
    ink: '#58342c', frame: '#edc584', deck: '#f7e7da', side: '#e7d7ca',
    base: { released: '#fffdf6', pressed: '#e0d1c4' },
    primary: { released: '#efb1c0', pressed: '#de93a6' },
    secondary: secondaryHighlight,
    accent: { released: '#f2cc9a', pressed: '#e5b57f' },
  },
  cool: {
    ink: '#343434', frame: '#929292', deck: '#cccccc', side: '#ababab',
    base: { released: '#eeeeee', pressed: '#cccccc' },
    primary: { released: '#feca8c', pressed: '#e3ad70' },
    secondary: secondaryHighlight,
    accent: { released: '#fff0ae', pressed: '#eacb79' },
  },
};

export type KeyboardTheme = DeviceThemeInput;

function keyboardThemeKey(theme: KeyboardTheme): DeviceThemePreset {
  return resolveDeviceTheme(theme).keyboard;
}

const punctuationCodes: Record<string, string> = {
  '`': 'Backquote', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight',
  ';': 'Semicolon', "'": 'Quote', ',': 'Comma', '.': 'Period', '/': 'Slash',
};

function keys(labels: string): KeySpec[] {
  return [...labels].map(label => ({
    label,
    code: punctuationCodes[label] ?? (/\d/.test(label) ? `Digit${label}` : `Key${label}`),
  }));
}

function fKeys(start: number, end: number): KeySpec[] {
  return Array.from({ length: end - start + 1 }, (_, index) => {
    const label = `F${start + index}`;
    return { label, code: label };
  });
}

function isGap(item: RowItem): item is { gap: number } {
  return 'gap' in item;
}

const numberRowMain: readonly KeySpec[] = [
  ...keys('`1234567890-='),
  { label: 'Backspace', code: 'Backspace', units: 2 },
];

const qwertyRowMain: readonly KeySpec[] = [
  { label: 'Tab', code: 'Tab', units: 1.5 },
  { label: 'Q', code: 'KeyQ' },
  { label: 'W', code: 'KeyW', fill: 'secondary' },
  ...keys('ERTYUIOP[]'),
  { label: '\\', code: 'Backslash', units: 1.5 },
];

const homeRowMain: readonly KeySpec[] = [
  { label: 'Caps', code: 'CapsLock', units: 1.75 },
  { label: 'A', code: 'KeyA', fill: 'secondary' },
  { label: 'S', code: 'KeyS', fill: 'primary' },
  ...keys('DF'),
  { label: 'G', code: 'KeyG', fill: 'accent' },
  ...keys("HJKL;'"),
  { label: 'Enter', code: 'Enter', units: 2.25, fill: 'primary' },
];

const stdFRowMain: readonly RowItem[] = [
  { label: 'Esc', code: 'Escape', fill: 'primary' }, { gap: 1 },
  ...fKeys(1, 4), { gap: 0.5 },
  ...fKeys(5, 8), { gap: 0.5 },
  ...fKeys(9, 12),
];

const stdNavRow0: readonly KeySpec[] = [
  { label: 'PrtSc', code: 'PrintScreen' },
  { label: 'ScrLk', code: 'ScrollLock' },
  { label: 'Pause', code: 'Pause' },
];

const stdNavRow1: readonly KeySpec[] = [
  { label: 'Ins', code: 'Insert' },
  { label: 'Home', code: 'Home' },
  { label: 'PgUp', code: 'PageUp' },
];

const stdNavRow2: readonly KeySpec[] = [
  { label: 'Del', code: 'Delete' },
  { label: 'End', code: 'End' },
  { label: 'PgDn', code: 'PageDown' },
];

const stdShiftRowMain: readonly KeySpec[] = [
  { label: 'Shift', code: 'ShiftLeft', units: 2.25, fill: 'primary' },
  ...keys('ZXCVBNM,./'),
  { label: 'Shift', code: 'ShiftRight', units: 2.75 },
];

const stdBottomRowMain: readonly KeySpec[] = [
  { label: 'Ctrl', code: 'ControlLeft', units: 1.25 },
  { label: 'Win', code: 'MetaLeft', units: 1.25 },
  { label: 'Alt', code: 'AltLeft', units: 1.25 },
  { label: '空格', code: 'Space', units: 6.25, fill: 'primary' },
  { label: 'Alt', code: 'AltRight', units: 1.25 },
  { label: 'Win', code: 'MetaRight', units: 1.25 },
  { label: 'Menu', code: 'ContextMenu', units: 1.25 },
  { label: 'Ctrl', code: 'ControlRight', units: 1.25 },
];

const numpadRow1: readonly KeySpec[] = [
  { label: 'Num', code: 'NumLock' },
  { label: '/', code: 'NumpadDivide' },
  { label: '*', code: 'NumpadMultiply' },
  { label: '-', code: 'NumpadSubtract' },
];

const numpadRow2: readonly KeySpec[] = [
  { label: '7', code: 'Numpad7' },
  { label: '8', code: 'Numpad8' },
  { label: '9', code: 'Numpad9' },
  { label: '+', code: 'NumpadAdd', heightUnits: 2 },
];

const numpadRow3: readonly KeySpec[] = [
  { label: '4', code: 'Numpad4' },
  { label: '5', code: 'Numpad5' },
  { label: '6', code: 'Numpad6' },
];

const numpadRow4: readonly KeySpec[] = [
  { label: '1', code: 'Numpad1' },
  { label: '2', code: 'Numpad2' },
  { label: '3', code: 'Numpad3' },
  { label: '↵', code: 'NumpadEnter', heightUnits: 2, fill: 'primary' },
];

const mediaRow108: readonly KeySpec[] = [
  { label: 'Mute', code: 'AudioVolumeMute', fill: 'accent' },
  { label: 'Vol-', code: 'AudioVolumeDown', fill: 'accent' },
  { label: 'Vol+', code: 'AudioVolumeUp', fill: 'accent' },
  { label: 'Calc', code: 'LaunchApp2', fill: 'accent' },
];

const fullSizeLowerRows: readonly (readonly RowItem[])[] = [
  [...numberRowMain, { gap: 0.25 }, ...stdNavRow1, { gap: 0.25 }, ...numpadRow1],
  [...qwertyRowMain, { gap: 0.25 }, ...stdNavRow2, { gap: 0.25 }, ...numpadRow2],
  [...homeRowMain, { gap: 3.5 }, ...numpadRow3],
  [
    ...stdShiftRowMain, { gap: 1.25 },
    { label: '↑', code: 'ArrowUp', fill: 'secondary' },
    { gap: 1.25 }, ...numpadRow4,
  ],
  [
    ...stdBottomRowMain, { gap: 0.25 },
    { label: '←', code: 'ArrowLeft', fill: 'secondary' },
    { label: '↓', code: 'ArrowDown', fill: 'secondary' },
    { label: '→', code: 'ArrowRight', fill: 'secondary' },
    { gap: 0.25 },
    { label: '0', code: 'Numpad0', units: 2 },
    { label: '.', code: 'NumpadDecimal', units: 1 },
  ],
];

// 四种主流机械键盘配列（87 / 98 / 104 / 108），按标准键宽单位（u）排布，
// 后沿统一贴在 y = 350 + (x - 328) * 0.047 透视线上，且视觉中心固定对齐小熊正中（keyboardCenterX）。
const layoutSpecs: Record<KeyboardLayout, LayoutSpec> = {
  '87': {
    totalUnits: 18.25,
    scale: 0.73,
    rows: [
      [...stdFRowMain, { gap: 0.25 }, ...stdNavRow0],
      [...numberRowMain, { gap: 0.25 }, ...stdNavRow1],
      [...qwertyRowMain, { gap: 0.25 }, ...stdNavRow2],
      homeRowMain,
      [...stdShiftRowMain, { gap: 1.25 }, { label: '↑', code: 'ArrowUp', fill: 'secondary' }],
      [
        ...stdBottomRowMain, { gap: 0.25 },
        { label: '←', code: 'ArrowLeft', fill: 'secondary' },
        { label: '↓', code: 'ArrowDown', fill: 'secondary' },
        { label: '→', code: 'ArrowRight', fill: 'secondary' },
      ],
    ],
    aliases: {
      Fn: 'MetaRight',
      NumpadEnter: 'Enter',
    },
  },
  '98': {
    totalUnits: 19.5,
    scale: 0.70,
    rows: [
      [
        { label: 'Esc', code: 'Escape', fill: 'primary' }, { gap: 0.5 },
        ...fKeys(1, 4), { gap: 0.25 },
        ...fKeys(5, 8), { gap: 0.25 },
        ...fKeys(9, 12), { gap: 1.5 },
        { label: 'Del', code: 'Delete' },
        { label: 'Home', code: 'Home' },
        { label: 'PgUp', code: 'PageUp' },
        { label: 'PgDn', code: 'PageDown' },
      ],
      [...numberRowMain, { gap: 0.5 }, ...numpadRow1],
      [...qwertyRowMain, { gap: 0.5 }, ...numpadRow2],
      [...homeRowMain, { gap: 0.5 }, ...numpadRow3],
      [
        { label: 'Shift', code: 'ShiftLeft', units: 2.25, fill: 'primary' },
        ...keys('ZXCVBNM,./'),
        { label: 'Shift', code: 'ShiftRight', units: 1.75 },
        { gap: 0.25 },
        { label: '↑', code: 'ArrowUp', fill: 'secondary' },
        { gap: 0.25 },
        ...numpadRow4,
      ],
      [
        { label: 'Ctrl', code: 'ControlLeft', units: 1.25 },
        { label: 'Win', code: 'MetaLeft', units: 1.25 },
        { label: 'Alt', code: 'AltLeft', units: 1.25 },
        { label: '空格', code: 'Space', units: 6.25, fill: 'primary' },
        { label: 'Alt', code: 'AltRight', units: 1 },
        { label: 'Fn', code: 'Fn', units: 1 },
        { label: 'Ctrl', code: 'ControlRight', units: 1 },
        { gap: 0.25 },
        { label: '←', code: 'ArrowLeft', fill: 'secondary' },
        { label: '↓', code: 'ArrowDown', fill: 'secondary' },
        { label: '→', code: 'ArrowRight', fill: 'secondary' },
        { gap: 0.25 },
        { label: '0', code: 'Numpad0', units: 1 },
        { label: '.', code: 'NumpadDecimal', units: 1 },
      ],
    ],
    aliases: {
      MetaRight: 'Fn',
    },
  },
  '104': {
    totalUnits: 22.5,
    scale: 0.64,
    rows: [
      [...stdFRowMain, { gap: 0.25 }, ...stdNavRow0],
      ...fullSizeLowerRows,
    ],
    aliases: {
      Fn: 'MetaRight',
    },
  },
  '108': {
    totalUnits: 22.5,
    scale: 0.64,
    rows: [
      [...stdFRowMain, { gap: 0.25 }, ...stdNavRow0, { gap: 0.25 }, ...mediaRow108],
      ...fullSizeLowerRows,
    ],
    aliases: {
      Fn: 'MetaRight',
      VolumeMute: 'AudioVolumeMute',
      VolumeDown: 'AudioVolumeDown',
      VolumeUp: 'AudioVolumeUp',
      LaunchCalculator: 'LaunchApp2',
    },
  },
};

const unitWidth = 30;
const keyGap = 3;
const rowPitch = 25;
const fRowGap = 5;
const padding = 8;
const keyHeight = 20;
const capDepth = 4;
const capRadius = 5;
const capStroke = 1.7;
const skewMatrix = new DOMMatrix([1, 0.047, -0.22, 0.78, 0, 0]);
const referenceDeckWidth = 15 * unitWidth - keyGap + padding * 2;
const referenceDeckHeight = 4 * rowPitch + keyHeight + capDepth + padding * 2;
const referenceProjection = new DOMMatrix()
  .translate(328, 350)
  .scale(0.8)
  .multiply(skewMatrix)
  .translate(-referenceDeckWidth / 2, 0);

// 保持角色坐姿与爪部校准坐标固定，不随键盘布局切换而偏移。
export const keyboardCenterX = referenceProjection.transformPoint({
  x: referenceDeckWidth / 2,
  y: referenceDeckHeight / 2,
}).x;
export const keyboardDepthAngle = Math.atan2(-referenceProjection.c, referenceProjection.d);

export function referenceKeyPoint(pressDepth: number): DOMPoint {
  const x = padding + 1.75 * unitWidth;
  const y = padding + 2 * rowPitch;
  return referenceProjection.transformPoint({
    x: x + (unitWidth - keyGap) * 0.5,
    y: y + keyHeight * 0.3 + capDepth * pressDepth,
  });
}

// 98 键配列的方向键挤进了主键区的列范围，用物理键码区分两个区域。
const sideKeyCodes = new Set([
  ...[...stdNavRow0, ...stdNavRow1, ...stdNavRow2, ...mediaRow108].map(key => key.code),
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'NumLock',
]);
// 长键盘的字母区偏在一侧，将分界移到 H / J 之间，让 Y、H、N 由就近的爪子敲。
const normalLeftSplitU = [7.1, 7.0, 7.5, 7.75, 8.25, 10.0];
const typingHomeCenterU = 6.75;

function facingAt(screenX: number): Facing {
  if (screenX < keyboardCenterX - 65) return 'left';
  if (screenX < keyboardCenterX + 65) return 'center';
  return 'right';
}

function buildLayout(spec: LayoutSpec): BuiltLayout {
  const deckWidth = spec.totalUnits * unitWidth - keyGap + padding * 2;
  const rowCount = spec.rows.length;
  const deckHeight = (rowCount - 1) * rowPitch + fRowGap + keyHeight + capDepth + padding * 2;
  const anchorX = keyboardCenterX - spec.scale * skewMatrix.c * (deckHeight / 2);
  const anchorY = 350 + (anchorX - 328) * 0.047;
  const projection = new DOMMatrix()
    .translate(anchorX, anchorY)
    .scale(spec.scale)
    .multiply(skewMatrix)
    .translate(-deckWidth / 2, 0);
  const sceneToKeyboard = projection.inverse();

  const positions: KeyPlacement[] = spec.rows.flatMap((row, rowIndex) => {
    let cursorU = 0;
    const rowY = padding + rowIndex * rowPitch + (rowIndex > 0 ? fRowGap : 0);
    const placements: KeyPlacement[] = [];
    for (const item of row) {
      if (isGap(item)) {
        cursorU += item.gap;
        continue;
      }
      const { units = 1, heightUnits = 1, ...key } = item;
      const startX = padding + cursorU * unitWidth;
      const cellWidth = units * unitWidth;
      const width = cellWidth - keyGap;
      const height = (heightUnits - 1) * rowPitch + keyHeight;
      const leftHand = cursorU + units / 2 < normalLeftSplitU[rowIndex];
      const normalScreenX = projection.transformPoint({ x: startX + width / 2, y: rowY + height / 2 }).x;
      const reversedX = deckWidth - startX - width;
      const reversedY = deckHeight - rowY - height - capDepth;
      const reversedScreenX = projection.transformPoint({ x: reversedX + width / 2, y: reversedY + height / 2 }).x;
      placements.push({
        ...key,
        width,
        height,
        normal: {
          x: startX,
          y: rowY,
          hand: leftHand ? 'left' : 'right',
          facing: facingAt(normalScreenX),
        },
        reversed: {
          x: reversedX,
          y: reversedY,
          hand: leftHand ? 'right' : 'left',
          facing: facingAt(reversedScreenX),
        },
      });
      cursorU += units;
    }
    return placements;
  });

  const keysByCode = new Map(positions.map(key => [key.code, key]));
  for (const [alias, target] of Object.entries(spec.aliases ?? {})) {
    const key = keysByCode.get(target);
    if (key) keysByCode.set(alias, key);
  }
  return { deckWidth, deckHeight, projection, sceneToKeyboard, positions, keysByCode };
}

// Build a layout on first use. Keep the same KeyPlacement objects for
// event sources and press depths when switching away and back.
const layouts: Partial<Record<KeyboardLayout, BuiltLayout>> = {};
function layoutFor(layout: KeyboardLayout): BuiltLayout {
  return layouts[layout] ??= buildLayout(layoutSpecs[layout]);
}

export function isKeyboardLayout(value: string): value is KeyboardLayout {
  return Object.prototype.hasOwnProperty.call(layoutSpecs, value);
}

// Extend the deck's left edge as a line, including its outer stroke.
// Staying on the left of this line is safe even beside the rounded corners.
export function keyboardLeftAt(layout: KeyboardLayout, y: number): number {
  const { projection: m } = layoutFor(layout);
  return m.e + (y - m.f) * m.c / m.d - 2 * m.a;
}

export function keyForCode(code: string, layout: KeyboardLayout = defaultKeyboardLayout): KeyPlacement | undefined {
  return layoutFor(layout).keysByCode.get(code);
}

export function isMainTypingKey(key: KeyPlacement): boolean {
  return !key.code.startsWith('Numpad') && !sideKeyCodes.has(key.code);
}

export function typingShiftFor(layout: KeyboardLayout, devicesFacePet: boolean): number {
  const { totalUnits, scale } = layoutSpecs[layout];
  // 按双手基准键区中心（F/J 中点）相对整块键盘中心的偏移折算熊坐标系水平位移（0.5 场景缩放 × 0.5 跟进比例）。
  const bearOffset = (totalUnits / 2 - typingHomeCenterU) * unitWidth * scale * 0.25;
  return devicesFacePet ? bearOffset : -bearOffset;
}

export function keyPosition(key: KeyPlacement, devicesFacePet: boolean): KeyPosition {
  return devicesFacePet ? key.reversed : key.normal;
}

export function keyAtPoint(
  x: number, y: number, devicesFacePet: boolean, layout: KeyboardLayout = defaultKeyboardLayout,
): KeyPlacement | undefined {
  const { sceneToKeyboard, positions } = layoutFor(layout);
  const point = sceneToKeyboard.transformPoint({ x, y });
  return positions.find(key => {
    const { x, y } = keyPosition(key, devicesFacePet);
    return point.x >= x && point.x <= x + key.width && point.y >= y && point.y <= y + key.height + capDepth;
  });
}

export function keyPoint(
  key: KeyPlacement, pressDepth: number, devicesFacePet = false, layout: KeyboardLayout = defaultKeyboardLayout,
): DOMPoint {
  const { x, y } = keyPosition(key, devicesFacePet);
  // 空格键的落点跟随按键的那只爪换边。
  const contact = key.code === 'Space' ? (devicesFacePet ? 0.69 : 0.31) : 0.5;
  return layoutFor(layout).projection.transformPoint({
    x: x + key.width * contact,
    y: y + key.height * 0.35 + capDepth * pressDepth,
  });
}

function roundedBox(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, width: number, height: number, radius: number,
  fill: string, lineWidth: number,
): void {
  ctx.fillStyle = fill;
  fillRoundRect(ctx, x, y, width, height, radius);
  if (lineWidth > 0) {
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function keyFontSize(key: KeyPlacement): number {
  const length = key.label.length;
  if (length <= 1) return 12;
  if (key.width >= 34) return 9;
  if (length === 2) return 10;
  if (length === 3) return 8.5;
  return 7;
}

function keyFont(key: KeyPlacement): string {
  return `700 ${keyFontSize(key)}px system-ui, sans-serif`;
}

const capSide = 1;
const capFace = 2;
const capLabel = 4;
const wholeKey = capSide | capFace | capLabel;

function drawKeycap(
  ctx: CanvasRenderingContext2D, key: KeyPlacement, { x, y }: KeyPosition,
  palette: (typeof palettes)[keyof typeof palettes], depth: number, devicesFacePet: boolean, parts = wholeKey,
): void {
  const pressed = capDepth * depth;
  // 键帽侧壁的位置固定，上表面和字一起下移。按到底时露出的侧壁消失。
  if (parts & capSide) roundedBox(ctx, x, y + capDepth, key.width, key.height, capRadius, palette.side, 1.5);
  if (parts & capFace) {
    const fill = palette[key.fill ?? 'base'];
    roundedBox(ctx, x, y + pressed, key.width, key.height, capRadius, pressed > 0 ? fill.pressed : fill.released, capStroke);
    if (depth > 0) {
      // 远键只轻拍，键帽高亮仍跟随实际按键。沿用旧版 WebKit 的圆角回退绘制。
      ctx.save();
      ctx.globalAlpha *= depth * 0.85;
      ctx.fillStyle = palette.primary.pressed;
      fillRoundRect(ctx, x + 2, y + pressed + 2, key.width - 4, key.height - 4, capRadius - 2);
      ctx.restore();
    }
  }
  if (!(parts & capLabel)) return;
  ctx.fillStyle = palette.ink;
  ctx.font = keyFont(key);
  const labelX = x + key.width / 2;
  const labelY = y + pressed + key.height / 2;
  const maxWidth = key.width - 3;
  if (devicesFacePet) {
    ctx.save();
    ctx.translate(labelX, labelY);
    ctx.rotate(Math.PI);
    ctx.fillText(key.label, 0, 0.5, maxWidth);
    ctx.restore();
  } else {
    ctx.fillText(key.label, labelX, labelY + 0.5, maxWidth);
  }
}

export function createKeycapProjection(
  key: KeyPlacement, theme: KeyboardTheme, devicesFacePet: boolean,
  layout: KeyboardLayout = defaultKeyboardLayout,
) {
  const { projection } = layoutFor(layout);
  const canvas = document.createElement('canvas');
  const depth = key.height + capDepth;
  const margin = 2;
  const width = projection.a * key.width - projection.c * depth + 2 * margin;
  const height = projection.b * key.width + projection.d * depth + 2 * margin;
  const resolution = 4;
  canvas.width = Math.ceil(width * resolution);
  canvas.height = Math.ceil(height * resolution);
  const ctx = canvas.getContext('2d')!;
  const palette = palettes[keyboardThemeKey(theme)];
  ctx.scale(resolution, resolution);
  ctx.translate(margin - projection.c * depth, margin);
  ctx.transform(projection.a, projection.b, projection.c, projection.d, 0, 0);
  const position = keyPosition(key, devicesFacePet);
  const { x, y } = position;
  ctx.translate(-x, -y);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = palette.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawKeycap(ctx, key, position, palette, 0, devicesFacePet);
  const center = projection.transformPoint({ x: x + key.width / 2, y: y + key.height / 2 + 1 });
  return { canvas, center, width, light: palette.primary };
}

// The skew is always down and to the left. Round outwards in device pixels
// so a release restores the entire antialiased edge, even at fractional scale.
interface PixelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface KeyBounds extends PixelRect {
  key: KeyPlacement;
  interior: boolean;
  depth: number;
  cutout?: Path2D;
}

const deckRadius = 15;

// Project a rounded rectangle as an inset box plus the corner radius.
function capBounds(key: KeyPlacement, reverse: boolean, m: DOMMatrix, travel: number): PixelRect {
  const pos = keyPosition(key, reverse);
  const x = pos.x + key.width / 2;
  const y = pos.y + key.height / 2 + travel;
  const hx = key.width / 2 - capRadius;
  const hy = key.height / 2 - capRadius;
  const cx = m.a * x + m.c * y + m.e;
  const cy = m.b * x + m.d * y + m.f;
  // Round the final patch outwards. Keep a small extra margin for rasterization.
  const padding = 0.1;
  const dx = m.a * hx - m.c * hy + Math.hypot(m.a, m.c) * (capRadius + capStroke / 2) + padding;
  const dy = m.b * hx + m.d * hy + Math.hypot(m.b, m.d) * (capRadius + capStroke / 2) + padding;
  return { left: cx - dx, top: cy - dy, right: cx + dx, bottom: cy + dy };
}

// A pressed key always paints its own legend. Only released neighbours
// need text bounds, including the half-unit baseline offset in either orientation.
function labelBounds(
  ctx: CanvasRenderingContext2D, box: KeyBounds, reverse: boolean, matrix: DOMMatrix,
): PixelRect {
  const { key } = box;
  const { x, y } = keyPosition(key, reverse);
  const cx = x + key.width / 2;
  const cy = y + key.height / 2;
  ctx.font = keyFont(key);
  const text = ctx.measureText(key.label);
  const rx = Math.max(text.actualBoundingBoxLeft, text.actualBoundingBoxRight) + 1;
  const ry = Math.max(text.actualBoundingBoxAscent, text.actualBoundingBoxDescent) + 1.5;
  if (!Number.isFinite(rx + ry)) return box;
  return {
    left: matrix.a * (cx - rx) + matrix.c * (cy + ry) + matrix.e - 1,
    top: matrix.b * (cx - rx) + matrix.d * (cy - ry) + matrix.f - 1,
    right: matrix.a * (cx + rx) + matrix.c * (cy - ry) + matrix.e + 1,
    bottom: matrix.b * (cx + rx) + matrix.d * (cy + ry) + matrix.f + 1,
  };
}

// Check the rounded corner in keyboard coordinates as well as the
// projected bounds. The inset rectangle plus its radius covers the cap.
function touchesCap(area: PixelRect, key: KeyPlacement, reverse: boolean, travel: number): boolean {
  const { x, y } = keyPosition(key, reverse);
  const dx = Math.max(0, x + capRadius - area.right, area.left - (x + key.width - capRadius));
  const dy = Math.max(0, y + travel + capRadius - area.bottom, area.top - (y + travel + key.height - capRadius));
  const radius = capRadius + Math.ceil(capStroke / 2);
  return dx * dx + dy * dy <= radius * radius;
}

function touches(area: PixelRect, box: PixelRect): boolean {
  return box.left < area.right && box.right > area.left && box.top < area.bottom && box.bottom > area.top;
}

// A moving key always contributes all its parts. Neighbours remain at rest
// unless they are also pressed, in which case their own patch includes them.
function keyPatches(ctx: CanvasRenderingContext2D, layout: KeyboardLayout, reverse: boolean, matrix: DOMMatrix) {
  const { positions, deckWidth, deckHeight } = layoutFor(layout);
  const faces = positions.map(key => capBounds(key, reverse, matrix, 0));
  const sides = positions.map(key => capBounds(key, reverse, matrix, capDepth));
  const { a, b, c, d, e, f } = matrix.inverse();
  const localAreas: PixelRect[] = [];
  // Keep the full device-pixel patch clear of both corners and strokes.
  const inset = deckRadius + 2;
  const bounds = positions.map((key, i) => {
    const left = Math.floor(sides[i].left);
    const right = Math.ceil(faces[i].right);
    const top = Math.floor(faces[i].top);
    const bottom = Math.ceil(sides[i].bottom);
    // The signs of the keyboard skew are fixed for every layout.
    const local = {
      left: a * left + c * top + e, right: a * right + c * bottom + e,
      top: b * right + d * top + f, bottom: b * left + d * bottom + f,
    };
    localAreas.push(local);
    const interior = local.left >= inset && local.right <= deckWidth - inset &&
      local.top >= inset && local.bottom <= deckHeight - inset;
    return { key, left, top, right, bottom, interior, depth: 0 };
  });
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const labels = bounds.map(box => labelBounds(ctx, box, reverse, matrix));
  // Each layout has at most 108 keys. Store pairs of key index and part
  // mask, with one range per moving key, in the original drawing order.
  const starts = new Uint16Array(bounds.length + 1);
  const entries: number[] = [];
  for (let index = 0; index < bounds.length; index++) {
    const area = bounds[index];
    for (let i = 0; i < bounds.length; i++) {
      if (i === index) {
        entries.push(i, wholeKey);
        continue;
      }
      let parts = 0;
      if (touches(area, faces[i]) && touchesCap(localAreas[index], positions[i], reverse, 0)) parts |= capFace;
      if (touches(area, sides[i]) && touchesCap(localAreas[index], positions[i], reverse, capDepth)) parts |= capSide;
      if (touches(area, labels[i])) parts |= capLabel;
      if (parts) entries.push(i, parts);
    }
    starts[index + 1] = entries.length;
  }
  return { bounds, starts, neighbours: new Uint8Array(entries) };
}

interface KeyboardLayer {
  scratch: CanvasRenderingContext2D;
  width: number;
  height: number;
  bounds: KeyBounds[];
  originX: number;
  originY: number;
  starts: Uint16Array;
  neighbours: Uint8Array;
  marked: Uint8Array;
  dirty: KeyBounds[];
  opaque: boolean;
  scratchContent: 'patches' | 'compact' | null;
  region: PixelRect;
  packedWidth: number;
  packedHeight: number;
  bitmap: HTMLCanvasElement;
  theme: DeviceThemePreset;
  layout: KeyboardLayout;
  devicesFacePet: boolean;
  scaleX: number;
  scaleY: number;
}

let keyboardLayer: KeyboardLayer | undefined;

// The working canvas can outlive a brief gap between keystrokes.
let releaseTimer: number | undefined;

function cancelScratchRelease(): void {
  if (releaseTimer === undefined) return;
  window.clearTimeout(releaseTimer);
  releaseTimer = undefined;
}

function releaseKeyboardScratch(): void {
  cancelScratchRelease();
  if (!keyboardLayer) return;
  keyboardLayer.scratch.canvas.width = 0;
  keyboardLayer.scratchContent = null;
}

export function releaseKeyboardLayer(keepBitmap = false): void {
  if (!keyboardLayer) return;
  releaseKeyboardScratch();
  if (keepBitmap) return;
  keyboardLayer.bitmap.width = 0;
  keyboardLayer = undefined;
}

function releaseScratchLater(layer: KeyboardLayer): void {
  if (releaseTimer === undefined && layer.scratch.canvas.width) {
    releaseTimer = window.setTimeout(releaseKeyboardScratch, 5000);
  }
}

// Only changes to the set of pressed keys affect the neighbourhood to paint.
function updateKeys(layer: KeyboardLayer, depths: ReadonlyMap<KeyPlacement, number>): void {
  const { bounds, dirty, marked, starts, neighbours } = layer;
  // Most frames change only key travel. Check the currently pressed keys
  // first, including replacements where the count stays the same.
  if (dirty.length === depths.size) {
    let sameKeys = true;
    for (const box of dirty) {
      const depth = depths.get(box.key);
      if (!depth) {
        sameKeys = false;
        break;
      }
      if (depth !== box.depth) {
        layer.scratchContent = null;
        box.depth = depth;
      }
    }
    if (sameKeys) return;
  }

  layer.scratchContent = null;
  dirty.length = 0;
  if (!depths.size) {
    releaseScratchLater(layer);
    return;
  }
  marked.fill(0);
  layer.opaque = true;
  const region = layer.region;
  region.left = layer.bitmap.width;
  region.top = layer.bitmap.height;
  region.right = region.bottom = 0;
  for (let i = 0; i < bounds.length; i++) {
    const box = bounds[i];
    const depth = depths.get(box.key);
    if (!depth) continue;
    box.depth = depth;
    dirty.push(box);
    region.left = Math.min(region.left, box.left);
    region.top = Math.min(region.top, box.top);
    region.right = Math.max(region.right, box.right);
    region.bottom = Math.max(region.bottom, box.bottom);
    layer.opaque &&= box.interior;
    for (let j = starts[i]; j < starts[i + 1]; j += 2) {
      marked[neighbours[j]] |= neighbours[j + 1];
    }
  }
  // Distant keys (e.g. Shift + Enter) leave a large empty rectangle.
  // Pack disjoint patches side by side. Overlaps must be composited once.
  layer.packedWidth = 0;
  layer.packedHeight = 0;
  if (!dirty.length) releaseScratchLater(layer);
  if (dirty.length < 2) return;
  let width = 0;
  let height = 0;
  for (let i = 0; i < dirty.length; i++) {
    const patch = dirty[i];
    width += patch.right - patch.left;
    if (width > layer.bitmap.width) return;
    height = Math.max(height, patch.bottom - patch.top);
    for (let j = 0; j < i; j++) if (touches(patch, dirty[j])) return;
  }
  if (width * height < (region.right - region.left) * (region.bottom - region.top)) {
    layer.packedWidth = width;
    layer.packedHeight = height;
  }
}

// Subtract each patch separately. Combining overlapping holes in a single
// even-odd clip would put the intersection back into the released keyboard.
function excludeKeys(ctx: CanvasRenderingContext2D, layer: KeyboardLayer): void {
  for (const box of layer.dirty) {
    if (!box.cutout) {
      const path = new Path2D();
      path.rect(layer.originX, layer.originY, layer.bitmap.width, layer.bitmap.height);
      path.rect(box.left + layer.originX, box.top + layer.originY, box.right - box.left, box.bottom - box.top);
      box.cutout = path;
    }
    ctx.clip(box.cutout, 'evenodd');
  }
}

// Rasterize moving keys on the empty scene at their exact device coordinates.
// Never leave the key cutouts active on vector art. WebKit can change the
// antialiasing of a distant outline even when it misses every cutout.
export function beginKeyboard(
  ctx: CanvasRenderingContext2D, depths: ReadonlyMap<KeyPlacement, number>, theme: KeyboardTheme,
  devicesFacePet: boolean, layout: KeyboardLayout, backgroundBottom: (x: number) => number,
): KeyboardLayer | undefined {
  const resolvedTheme = keyboardThemeKey(theme);
  const layer = getKeyboardLayer(ctx, depths, resolvedTheme, devicesFacePet, layout, true);
  if (!layer) return;
  updateKeys(layer, depths);
  if (!layer.dirty.length || layer.scratchContent === 'compact') return layer;
  // Both clips slope down to the right. Leave a two-device-pixel margin.
  let behind = false;
  for (const patch of layer.dirty) {
    const right = (patch.right + layer.originX) / layer.scaleX;
    const top = (patch.top + layer.originY - 2) / layer.scaleY;
    if (top < backgroundBottom(right)) {
      behind = true;
      break;
    }
  }
  const { scratch, bitmap, originX, originY } = layer;
  drawKeys(ctx, depths, resolvedTheme, devicesFacePet, layout, layer.marked, layer.opaque);
  ctx.save();
  ctx.resetTransform();
  // A single patch or a packed row only samples painted pixels. Only the
  // uncompressed union needs the gaps between keys cleared before copying.
  const packed = layer.packedWidth > 0;
  if (!behind || (!packed && layer.dirty.length > 1)) {
    ctx.save();
    excludeKeys(ctx, layer);
    ctx.clearRect(originX, originY, bitmap.width, bitmap.height);
    ctx.restore();
  }
  if (behind) {
    cancelScratchRelease();
    const r = layer.region;
    const w = layer.packedWidth || r.right - r.left;
    const h = layer.packedHeight || r.bottom - r.top;
    const canvas = scratch.canvas;
    if (canvas.width < w || canvas.width > bitmap.width) canvas.width = Math.min(bitmap.width, Math.ceil(w / 64) * 64);
    if (canvas.height < h || canvas.height > bitmap.height) canvas.height = Math.min(bitmap.height, Math.ceil(h / 32) * 32);
    scratch.resetTransform();
    scratch.clearRect(0, 0, w, h);
    // Rasterize before copying at integer coordinates. Moving the vector
    // origin changes glyphs and antialiasing in WebKit.
    if (packed) {
      let x = 0;
      for (const box of layer.dirty) {
        const width = box.right - box.left;
        const height = box.bottom - box.top;
        scratch.drawImage(ctx.canvas, originX + box.left, originY + box.top, width, height, x, 0, width, height);
        x += width;
      }
    } else {
      scratch.drawImage(ctx.canvas, originX + r.left, originY + r.top, w, h, 0, 0, w, h);
    }
    layer.scratchContent = 'compact';
    ctx.clearRect(originX, originY, bitmap.width, bitmap.height);
  } else {
    releaseScratchLater(layer);
  }
  ctx.restore();
  return layer;
}

export function finishKeyboard(ctx: CanvasRenderingContext2D, layer: KeyboardLayer): void {
  ctx.save();
  ctx.resetTransform();
  if (layer.dirty.length && (layer.scratchContent !== 'compact' || !layer.opaque)) excludeKeys(ctx, layer);
  ctx.drawImage(layer.bitmap, layer.originX, layer.originY);
  ctx.restore();
  if (layer.scratchContent === 'compact') {
    ctx.save();
    ctx.resetTransform();
    if (layer.packedWidth) {
      let x = 0;
      for (const { left, top, right, bottom } of layer.dirty) {
        const w = right - left, h = bottom - top;
        ctx.drawImage(layer.scratch.canvas, x, 0, w, h, layer.originX + left, layer.originY + top, w, h);
        x += w;
      }
    } else {
      const { left, top, right, bottom } = layer.region;
      const w = right - left, h = bottom - top;
      ctx.drawImage(layer.scratch.canvas, 0, 0, w, h, layer.originX + left, layer.originY + top, w, h);
    }
    ctx.restore();
  }
}

// Scenes already in progress cannot borrow the empty main canvas.
// WebKit rounds vector strokes differently on a smaller or clipped surface.
function compositeKeys(ctx: CanvasRenderingContext2D, layer: KeyboardLayer, depths: ReadonlyMap<KeyPlacement, number>): void {
  const { originX, originY, bitmap, dirty, scratch } = layer;
  if (!dirty.length) {
    ctx.drawImage(bitmap, originX, originY);
    return;
  }
  cancelScratchRelease();
  if (layer.scratchContent === 'compact') {
    finishKeyboard(ctx, layer);
    return;
  }
  if (!layer.scratchContent) {
    if (scratch.canvas.width !== layer.width) scratch.canvas.width = layer.width;
    if (scratch.canvas.height !== layer.height) scratch.canvas.height = layer.height;
    scratch.resetTransform();
    if (!layer.opaque) scratch.clearRect(0, originY, layer.width, bitmap.height);
    scratch.scale(layer.scaleX, layer.scaleY);
    drawKeys(scratch, depths, layer.theme, layer.devicesFacePet, layer.layout, layer.marked, layer.opaque);
    layer.scratchContent = 'patches';
  }
  if (layer.opaque) {
    ctx.drawImage(bitmap, originX, originY);
    for (const { left, top, right, bottom } of dirty) {
      const x = left + originX;
      const y = top + originY;
      const w = right - left;
      const h = bottom - top;
      ctx.drawImage(scratch.canvas, x, y, w, h, x, y, w, h);
    }
    return;
  }
  ctx.save();
  excludeKeys(ctx, layer);
  ctx.drawImage(bitmap, originX, originY);
  ctx.restore();
  ctx.beginPath();
  for (const { left, top, right, bottom } of dirty) {
    ctx.rect(left + originX, top + originY, right - left, bottom - top);
  }
  ctx.clip();
  ctx.drawImage(scratch.canvas, 0, 0);
}

function getKeyboardLayer(
  ctx: CanvasRenderingContext2D, depths: ReadonlyMap<KeyPlacement, number>, theme: DeviceThemePreset,
  devicesFacePet: boolean, layout: KeyboardLayout, cleanFrame: boolean,
): KeyboardLayer | undefined {
  if (ctx.globalAlpha !== 1 || ctx.globalCompositeOperation !== 'source-over') return;
  const transform = ctx.getTransform();
  const { width, height } = ctx.canvas;
  if (transform.a <= 0 || transform.d <= 0 || transform.b || transform.c ||
      transform.e || transform.f || !width || !height) return;
  let cached = keyboardLayer;
  if (!cached || cached.theme !== theme || cached.layout !== layout ||
      cached.devicesFacePet !== devicesFacePet || cached.scaleX !== transform.a || cached.scaleY !== transform.d ||
      cached.width !== width || cached.height !== height) {
    releaseKeyboardLayer();
    // Crop in device pixels to retain the exact subpixel placement of text and strokes.
    const { projection, deckWidth, deckHeight } = layoutFor(layout);
    const matrix = transform.multiply(projection);
    const originX = Math.floor(matrix.e + matrix.c * (deckHeight + 10) - 4 * matrix.a) - 5;
    const originY = Math.floor(matrix.f - 4 * (matrix.b + matrix.d)) - 5;
    const bitmap = document.createElement('canvas');
    bitmap.width = Math.ceil(matrix.e + (deckWidth + 4) * matrix.a - 4 * matrix.c) + 5 - originX;
    bitmap.height = Math.ceil(matrix.f + (deckWidth + 4) * matrix.b + (deckHeight + 10) * matrix.d) + 5 - originY;
    const layer = bitmap.getContext('2d');
    const scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = cleanFrame ? 0 : width;
    scratchCanvas.height = cleanFrame ? 0 : height;
    const scratch = scratchCanvas.getContext('2d');
    if (!layer || !scratch) return;
    // A blank live scene already has the exact size and origin WebKit
    // needs. Borrow it for the first keyboard too, before painting the bear.
    const source = cleanFrame ? ctx : scratch;
    if (!cleanFrame) scratch.setTransform(transform);
    source.save();
    drawKeys(source, new Map(), theme, devicesFacePet, layout);
    layer.drawImage(source.canvas, -originX, -originY);
    matrix.e -= originX;
    matrix.f -= originY;
    const { bounds, starts, neighbours } = keyPatches(source, layout, devicesFacePet, matrix);
    if (cleanFrame) {
      source.resetTransform();
      source.clearRect(originX, originY, bitmap.width, bitmap.height);
    }
    source.restore();
    cached = {
      bitmap, theme, layout, devicesFacePet, scaleX: transform.a, scaleY: transform.d,
      scratch, width, height, originX, originY, bounds, starts, neighbours,
      marked: new Uint8Array(bounds.length), dirty: [], opaque: false, scratchContent: null,
      region: { left: 0, top: 0, right: 0, bottom: 0 }, packedWidth: 0, packedHeight: 0,
    };
    keyboardLayer = cached;
    if (!cleanFrame && !depths.size) scratchCanvas.width = 0;
  }
  return cached;
}

export function drawKeyboard(
  ctx: CanvasRenderingContext2D, pressDepths: ReadonlyMap<KeyPlacement, number>, theme: KeyboardTheme,
  devicesFacePet: boolean, layout: KeyboardLayout = defaultKeyboardLayout,
): void {
  const resolvedTheme = keyboardThemeKey(theme);
  const cached = getKeyboardLayer(ctx, pressDepths, resolvedTheme, devicesFacePet, layout, false);
  if (!cached) {
    drawKeys(ctx, pressDepths, resolvedTheme, devicesFacePet, layout);
    return;
  }
  updateKeys(cached, pressDepths);
  ctx.save();
  ctx.resetTransform();
  compositeKeys(ctx, cached, pressDepths);
  ctx.restore();
}

function drawKeys(
  ctx: CanvasRenderingContext2D, pressDepths: ReadonlyMap<KeyPlacement, number>, theme: KeyboardTheme,
  devicesFacePet: boolean, layout: KeyboardLayout, parts?: Uint8Array, interior = false,
): void {
  const { deckWidth, deckHeight, projection, positions } = layoutFor(layout);
  const palette = palettes[keyboardThemeKey(theme)];
  ctx.save();
  ctx.transform(projection.a, projection.b, projection.c, projection.d, projection.e, projection.f);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = palette.ink;

  // Preserve both fills even in the opaque interior. Replacing either with
  // a solid rectangle can shift antialiased edges by one colour level in WebKit.
  roundedBox(ctx, 0, 6, deckWidth, deckHeight, deckRadius, palette.frame, interior ? 0 : 3.6);
  roundedBox(ctx, 0, 0, deckWidth, deckHeight, deckRadius, palette.deck, interior ? 0 : 3.2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Paint all intersecting parts in the keyboard's original order.
  for (let i = 0; i < positions.length; i++) {
    if (parts && !parts[i]) continue;
    const key = positions[i];
    drawKeycap(ctx, key, keyPosition(key, devicesFacePet), palette, pressDepths.get(key) ?? 0, devicesFacePet, parts?.[i]);
  }

  ctx.restore();
}
