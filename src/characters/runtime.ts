import type {
  CharacterRef, DeviceTheme, Handoff, HitRegion, MemberFrame, MemberInfo, MemberTransitionFrame, PackRuntime, ScenePoint,
} from './types';

let nextRuntimeInstanceId = 1;

export function allocateRuntimeInstanceId(): number {
  return nextRuntimeInstanceId++;
}

export function hitTestRegion(
  ctx: CanvasRenderingContext2D,
  region: HitRegion,
  canvasPoint: ScenePoint,
): boolean {
  ctx.save();
  ctx.setTransform(region.transform);
  const hit = ctx.isPointInPath(region.path, canvasPoint.x, canvasPoint.y);
  ctx.restore();
  return hit;
}

export function hitTestRegionById(
  ctx: CanvasRenderingContext2D,
  regions: readonly HitRegion[],
  regionId: string,
  canvasPoint: ScenePoint,
): boolean {
  for (const region of regions) {
    if (region.id !== regionId) continue;
    if (hitTestRegion(ctx, region, canvasPoint)) return true;
  }
  return false;
}

export function findHitRegionAt(
  ctx: CanvasRenderingContext2D,
  regions: readonly HitRegion[],
  canvasPoint: ScenePoint,
): HitRegion | undefined {
  for (const region of regions) {
    if (hitTestRegion(ctx, region, canvasPoint)) return region;
  }
  return undefined;
}

export class CharacterRuntimeHost {
  private activeRuntime: PackRuntime;
  private activeMemberId: string;

  constructor(initialRuntime: PackRuntime, initialMemberId?: string) {
    this.activeRuntime = initialRuntime;
    this.activeMemberId = this.requireMember(initialRuntime, initialMemberId ?? initialRuntime.members[0].id).id;
  }

  get runtime(): PackRuntime {
    return this.activeRuntime;
  }

  get packId(): string {
    return this.activeRuntime.id;
  }

  get instanceId(): number {
    return this.activeRuntime.instanceId;
  }

  get memberId(): string {
    return this.activeMemberId;
  }

  get ref(): CharacterRef {
    return { packId: this.activeRuntime.id, memberId: this.activeMemberId };
  }

  /**
   * Cache key unique to both pack instance and active member.
   * Reinstalling the same packId produces a new instanceId, invalidating stale caches.
   */
  get cacheKey(): string {
    return `${this.activeRuntime.id}@${this.activeRuntime.instanceId}:${this.activeMemberId}`;
  }

  get member(): MemberInfo {
    return this.requireMember(this.activeRuntime, this.activeMemberId);
  }

  get partner(): MemberInfo {
    const [first, second] = this.activeRuntime.members;
    return first.id === this.activeMemberId ? second : first;
  }

  get deviceTheme(): DeviceTheme {
    return this.activeRuntime.deviceThemeFor(this.activeMemberId);
  }

  findMember(memberId: string): MemberInfo | undefined {
    return this.activeRuntime.members.find((m) => m.id === memberId);
  }

  findHandoff(fromMemberId: string, toMemberId: string): Handoff | undefined {
    return this.activeRuntime.handoffs?.find((h) => h.from === fromMemberId && h.to === toMemberId);
  }

  selectMember(memberId: string): boolean {
    const target = this.findMember(memberId);
    if (!target) return false;
    this.activeMemberId = target.id;
    return true;
  }

  activateRuntime(nextRuntime: PackRuntime, memberId: string): void {
    const target = this.requireMember(nextRuntime, memberId);
    const previous = this.activeRuntime;
    this.activeRuntime = nextRuntime;
    this.activeMemberId = target.id;
    if (previous !== nextRuntime) {
      previous.dispose();
    }
  }

  draw(ctx: CanvasRenderingContext2D, frame: MemberFrame): readonly HitRegion[] {
    return this.activeRuntime.drawMember(ctx, frame);
  }

  transitionHoldUntil(transition: MemberTransitionFrame): number {
    return this.activeRuntime.transitionHoldUntil?.(transition) ?? 0;
  }

  releaseLayers(keepKeyboard = false): void {
    this.activeRuntime.releaseLayers?.(keepKeyboard);
  }

  dispose(): void {
    this.activeRuntime.dispose();
  }

  private requireMember(runtime: PackRuntime, memberId: string): MemberInfo {
    const found = runtime.members.find((m) => m.id === memberId);
    if (!found) {
      throw new Error(`Member "${memberId}" does not exist in pack "${runtime.id}"`);
    }
    return found;
  }
}
