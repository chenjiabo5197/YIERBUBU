import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = await esbuild.build({
  stdin: {
    contents: `
      export * from './src/headphoneState.ts';
      export * from './src/accessories.ts';
      export { validateVectorPack } from './src/characters/vector/schema.ts';
    `,
    resolveDir: rootDir,
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  target: 'node20',
});
const modUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`;
const {
  HEADPHONE_PUT_ON_MS,
  HEADPHONE_TAKE_OFF_MS,
  HeadphoneController,
  actionRequiresHeadphonesOff,
  AIRPODS_MAX_COLORS,
  BUILTIN_AIRPODS_MAX_ID,
  defaultAirPodsMaxColorFor,
  resolveAirPodsMaxColor,
  builtinAccessoriesFor,
  validateVectorPack,
} = await import(modUrl);

// 1. Action classification: wear-compatible vs must-take-off
for (const keep of ['tea', 'boba', 'noodle', 'drumstick', 'whistle', 'nosePick']) {
  assert.equal(actionRequiresHeadphonesOff(keep), false, `${keep} should keep wearing headphones`);
}
for (const off of ['cheekRub', 'stretch', 'headStack', 'makeup', 'fishing', 'phone', 'sleep']) {
  assert.equal(actionRequiresHeadphonesOff(off), true, `${off} needs headphones off during the main pose`);
}

// A worn pair stays on for the peek. The visitor knocks it off before landing.
{
  const hp = new HeadphoneController();
  hp.initFromPreference(true, 0, false, 'purple');
  const action = { kind: 'idle', idleKind: 'headStack', manual: true };
  assert.equal(hp.requestTakeOffFor(action, HEADPHONE_PUT_ON_MS), false);
  assert.deepEqual(hp.frameState(), { kind: 'wearing', color: 'purple' });
  assert.equal(hp.pending, null);
  hp.resetToOff();
  assert.equal(hp.onBlockerFinished(3000, true), false);
  assert.equal(hp.onBlockerFinished(8000, false), true);
  hp.advance(8000 + HEADPHONE_PUT_ON_MS);
  assert.deepEqual(hp.frameState(), { kind: 'wearing', color: 'purple' });
}

// 2. Startup persistence: waits for entrance animation, then automatically puts on headphones
{
  const hp = new HeadphoneController();
  hp.initFromPreference(true, 0, true);
  assert.equal(hp.desired, true);
  assert.equal(hp.phase, 'off');
  assert.equal(hp.pausedForBlocker, true);
  assert.equal(hp.frameState(), null);

  assert.equal(hp.onBlockerFinished(3000, false), true);
  assert.equal(hp.phase, 'puttingOn');
  assert.deepEqual(hp.frameState(), { kind: 'transition', progress: 0, reverse: false, color: null });

  hp.advance(3000 + HEADPHONE_PUT_ON_MS / 2);
  assert.equal(hp.phase, 'puttingOn');
  assert.ok(hp.progress > 0.45 && hp.progress < 0.55);

  const done = hp.advance(3000 + HEADPHONE_PUT_ON_MS);
  assert.equal(done.changed, true);
  assert.equal(hp.phase, 'wearing');
  assert.equal(hp.isVisiblyWorn(), true);
  assert.deepEqual(hp.frameState(), { kind: 'wearing', color: null });
}

// 3. Mid-transition smooth reversal (puttingOn -> takingOff -> puttingOn)
{
  const hp = new HeadphoneController();
  hp.setDesired(true, 0, false);
  hp.advance(HEADPHONE_PUT_ON_MS * 0.5);
  const mid = hp.progress;
  assert.ok(mid > 0.45 && mid < 0.55);

  hp.setDesired(false, HEADPHONE_PUT_ON_MS * 0.5, false);
  assert.equal(hp.phase, 'takingOff');
  assert.equal(hp.progress, mid);

  // Remaining take-off duration scales by current progress
  const res = hp.advance(HEADPHONE_PUT_ON_MS * 0.5 + HEADPHONE_TAKE_OFF_MS * mid);
  assert.equal(res.changed, true);
  assert.equal(hp.phase, 'off');
  assert.equal(hp.progress, 0);
}

// 4. Blocking action (stretch / cheekRub / makeup / long idle / restReminder) -> take off -> run -> put back on
{
  const hp = new HeadphoneController();
  hp.setDesired(true, 0, false);
  hp.advance(HEADPHONE_PUT_ON_MS);
  assert.equal(hp.phase, 'wearing');

  const mustWait = hp.requestTakeOffFor({ kind: 'idle', idleKind: 'stretch', manual: false }, 2000);
  assert.equal(mustWait, true);
  assert.equal(hp.phase, 'takingOff');
  assert.equal(hp.pausedForBlocker, true);

  const done = hp.advance(2000 + HEADPHONE_TAKE_OFF_MS);
  assert.equal(hp.phase, 'off');
  assert.deepEqual(done.readyAction, { kind: 'idle', idleKind: 'stretch', manual: false });

  // While stretch is running, stillBlocked=true keeps headphones off
  assert.equal(hp.onBlockerFinished(5000, true), false);
  assert.equal(hp.phase, 'off');

  // Once stretch finishes, automatically puts headphones back on
  assert.equal(hp.onBlockerFinished(8000, false), true);
  assert.equal(hp.phase, 'puttingOn');
}

// 5. User keyboard/mouse input during auto-idle take-off cancels pending idle & smoothly puts headphones back on
{
  const hp = new HeadphoneController();
  hp.setDesired(true, 0, false);
  hp.advance(HEADPHONE_PUT_ON_MS);

  hp.requestTakeOffFor({ kind: 'idle', idleKind: 'sleep', manual: false }, 3000);
  hp.advance(3000 + HEADPHONE_TAKE_OFF_MS * 0.4);
  const progressAtCancel = hp.progress;

  assert.equal(hp.cancelAutoPending(3000 + HEADPHONE_TAKE_OFF_MS * 0.4), true);
  assert.equal(hp.pending, null);
  assert.equal(hp.phase, 'puttingOn');
  assert.equal(hp.progress, progressAtCancel);

  hp.advance(3000 + HEADPHONE_TAKE_OFF_MS * 0.4 + HEADPHONE_PUT_ON_MS);
  assert.equal(hp.phase, 'wearing');
}

// 6. Manual menu action take-off (e.g. manual makeup) is NOT cancelled by cancelAutoPending
{
  const hp = new HeadphoneController();
  hp.setDesired(true, 0, false);
  hp.advance(HEADPHONE_PUT_ON_MS);

  hp.requestTakeOffFor({ kind: 'idle', idleKind: 'makeup', manual: true }, 3000);
  assert.equal(hp.cancelAutoPending(3200), false);
  assert.equal(hp.phase, 'takingOff');
  // An input event may arrive after the deadline and before the next animation frame.
  assert.equal(hp.cancelAutoPending(3000 + HEADPHONE_TAKE_OFF_MS + 1), false);
  const done = hp.advance(3000 + HEADPHONE_TAKE_OFF_MS + 2);
  assert.deepEqual(done.readyAction, { kind: 'idle', idleKind: 'makeup', manual: true });
  assert.equal(hp.advance(5000).readyAction, null);
}

// 7. Character switch and Exit take-off handoff
{
  const hp = new HeadphoneController();
  hp.setDesired(true, 0, false);
  hp.advance(HEADPHONE_PUT_ON_MS);

  assert.equal(hp.requestTakeOffFor({ kind: 'characterSwitch' }, 4000), true);
  const swDone = hp.advance(4000 + HEADPHONE_TAKE_OFF_MS);
  assert.deepEqual(swDone.readyAction, { kind: 'characterSwitch' });
  // Partner arrives and puts headphones on automatically
  assert.equal(hp.onBlockerFinished(9000, false), true);
  hp.advance(9000 + HEADPHONE_PUT_ON_MS);
  assert.equal(hp.phase, 'wearing');

  // Exit takes off headphones and does NOT mark pausedForBlocker
  assert.equal(hp.requestTakeOffFor({ kind: 'exit' }, 12000), true);
  assert.equal(hp.pausedForBlocker, false);
  const exDone = hp.advance(12000 + HEADPHONE_TAKE_OFF_MS);
  assert.deepEqual(exDone.readyAction, { kind: 'exit' });
}

// 8. Apple 6-color AirPods Max registry + default fallback when color has never been saved
{
  assert.deepEqual(
    AIRPODS_MAX_COLORS.map((c) => c.id),
    ['silver', 'midnight', 'starlight', 'blue', 'purple', 'orange'],
  );
  assert.equal(defaultAirPodsMaxColorFor('一二'), 'silver');
  assert.equal(defaultAirPodsMaxColorFor('布布'), 'midnight');
  assert.equal(resolveAirPodsMaxColor('一二', null), 'silver');
  assert.equal(resolveAirPodsMaxColor('布布', undefined), 'midnight');
  assert.equal(resolveAirPodsMaxColor('一二', 'orange'), 'orange');
  assert.equal(resolveAirPodsMaxColor('布布', 'starlight'), 'starlight');
  assert.equal(builtinAccessoriesFor('一二')[0].id, BUILTIN_AIRPODS_MAX_ID);
  assert.equal(builtinAccessoriesFor('一二')[0].defaultVariant, 'silver');
  assert.equal(builtinAccessoriesFor('布布')[0].defaultVariant, 'midnight');

  const hp = new HeadphoneController();
  hp.initFromPreference(true, 0, false, null);
  assert.equal(hp.configuredColor, null);
  hp.setConfiguredColor('purple');
  hp.advance(HEADPHONE_PUT_ON_MS);
  assert.deepEqual(hp.frameState(), { kind: 'wearing', color: 'purple' });
}

// 9. External vector character pack can register non-headphone accessories with color variants
{
  const model = {
    viewBox: [0, 0, 240, 200],
    seat: { x: 120, y: 150 },
    scale: 2,
    palette: { fur: '#ffffff', ink: '#48241c' },
    layers: [
      { id: 'head', z: 'front', shapes: [{ commands: [['M', 60, 40], ['L', 180, 40], ['L', 180, 140], ['L', 60, 140], ['Z']], fill: 'fur', stroke: 'ink' }] },
    ],
    anchors: {
      leftShoulder: { x: 80, y: 150 },
      rightShoulder: { x: 160, y: 150 },
      leftEye: { x: 95, y: 100 },
      rightEye: { x: 145, y: 100 },
      leftPalmOrigin: { x: 75, y: 175 },
      rightPalmOrigin: { x: 165, y: 175 },
    },
    arms: { width: 20, maxReach: 120, fill: 'fur', stroke: 'ink' },
    accessories: [
      {
        id: 'strawHat',
        label: '小草帽',
        z: 'overlay',
        layerId: 'head',
        defaultVariant: 'sunny',
        variants: [
          { id: 'sunny', label: '阳光黄', swatch: '#f3d27a', palette: { hatFill: '#f3d27a' } },
          { id: 'mint', label: '薄荷绿', swatch: '#9cd8c2', palette: { hatFill: '#9cd8c2' } },
        ],
        shapes: [{ commands: [['M', 70, 38], ['L', 170, 38], ['L', 150, 14], ['L', 90, 14], ['Z']], fill: 'hatFill', stroke: 'ink' }],
      },
    ],
  };
  const manifest = {
    apiVersion: 1,
    id: 'test.accpack',
    name: '配饰包测试',
    version: '1.0.0',
    author: 'Tester',
    members: [
      { id: 'a', name: '甲', model: 'characters/a.json' },
      { id: 'b', name: '乙', model: 'characters/b.json' },
    ],
  };
  const res = validateVectorPack(manifest, { 'characters/a.json': model, 'characters/b.json': model });
  assert.equal(res.ok, true, `vector pack should validate: ${JSON.stringify(res.ok ? [] : res.issues)}`);
  assert.equal(res.value.models['characters/a.json'].accessories?.length, 1);
  assert.equal(res.value.models['characters/a.json'].accessories?.[0].variants?.length, 2);

  const incomplete = structuredClone(model);
  delete incomplete.accessories[0].variants[1].palette;
  const models = { 'characters/a.json': incomplete, 'characters/b.json': model };
  const missing = validateVectorPack(manifest, models);
  assert.equal(missing.ok, false, 'A color defined only in a sibling variant cannot be used');
  assert.ok(missing.issues.some(issue => issue.code === 'ERR_UNKNOWN_PALETTE_COLOR'
    && issue.field.endsWith('accessories[0].shapes[0].fill')));
  incomplete.palette.hatFill = '#aabbcc';
  assert.equal(validateVectorPack(manifest, models).ok, true, 'Model palette supplies missing colors');
}

console.log('PASS headphones & plugin accessory architecture (6 Apple colors, defaults, state machine, external pack accessories)');
