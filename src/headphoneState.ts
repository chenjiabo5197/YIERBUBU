import type { AirPodsMaxColor } from './accessories';
import type { IdleKind } from './idleActions';

export const HEADPHONE_PUT_ON_MS = 1_850;
export const HEADPHONE_TAKE_OFF_MS = 1_550;

export type HeadphonePhase = 'off' | 'puttingOn' | 'wearing' | 'takingOff';

export type PendingAfterTakeOff =
  | { readonly kind: 'idle'; readonly idleKind: IdleKind; readonly manual: boolean }
  | { readonly kind: 'restReminder' }
  | { readonly kind: 'characterSwitch' }
  | { readonly kind: 'exit' };

export type HeadphoneFrameState =
  | { readonly kind: 'wearing'; readonly color?: AirPodsMaxColor | null }
  | { readonly kind: 'transition'; readonly progress: number; readonly reverse: boolean; readonly color?: AirPodsMaxColor | null };

// 叠叠乐由同伴拨掉戴好的耳机，其余不兼容动作需先自行摘下。
// 喝热茶、喝奶茶、吃泡面、吃鸡腿、吹口哨、抠鼻屎可直接戴着耳机执行。
export function actionRequiresHeadphonesOff(kind: IdleKind): boolean {
  return (
    kind === 'cheekRub'
    || kind === 'stretch'
    || kind === 'headStack'
    || kind === 'makeup'
    || kind === 'fishing'
    || kind === 'phone'
    || kind === 'sleep'
  );
}

export interface HeadphoneAdvanceResult {
  readonly readyAction: PendingAfterTakeOff | null;
  readonly changed: boolean;
}

export class HeadphoneController {
  desired = false;
  configuredColor: AirPodsMaxColor | null = null;
  phase: HeadphonePhase = 'off';
  progress = 0;
  private startedAt = 0;
  private startProgress = 0;
  pending: PendingAfterTakeOff | null = null;
  pausedForBlocker = false;

  // 启动时从持久化配置初始化：若有出场动画或其他阻塞态，则等结束后再自动播放戴耳机动画。
  initFromPreference(
    enabled: boolean,
    now: number,
    blockedNow: boolean,
    configuredColor: AirPodsMaxColor | null = null,
  ): void {
    this.desired = enabled;
    this.configuredColor = configuredColor;
    this.pending = null;
    this.phase = 'off';
    this.progress = 0;
    this.startedAt = now;
    this.startProgress = 0;
    this.pausedForBlocker = enabled && blockedNow;
    if (enabled && !blockedNow) {
      this.startPutOn(now);
    }
  }

  setConfiguredColor(color: AirPodsMaxColor | null): void {
    this.configuredColor = color;
  }

  setDesired(enabled: boolean, now: number, blockedNow: boolean): void {
    this.desired = enabled;
    // A preference change must not consume an action waiting for the next frame.
    if (this.pending) {
      this.pausedForBlocker = enabled && this.pending.kind !== 'exit';
      return;
    }
    this.advance(now);
    if (enabled) {
      if (blockedNow) {
        this.pausedForBlocker = true;
        return;
      }
      this.pausedForBlocker = false;
      if (this.phase === 'off' || this.phase === 'takingOff') {
        this.startPutOn(now);
      }
    } else {
      this.pausedForBlocker = false;
      if (this.phase === 'wearing' || this.phase === 'puttingOn') {
        this.startTakeOff(now);
      }
    }
  }

  // 当即将触发必须摘下耳机的动作时调用：
  // 返回 true 表示需等摘下完成后再启动该动作。
  // 返回 false 表示可立即启动，由动作接管或耳机已摘下。
  requestTakeOffFor(action: PendingAfterTakeOff, now: number): boolean {
    this.advance(now);
    if (action.kind === 'idle' && action.idleKind === 'headStack' && this.isVisiblyWorn()) return false;
    if (this.phase === 'off' || (this.phase === 'puttingOn' && this.progress <= 0.001)) {
      this.phase = 'off';
      this.progress = 0;
      if (action.kind !== 'exit' && this.desired) {
        this.pausedForBlocker = true;
      }
      return false;
    }
    this.pending = action;
    this.pausedForBlocker = action.kind !== 'exit' && this.desired;
    if (this.phase !== 'takingOff') {
      this.startTakeOff(now);
    }
    return true;
  }

  // 自动待机/随机动作触发摘耳机途中，若用户恢复键鼠活动则取消排队，
  // 且若配置仍开启则平滑反向戴回耳机。
  cancelAutoPending(now: number): boolean {
    if (this.pending?.kind !== 'idle' || this.pending.manual) return false;
    this.cancelPendingIdle(now);
    return true;
  }

  // A new menu selection can also supersede a previous manual action.
  cancelPendingIdle(now: number): void {
    if (this.pending?.kind !== 'idle') return;
    // Only sample the transition once we know the pending action may be discarded.
    this.pending = null;
    this.advance(now);
    this.pausedForBlocker = false;
    if (this.desired) this.startPutOn(now);
  }

  // 当出场动画、需摘耳机的动作、休息提醒或交班切换全部结束后调用。
  onBlockerFinished(now: number, stillBlocked: boolean): boolean {
    if (stillBlocked || this.pending) return false;
    // 探头时关闭耳机，若同伴还没拍到就退场，按最新偏好自行摘下。
    if (this.phase === 'wearing' && !this.desired) {
      this.startTakeOff(now);
      return true;
    }
    if (this.phase === 'off' && this.desired && this.pausedForBlocker) {
      this.pausedForBlocker = false;
      this.startPutOn(now);
      return true;
    }
    return false;
  }

  // 切换到外部矢量角色包等场景时重置过渡态。
  resetToOff(keepDesired = true): void {
    if (!keepDesired) this.desired = false;
    this.phase = 'off';
    this.progress = 0;
    this.pending = null;
    this.pausedForBlocker = keepDesired && this.desired;
  }

  isTransitioning(): boolean {
    return this.phase === 'puttingOn' || this.phase === 'takingOff';
  }

  isVisiblyWorn(): boolean {
    return this.phase === 'wearing';
  }

  frameState(): HeadphoneFrameState | null {
    if (this.phase === 'wearing') return { kind: 'wearing', color: this.configuredColor };
    if (this.phase === 'puttingOn') {
      return { kind: 'transition', progress: this.progress, reverse: false, color: this.configuredColor };
    }
    if (this.phase === 'takingOff') {
      return { kind: 'transition', progress: this.progress, reverse: true, color: this.configuredColor };
    }
    return null;
  }

  advance(now: number): HeadphoneAdvanceResult {
    if (this.phase === 'puttingOn') {
      const span = Math.max(1, (1 - this.startProgress) * HEADPHONE_PUT_ON_MS);
      const t = Math.max(0, Math.min(1, (now - this.startedAt) / span));
      this.progress = this.startProgress + (1 - this.startProgress) * t;
      if (t >= 1) {
        this.progress = 1;
        this.phase = 'wearing';
        return { readyAction: null, changed: true };
      }
      return { readyAction: null, changed: false };
    }
    if (this.phase === 'takingOff') {
      const span = Math.max(1, this.startProgress * HEADPHONE_TAKE_OFF_MS);
      const t = Math.max(0, Math.min(1, (now - this.startedAt) / span));
      this.progress = this.startProgress * (1 - t);
      if (t >= 1) {
        this.progress = 0;
        this.phase = 'off';
        const readyAction = this.pending;
        this.pending = null;
        return { readyAction, changed: true };
      }
      return { readyAction: null, changed: false };
    }
    return { readyAction: null, changed: false };
  }

  private startPutOn(now: number): void {
    this.startProgress = this.progress;
    this.startedAt = now;
    this.phase = 'puttingOn';
  }

  private startTakeOff(now: number): void {
    this.startProgress = this.progress;
    this.startedAt = now;
    this.phase = 'takingOff';
  }
}
