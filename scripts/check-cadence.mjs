// Run with node scripts/check-cadence.mjs. Use the project's local compiler
// so the tests work on Node releases without built-in TypeScript loading.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['src/renderCadence.ts'], format: 'esm', write: false });
const { MotionCadence, idleInterval } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

for (const hz of [30, 60, 75, 90, 120, 144, 165]) {
  for (const eco of [false, true]) {
    const clock = new MotionCadence();
    let count = 0;
    for (let i = 0; i < hz * 10; i++) {
      if (clock.due(Math.round(1000 * i / hz), eco)) count++;
    }
    assert.equal(count, 10 * Math.min(hz, eco ? 30 : 60), [hz, eco].join('/'));
  }
}

const clock = new MotionCadence();
assert(clock.due(50, true));
assert(!clock.due(66, true));
clock.input(); // A new press interrupts the wait.
assert(clock.due(67, true));
assert(clock.due(1234, true)); // Late frame, no burst of catch-up frames.
assert(!clock.due(1250, true));
assert(clock.due(1267, true));
clock.reset();
assert(clock.due(1268, false));
const typing = new MotionCadence();
for (let i = 0; i < 600; ++i) {
  if (i % 7 === 0) typing.input();
  // An occasional late timestamp is followed by a shorter interval.
  assert(typing.due(Math.round(i * 1000 / 60) + (i % 7 === 0 ? 4 : 0), false));
}
assert.equal(idleInterval(33, false, false), 33);
assert.equal(idleInterval(33, false, true), 67);
assert.equal(idleInterval(33, true, false), 67);
assert.equal(idleInterval(33, true, true), 125);
console.log('PASS motion pacing, input, stalls and idle intervals');
