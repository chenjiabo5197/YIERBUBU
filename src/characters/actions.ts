import { isTimelineBehavior, timelineDurationMs } from './behavior';
import { sameCharacterRef } from './catalog';
import type {
  ActionRegistration, Behavior, CharacterRef, Handoff, MemberInfo, MenuActionSummary,
  PackRuntime, PointerGestureKind, Trigger,
} from './types';

export interface PointerActionBinding {
  readonly action: ActionRegistration;
  readonly area: string;
  readonly gesture: PointerGestureKind;
}

export interface IdleActionBinding {
  readonly action: ActionRegistration;
  readonly afterMs: number;
  readonly priority: number;
  readonly loop: boolean;
}

export interface RandomActionBinding {
  readonly action: ActionRegistration;
  readonly intervalMs: number;
  readonly chance: number;
  readonly weight: number;
  readonly cooldownMs: number;
}

export interface MenuActionBinding {
  readonly id: string;
  readonly label: string;
  readonly action: ActionRegistration;
}

export interface MemberActionIndex {
  readonly memberId: string;
  readonly actionsById: ReadonlyMap<string, ActionRegistration>;
  readonly pointer: readonly PointerActionBinding[];
  readonly pointerAreas: ReadonlySet<string>;
  readonly menu: readonly MenuActionBinding[];
  readonly idle: readonly IdleActionBinding[];
  readonly random: readonly RandomActionBinding[];
  readonly restReminderStart?: ActionRegistration;
  readonly restReminderAcknowledge?: ActionRegistration;
  readonly entrance?: ActionRegistration;
  readonly exit?: ActionRegistration;
  readonly handoffsByDirection: ReadonlyMap<string, Handoff>;
}

export interface TransitionPlan<T> {
  readonly animate: boolean;
  readonly durationMs: number;
  readonly lockInput: boolean;
  readonly registration?: T;
}

function directionKey(fromMemberId: string, toMemberId: string): string {
  return `${fromMemberId}->${toMemberId}`;
}

function behaviorDurationMs(behavior: Behavior): number {
  if (isTimelineBehavior(behavior)) return timelineDurationMs(behavior);
  return behavior.kind === 'builtin' ? behavior.durationMs ?? 0 : 0;
}

function indexMemberActions(
  member: MemberInfo,
  handoffs: readonly Handoff[] = [],
): MemberActionIndex {
  const actions = member.actions ?? [];
  const actionsById = new Map<string, ActionRegistration>();
  const pointer: PointerActionBinding[] = [];
  const pointerAreas = new Set<string>();
  const menu: MenuActionBinding[] = [];
  const idle: IdleActionBinding[] = [];
  const random: RandomActionBinding[] = [];
  let restReminderStart: ActionRegistration | undefined;
  let restReminderAcknowledge: ActionRegistration | undefined;
  let entrance: ActionRegistration | undefined;
  let exit: ActionRegistration | undefined;

  for (const action of actions) {
    actionsById.set(action.id, action);
    for (const trigger of action.triggers) {
      switch (trigger.type) {
        case 'pointer':
          pointer.push({ action, area: trigger.area, gesture: trigger.gesture });
          pointerAreas.add(trigger.area);
          break;
        case 'menu':
          menu.push({
            id: action.id,
            label: trigger.label ?? action.label ?? action.id,
            action,
          });
          break;
        case 'idle':
          idle.push({
            action,
            afterMs: Math.max(0, trigger.afterMs),
            priority: trigger.priority ?? 0,
            loop: trigger.loop ?? false,
          });
          break;
        case 'random':
          random.push({
            action,
            intervalMs: Math.max(1, trigger.intervalMs),
            chance: Math.max(0, Math.min(1, trigger.chance)),
            weight: Math.max(0, trigger.weight ?? 1),
            cooldownMs: Math.max(0, trigger.cooldownMs ?? 0),
          });
          break;
        case 'restReminder':
          if (trigger.phase === 'start' && !restReminderStart) restReminderStart = action;
          if (trigger.phase === 'acknowledge' && !restReminderAcknowledge) restReminderAcknowledge = action;
          break;
        case 'entrance':
          if (!entrance) entrance = action;
          break;
        case 'exit':
          if (!exit) exit = action;
          break;
      }
    }
  }

  // Lower threshold first; on equal thresholds higher priority wins.
  idle.sort((a, b) => (a.afterMs !== b.afterMs ? a.afterMs - b.afterMs : b.priority - a.priority));

  const handoffsByDirection = new Map<string, Handoff>();
  for (const handoff of handoffs) {
    const key = directionKey(handoff.from, handoff.to);
    if (!handoffsByDirection.has(key)) {
      handoffsByDirection.set(key, handoff);
    }
  }

  return {
    memberId: member.id,
    actionsById,
    pointer,
    pointerAreas,
    menu,
    idle,
    random,
    restReminderStart,
    restReminderAcknowledge,
    entrance,
    exit,
    handoffsByDirection,
  };
}

export function summarizeMemberCapabilities(member: MemberInfo): {
  readonly menuActions: readonly MenuActionSummary[];
  readonly supportedTriggers: readonly Trigger['type'][];
} {
  const index = indexMemberActions(member);
  const triggerSet = new Set<Trigger['type']>();
  for (const action of member.actions ?? []) {
    for (const trigger of action.triggers) {
      triggerSet.add(trigger.type);
    }
  }
  return {
    menuActions: index.menu.map(({ id, label }) => ({ id, label })),
    supportedTriggers: [...triggerSet],
  };
}

export class ActionRegistry {
  private currentRef: CharacterRef;
  private currentIndex: MemberActionIndex;
  private revision = 1;
  private readonly cooldownUntil = new Map<string, number>();
  private lastRandomAttemptAt = new Map<string, number>();

  constructor(runtime: PackRuntime, memberId: string) {
    const member = runtime.members.find((m) => m.id === memberId);
    if (!member) throw new Error(`Member "${memberId}" not found in pack "${runtime.id}"`);
    this.currentRef = { packId: runtime.id, memberId: member.id };
    this.currentIndex = indexMemberActions(member, runtime.handoffs);
  }

  get ref(): CharacterRef {
    return this.currentRef;
  }

  get version(): number {
    return this.revision;
  }

  get index(): MemberActionIndex {
    return this.currentIndex;
  }

  /**
   * Re-index for a new runtime/member, invalidating previous gestures, timers,
   * cooldowns, and late events carrying an older version or ref.
   */
  bind(runtime: PackRuntime, memberId: string): number {
    const member = runtime.members.find((m) => m.id === memberId);
    if (!member) throw new Error(`Member "${memberId}" not found in pack "${runtime.id}"`);
    this.currentRef = { packId: runtime.id, memberId: member.id };
    this.currentIndex = indexMemberActions(member, runtime.handoffs);
    this.cooldownUntil.clear();
    this.lastRandomAttemptAt.clear();
    this.revision++;
    return this.revision;
  }

  isEventCurrent(version: number, ref: CharacterRef): boolean {
    return version === this.revision && sameCharacterRef(ref, this.currentRef);
  }

  hasAction(actionId: string): boolean {
    return this.currentIndex.actionsById.has(actionId);
  }

  getAction(actionId: string): ActionRegistration | undefined {
    return this.currentIndex.actionsById.get(actionId);
  }

  // --- Pointer gestures ---
  hasAnyPointerGesture(): boolean {
    return this.currentIndex.pointer.length > 0;
  }

  hasPointerArea(area: string): boolean {
    return this.currentIndex.pointerAreas.has(area);
  }

  matchPointerGesture(area: string, gesture: PointerGestureKind): ActionRegistration | undefined {
    return this.currentIndex.pointer.find((entry) => entry.area === area && entry.gesture === gesture)?.action;
  }

  // --- Menu actions ---
  menuActions(): readonly MenuActionBinding[] {
    return this.currentIndex.menu;
  }

  findMenuAction(actionId: string): MenuActionBinding | undefined {
    return this.currentIndex.menu.find((entry) => entry.id === actionId);
  }

  // --- Idle actions (independent of random actions) ---
  hasIdleActions(): boolean {
    return this.currentIndex.idle.length > 0;
  }

  nextIdleDueAt(lastActivityAt: number, afterElapsedMs = 0): number {
    let earliest = Infinity;
    for (const entry of this.currentIndex.idle) {
      if (entry.afterMs >= afterElapsedMs) {
        const dueAt = lastActivityAt + entry.afterMs;
        if (dueAt < earliest) earliest = dueAt;
      }
    }
    return earliest;
  }

  pickIdleAction(
    idleElapsedMs: number,
    predicate?: (binding: IdleActionBinding) => boolean,
  ): IdleActionBinding | undefined {
    let best: IdleActionBinding | undefined;
    for (const entry of this.currentIndex.idle) {
      if (idleElapsedMs < entry.afterMs) continue;
      if (predicate && !predicate(entry)) continue;
      if (!best || entry.priority > best.priority || (entry.priority === best.priority && entry.afterMs > best.afterMs)) {
        best = entry;
      }
    }
    return best;
  }

  // --- Random actions (independent of idle actions) ---
  hasRandomActions(): boolean {
    return this.currentIndex.random.length > 0;
  }

  nextRandomCheckAt(nowMs: number, baselineMs: number): number {
    if (!this.currentIndex.random.length) return Infinity;
    let earliest = Infinity;
    for (const entry of this.currentIndex.random) {
      if (entry.weight <= 0 || entry.chance <= 0) continue;
      const lastAttempt = this.lastRandomAttemptAt.get(entry.action.id);
      const nextByInterval = (lastAttempt ?? baselineMs) + entry.intervalMs;
      const nextByCooldown = this.cooldownUntil.get(entry.action.id) ?? -Infinity;
      const due = Math.max(nextByInterval, nextByCooldown, nowMs);
      if (due < earliest) earliest = due;
    }
    return earliest;
  }

  /**
   * Evaluate due random triggers: filter cooldowns & predicates first, roll chance
   * on eligible due entries, then select by weight if multiple pass.
   */
  tryPickRandomAction(
    nowMs: number,
    baselineMs: number,
    rng: () => number,
    predicate?: (binding: RandomActionBinding) => boolean,
  ): RandomActionBinding | undefined {
    if (!this.currentIndex.random.length) return undefined;
    const dueCandidates: RandomActionBinding[] = [];
    for (const entry of this.currentIndex.random) {
      if (entry.weight <= 0 || entry.chance <= 0) continue;
      const cooldownEnd = this.cooldownUntil.get(entry.action.id) ?? -Infinity;
      if (nowMs < cooldownEnd) continue;
      const lastAttempt = this.lastRandomAttemptAt.get(entry.action.id);
      const nextIntervalAt = (lastAttempt ?? baselineMs) + entry.intervalMs;
      if (nowMs < nextIntervalAt) continue;
      if (predicate && !predicate(entry)) continue;
      dueCandidates.push(entry);
    }
    if (!dueCandidates.length) return undefined;

    for (const entry of dueCandidates) {
      this.lastRandomAttemptAt.set(entry.action.id, nowMs);
    }

    const passed: RandomActionBinding[] = [];
    for (const entry of dueCandidates) {
      if (rng() < entry.chance) passed.push(entry);
    }
    if (!passed.length) return undefined;

    const totalWeight = passed.reduce((sum, entry) => sum + entry.weight, 0);
    let draw = rng() * totalWeight;
    let chosen = passed[passed.length - 1];
    for (const entry of passed) {
      draw -= entry.weight;
      if (draw < 0) {
        chosen = entry;
        break;
      }
    }
    if (chosen.cooldownMs > 0) {
      this.cooldownUntil.set(chosen.action.id, nowMs + chosen.cooldownMs);
    }
    return chosen;
  }

  /**
   * Weighted draw directly across all registered random actions (e.g. when a host
   * uses a unified chance roll like the builtin short-idle timer).
   */
  pickWeightedRandomAction(
    rng: () => number,
    predicate?: (binding: RandomActionBinding) => boolean,
  ): RandomActionBinding | undefined {
    const eligible = this.currentIndex.random.filter(
      (entry) => entry.weight > 0 && (!predicate || predicate(entry)),
    );
    if (!eligible.length) return undefined;
    const totalWeight = eligible.reduce((sum, entry) => sum + entry.weight, 0);
    let draw = rng() * totalWeight;
    for (const entry of eligible) {
      draw -= entry.weight;
      if (draw < 0) return entry;
    }
    return eligible[eligible.length - 1];
  }

  recordCooldown(actionId: string, nowMs: number, cooldownMs?: number): void {
    const entry = this.currentIndex.random.find((r) => r.action.id === actionId);
    const duration = cooldownMs ?? entry?.cooldownMs ?? 0;
    if (duration > 0) {
      this.cooldownUntil.set(actionId, nowMs + duration);
    }
  }

  // --- Rest reminder hooks ---
  restReminderStartAction(): ActionRegistration | undefined {
    return this.currentIndex.restReminderStart;
  }

  restReminderAcknowledgeAction(): ActionRegistration | undefined {
    return this.currentIndex.restReminderAcknowledge;
  }

  // --- Lifecycle & directional handoff plans (zero-registration => instant, no lock) ---
  planEntrance(): TransitionPlan<ActionRegistration> {
    const action = this.currentIndex.entrance;
    if (!action) return { animate: false, durationMs: 0, lockInput: false };
    return {
      animate: true,
      durationMs: behaviorDurationMs(action.behavior),
      lockInput: false,
      registration: action,
    };
  }

  planHandoff(fromMemberId: string, toMemberId: string): TransitionPlan<Handoff> {
    const handoff = this.currentIndex.handoffsByDirection.get(directionKey(fromMemberId, toMemberId));
    if (!handoff) return { animate: false, durationMs: 0, lockInput: false };
    return {
      animate: true,
      durationMs: Math.max(
        handoff.durationMs ?? 0,
        behaviorDurationMs(handoff.behavior),
        handoff.partnerBehavior ? timelineDurationMs(handoff.partnerBehavior) : 0,
      ),
      lockInput: false,
      registration: handoff,
    };
  }

  planExit(): TransitionPlan<ActionRegistration> {
    const action = this.currentIndex.exit;
    if (!action) return { animate: false, durationMs: 0, lockInput: false };
    return {
      animate: true,
      durationMs: behaviorDurationMs(action.behavior),
      lockInput: true,
      registration: action,
    };
  }
}
