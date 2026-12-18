// Run with: node scripts/check-character-behavior.mjs
// Verifies C2 behavior interpreter math (Section 3.4 exact numbers), endpoint clamping,
// spring/easeOut/linear release, timeline keyframes & looping, gesture preemption, and cancel cleanup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/characters/behavior.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const {
  evaluatePointerBehavior,
  evaluateTimelineBehavior,
  BehaviorController,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const manifest = JSON.parse(fs.readFileSync('tests/fixtures/character-packs/sprouts-full/manifest.json', 'utf8'));
const leafActions = manifest.members[0].actions;
const tug = leafActions.find((a) => a.id === 'tug');
const sway = leafActions.find((a) => a.id === 'sway');
const flick = leafActions.find((a) => a.id === 'flick');

// 1. Section 3.4 exact math: drag.dy = -20, drag.dx = 15 => ear.scaleY = 1.175, ear.rotationDeg = 9
const mid = evaluatePointerBehavior(tug.behavior, { dx: 15, dy: -20 });
assert(Math.abs(mid.get('ear').scaleY - 1.175) < 1e-9, `Expected scaleY=1.175, got ${mid.get('ear').scaleY}`);
assert(Math.abs(mid.get('ear').rotationDeg - 9) < 1e-9, `Expected rotationDeg=9, got ${mid.get('ear').rotationDeg}`);

// Endpoint clamping outside range
const clampedMin = evaluatePointerBehavior(tug.behavior, { dx: -999, dy: -999 });
assert.equal(clampedMin.get('ear').scaleY, 1.35);
assert.equal(clampedMin.get('ear').rotationDeg, -18);

const clampedMax = evaluatePointerBehavior(tug.behavior, { dx: 999, dy: 999 });
assert.equal(clampedMax.get('ear').scaleY, 1);
assert.equal(clampedMax.get('ear').rotationDeg, 18);

// 2. Timeline keyframes: looping idle (sway) & one-shot random (flick)
const sway300 = evaluateTimelineBehavior(sway.behavior, 300);
assert.equal(sway300.done, false);
assert(Math.abs(sway300.deltas.get('tail').rotationDeg - 7.5) < 1e-9);
const sway600 = evaluateTimelineBehavior(sway.behavior, 600);
assert(Math.abs(sway600.deltas.get('tail').rotationDeg - 15) < 1e-9);
const sway1800 = evaluateTimelineBehavior(sway.behavior, 1800); // wraps modulo 1200 -> 600ms
assert.equal(sway1800.done, false);
assert(Math.abs(sway1800.deltas.get('tail').rotationDeg - 15) < 1e-9);

const flick80 = evaluateTimelineBehavior(flick.behavior, 80);
assert.equal(flick80.done, false);
assert(Math.abs(flick80.deltas.get('ear').rotationDeg - (-12)) < 1e-9);
const flick160 = evaluateTimelineBehavior(flick.behavior, 160);
assert.equal(flick160.done, true);
assert.equal(flick160.deltas.get('ear').rotationDeg, 0);

// 3. BehaviorController: pointer preempts timeline, blocks competing timeline, springs back, cleans up on cancel
const ctrl = new BehaviorController();
assert.equal(ctrl.startTimeline(sway, 1000), true);
assert.equal(ctrl.activeTimelineActionId, 'sway');
assert(Math.abs(ctrl.sample(1600).get('tail').rotationDeg - 15) < 1e-9);

// Starting pointer preempts sway
assert.equal(ctrl.startPointer(tug), true);
assert.equal(ctrl.activeTimelineActionId, null);
assert.equal(ctrl.isPointerActive, true);
// Competing random timeline cannot interrupt active pointer drag
assert.equal(ctrl.startTimeline(flick, 1700), false);

ctrl.updatePointer({ dx: 15, dy: -20 });
const dragSample = ctrl.sample(1750);
assert(Math.abs(dragSample.get('ear').scaleY - 1.175) < 1e-9);
assert(Math.abs(dragSample.get('ear').rotationDeg - 9) < 1e-9);

// Release spring settles smoothly and clears at t = start + 240ms
ctrl.releasePointer(2000);
assert.equal(ctrl.isPointerActive, false);
assert.equal(ctrl.isAnimating, true);
const midRelease = ctrl.sample(2120);
assert(midRelease.has('ear'), 'Mid-release should still animate ear');
const settled = ctrl.sample(2240);
assert.equal(settled.size, 0, 'After release duration, deltas must be empty');
assert.equal(ctrl.isAnimating, false);

// Cancel (e.g. blur / lostpointercapture / switch) clears immediately
ctrl.startPointer(tug);
ctrl.updatePointer({ dx: 30, dy: -40 });
assert(ctrl.sample(3000).get('ear').scaleY === 1.35);
ctrl.cancelPointer();
assert.equal(ctrl.sample(3001).size, 0);
assert.equal(ctrl.isAnimating, false);

// A finite menu/random timeline completes before other actions can replace it.
const wave = { ...flick, interruptible: false };
assert(ctrl.startTimeline(wave, 4000, 'menu'));
ctrl.stopTimeline();
assert(!ctrl.startPointer(tug));
assert(!ctrl.startTimeline(sway, 4100, 'idle'));
ctrl.sample(4159);
assert(ctrl.isTimelineLocked);
ctrl.sample(4160);
assert(!ctrl.isTimelineLocked);
assert(ctrl.startTimeline(wave, 4200, 'random'));
assert(ctrl.isTimelineLocked);
ctrl.reset();
assert(!ctrl.isTimelineLocked);
for (const behavior of [
  { ...flick.behavior, loop: true },
  { tracks: [{ ...flick.behavior, loop: true }] },
  { target: 'ear.rotationDeg', keyframes: [[0, 0], [10001, 1]] },
]) {
  assert(ctrl.startTimeline({ ...wave, behavior }, 5000, 'menu'));
  assert(!ctrl.isTimelineLocked);
  ctrl.stopTimeline();
}

console.log('PASS C2 behavior math, clamping, spring release, looping/one-shot keyframes, and interrupt cleanup');
