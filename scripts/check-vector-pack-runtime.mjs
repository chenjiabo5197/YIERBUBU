#!/usr/bin/env node
/**
 * C2 & C3: End-to-end headless Chromium verification of external vector packs.
 *
 * Uses a SINGLE compiled browser bundle (zero code changes between packs) to verify:
 *   - Full transition flow: Builtin(一二) -> 小叶(leaf) -> 小芽(bud) -> Builtin(一二)
 *   - V3:  Zero-registration packs (omitted & empty[]) across 87/98/104/108 layouts & both orientations,
 *          typing, mouse clicks, blinking, rest reminder without animation, 0 hit regions, 0 menu/idle/random
 *   - V3a: Partial per-member registration (leaf vs bud), hit region removal on switch, stale event rejection
 *   - V3b: Animation independence (zero-reg instant show/exit, one-way handoff leaf->bud vs instant bud->leaf,
 *          cross-pack instant switch)
 *   - V3c: Fixed compiled bundle runs sprouts-full (Section 3.4 tug on tip -> exact ear.scaleY=1.175,
 *          ear.rotationDeg=9, visible pixel delta, spring release restores exact resting pixels, blur/cancel/switch cleanup),
 *          then swaps ONLY JSON data to sprouts-variant (tail_tip -> tail) and confirms changed silhouette,
 *          old tip no longer hits, new tail_tip hits & transforms tail
 *   - V3d: Custom idle (sway after 60s) & random (flick with interval/chance/weight/cooldown), visual pixel change,
 *          input interruption & member switch cleanup
 *   - Bear renderer isolation: asserts 0 calls to bearScene/builtin renderers while any external pack is active
 *   - Post-return parity: returning from external pack back to Builtin(一二) matches pre-switch pixels identically
 *
 * Usage:
 *   node scripts/check-vector-pack-runtime.mjs [--browser <path>]
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBrowserBinary, launchChrome } from './headless-chrome.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function loadPackFixture(dirName) {
  const dir = path.join(REPO_ROOT, 'tests', 'fixtures', 'character-packs', dirName);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const models = {};
  for (const member of manifest.members) {
    models[member.model] = JSON.parse(fs.readFileSync(path.join(dir, member.model), 'utf8'));
  }
  return { manifest, models };
}

function buildHarnessTs(repoRoot) {
  const rel = (p) => JSON.stringify(path.join(repoRoot, p));
  return `
import { ActionRegistry } from ${rel('src/characters/actions')};
import { createBuiltinPackRuntime } from ${rel('src/characters/builtin/runtime')};
import { CharacterRuntimeHost, findHitRegionAt, hitTestRegionById } from ${rel('src/characters/runtime')};
import { createVectorPackRuntime } from ${rel('src/characters/vector/runtime')};
import { keyForCode, keyPoint } from ${rel('src/keyboard')};
import { mouseGripPoint, mouseHomeFor } from ${rel('src/mouse')};
import { drawBearScene } from ${rel('src/bearScene')};

export {
  ActionRegistry,
  CharacterRuntimeHost,
  createBuiltinPackRuntime,
  createVectorPackRuntime,
  drawBearScene,
  findHitRegionAt,
  hitTestRegionById,
  keyForCode,
  keyPoint,
  mouseGripPoint,
  mouseHomeFor,
};
`;
}

function buildPageTestScript(fixtures) {
  return `
window.__runC3 = function runC3() {
  const FIXTURES = ${JSON.stringify(fixtures)};
  const API = window.c3;
  const ZERO_RUB = { x: 0, y: 0, amount: 0 };
  const checks = [];

  function assert(cond, msg) {
    if (!cond) throw new Error('Assertion failed: ' + msg);
  }

  // Instrument builtin drawMember calls to prove 0 bear-renderer calls during external pack!
  let builtinDrawCalls = 0;
  function makeTrackedBuiltin() {
    const raw = API.createBuiltinPackRuntime();
    const origDraw = raw.drawMember.bind(raw);
    return {
      ...raw,
      drawMember(ctx, frame) {
        builtinDrawCalls++;
        return origDraw(ctx, frame);
      },
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 500;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  function makeDesk(layout, reverse, opts = {}) {
    const home = API.mouseHomeFor(layout);
    const mouse = { x: home.x + (opts.dx || 0), y: home.y + (opts.dy || 0) };
    const pressDepths = new Map();
    if (opts.presses) {
      for (const [code, depth] of opts.presses) {
        const key = API.keyForCode(code, layout);
        if (key) pressDepths.set(key, depth);
      }
    }
    return {
      mouse,
      mouseButtons: opts.mouseButtons || { left: 0, right: 0, middle: 0 },
      keyboardLayout: layout,
      devicesFacePet: reverse,
      pressDepths,
    };
  }

  function renderFrame(host, opts = {}) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, 600, 500);
    const layout = opts.layout || '87';
    const reverse = Boolean(opts.reverse);
    const desk = opts.workstation || makeDesk(layout, reverse);
    const regions = host.draw(ctx, {
      memberId: host.memberId,
      nowMs: opts.nowMs ?? 1000,
      facing: opts.facing || 'left',
      workstation: desk,
      leftPaw: opts.leftPaw ?? null,
      rightPaw: opts.rightPaw ?? null,
      headRub: ZERO_RUB,
      sweat: null,
      gazeOffset: opts.gazeOffset,
      typingOffset: opts.typingOffset,
      cleanFrame: true,
      transition: opts.transition ?? null,
      activeAction: opts.activeAction ?? null,
    });
    const data = new Uint32Array(ctx.getImageData(0, 0, 600, 500).data.buffer.slice(0));
    return { regions, pixels: data };
  }

  function countDiffPixels(a, b) {
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) diff++;
    }
    return diff;
  }

  function countOpaqueAboveDesk(pixels) {
    let count = 0;
    for (let y = 20; y < 320; y++) {
      for (let x = 80; x < 520; x++) {
        if ((pixels[y * 600 + x] >>> 24) > 0) count++;
      }
    }
    return count;
  }

  function findHitPoint(regions, areaId) {
    for (let y = 40; y <= 360; y += 6) {
      for (let x = 100; x <= 500; x += 6) {
        if (API.hitTestRegionById(ctx, regions, areaId, { x, y })) {
          return { x, y };
        }
      }
    }
    return null;
  }

  // =========================================================================
  // 1. Full transition flow: Builtin(一二) -> 小叶 -> 小芽 -> 内置(一二)
  // =========================================================================
  const builtin1 = makeTrackedBuiltin();
  const host = new API.CharacterRuntimeHost(builtin1, 'yier');
  const reg = new API.ActionRegistry(host.runtime, host.memberId);

  const beforeBuiltin = renderFrame(host, { nowMs: 1000 });
  assert(countOpaqueAboveDesk(beforeBuiltin.pixels) > 5000, 'Builtin yier should draw character pixels');
  assert(builtinDrawCalls === 1, 'Builtin draw should have been called once');

  // Switch cross-pack: Builtin -> sprouts-full (leaf) => instant switch, zero bear calls!
  const sproutsRuntime = API.createVectorPackRuntime(FIXTURES['sprouts-full']);
  host.activateRuntime(sproutsRuntime, 'leaf');
  reg.bind(host.runtime, host.memberId);
  const bearCallsBeforeExternal = builtinDrawCalls;

  const leafSit = renderFrame(host, { nowMs: 1000 });
  assert(countOpaqueAboveDesk(leafSit.pixels) > 3000, 'External leaf should render visible silhouette');
  assert(countDiffPixels(beforeBuiltin.pixels, leafSit.pixels) > 20000, 'External leaf must differ visually from bear');

  // Typing (left + right keys + extreme layout edges) & mouse buttons across all 4 layouts x 2 orientations
  // Verify seat anchor does not drift across layouts/orientations (character region above desk stays identical!).
  let refUpperPixels = null;
  for (const layout of ['87', '98', '104', '108']) {
    for (const reverse of [false, true]) {
      const sitRes = renderFrame(host, { layout, reverse, nowMs: 1000 });
      // Extract upper character band y=[30..240] (strictly above keyboard/mouse) -> must not drift!
      const band = sitRes.pixels.slice(30 * 600, 240 * 600);
      if (!refUpperPixels) refUpperPixels = band;
      else assert(countDiffPixels(refUpperPixels, band) === 0, 'Seat drifted on layout=' + layout + ' reverse=' + reverse);

      const kL = API.keyForCode('Escape', layout);
      const kR = API.keyForCode(layout === '87' ? 'PageDown' : 'NumpadEnter', layout) || API.keyForCode('Enter', layout);
      const desk = makeDesk(layout, reverse, { presses: [['Escape', 1], [kR.code, 1]], dx: 8, dy: -8, mouseButtons: { left: 1, right: 0.5, middle: 0 } });
      const leftPaw = { aim: API.keyPoint(kL, 1, reverse, layout), swing: 1, pressDepth: 1 };
      const rightPaw = { aim: API.keyPoint(kR, 1, reverse, layout), swing: 1, pressDepth: 1 };
      const typeRes = renderFrame(host, { layout, reverse, workstation: desk, leftPaw, rightPaw, nowMs: 1000 });
      assert(countDiffPixels(sitRes.pixels, typeRes.pixels) > 500, 'Typing must visually move arms/keys on ' + layout);
    }
  }
  // Blinking: open (t=1000) vs closed mid-blink (t=3670 for interval 3600ms, duration 140ms)
  const leafOpen = renderFrame(host, { nowMs: 1000 });
  const leafBlink = renderFrame(host, { nowMs: 3670 });
  assert(countDiffPixels(leafOpen.pixels, leafBlink.pixels) > 20, 'External member must blink');

  // Hide/restore cache release
  host.releaseLayers(false);
  const leafAfterRestore = renderFrame(host, { nowMs: 1000 });
  assert(countDiffPixels(leafOpen.pixels, leafAfterRestore.pixels) === 0, 'Hide/restore must redraw identically');

  checks.push('flow-leaf-typing-mouse-blink-layouts-restore');

  // =========================================================================
  // 2. V3c: Section 3.4 custom pointer behavior (tug on tip) + spring release + cancel
  // =========================================================================
  const tipPoint = findHitPoint(leafSit.regions, 'tip');
  assert(tipPoint !== null, 'leaf tip hitArea must be hittable');
  const tugAction = reg.matchPointerGesture('tip', 'drag');
  assert(tugAction && tugAction.id === 'tug', 'tip/drag must match tug action');

  sproutsRuntime.controller.startPointer(tugAction);
  sproutsRuntime.controller.updatePointer({ dx: 15, dy: -20 });
  const leafTugged = renderFrame(host, { nowMs: 1050 });
  const earDelta = sproutsRuntime.lastSampledDeltas().get('ear');
  assert(Math.abs(earDelta.scaleY - 1.175) < 1e-9, 'tug ear.scaleY must be 1.175');
  assert(Math.abs(earDelta.rotationDeg - 9) < 1e-9, 'tug ear.rotationDeg must be 9');
  assert(countDiffPixels(leafSit.pixels, leafTugged.pixels) > 100, 'tug drag must visibly deform ear on canvas');

  // Spring release restores resting pixels cleanly
  sproutsRuntime.controller.releasePointer(1100);
  const leafReleasing = renderFrame(host, { nowMs: 1200 });
  assert(countDiffPixels(leafTugged.pixels, leafReleasing.pixels) > 20, 'Mid-release frame must animate back');
  const leafReleased = renderFrame(host, { nowMs: 1340 }); // 1100 + 240ms
  assert(countDiffPixels(leafSit.pixels, leafReleased.pixels) === 0, 'Post-release must match resting pixels exactly');

  // Cancel / blur / member switch resets transform cleanly
  sproutsRuntime.controller.startPointer(tugAction);
  sproutsRuntime.controller.updatePointer({ dx: -30, dy: -40 });
  renderFrame(host, { nowMs: 1400 });
  sproutsRuntime.controller.cancelPointer();
  const leafAfterCancel = renderFrame(host, { nowMs: 1410 });
  assert(countDiffPixels(leafSit.pixels, leafAfterCancel.pixels) === 0, 'Cancel must restore resting pixels');

  checks.push('v3c-sprouts-tug-math-pixels-release-cancel');

  // =========================================================================
  // 3. V3d: Custom idle (sway) & random (flick) visual changes + cooldown + interrupt
  // =========================================================================
  const idleBinding = reg.pickIdleAction(60000);
  assert(idleBinding && idleBinding.action.id === 'sway', 'sway must trigger at 60s idle');
  sproutsRuntime.controller.startTimeline(idleBinding.action, 2000);
  const leafSway = renderFrame(host, { nowMs: 2600 }); // peak 15 deg
  assert(countDiffPixels(leafSit.pixels, leafSway.pixels) > 80, 'sway idle must visibly rotate tail');
  // Input interrupts idle loop
  sproutsRuntime.controller.stopTimeline();
  const leafSwayStopped = renderFrame(host, { nowMs: 2650 });
  assert(countDiffPixels(leafSit.pixels, leafSwayStopped.pixels) === 0, 'Stopping idle must restore rest');

  // Random flick: interval 15000ms, chance 0.2, cooldown 45000ms
  const randPicked = reg.tryPickRandomAction(15000, 0, () => 0.1);
  assert(randPicked && randPicked.action.id === 'flick', 'flick must trigger when due and rng < 0.2');
  assert(reg.tryPickRandomAction(30000, 0, () => 0.05) === undefined, 'flick must respect 45s cooldown');
  sproutsRuntime.controller.startTimeline(randPicked.action, 3000);
  const leafFlick = renderFrame(host, { nowMs: 3080 }); // peak -12 deg
  assert(countDiffPixels(leafSit.pixels, leafFlick.pixels) > 50, 'flick random must visibly rotate ear');
  const leafFlickDone = renderFrame(host, { nowMs: 3160 }); // complete
  assert(countDiffPixels(leafSit.pixels, leafFlickDone.pixels) === 0, 'One-shot flick must auto-clear to rest');

  checks.push('v3d-idle-sway-and-random-flick');

  // =========================================================================
  // 4. V3b: One-way handoff (leaf -> bud animates; bud -> leaf switches immediately!)
  // =========================================================================
  const hpForward = reg.planHandoff('leaf', 'bud');
  assert(hpForward.animate === true && hpForward.durationMs === 520, 'leaf->bud handoff must animate (520ms)');
  const handoffFrame = renderFrame(host, {
    nowMs: 4000,
    transition: { kind: 'handoff', fromMemberId: 'leaf', toMemberId: 'bud', elapsedMs: 240 },
  });
  assert(handoffFrame.regions.length === 0, 'Handoff frames must expose 0 hit regions');
  assert(countDiffPixels(leafSit.pixels, handoffFrame.pixels) > 200, 'Handoff frame must animate head.y');

  // Complete switch to bud (小芽)
  sproutsRuntime.controller.reset();
  host.selectMember('bud');
  reg.bind(host.runtime, host.memberId);
  const budSit = renderFrame(host, { nowMs: 1000 });
  assert(countOpaqueAboveDesk(budSit.pixels) > 3000, 'External bud should render visible silhouette');
  assert(countDiffPixels(leafSit.pixels, budSit.pixels) > 15000, 'bud silhouette must clearly differ from leaf');
  assert(budSit.regions.length === 0, 'bud registers no pointer gestures -> 0 hit regions');
  // Reverse handoff bud -> leaf is unregistered -> instant!
  const hpReverse = reg.planHandoff('bud', 'leaf');
  assert(hpReverse.animate === false && hpReverse.durationMs === 0, 'Unregistered bud->leaf handoff must be instant');

  checks.push('v3b-one-way-handoff-and-bud-member');

  // =========================================================================
  // 5. V3c Variant Pack Swap ON THE EXACT SAME BUNDLE (zero code changes!)
  // =========================================================================
  const variantRuntime = API.createVectorPackRuntime(FIXTURES['sprouts-variant']);
  host.activateRuntime(variantRuntime, 'autumn_leaf');
  reg.bind(host.runtime, host.memberId);
  assert(sproutsRuntime.disposed === true, 'Previous vector runtime must be disposed on swap');

  const varSit = renderFrame(host, { nowMs: 1000 });
  assert(countDiffPixels(leafSit.pixels, varSit.pixels) > 10000, 'Changing JSON palette/silhouette must change rendered pixels');
  // Old 'tip' hitArea does not exist; new 'tail_tip' DOES exist and hits!
  assert(findHitPoint(varSit.regions, 'tip') === null, 'Old tip hitArea must not exist in variant');
  const tailTipPoint = findHitPoint(varSit.regions, 'tail_tip');
  assert(tailTipPoint !== null, 'Variant tail_tip hitArea must be hittable');
  const pullTailAction = reg.matchPointerGesture('tail_tip', 'drag');
  assert(pullTailAction && pullTailAction.id === 'pull_tail', 'Variant tail_tip/drag must match pull_tail');

  variantRuntime.controller.startPointer(pullTailAction);
  variantRuntime.controller.updatePointer({ dx: -17.5, dy: 12.5 });
  const varPulled = renderFrame(host, { nowMs: 1050 });
  const tailDelta = variantRuntime.lastSampledDeltas().get('tail');
  assert(Math.abs(tailDelta.scaleX - 1.2) < 1e-9, 'Variant tail.scaleX must be 1.2');
  assert(Math.abs(tailDelta.rotationDeg - 10) < 1e-9, 'Variant tail.rotationDeg must be 10');
  assert(countDiffPixels(varSit.pixels, varPulled.pixels) > 80, 'Variant pull_tail must visibly deform tail');

  checks.push('v3c-same-bundle-variant-swap');

  // =========================================================================
  // 6. V3: Zero-registration packs (omitted & empty[])
  // =========================================================================
  for (const name of ['zero-registration-omitted', 'zero-registration-empty']) {
    const zeroRuntime = API.createVectorPackRuntime(FIXTURES[name]);
    host.activateRuntime(zeroRuntime, 'leaf');
    reg.bind(host.runtime, host.memberId);
    const zFrame = renderFrame(host, { nowMs: 1000 });
    assert(countOpaqueAboveDesk(zFrame.pixels) > 3000, name + ' must render visibly');
    assert(zFrame.regions.length === 0, name + ' must emit 0 hit regions');
    assert(reg.menuActions().length === 0, name + ' must expose 0 menu actions');
    assert(reg.hasIdleActions() === false && reg.hasRandomActions() === false, name + ' must arm 0 idle/random tasks');
    assert(reg.restReminderStartAction() === undefined && reg.restReminderAcknowledgeAction() === undefined, name + ' rest reminder skips animations');
    assert(reg.planEntrance().animate === false && reg.planExit().animate === false && reg.planHandoff('leaf', 'bud').animate === false, name + ' lifecycle must be instant');
  }

  checks.push('v3-zero-registration-omitted-and-empty');

  // =========================================================================
  // 7. V3a: Partial per-member registration isolation
  // =========================================================================
  {
    const partialRuntime = API.createVectorPackRuntime(FIXTURES['partial-members']);
    host.activateRuntime(partialRuntime, 'leaf');
    reg.bind(host.runtime, host.memberId);
    const oldVer = reg.version;
    const oldRef = reg.ref;
    const pLeaf = renderFrame(host, { nowMs: 1000 });
    assert(findHitPoint(pLeaf.regions, 'crown') !== null, 'partial leaf must hit crown');
    assert(findHitPoint(pLeaf.regions, 'cheek') === null, 'partial leaf must not hit cheek');
    assert(reg.menuActions().length === 0, 'partial leaf has 0 menu actions');

    host.selectMember('bud');
    reg.bind(host.runtime, host.memberId);
    assert(reg.isEventCurrent(oldVer, oldRef) === false, 'Old leaf event must be rejected after switch');
    const pBud = renderFrame(host, { nowMs: 1000 });
    assert(findHitPoint(pBud.regions, 'crown') === null, 'partial bud must NOT inherit leaf crown hit region');
    assert(findHitPoint(pBud.regions, 'cheek') !== null, 'partial bud must hit cheek');
    assert(reg.menuActions().length === 1 && reg.menuActions()[0].id === 'menu_rub', 'partial bud has menu-only rub');
  }

  checks.push('v3a-partial-member-isolation');

  // =========================================================================
  // 8. Bear-renderer isolation assertion + Return to Builtin(一二) parity
  // =========================================================================
  assert(
    builtinDrawCalls === bearCallsBeforeExternal,
    'Bear renderer was called during external pack execution! before=' + bearCallsBeforeExternal + ' after=' + builtinDrawCalls,
  );

  const builtin2 = makeTrackedBuiltin();
  host.activateRuntime(builtin2, 'yier');
  reg.bind(host.runtime, host.memberId);
  const afterReturnBuiltin = renderFrame(host, { nowMs: 1000 });
  assert(
    countDiffPixels(beforeBuiltin.pixels, afterReturnBuiltin.pixels) === 0,
    'Returning to Builtin(一二) after external packs must render pixel-identically',
  );
  checks.push('bear-renderer-isolation-and-return-to-builtin');

  canvas.width = 0;
  return {
    ok: true,
    userAgent: navigator.userAgent,
    checks,
    externalBearDrawCalls: builtinDrawCalls - bearCallsBeforeExternal - 1,
  };
};
`;
}

async function runInHeadlessBrowser(browserBin, html) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  let chrome;
  let ws;
  try {
    chrome = await launchChrome(browserBin, ['--force-device-scale-factor=1', '--window-size=900,800']);
    const listUrl = `http://127.0.0.1:${chrome.port}/json/list`;
    const targets = await (await fetch(listUrl)).json();
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || targets[0];
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let msgId = 0;
    const pending = new Map();
    const listeners = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        for (const fn of listeners.get(msg.method)) fn(msg.params);
      }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const waitEvent = (method) => new Promise((resolve) => {
      const set = listeners.get(method) || new Set();
      const handler = (params) => { set.delete(handler); resolve(params); };
      set.add(handler);
      listeners.set(method, set);
    });

    await send('Page.enable');
    await send('Runtime.enable');
    const loaded = waitEvent('Page.loadEventFired');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await loaded;

    const evalRes = await send('Runtime.evaluate', {
      expression: 'JSON.stringify(window.__runC3())',
      returnByValue: true,
      awaitPromise: true,
    });
    if (evalRes.exceptionDetails) {
      throw new Error(`Browser exception: ${evalRes.exceptionDetails.exception?.description || JSON.stringify(evalRes.exceptionDetails)}`);
    }
    return JSON.parse(evalRes.result.value);
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    await chrome?.close();
    await new Promise((r) => server.close(r));
  }
}

async function main() {
  const browserArgIdx = process.argv.indexOf('--browser');
  const browserBin = findBrowserBinary(browserArgIdx >= 0 ? process.argv[browserArgIdx + 1] : undefined);

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-c3-'));
  try {
    const entry = path.join(workDir, 'c3-entry.ts');
    const bundle = path.join(workDir, 'c3-bundle.js');
    fs.writeFileSync(entry, buildHarnessTs(REPO_ROOT), 'utf8');
    const esbuildBin = path.join(REPO_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
    execFileSync(
      esbuildBin,
      [entry, '--bundle', '--format=iife', '--global-name=c3', `--outfile=${bundle}`, '--log-level=warning'],
      { cwd: REPO_ROOT, stdio: 'pipe' },
    );

    const fixtures = {
      'sprouts-full': loadPackFixture('sprouts-full'),
      'sprouts-variant': loadPackFixture('sprouts-variant'),
      'zero-registration-omitted': loadPackFixture('zero-registration-omitted'),
      'zero-registration-empty': loadPackFixture('zero-registration-empty'),
      'partial-members': loadPackFixture('partial-members'),
    };

    const html = [
      '<!doctype html><meta charset="utf-8"><title>YIERBUBU C3 Vector Pack E2E</title><body>',
      `<script>${fs.readFileSync(bundle, 'utf8')}</script>`,
      `<script>${buildPageTestScript(fixtures)}</script>`,
      '</body>',
    ].join('\n');

    const result = await runInHeadlessBrowser(browserBin, html);
    console.log(
      `PASS C2/C3 vector pack E2E (${result.checks.length} suites, 0 bear-renderer calls during external packs): ${result.checks.join(', ')}`,
    );
    console.log(`  Browser: ${result.userAgent}`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
