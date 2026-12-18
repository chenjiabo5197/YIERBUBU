import type { Character } from './bearScene';
import { bell, clamp, smoothStep } from './drawUtils';

// 按参考动作的逐帧时长循环。640 在墙边多停留 180ms，两种组合在同一时刻起跳退场。
const stackClips = {
  布布: { count: 15, frameMs: 90, loops: 2 },
  一二: { count: 6, frameMs: 80, loops: 6 },
} as const;
export const headStackDurationMs = 4_400;
const jumpDurationMs = 540;
export const headphoneFlightMs = 300;
const returnJumpMs = 530;
const releaseStartMs = 440;
const releaseDurationMs = 185;

export function stackStartMs(host: Character): number {
  const clip = stackClips[host];
  return headStackDurationMs - clip.count * clip.frameMs * clip.loops;
}

// 起跳和退场都有连续绘制，利用这两段时间让爱心进出，保持主动作的原帧时长。
const heartEaseMs = 160;

export interface HeadStackPose {
  hearts: { frame: number; amount: number };
  frame: number | null;
  swatMs: number; // 相对爪尖碰到耳罩的时间，负值表示还未碰到。
  grip: number;
  peek: number;
  blink: number;
  squat: number;
  jump: number;
}

export function headStackNextBeatIn(host: Character, elapsed: number): number {
  const { frameMs } = stackClips[host];
  return frameMs - (elapsed - stackStartMs(host)) % frameMs;
}

export function headStackPoseAt(host: Character, elapsed: number): HeadStackPose {
  const { frameMs, count } = stackClips[host];
  const start = stackStartMs(host);
  const t = clamp(elapsed, 0, headStackDurationMs);
  // 最后一帧保持到离地。前后所有循环都用独立矢量姿势，不对五官、下巴或领结插值。
  const frame = t < start ? null : t === headStackDurationMs ? count - 1
    : Math.floor((t - start) / frameMs) % count;
  const takeoff = start - jumpDurationMs;
  const jump = clamp((t - takeoff) / jumpDurationMs);
  return {
    frame,
    swatMs: t - takeoff + headphoneFlightMs,
    hearts: { frame: frame ?? 0, amount: clamp(1 + (t - start) / heartEaseMs) },
    grip: smoothStep(t / 190) * (1 - smoothStep((jump - 0.01) / 0.18)),
    peek: smoothStep((t - 115) / 350),
    blink: bell(t, 540, 620, 705),
    squat: bell(t, takeoff - 190, takeoff, takeoff + 145),
    jump,
  };
}

export function headStackExitPoseAt(from: HeadStackPose, elapsed: number): HeadStackPose | null {
  if (elapsed <= 0) return from;
  // 从原位置跳回右边，抓住边缘，站稳后缩回脑袋，最后才松爪。
  // 探头时被打断就直接缩回，跳到一半只需走完已飞过的路程。
  const t = elapsed - returnJumpMs * from.jump;
  if (t >= releaseStartMs + releaseDurationMs) return null;
  const jump = Math.max(0, -t / returnJumpMs);
  const hide = smoothStep((t - 180) / 310);
  const release = smoothStep((t - releaseStartMs) / releaseDurationMs);
  return {
    frame: null,
    // 提前切换角色时，未碰到就收手，已飞出的耳机保持原方向。
    swatMs: from.swatMs < 0 ? from.swatMs - elapsed : from.swatMs + elapsed,
    // 中途打断时也从正在显示的心形、大小和角度收起。
    hearts: { frame: from.hearts.frame, amount: from.hearts.amount * (1 - clamp(elapsed / heartEaseMs)) },
    jump,
    grip: Math.max(from.grip, from.peek * smoothStep((t + 105) / 105)) * (1 - release),
    peek: from.peek * (1 - hide),
    squat: from.squat * (1 - smoothStep(elapsed / 170)) + from.jump * bell(t, -135, 0, 165),
    blink: from.blink * (1 - smoothStep(elapsed / 100)) + from.jump * bell(t, -55, 30, 100),
  };
}
