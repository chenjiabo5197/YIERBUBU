// Run with: node scripts/check-character-actions.mjs
// Verifies B3 (and V3a/V3b/V3d): action registry, zero/partial/mixed registration,
// simulated clock & fixed RNG for independent idle/random scheduling, animation
// independence (all 8 combinations + one-way handoff), stale event rejection,
// builtin member exclusivity/weights/hold deadlines, and runtime instance cache keys.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function loadTsModule(entryPoint) {
  const { outputFiles } = await build({
    entryPoints: [entryPoint],
    bundle: true,
    format: 'esm',
    write: false,
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
}

const actionsMod = await loadTsModule('src/characters/actions.ts');
const runtimeMod = await loadTsModule('src/characters/runtime.ts');
const builtinActionsMod = await loadTsModule('src/characters/builtin/actions.ts');
const builtinCatalogMod = await loadTsModule('src/characters/builtin/catalog.ts');
const deviceThemeMod = await loadTsModule('src/characters/deviceTheme.ts');

const { ActionRegistry, summarizeMemberCapabilities } = actionsMod;
const { CharacterRuntimeHost, allocateRuntimeInstanceId } = runtimeMod;
const { BUILTIN_YIER_ACTIONS, BUILTIN_BUBU_ACTIONS, BUILTIN_HANDOFFS, BUILTIN_TIMINGS } = builtinActionsMod;
const { BUILTIN_PACK_ID, BUILTIN_MEMBER_YIER, BUILTIN_MEMBER_BUBU } = builtinCatalogMod;
const { WARM_DEVICE_THEME, COOL_DEVICE_THEME } = deviceThemeMod;

// Keep all 15 frames of 640 (including blink variations) and all six of 641.
const stack = await loadTsModule('src/headStackMotion.ts');
for (const [character, step, count, repeats] of [['一二', 80, 6, 6], ['布布', 90, 15, 2]]) {
  const at = t => stack.headStackPoseAt(character, t);
  const start = stack.stackStartMs(character);
  assert.equal(at(100).peek, 0);
  assert(at(100).grip > 0);
  assert.equal(at(500).grip, 1);
  assert.equal(at(500).peek, 1);
  const contact = start - 540 - stack.headphoneFlightMs;
  assert(at(contact).peek === 1 && at(contact).jump === 0);
  assert.equal(at(contact).swatMs, 0);
  assert.equal(at(start - 540).swatMs, stack.headphoneFlightMs);
  assert.equal(stack.headStackExitPoseAt(at(contact - 10), 50).swatMs, -60);
  assert.equal(stack.headStackExitPoseAt(at(contact + 10), 50).swatMs, 60);
  assert.equal(at(start - 1).frame, null);
  assert.equal(at(start - 200).hearts.amount, 0);
  const arriving = at(start - 80);
  assert(arriving.hearts.amount > 0 && arriving.hearts.amount < 1);
  assert.equal(at(start).hearts.amount, 1);
  for (const from of [arriving, at(start + 2 * step), at(BUILTIN_TIMINGS.headStackDurationMs)]) {
    const half = stack.headStackExitPoseAt(from, 80).hearts;
    assert.equal(half.frame, from.hearts.frame);
    assert(half.amount > 0 && half.amount < from.hearts.amount);
    assert.equal(stack.headStackExitPoseAt(from, 200).hearts.amount, 0);
  }
  assert.equal(start + repeats * count * step, BUILTIN_TIMINGS.headStackDurationMs);
  for (let i = 0; i < count * repeats; i++) {
    const t = start + i * step;
    assert.equal(at(t).frame, i % count);
    assert.deepEqual(at(t).hearts, { frame: i % count, amount: 1 });
    assert.equal(at(t + step - 0.01).frame, i % count);
    assert.equal(stack.headStackNextBeatIn(character, t + 3), step - 3);
  }
  const end = at(BUILTIN_TIMINGS.headStackDurationMs);
  assert.equal(end.frame, count - 1);
  const grip = stack.headStackExitPoseAt(end, 600);
  assert.equal(grip.jump, 0);
  assert.equal(grip.grip, 1);
  assert.equal(grip.peek, 1);
  // Let go as soon as the return jump (none, half, or full) and grip release finish.
  for (const [t, duration] of [[250, 625], [500, 625], [start - 270, 890], [start + 2 * step, 1155],
    [BUILTIN_TIMINGS.headStackDurationMs, 1155]]) {
    const from = at(t);
    assert.deepEqual(stack.headStackExitPoseAt(from, 0), from);
    assert(stack.headStackExitPoseAt(from, duration - 1).grip > 0);
    assert.equal(stack.headStackExitPoseAt(from, duration), null);
  }
}

function makeMockRuntime(id, members, handoffs = undefined) {
  let disposed = 0;
  return {
    id,
    instanceId: allocateRuntimeInstanceId(),
    members,
    handoffs,
    deviceThemeFor(memberId) {
      return memberId === members[1].id ? COOL_DEVICE_THEME : WARM_DEVICE_THEME;
    },
    drawMember() {
      return [];
    },
    dispose() {
      disposed++;
    },
    get disposedCount() {
      return disposed;
    },
  };
}

function makeSeededRng(values) {
  let idx = 0;
  return () => {
    const v = values[idx % values.length];
    idx++;
    return v;
  };
}

// =============================================================================
// 1. Zero-registration pack (omitted actions & empty actions[])
// =============================================================================
{
  const zeroPack = makeMockRuntime('example.zero', [
    { id: 'leaf', name: '小叶' }, // actions omitted
    { id: 'bud', name: '小芽', actions: [] }, // explicit empty array
  ]);
  for (const memberId of ['leaf', 'bud']) {
    const reg = new ActionRegistry(zeroPack, memberId);
    assert.equal(reg.hasAnyPointerGesture(), false);
    assert.equal(reg.hasPointerArea('head'), false);
    assert.equal(reg.matchPointerGesture('head', 'drag'), undefined);
    assert.deepEqual(reg.menuActions(), []);
    assert.equal(reg.hasIdleActions(), false);
    assert.equal(reg.nextIdleDueAt(1000), Infinity);
    assert.equal(reg.pickIdleAction(999_999), undefined);
    assert.equal(reg.hasRandomActions(), false);
    assert.equal(reg.nextRandomCheckAt(1000, 1000), Infinity);
    assert.equal(reg.tryPickRandomAction(999_999, 0, () => 0), undefined);
    assert.equal(reg.restReminderStartAction(), undefined);
    assert.equal(reg.restReminderAcknowledgeAction(), undefined);
    assert.deepEqual(reg.planEntrance(), { animate: false, durationMs: 0, lockInput: false });
    assert.deepEqual(reg.planHandoff('leaf', 'bud'), { animate: false, durationMs: 0, lockInput: false });
    assert.deepEqual(reg.planExit(), { animate: false, durationMs: 0, lockInput: false });
  }
}

// =============================================================================
// 2. Partial registration & per-member isolation + stale event rejection (V3a)
// =============================================================================
{
  const partialPack = makeMockRuntime('example.partial', [
    {
      id: 'leaf',
      name: '小叶',
      actions: [
        {
          id: 'pet_head',
          label: '摸头',
          triggers: [{ type: 'pointer', area: 'head', gesture: 'drag' }],
          behavior: { bindings: [{ input: 'drag.dx', range: [-30, 30], target: 'head.rotationDeg', values: [-10, 10] }] },
        },
      ],
    },
    {
      id: 'bud',
      name: '小芽',
      actions: [
        {
          id: 'pinch',
          label: '捏脸',
          triggers: [{ type: 'pointer', area: 'cheek', gesture: 'drag' }],
          behavior: { bindings: [{ input: 'drag.dy', range: [-20, 20], target: 'cheek.scaleY', values: [0.9, 1.2] }] },
        },
        {
          id: 'rub_menu_only',
          label: '揉脸',
          triggers: [{ type: 'menu', label: '揉脸' }],
          behavior: { target: 'head.rotationDeg', keyframes: [[0, 0], [300, 8], [600, 0]] },
        },
      ],
    },
  ]);

  const reg = new ActionRegistry(partialPack, 'leaf');
  const leafVersion = reg.version;
  const leafRef = reg.ref;
  assert.equal(reg.hasAnyPointerGesture(), true);
  assert.equal(reg.matchPointerGesture('head', 'drag')?.id, 'pet_head');
  assert.equal(reg.matchPointerGesture('cheek', 'drag'), undefined);
  assert.deepEqual(reg.menuActions(), []);

  // Switch to bud: leaf gestures must vanish, old events must be rejected
  reg.bind(partialPack, 'bud');
  assert.equal(reg.isEventCurrent(leafVersion, leafRef), false);
  assert.equal(reg.isEventCurrent(reg.version, reg.ref), true);
  assert.equal(reg.matchPointerGesture('head', 'drag'), undefined);
  assert.equal(reg.matchPointerGesture('cheek', 'drag')?.id, 'pinch');
  assert.equal(reg.menuActions().length, 1);
  assert.equal(reg.menuActions()[0].id, 'rub_menu_only');
  // Menu-only rub must NOT automatically bind to pointer, idle, random, or rest reminder
  assert.equal(reg.hasIdleActions(), false);
  assert.equal(reg.hasRandomActions(), false);
  assert.equal(reg.restReminderStartAction(), undefined);
}

// =============================================================================
// 3. Animation independence: all 8 combinations + one-way handoff (V3b)
// =============================================================================
for (let mask = 0; mask < 8; mask++) {
  const hasEntrance = Boolean(mask & 1);
  const hasHandoff = Boolean(mask & 2);
  const hasExit = Boolean(mask & 4);
  const actions = [];
  if (hasEntrance) {
    actions.push({
      id: 'enter_anim',
      triggers: [{ type: 'entrance' }],
      behavior: { target: 'body.y', keyframes: [[0, 40], [450, 0]] },
    });
  }
  if (hasExit) {
    actions.push({
      id: 'exit_anim',
      triggers: [{ type: 'exit' }],
      behavior: { target: 'body.y', keyframes: [[0, 0], [500, 80]] },
    });
  }
  const handoffs = hasHandoff
    ? [{ from: 'a', to: 'b', behavior: { target: 'body.x', keyframes: [[0, 0], [600, 120]] } }]
    : [];
  const pack = makeMockRuntime(
    `example.combo${mask}`,
    [
      { id: 'a', name: 'A', actions },
      { id: 'b', name: 'B', actions },
    ],
    handoffs,
  );
  const reg = new ActionRegistry(pack, 'a');
  const ep = reg.planEntrance();
  const hp = reg.planHandoff('a', 'b');
  const hpRev = reg.planHandoff('b', 'a');
  const xp = reg.planExit();

  assert.equal(ep.animate, hasEntrance, `mask=${mask} entrance`);
  assert.equal(ep.durationMs, hasEntrance ? 450 : 0);
  assert.equal(ep.lockInput, false);

  assert.equal(hp.animate, hasHandoff, `mask=${mask} handoff a->b`);
  assert.equal(hp.durationMs, hasHandoff ? 600 : 0);

  // Reverse direction b->a was never registered; even when entrance & exit exist, must switch immediately!
  assert.equal(hpRev.animate, false, `mask=${mask} unregistered reverse handoff must be instant`);
  assert.equal(hpRev.durationMs, 0);
  assert.equal(hpRev.lockInput, false);

  assert.equal(xp.animate, hasExit, `mask=${mask} exit`);
  assert.equal(xp.durationMs, hasExit ? 500 : 0);
  assert.equal(xp.lockInput, hasExit);
}

// =============================================================================
// 4. Independent idle & random scheduling with simulated clock & fixed RNG (V3d)
// =============================================================================
{
  // 4a. Idle-only pack (no random actions)
  const idleOnlyPack = makeMockRuntime('example.idleonly', [
    {
      id: 'a',
      name: 'A',
      actions: [
        {
          id: 'sway',
          label: '晃尾巴',
          triggers: [{ type: 'idle', afterMs: 60_000, priority: 1, loop: true }],
          behavior: { target: 'tail.rotationDeg', keyframes: [[0, 0], [600, 15], [1200, 0]], loop: true },
        },
        {
          id: 'deep_nap',
          label: '深睡',
          triggers: [{ type: 'idle', afterMs: 180_000, priority: 3, loop: true }],
          behavior: { target: 'head.y', keyframes: [[0, 0], [800, 12]], loop: true },
        },
      ],
    },
    { id: 'b', name: 'B' },
  ]);
  const reg = new ActionRegistry(idleOnlyPack, 'a');
  assert.equal(reg.hasIdleActions(), true);
  assert.equal(reg.hasRandomActions(), false);
  assert.equal(reg.nextRandomCheckAt(0, 0), Infinity);
  assert.equal(reg.nextIdleDueAt(10_000), 70_000);
  assert.equal(reg.pickIdleAction(59_999), undefined);
  assert.equal(reg.pickIdleAction(60_000)?.action.id, 'sway');
  assert.equal(reg.pickIdleAction(180_000)?.action.id, 'deep_nap');
}

{
  // 4b. Random-only pack (no idle actions): interval, chance, weights, cooldown, member switch reset
  const randomOnlyPack = makeMockRuntime('example.randonly', [
    {
      id: 'a',
      name: 'A',
      actions: [
        {
          id: 'flick',
          label: '抖耳朵',
          triggers: [{ type: 'random', intervalMs: 15_000, chance: 0.5, weight: 1, cooldownMs: 45_000 }],
          behavior: { target: 'ear.rotationDeg', keyframes: [[0, 0], [80, -12], [160, 0]] },
        },
        {
          id: 'hop',
          label: '小跳',
          triggers: [{ type: 'random', intervalMs: 15_000, chance: 0.5, weight: 3, cooldownMs: 30_000 }],
          behavior: { target: 'body.y', keyframes: [[0, 0], [120, -10], [240, 0]] },
        },
      ],
    },
    { id: 'b', name: 'B' },
  ]);
  const reg = new ActionRegistry(randomOnlyPack, 'a');
  assert.equal(reg.hasIdleActions(), false);
  assert.equal(reg.nextIdleDueAt(0), Infinity);
  assert.equal(reg.hasRandomActions(), true);
  assert.equal(reg.nextRandomCheckAt(0, 0), 15_000);

  // Before interval: nothing due
  assert.equal(reg.tryPickRandomAction(14_999, 0, () => 0), undefined);

  // At t=15_000: both pass chance (< 0.5); weight draw 0.9 * (1+3)=3.6 -> picks 'hop' (weight 3)
  const firstPick = reg.tryPickRandomAction(15_000, 0, makeSeededRng([0.1, 0.2, 0.9]));
  assert.equal(firstPick?.action.id, 'hop');

  // At t=30_000: 'hop' is still on 30s cooldown (until 45_000), only 'flick' is eligible!
  const secondPick = reg.tryPickRandomAction(30_000, 0, makeSeededRng([0.1, 0.0]));
  assert.equal(secondPick?.action.id, 'flick');

  // At t=45_000: 'flick' is on 45s cooldown (until 75_000), 'hop' cooldown just expired!
  const thirdPick = reg.tryPickRandomAction(45_000, 0, makeSeededRng([0.2, 0.0]));
  assert.equal(thirdPick?.action.id, 'hop');

  // Chance miss returns undefined without applying cooldown
  const missPick = reg.tryPickRandomAction(75_000, 0, makeSeededRng([0.9, 0.9]));
  assert.equal(missPick, undefined);

  // Switching member clears cooldowns and random triggers
  reg.bind(randomOnlyPack, 'b');
  assert.equal(reg.hasRandomActions(), false);
  assert.equal(reg.tryPickRandomAction(90_000, 0, () => 0), undefined);
}

// =============================================================================
// 5. Builtin pack explicit registration, exclusivity, weights, hold deadlines & runtime lifecycle
// =============================================================================
{
  const builtin = makeMockRuntime(
    BUILTIN_PACK_ID,
    [
      { id: BUILTIN_MEMBER_YIER, name: '一二', actions: BUILTIN_YIER_ACTIONS },
      { id: BUILTIN_MEMBER_BUBU, name: '布布', actions: BUILTIN_BUBU_ACTIONS },
    ],
    BUILTIN_HANDOFFS,
  );
  const host = new CharacterRuntimeHost(builtin, 'yier');
  const reg = new ActionRegistry(builtin, 'yier');
  function checkRandomHeadStack() {
    assert.deepEqual(reg.index.menu.filter(m => m.action.interruptible === false).map(m => m.id), ['headStack']);
    assert.equal(reg.index.random.reduce((s, r) => s + r.weight, 0), 13);
    assert(reg.index.random.every(entry => entry.chance === 0.5));
    // Tea and boba occupy the first four slots. Head stack gets the next two.
    const pick = reg.pickWeightedRandomAction(() => 5 / 13);
    assert.equal(pick.action.id, 'headStack');
    assert.equal(pick.weight, 2);
    assert.equal(pick.cooldownMs, BUILTIN_TIMINGS.shortIdleCooldownMs);
  }

  // Yier exclusivity: makeup YES, nosePick NO
  assert.equal(reg.hasAction('makeup'), true);
  assert.equal(reg.hasAction('nosePick'), false);
  assert.equal(Boolean(reg.findMenuAction('makeup')), true);
  assert.equal(Boolean(reg.findMenuAction('nosePick')), false);
  assert.deepEqual(reg.menuActions().slice(-5).map(m => m.id), ['headStack', 'cheekRub', 'stretch', 'whistle', 'makeup']);
  checkRandomHeadStack();
  // Menu-only items must not be in random pool
  assert.equal(Boolean(reg.findMenuAction('noodle')), true);
  assert.equal(Boolean(reg.findMenuAction('drumstick')), true);
  assert.equal(reg.index.random.some((r) => r.action.id === 'noodle' || r.action.id === 'drumstick'), false);
  // Rest reminder & lifecycle
  assert.equal(reg.restReminderStartAction()?.id, 'cheekRub');
  assert.equal(reg.restReminderAcknowledgeAction()?.id, 'stretch');
  assert.equal(reg.planEntrance().durationMs, BUILTIN_TIMINGS.entranceMs);
  assert.equal(reg.planExit().durationMs, BUILTIN_TIMINGS.exitMs);
  assert.equal(reg.planHandoff('yier', 'bubu').durationMs, BUILTIN_TIMINGS.handoffMs);
  assert.equal(reg.planHandoff('bubu', 'yier').durationMs, BUILTIN_TIMINGS.handoffMs);

  // Switch to Bubu: nosePick YES, makeup NO
  host.selectMember('bubu');
  reg.bind(builtin, 'bubu');
  assert.equal(reg.hasAction('nosePick'), true);
  assert.equal(reg.hasAction('makeup'), false);
  checkRandomHeadStack();
  assert.equal(host.deviceTheme.id, 'cool');

  const caps = summarizeMemberCapabilities(builtin.members[1]);
  assert.deepEqual(caps.menuActions.slice(-5).map(m => m.id), ['headStack', 'cheekRub', 'stretch', 'whistle', 'nosePick']);
  assert.equal(reg.findMenuAction('headStack')?.label, '叠叠乐');
  assert(!caps.menuActions.some((m) => m.id === 'makeup'));
  assert(caps.supportedTriggers.includes('pointer'));

  // Reloading same packId creates new instanceId -> invalidates cacheKey & disposes old runtime
  const r1 = makeMockRuntime('example.same', [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  const r2 = makeMockRuntime('example.same', [{ id: 'a', name: 'A2' }, { id: 'b', name: 'B2' }]);
  const h = new CharacterRuntimeHost(r1, 'a');
  const key1 = h.cacheKey;
  h.activateRuntime(r2, 'a');
  assert.notEqual(h.cacheKey, key1, 'Reinstalling same packId must change cacheKey');
  assert.equal(r1.disposedCount, 1, 'Previous runtime must be disposed on swap');
}

console.log('PASS B3 action registry, zero/partial/mixed triggers, simulated clock/RNG, animation independence, and builtin parity');
