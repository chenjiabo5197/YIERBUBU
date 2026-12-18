#!/usr/bin/env node
/**
 * A1: Reproducible character rendering, hit-area, and hold-timing baseline verifier.
 *
 * Compares a reference `src/` snapshot against the current workspace `src/` inside
 * a deterministic headless Chromium instance (fixed clock, seed, viewport, DPR=1).
 * Covers V1 (basic scenes across widths/layouts/orientations) and V2 (all animations,
 * hit areas, hold deadlines, and boundary timestamps).
 *
 * Usage:
 *   node scripts/check-character-rendering.mjs [--ref <sha|dir>] [--current <dir>]
 *     [--mode full|quick] [--browser <path>] [--failure-dir <dir>] [--self-test] [--json]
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

function parseArgs(argv) {
  const opts = {
    ref: null,
    current: REPO_ROOT,
    mode: 'full',
    browser: process.env.BROWSER_BIN || null,
    failureDir: null,
    selfTest: false,
    viaRuntime: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--ref') opts.ref = argv[++i];
    else if (arg === '--current') opts.current = path.resolve(argv[++i]);
    else if (arg === '--mode') opts.mode = argv[++i];
    else if (arg === '--browser') opts.browser = argv[++i];
    else if (arg === '--failure-dir') opts.failureDir = path.resolve(argv[++i]);
    else if (arg === '--self-test') opts.selfTest = true;
    else if (arg === '--via-runtime') opts.viaRuntime = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '-h' || arg === '--help') {
      console.log(
        'Usage: node scripts/check-character-rendering.mjs [--ref <sha|dir>] [--current <dir>] [--mode full|quick] [--browser <path>] [--failure-dir <dir>] [--self-test] [--json]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!['full', 'quick'].includes(opts.mode)) {
    throw new Error(`Invalid --mode "${opts.mode}". Expected "full" or "quick".`);
  }
  return opts;
}

function gitRevParse(rev) {
  return execFileSync('git', ['rev-parse', '--verify', `${rev}^{commit}`], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
}

function prepareSourceTree(spec, workDir, label) {
  const dest = path.join(workDir, label);
  fs.mkdirSync(dest, { recursive: true });
  let meta = { source: spec || 'workspace', sha: null };

  if (!spec) {
    const srcPath = path.join(REPO_ROOT, 'src');
    fs.cpSync(srcPath, path.join(dest, 'src'), { recursive: true });
    meta = { source: REPO_ROOT, sha: gitRevParse('HEAD') };
  } else if (fs.existsSync(spec) && fs.statSync(spec).isDirectory()) {
    const srcCandidate = fs.existsSync(path.join(spec, 'src')) ? path.join(spec, 'src') : spec;
    fs.cpSync(srcCandidate, path.join(dest, 'src'), { recursive: true });
    meta = { source: path.resolve(spec), sha: null };
  } else {
    const sha = gitRevParse(spec);
    const tarBuf = execFileSync('git', ['archive', sha, 'src'], { cwd: REPO_ROOT, maxBuffer: 64 * 1024 * 1024 });
    const tarPath = path.join(workDir, `${label}.tar`);
    fs.writeFileSync(tarPath, tarBuf);
    execFileSync('tar', ['-xf', tarPath, '-C', dest]);
    fs.rmSync(tarPath, { force: true });
    meta = { source: `git:${sha}`, sha };
  }

  return { dir: dest, meta };
}

const HARNESS_ENTRY_TS = `
export {
  colors, drawBearScene, drawSceneChair, releaseInteractionLayers, scene, typingHover,
} from './src/bearScene';
export { drawEntrance, entranceMs } from './src/entrance';
export { characterSwitchMs, drawCharacterSwitch, switchHoldUntil } from './src/characterSwitch';
export { drawExit, exitHoldUntil, exitMs } from './src/exit';
export { drawCheekPinchFrame } from './src/cheekPinch';
export { drawCheekRubFrame } from './src/cheekRub';
export {
  cheekRubDurationMs, cheekRubExitDuration, cheekRubExitPoseAt, cheekRubPoseAt,
} from './src/cheekRubMotion';
export { drawStretchFrame } from './src/stretch';
export {
  stretchChairMotion, stretchDurationMs, stretchExitPoseAt, stretchPoseAt,
} from './src/stretchMotion';
export { drawMakeupFrame } from './src/makeup';
export { makeupDurationMs, makeupExitPoseAt, makeupPoseAt } from './src/makeupMotion';
export { drawFishingFrame, fishingEntryFrame, fishingFrameMs } from './src/fishing';
export { fishingChairMotion, fishingEnterMs, fishingHandoff } from './src/fishingChairMotion';
export {
  bobaDurationMs, deskIdleExitPoseAt, deskIdlePoseAt, teaDurationMs,
} from './src/idleActions';
export { noodleDurationMs } from './src/noodle';
export { drumstickDurationMs } from './src/drumstick';
export { whistleDurationMs } from './src/whistle';
export { nosePickDurationMs } from './src/nosePick';
export { drawRestReminderTitle, restReminderSceneOffset } from './src/restReminder';
export {
  isMainTypingKey, keyForCode, keyPoint, keyPosition, typingShiftFor,
} from './src/keyboard';
export {
  addMouseClickEffect, drawMouseClickEffects, emptyMouseButtonDepths, mouseGripPoint, mouseHomeFor,
} from './src/mouse';
export { smoothStep } from './src/drawUtils';
`;

function bundleSource(dir, globalName, outFile, includeRuntime = false) {
  const runtimeExports = includeRuntime
    ? `\nexport { createBuiltinPackRuntime } from './src/characters/builtin/runtime';\nexport { legacyCharacterToRef } from './src/characters/builtin/catalog';\nexport { CharacterRuntimeHost, hitTestRegionById } from './src/characters/runtime';\n`
    : '';
  const entry = path.join(dir, 'harness-entry.ts');
  fs.writeFileSync(entry, HARNESS_ENTRY_TS + runtimeExports, 'utf8');
  const esbuildBin = path.join(
    REPO_ROOT,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild',
  );
  execFileSync(
    esbuildBin,
    [
      entry,
      '--bundle',
      '--format=iife',
      `--global-name=${globalName}`,
      `--outfile=${outFile}`,
      '--log-level=warning',
    ],
    { cwd: REPO_ROOT, stdio: 'pipe' },
  );
}

function buildRunnerScript(mode, viaRuntime = false) {
  return `
window.__runBaseline = function runBaseline() {
  const MODE = ${JSON.stringify(mode)};
  const VIA_RUNTIME = ${JSON.stringify(viaRuntime)};
  const startedAt = performance.now();
  const runtimeHost = VIA_RUNTIME && window.current.createBuiltinPackRuntime
    ? new window.current.CharacterRuntimeHost(window.current.createBuiltinPackRuntime(), 'yier')
    : null;
  if (VIA_RUNTIME && !runtimeHost) {
    return { ok: false, kind: 'runtime_missing', detail: { message: '--via-runtime requested but createBuiltinPackRuntime was not exported' } };
  }
  function memberIdOf(character) {
    return window.current.legacyCharacterToRef(character).memberId;
  }
  function regionsToHitArea(regions) {
    if (!regions || !regions.length) return null;
    const head = regions.find((r) => r.id === 'head');
    const cheek = regions.find((r) => r.id === 'cheek');
    if (!head) return null;
    return { path: head.path, cheek: cheek ? cheek.path : undefined, transform: head.transform };
  }
  function drawViaRuntime(ctx, character, frameOverrides) {
    const memberId = memberIdOf(character);
    runtimeHost.selectMember(memberId);
    const regions = runtimeHost.draw(ctx, {
      memberId,
      nowMs: 1000,
      facing: 'left',
      leftPaw: null,
      rightPaw: null,
      headRub: ZERO_RUB,
      sweat: null,
      cleanFrame: false,
      ...frameOverrides,
    });
    return regionsToHitArea(regions);
  }

  // Deterministic PRNG & timers
  let seed = 0x59494552;
  Math.random = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let nextTimer = 0;
  const timers = new Map();
  window.setTimeout = (cb) => { timers.set(++nextTimer, cb); return nextTimer; };
  window.clearTimeout = (id) => { timers.delete(id); };
  function flushTimers() {
    const cbs = [...timers.values()];
    timers.clear();
    for (const cb of cbs) cb();
  }

  const ZERO_RUB = { x: 0, y: 0, amount: 0 };
  const CHARACTERS = ['一二', '布布'];
  const V1_WIDTHS = MODE === 'full' ? [337, 600, 672, 1008] : [337, 600, 672];
  const V1_LAYOUTS = MODE === 'full' ? ['87', '98', '104', '108'] : ['87', '108'];

  // Deterministic grid of scene probe points covering head + cheek + surrounding area.
  const HIT_PROBES = [];
  for (let y = 40; y <= 380; y += 20) {
    for (let x = 100; x <= 500; x += 20) {
      HIT_PROBES.push([x, y]);
    }
  }

  const stats = {
    mode: MODE,
    userAgent: navigator.userAgent,
    dpr: window.devicePixelRatio,
    frames: 0,
    v1Frames: 0,
    v2Frames: 0,
    hitChecks: 0,
    hitPointsChecked: 0,
    timingChecks: 0,
    rgbaDiffs: 0,
    hitDiffs: 0,
    timingDiffs: 0,
    categories: {},
  };

  function bumpCategory(cat) {
    stats.categories[cat] = (stats.categories[cat] || 0) + 1;
  }

  function makeCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return { canvas, ctx };
  }

  function makeDiffDataUrl(refData, curData, width, height) {
    const { canvas, ctx } = makeCanvas(width, height);
    const out = ctx.createImageData(width, height);
    const dst = out.data;
    for (let i = 0; i < refData.length; i += 4) {
      const same =
        refData[i] === curData[i] &&
        refData[i + 1] === curData[i + 1] &&
        refData[i + 2] === curData[i + 2] &&
        refData[i + 3] === curData[i + 3];
      if (same) {
        dst[i] = refData[i] >> 2;
        dst[i + 1] = refData[i + 1] >> 2;
        dst[i + 2] = refData[i + 2] >> 2;
        dst[i + 3] = Math.max(40, refData[i + 3] >> 1);
      } else {
        dst[i] = 255;
        dst[i + 1] = 0;
        dst[i + 2] = 255;
        dst[i + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    const url = canvas.toDataURL('image/png');
    canvas.width = 0;
    return url;
  }

  function probeHitArea(ctx, hitArea, width, height) {
    if (!hitArea) return null;
    const t = hitArea.transform;
    if (!t || !Number.isFinite(t.a) || !Number.isFinite(t.d) || !Number.isFinite(t.e) || !Number.isFinite(t.f)) {
      throw new Error('Non-finite HeadHitArea transform');
    }
    const sxScale = width / 600;
    const syScale = height / 500;
    ctx.save();
    ctx.setTransform(t);
    const headHits = [];
    const cheekHits = [];
    for (let i = 0; i < HIT_PROBES.length; i++) {
      const [sx, sy] = HIT_PROBES[i];
      const px = sx * sxScale;
      const py = sy * syScale;
      if (hitArea.path && ctx.isPointInPath(hitArea.path, px, py)) headHits.push(i);
      if (hitArea.cheek && ctx.isPointInPath(hitArea.cheek, px, py)) cheekHits.push(i);
    }
    ctx.restore();
    return {
      hasPath: Boolean(hitArea.path),
      hasCheek: Boolean(hitArea.cheek),
      headHits,
      cheekHits,
      transform: [t.a, t.b, t.c, t.d, t.e, t.f],
    };
  }

  function makeDesk(lib, layout, reverse, opts = {}) {
    const home = lib.mouseHomeFor(layout);
    const mouse = { x: home.x + (opts.dx || 0), y: home.y + (opts.dy || 0) };
    const pressDepths = new Map();
    if (opts.presses) {
      for (const [code, depth] of opts.presses) {
        const key = lib.keyForCode(code, layout);
        if (key && depth > 0) pressDepths.set(key, depth);
      }
    }
    const desk = {
      mouse,
      keyboardLayout: layout,
      devicesFacePet: reverse,
      pressDepths,
    };
    if (opts.mouseButtons) desk.mouseButtons = { ...opts.mouseButtons };
    return desk;
  }

  function makeFailure(kind, meta, detail, refCanvas, curCanvas, refRgba, curRgba, width, height) {
    const out = {
      ok: false,
      kind,
      meta,
      detail,
      stats: { ...stats, durationMs: Math.round(performance.now() - startedAt) },
    };
    if (refCanvas && curCanvas) {
      out.artifacts = {
        referencePng: refCanvas.toDataURL('image/png'),
        currentPng: curCanvas.toDataURL('image/png'),
        diffPng: refRgba && curRgba ? makeDiffDataUrl(refRgba, curRgba, width, height) : null,
      };
    }
    return out;
  }

  function runPair(width, section, category, meta, drawFn, options = {}) {
    const height = Math.round(width * 5 / 6);
    const refSurface = makeCanvas(width, height);
    const curSurface = makeCanvas(width, height);
    try {
      const results = [
        { lib: window.reference, surface: refSurface, isCurrent: false },
        { lib: window.current, surface: curSurface, isCurrent: true },
      ].map(({ lib, surface, isCurrent }) => {
        const { ctx } = surface;
        ctx.setTransform(width / 600, 0, 0, height / 500, 0, 0);
        ctx.clearRect(0, 0, 600, 500);
        const hitArea = drawFn(lib, ctx, isCurrent);
        const img = ctx.getImageData(0, 0, width, height);
        const hit = options.checkHit ? probeHitArea(ctx, hitArea, width, height) : null;
        return { img, hit, hitArea };
      });

      const refData = results[0].img.data;
      const curData = results[1].img.data;
      const refU32 = new Uint32Array(refData.buffer);
      const curU32 = new Uint32Array(curData.buffer);

      let firstDiffIdx = -1;
      let diffCount = 0;
      for (let i = 0; i < curU32.length; i++) {
        if (refU32[i] !== curU32[i]) {
          if (firstDiffIdx === -1) firstDiffIdx = i;
          diffCount++;
        }
      }

      stats.frames++;
      if (section === 'V1') stats.v1Frames++;
      else stats.v2Frames++;
      bumpCategory(category);

      if (firstDiffIdx !== -1) {
        stats.rgbaDiffs += diffCount;
        const x = firstDiffIdx % width;
        const y = Math.floor(firstDiffIdx / width);
        const p = firstDiffIdx * 4;
        return makeFailure(
          'pixel_mismatch',
          { section, category, width, height, ...meta },
          {
            diffPixels: diffCount,
            totalPixels: curU32.length,
            firstDiff: { x, y },
            expectedRgba: [refData[p], refData[p + 1], refData[p + 2], refData[p + 3]],
            actualRgba: [curData[p], curData[p + 1], curData[p + 2], curData[p + 3]],
          },
          refSurface.canvas,
          curSurface.canvas,
          refData,
          curData,
          width,
          height,
        );
      }

      if (options.checkHit) {
        stats.hitChecks++;
        stats.hitPointsChecked += HIT_PROBES.length;
        const refHit = results[0].hit;
        const curHit = results[1].hit;
        if (Boolean(refHit) !== Boolean(curHit)) {
          stats.hitDiffs++;
          return makeFailure(
            'hit_mismatch',
            { section, category, width, height, ...meta },
            { expectedHasHit: Boolean(refHit), actualHasHit: Boolean(curHit) },
            refSurface.canvas,
            curSurface.canvas,
          );
        }
        if (refHit && curHit) {
          if (refHit.hasCheek !== curHit.hasCheek || refHit.hasPath !== curHit.hasPath) {
            stats.hitDiffs++;
            return makeFailure(
              'hit_mismatch',
              { section, category, width, height, ...meta },
              {
                expected: { hasPath: refHit.hasPath, hasCheek: refHit.hasCheek },
                actual: { hasPath: curHit.hasPath, hasCheek: curHit.hasCheek },
              },
              refSurface.canvas,
              curSurface.canvas,
            );
          }
          const compareHitSet = (partName, expArr, actArr) => {
            const expSet = new Set(expArr);
            const actSet = new Set(actArr);
            for (const idx of expSet) {
              if (!actSet.has(idx)) {
                return { part: partName, probeIndex: idx, scenePoint: HIT_PROBES[idx], expected: true, actual: false };
              }
            }
            for (const idx of actSet) {
              if (!expSet.has(idx)) {
                return { part: partName, probeIndex: idx, scenePoint: HIT_PROBES[idx], expected: false, actual: true };
              }
            }
            return null;
          };
          const headDiff = compareHitSet('head', refHit.headHits, curHit.headHits);
          const cheekDiff = compareHitSet('cheek', refHit.cheekHits, curHit.cheekHits);
          if (headDiff || cheekDiff) {
            stats.hitDiffs++;
            return makeFailure(
              'hit_mismatch',
              { section, category, width, height, ...meta },
              {
                mismatch: headDiff || cheekDiff,
                expectedHeadCount: refHit.headHits.length,
                actualHeadCount: curHit.headHits.length,
                expectedCheekCount: refHit.cheekHits.length,
                actualCheekCount: curHit.cheekHits.length,
              },
              refSurface.canvas,
              curSurface.canvas,
            );
          }
          // Coordinate sanity: when head is hit, at least one hit probe must land on a drawn pixel.
          if (curHit.headHits.length > 0) {
            let opaqueHits = 0;
            for (const idx of curHit.headHits) {
              const [sx, sy] = HIT_PROBES[idx];
              const px = Math.min(width - 1, Math.max(0, Math.round(sx * width / 600)));
              const py = Math.min(height - 1, Math.max(0, Math.round(sy * height / 500)));
              if (curData[(py * width + px) * 4 + 3] > 0) opaqueHits++;
            }
            if (opaqueHits === 0) {
              stats.hitDiffs++;
              return makeFailure(
                'hit_coord_desync',
                { section, category, width, height, ...meta },
                { headHitCount: curHit.headHits.length, opaqueHits },
                refSurface.canvas,
                curSurface.canvas,
              );
            }
          }
        }
      }

      return null;
    } finally {
      refSurface.canvas.width = 0;
      curSurface.canvas.width = 0;
      flushTimers();
      window.reference.releaseInteractionLayers();
      window.current.releaseInteractionLayers();
    }
  }

  function checkTiming(label, meta, expectedValue, actualValue) {
    stats.timingChecks++;
    if (expectedValue !== actualValue) {
      stats.timingDiffs++;
      return {
        ok: false,
        kind: 'timing_mismatch',
        meta: { section: 'V2', category: label, ...meta },
        detail: { expected: expectedValue, actual: actualValue },
        stats: { ...stats, durationMs: Math.round(performance.now() - startedAt) },
      };
    }
    return null;
  }

  try {
    // =========================================================================
    // V1: Basic scenes across widths, characters, layouts, orientations
    // =========================================================================
    for (const width of V1_WIDTHS) {
      for (const character of CHARACTERS) {
        for (const layout of V1_LAYOUTS) {
          for (const reverse of [false, true]) {
            const baseMeta = { character, layout, reverse };
            const shift = window.current.typingShiftFor(layout, reverse);

            // 1. Resting sit + hit area
            let fail = runPair(
              width,
              'V1',
              'v1-sit',
              { ...baseMeta, pose: 'sit' },
              (lib, ctx, isCurrent) => {
                const desk = makeDesk(lib, layout, reverse);
                if (isCurrent && runtimeHost) {
                  return drawViaRuntime(ctx, character, { workstation: desk, cleanFrame: true });
                }
                return lib.drawBearScene(
                  ctx, null, null, desk, character, 'left', ZERO_RUB,
                  null, undefined, 1, null, false, undefined, undefined, true,
                );
              },
              { checkHit: true },
            );
            if (fail) return fail;

            // 2. Edge keys (left + right edge) with typing pose and gaze
            const rightEdgeCode = layout === '87' ? 'PageDown' : 'NumpadEnter';
            fail = runPair(
              width,
              'V1',
              'v1-edge-keys',
              { ...baseMeta, pose: 'edge-keys', keys: ['Escape', rightEdgeCode] },
              (lib, ctx, isCurrent) => {
                const leftKey = lib.keyForCode('Escape', layout);
                const rightKey = lib.keyForCode(rightEdgeCode, layout) || lib.keyForCode('Enter', layout);
                const desk = makeDesk(lib, layout, reverse, { presses: [['Escape', 0.85], [rightKey.code, 0.95]] });
                const leftPaw = { aim: lib.keyPoint(leftKey, 0.85, reverse, layout), swing: 0.95, pressDepth: 0.85 };
                const rightPaw = { aim: lib.keyPoint(rightKey, 0.95, reverse, layout), swing: 1, pressDepth: 0.95 };
                if (isCurrent && runtimeHost) {
                  return drawViaRuntime(ctx, character, {
                    workstation: desk, leftPaw, rightPaw, facing: 'right',
                    gazeOffset: { x: 14, y: 2 }, typingOffset: { x: shift, y: 4.5 }, cleanFrame: true,
                  });
                }
                return lib.drawBearScene(
                  ctx, leftPaw, rightPaw, desk, character, 'right', ZERO_RUB,
                  null, undefined, 1, null, false, { x: 14, y: 2 }, { x: shift, y: 4.5 }, true,
                );
              },
              { checkHit: width === 600 },
            );
            if (fail) return fail;

            // 3. Chord + sweat
            fail = runPair(
              width,
              'V1',
              'v1-chord',
              { ...baseMeta, pose: 'chord', keys: ['ShiftLeft', 'KeyA', 'KeyP', 'Enter'] },
              (lib, ctx, isCurrent) => {
                const kL = lib.keyForCode('KeyA', layout);
                const kR = lib.keyForCode('KeyP', layout);
                const desk = makeDesk(lib, layout, reverse, {
                  presses: [['ShiftLeft', 0.55], ['KeyA', 1], ['KeyP', 0.72], ['Enter', 0.35]],
                });
                const leftPaw = { aim: lib.keyPoint(kL, 1, reverse, layout), swing: 1, pressDepth: 1 };
                const rightPaw = { aim: lib.keyPoint(kR, 0.72, reverse, layout), swing: 0.88, pressDepth: 0.72 };
                if (isCurrent && runtimeHost) {
                  return drawViaRuntime(ctx, character, {
                    workstation: desk, leftPaw, rightPaw, facing: 'center',
                    sweat: { elapsedMs: 640, opacity: 0.85 },
                    gazeOffset: { x: 6, y: 2 }, typingOffset: { x: shift * 0.8, y: 3.6 }, cleanFrame: true,
                  });
                }
                return lib.drawBearScene(
                  ctx, leftPaw, rightPaw, desk, character, 'center', ZERO_RUB,
                  { elapsedMs: 640, opacity: 0.85 }, undefined, 1, null, false,
                  { x: 6, y: 2 }, { x: shift * 0.8, y: 3.6 }, true,
                );
              },
              { checkHit: false },
            );
            if (fail) return fail;

            // 4. Mouse move + left/right click + click effects + typing right paw
            fail = runPair(
              width,
              'V1',
              'v1-mouse-click',
              { ...baseMeta, pose: 'mouse-move-click' },
              (lib, ctx, isCurrent) => {
                const kR = lib.keyForCode('KeyL', layout);
                const buttons = { left: 0.9, right: 0.45, middle: 0 };
                const desk = makeDesk(lib, layout, reverse, {
                  dx: 9, dy: -10, mouseButtons: buttons, presses: [['KeyL', 0.8]],
                });
                const grip = {
                  aim: lib.mouseGripPoint(desk.mouse, reverse, buttons),
                  swing: 1,
                  pressDepth: 0.225,
                  mouseGrip: 1,
                };
                const rightPaw = { aim: lib.keyPoint(kR, 0.8, reverse, layout), swing: 0.9, pressDepth: 0.8 };
                const hit = isCurrent && runtimeHost
                  ? drawViaRuntime(ctx, character, {
                      workstation: desk, leftPaw: grip, rightPaw,
                      gazeOffset: { x: 10, y: 2 }, typingOffset: { x: 0, y: 2.2 }, cleanFrame: true,
                    })
                  : lib.drawBearScene(
                      ctx, grip, rightPaw, desk, character, 'left', ZERO_RUB,
                      null, undefined, 1, null, false, { x: 10, y: 2 }, { x: 0, y: 2.2 }, true,
                    );
                const effects = [];
                lib.addMouseClickEffect(effects, 'left', desk.mouse, reverse, 1000);
                lib.addMouseClickEffect(effects, 'right', desk.mouse, reverse, 1050);
                const pinkMouse = isCurrent && runtimeHost ? runtimeHost.deviceTheme.mouse === 'pink' : character === '一二';
                lib.drawMouseClickEffects(ctx, effects, pinkMouse, 1120, 600);
                return hit;
              },
              { checkHit: width === 600 },
            );
            if (fail) return fail;
          }
        }
      }
    }

    // =========================================================================
    // V2: All actions, hit areas, hold deadlines, and boundary timestamps
    // =========================================================================
    const v2Width = 600;
    const v2Layout = '87';
    const v2Reverse = false;

    // V2.1 Entrance (both characters)
    const entranceTimes = [0, 180, 750, 1450, 2299, 2300, 2301, 2650, 2999, 3000];
    for (const character of CHARACTERS) {
      let fail = checkTiming('entrance-duration', { character }, window.reference.entranceMs, window.current.entranceMs);
      if (fail) return fail;
      for (const t of entranceTimes) {
        fail = runPair(
          v2Width,
          'V2',
          'v2-entrance',
          { character, layout: v2Layout, reverse: v2Reverse, t },
          (lib, ctx, isCurrent) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            if (isCurrent && runtimeHost) {
              return drawViaRuntime(ctx, character, { workstation: desk, transition: { kind: 'entrance', elapsedMs: t } });
            }
            lib.drawEntrance(ctx, t, character, desk);
            return null;
          },
        );
        if (fail) return fail;
      }
    }

    // V2.2 Character switch (bidirectional) + switchHoldUntil boundaries & held frames
    const switchTimes = [
      0, 320, 639, 640, 641, 849, 850, 851, 1149, 1150, 1151,
      1539, 1540, 1541, 1654, 1655, 1656, 2200, 2979, 2980, 2981,
      3600, 4200, 4719, 4720,
    ];
    for (const [from, to] of [['一二', '布布'], ['布布', '一二']]) {
      let fail = checkTiming('switch-duration', { from, to }, window.reference.characterSwitchMs, window.current.characterSwitchMs);
      if (fail) return fail;

      for (const t of switchTimes) {
        const curHold = runtimeHost
          ? runtimeHost.transitionHoldUntil({ kind: 'handoff', fromMemberId: memberIdOf(from), toMemberId: memberIdOf(to), elapsedMs: t })
          : window.current.switchHoldUntil(t);
        fail = checkTiming(
          'switch-hold-deadline',
          { from, to, t },
          window.reference.switchHoldUntil(t),
          curHold,
        );
        if (fail) return fail;

        fail = runPair(
          v2Width,
          'V2',
          'v2-switch',
          { from, to, layout: v2Layout, reverse: v2Reverse, t },
          (lib, ctx, isCurrent) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            if (isCurrent && runtimeHost) {
              return drawViaRuntime(ctx, from, {
                workstation: desk,
                transition: { kind: 'handoff', fromMemberId: memberIdOf(from), toMemberId: memberIdOf(to), elapsedMs: t },
              });
            }
            lib.drawCharacterSwitch(ctx, t, from, to, 'left', desk);
            return null;
          },
        );
        if (fail) return fail;
      }

      // Walk every held handoff pose interval [at, next - 0.01] and assert static pose stability.
      for (let at = 1655; at < 2980; ) {
        const refNext = window.reference.switchHoldUntil(at);
        const curNext = window.current.switchHoldUntil(at);
        fail = checkTiming('switch-hold-walk', { from, to, t: at }, refNext, curNext);
        if (fail) return fail;
        if (!(curNext > at && curNext <= 2980)) {
          return checkTiming('switch-hold-range', { from, to, t: at }, 'valid hold deadline in (at, 2980]', curNext);
        }
        fail = runPair(
          v2Width,
          'V2',
          'v2-switch-hold',
          { from, to, layout: v2Layout, reverse: v2Reverse, at, next: curNext },
          (lib, ctx, isCurrent) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            lib.drawCharacterSwitch(ctx, isCurrent ? at : curNext - 0.01, from, to, 'left', desk);
            return null;
          },
        );
        if (fail) return fail;
        at = curNext + 0.01;
      }
    }

    // V2.3 Exit (both characters) + all poses #3..#23 + exitHoldUntil boundaries & held frames
    const exitFrameMs = (2700 - 160) / 21;
    const exitTimes = [
      0, 80, 159, 160, 161,
      ...Array.from({ length: 21 }, (_, i) => Math.round((160 + (i + 0.5) * exitFrameMs) * 100) / 100),
      Math.round((160 + 3 * exitFrameMs - 1) * 100) / 100,
      Math.round((160 + 3 * exitFrameMs + 1) * 100) / 100,
      Math.round((160 + 6 * exitFrameMs - 1) * 100) / 100,
      Math.round((160 + 6 * exitFrameMs + 1) * 100) / 100,
      2699, 2700,
    ];
    for (const character of CHARACTERS) {
      let fail = checkTiming('exit-duration', { character }, window.reference.exitMs, window.current.exitMs);
      if (fail) return fail;

      for (const t of exitTimes) {
        const curExitHold = runtimeHost
          ? runtimeHost.transitionHoldUntil({ kind: 'exit', elapsedMs: t })
          : window.current.exitHoldUntil(t);
        fail = checkTiming(
          'exit-hold-deadline',
          { character, t },
          window.reference.exitHoldUntil(t),
          curExitHold,
        );
        if (fail) return fail;

        fail = runPair(
          v2Width,
          'V2',
          'v2-exit',
          { character, layout: v2Layout, reverse: v2Reverse, t },
          (lib, ctx, isCurrent) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            if (isCurrent && runtimeHost) {
              return drawViaRuntime(ctx, character, { workstation: desk, transition: { kind: 'exit', elapsedMs: t } });
            }
            lib.drawExit(ctx, t, character, desk);
            return null;
          },
        );
        if (fail) return fail;
      }

      const exitHoldEnd = 160 + 3 * exitFrameMs;
      for (let at = 160; at < exitHoldEnd; ) {
        const refNext = window.reference.exitHoldUntil(at);
        const curNext = window.current.exitHoldUntil(at);
        fail = checkTiming('exit-hold-walk', { character, t: at }, refNext, curNext);
        if (fail) return fail;
        if (!(curNext > at && curNext <= exitHoldEnd + 0.01)) {
          return checkTiming('exit-hold-range', { character, t: at }, 'valid hold deadline in (at, ' + exitHoldEnd + ']', curNext);
        }
        fail = runPair(
          v2Width,
          'V2',
          'v2-exit-hold',
          { character, layout: v2Layout, reverse: v2Reverse, at, next: curNext },
          (lib, ctx, isCurrent) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            lib.drawExit(ctx, isCurrent ? at : curNext - 0.01, character, desk);
            return null;
          },
        );
        if (fail) return fail;
        at = curNext + 0.01;
      }
    }

    // V2.4 Head rub (entry, extremes, diagonal, return) + hit area
    const headRubCases = [
      { label: 'enter', x: 24, y: -18, amount: 0.35 },
      { label: 'right', x: 78, y: 0, amount: 1 },
      { label: 'left', x: -78, y: 0, amount: 1 },
      { label: 'up', x: 0, y: -78, amount: 1 },
      { label: 'down', x: 0, y: 78, amount: 1 },
      { label: 'diag', x: 55, y: -55, amount: 1 },
      { label: 'return', x: -16, y: 12, amount: 0.2 },
    ];
    for (const character of CHARACTERS) {
      for (const rub of headRubCases) {
        const fail = runPair(
          v2Width,
          'V2',
          'v2-head-rub',
          { character, layout: v2Layout, reverse: v2Reverse, rub: rub.label },
          (lib, ctx, isCurrent) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            if (isCurrent && runtimeHost) {
              return drawViaRuntime(ctx, character, { workstation: desk, headRub: rub, cleanFrame: true });
            }
            return lib.drawBearScene(
              ctx, null, null, desk, character, 'left', rub,
              null, undefined, 1, null, false, undefined, undefined, true,
            );
          },
          { checkHit: true },
        );
        if (fail) return fail;
      }
    }

    // V2.5 Eight-direction cheek pinch + enter / return / near-rest + hit area
    const pinchCases = [
      { label: 'enter', x: 30, y: 10, amount: 0.4, returning: false },
      ...Array.from({ length: 8 }, (_, i) => {
        const angle = (i * Math.PI) / 4;
        return {
          label: 'dir-' + (i * 45) + 'deg',
          x: Math.round(Math.cos(angle) * 72 * 100) / 100,
          y: Math.round(Math.sin(angle) * 72 * 100) / 100,
          amount: 1,
          returning: false,
        };
      }),
      { label: 'returning', x: 24, y: 24, amount: 0.65, returning: true },
      { label: 'near-rest', x: 4, y: 2, amount: 0.1, returning: true },
    ];
    for (const character of CHARACTERS) {
      for (const pinch of pinchCases) {
        const fail = runPair(
          v2Width,
          'V2',
          'v2-cheek-pinch',
          { character, layout: v2Layout, reverse: v2Reverse, pinch: pinch.label },
          (lib, ctx, isCurrent) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            if (isCurrent && runtimeHost) {
              return drawViaRuntime(ctx, character, { workstation: desk, cheekPinch: pinch });
            }
            return lib.drawCheekPinchFrame(ctx, desk, character, pinch);
          },
          { checkHit: true },
        );
        if (fail) return fail;
      }
    }

    // V2.6 Cheek rub (normal + rest reminder offset/title + early exit) + hit area
    for (const character of CHARACTERS) {
      for (const t of [200, 740, 1200, 2200]) {
        const fail = runPair(
          v2Width,
          'V2',
          'v2-cheek-rub',
          { character, layout: v2Layout, reverse: v2Reverse, t },
          (lib, ctx) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            const pose = lib.cheekRubPoseAt(t);
            return lib.drawCheekRubFrame(ctx, desk, character, pose);
          },
          { checkHit: true },
        );
        if (fail) return fail;
      }
      // Rest reminder offset + title
      let fail = runPair(
        v2Width,
        'V2',
        'v2-cheek-rub-reminder',
        { character, layout: v2Layout, reverse: v2Reverse, t: 1500 },
        (lib, ctx, isCurrent) => {
          const desk = makeDesk(lib, v2Layout, v2Reverse);
          const pose = lib.cheekRubPoseAt(1500);
          let hit;
          if (isCurrent && runtimeHost) {
            hit = drawViaRuntime(ctx, character, {
              workstation: desk, deskIdle: { kind: 'cheekRub', pose }, sceneOffsetY: lib.restReminderSceneOffset,
            });
          } else {
            ctx.save();
            ctx.translate(0, lib.restReminderSceneOffset);
            hit = lib.drawCheekRubFrame(ctx, desk, character, pose);
            ctx.restore();
          }
          lib.drawRestReminderTitle(ctx, 1500, false);
          return hit;
        },
        { checkHit: true },
      );
      if (fail) return fail;

      // Early exit
      for (const exitT of [120, 380]) {
        fail = runPair(
          v2Width,
          'V2',
          'v2-cheek-rub-exit',
          { character, layout: v2Layout, reverse: v2Reverse, exitT },
          (lib, ctx) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            const from = lib.cheekRubPoseAt(1400);
            const pose = lib.cheekRubExitPoseAt(exitT, from);
            if (!pose) return null;
            return lib.drawCheekRubFrame(ctx, desk, character, pose);
          },
          { checkHit: true },
        );
        if (fail) return fail;
      }
    }

    // V2.7 Stretch (retreat chair, artwork phases, early exit) + hit area
    for (const character of CHARACTERS) {
      for (const t of [150, 750, 1600, 2600, 3800, 4500]) {
        const fail = runPair(
          v2Width,
          'V2',
          'v2-stretch',
          { character, layout: v2Layout, reverse: v2Reverse, t },
          (lib, ctx, isCurrent) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            const pose = lib.stretchPoseAt(character, t);
            if (isCurrent && runtimeHost) {
              return drawViaRuntime(ctx, character, { workstation: desk, deskIdle: { kind: 'stretch', pose } });
            }
            const { artwork, chairMs } = pose;
            const chair = lib.stretchChairMotion(chairMs);
            return artwork
              ? lib.drawStretchFrame(ctx, desk, character, artwork, chair)
              : lib.drawBearScene(ctx, null, null, desk, character, 'left', ZERO_RUB, null, chair);
          },
          { checkHit: true },
        );
        if (fail) return fail;
      }
      for (const exitT of [120, 420]) {
        const fail = runPair(
          v2Width,
          'V2',
          'v2-stretch-exit',
          { character, layout: v2Layout, reverse: v2Reverse, exitT },
          (lib, ctx) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            const from = lib.stretchPoseAt(character, 1900);
            const exitPose = lib.stretchExitPoseAt(from, exitT);
            if (!exitPose) return null;
            const chair = lib.stretchChairMotion(exitPose.chairMs);
            return exitPose.artwork
              ? lib.drawStretchFrame(ctx, desk, character, exitPose.artwork, chair)
              : lib.drawBearScene(ctx, null, null, desk, character, 'left', ZERO_RUB, null, chair);
          },
          { checkHit: true },
        );
        if (fail) return fail;
      }
    }

    // V2.8 Fishing (chair swivel, fishing cycle frames, exit blend) + hit area
    for (const character of CHARACTERS) {
      for (const amount of [0.3, 0.78]) {
        const fail = runPair(
          v2Width,
          'V2',
          'v2-fishing-swivel',
          { character, layout: v2Layout, reverse: v2Reverse, amount },
          (lib, ctx) => {
            const desk = makeDesk(lib, v2Layout, v2Reverse);
            return lib.drawBearScene(
              ctx, null, null, desk, character, 'left', ZERO_RUB,
              null, lib.fishingChairMotion(amount), 1, null, false,
            );
          },
          { checkHit: true },
        );
        if (fail) return fail;
      }
      for (const [label, elapsedMs, titleOpacity] of [
        ['entry', 8 * 90 + 62, 0.2],
        ['scoop', 8 * 90 + 62 + 5 * 90, 1],
        ['loop', 8 * 90 + 62 + 12 * 90, 1],
      ]) {
        const fail = runPair(
          v2Width,
          'V2',
          'v2-fishing-frame',
          { character, label, elapsedMs },
          (lib, ctx) => {
            lib.drawSceneChair(ctx, character, { swivel: 1 });
            return lib.drawFishingFrame(ctx, character, elapsedMs, titleOpacity);
          },
          { checkHit: true },
        );
        if (fail) return fail;
      }
      // Fishing exit blend
      const fail = runPair(
        v2Width,
        'V2',
        'v2-fishing-exit',
        { character },
        (lib, ctx) => {
          const entryTime = lib.fishingEntryFrame * lib.fishingFrameMs;
          lib.drawSceneChair(ctx, character, { swivel: 1 });
          lib.drawFishingFrame(ctx, character, entryTime + 360, 0.5);
          ctx.save();
          ctx.globalAlpha = 0.55;
          const hit = lib.drawFishingFrame(ctx, character, entryTime, 0);
          ctx.restore();
          return hit;
        },
        { checkHit: true },
      );
      if (fail) return fail;
    }

    // V2.9 Desk idle actions: phone, sleep, tea, boba, noodle, drumstick, whistle, makeup (一二), nosePick (布布)
    const deskIdleSchedule = [
      { kind: 'phone', chars: CHARACTERS, times: [450, 1650, 3200, 5600], exitFrom: 2500, exitTimes: [200, 500] },
      { kind: 'sleep', chars: CHARACTERS, times: [600, 2300, 4200, 6100], exitFrom: 3500, exitTimes: [250, 700] },
      { kind: 'tea', chars: CHARACTERS, times: [400, 1250, 2800, 5100], exitFrom: 2800, exitTimes: [250, 600] },
      { kind: 'boba', chars: CHARACTERS, times: [380, 1150, 1900, 3900], exitFrom: 1900, exitTimes: [250, 600] },
      { kind: 'noodle', chars: CHARACTERS, times: [400, 1500, 3100, 5200], exitFrom: 3100, exitTimes: [250, 600] },
      { kind: 'drumstick', chars: CHARACTERS, times: [400, 1400, 2900, 4800], exitFrom: 2900, exitTimes: [250, 600] },
      { kind: 'whistle', chars: CHARACTERS, times: [350, 1200, 2400, 4200], exitFrom: 2400, exitTimes: [200, 500] },
      { kind: 'makeup', chars: ['一二'], times: [100, 800, 1600, 2500, 3100], exitFrom: 1600, exitTimes: [150, 450] },
      { kind: 'nosePick', chars: ['布布'], times: [200, 900, 1800, 2600, 3200], exitFrom: 1800, exitTimes: [150, 400] },
    ];

    for (const item of deskIdleSchedule) {
      for (const character of item.chars) {
        for (const t of item.times) {
          const fail = runPair(
            v2Width,
            'V2',
            'v2-' + item.kind,
            { character, kind: item.kind, t, phase: 'active' },
            (lib, ctx, isCurrent) => {
              const desk = makeDesk(lib, v2Layout, v2Reverse);
              const pose = lib.deskIdlePoseAt(item.kind, t, character);
              if (!pose) return null;
              if (isCurrent && runtimeHost) {
                return drawViaRuntime(ctx, character, { workstation: desk, deskIdle: pose, cleanFrame: true });
              }
              if (pose.kind === 'makeup') return lib.drawMakeupFrame(ctx, desk, pose.pose);
              return lib.drawBearScene(
                ctx, null, null, desk, character, 'left', ZERO_RUB,
                null, undefined, 1, pose, false, undefined, undefined, true,
              );
            },
            { checkHit: true },
          );
          if (fail) return fail;
        }
        for (const exitT of item.exitTimes) {
          const fail = runPair(
            v2Width,
            'V2',
            'v2-' + item.kind + '-exit',
            { character, kind: item.kind, exitFrom: item.exitFrom, exitT, phase: 'exit' },
            (lib, ctx) => {
              const desk = makeDesk(lib, v2Layout, v2Reverse);
              const from = lib.deskIdlePoseAt(item.kind, item.exitFrom, character);
              const pose = from ? lib.deskIdleExitPoseAt(from, exitT) : null;
              if (!pose) return null;
              if (pose.kind === 'makeup') return lib.drawMakeupFrame(ctx, desk, pose.pose);
              return lib.drawBearScene(
                ctx, null, null, desk, character, 'left', ZERO_RUB,
                null, undefined, 1, pose, false, undefined, undefined, true,
              );
            },
            { checkHit: true },
          );
          if (fail) return fail;
        }
      }
    }

    // V2.10 Fractional scale spot check (672px) on key actions + hit area
    for (const character of CHARACTERS) {
      let fail = runPair(
        672,
        'V2',
        'v2-scaled-pinch',
        { character, width: 672 },
        (lib, ctx) => {
          const desk = makeDesk(lib, '104', true);
          return lib.drawCheekPinchFrame(ctx, desk, character, { x: 48, y: -32, amount: 1, returning: false });
        },
        { checkHit: true },
      );
      if (fail) return fail;

      fail = runPair(
        672,
        'V2',
        'v2-scaled-switch',
        { character, width: 672 },
        (lib, ctx) => {
          const to = character === '一二' ? '布布' : '一二';
          const desk = makeDesk(lib, '104', true);
          lib.drawCharacterSwitch(ctx, 2100, character, to, 'left', desk);
          return null;
        },
      );
      if (fail) return fail;
    }

    return {
      ok: true,
      stats: { ...stats, durationMs: Math.round(performance.now() - startedAt) },
    };
  } catch (err) {
    return {
      ok: false,
      kind: 'runtime_error',
      detail: { message: String(err), stack: err && err.stack ? String(err.stack) : '' },
      stats: { ...stats, durationMs: Math.round(performance.now() - startedAt) },
    };
  }
};
`;
}

async function runInHeadlessBrowser(browserBin, htmlContent) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(htmlContent);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;

  let chrome;
  let ws;
  try {
    chrome = await launchChrome(browserBin, ['--force-device-scale-factor=1', '--window-size=1280,900']);
    const listUrl = `http://127.0.0.1:${chrome.port}/json/list`;
    const targets = await (await fetch(listUrl)).json();
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not find a debuggable page target in headless Chromium.');
    }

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

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++msgId;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    const waitEvent = (method, timeoutMs = 30_000) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for CDP event ${method}`)), timeoutMs);
        const set = listeners.get(method) || new Set();
        const handler = (params) => {
          clearTimeout(timer);
          set.delete(handler);
          resolve(params);
        };
        set.add(handler);
        listeners.set(method, set);
      });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const loaded = waitEvent('Page.loadEventFired');
    await send('Page.navigate', { url });
    await loaded;

    const evalRes = await send('Runtime.evaluate', {
      expression: 'JSON.stringify(window.__runBaseline())',
      returnByValue: true,
      awaitPromise: true,
    });
    if (evalRes.exceptionDetails) {
      throw new Error(`Browser exception: ${JSON.stringify(evalRes.exceptionDetails)}`);
    }
    return JSON.parse(evalRes.result.value);
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    await chrome?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

function saveDataUrlPng(dataUrl, filePath) {
  if (!dataUrl) return null;
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
  return filePath;
}

async function runComparison({ refSpec, currentSpec, mode, viaRuntime = false, browserBin, failureDir }) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-char-render-'));
  try {
    const refTree = prepareSourceTree(refSpec, workDir, 'reference');
    const curTree = prepareSourceTree(currentSpec, workDir, 'current');
    const refBundle = path.join(workDir, 'reference.js');
    const curBundle = path.join(workDir, 'current.js');
    bundleSource(refTree.dir, 'reference', refBundle, false);
    bundleSource(curTree.dir, 'current', curBundle, viaRuntime);

    const html = [
      '<!doctype html><meta charset="utf-8"><title>YIERBUBU Baseline</title><body>',
      `<script>${fs.readFileSync(refBundle, 'utf8')}</script>`,
      `<script>${fs.readFileSync(curBundle, 'utf8')}</script>`,
      `<script>${buildRunnerScript(mode, viaRuntime)}</script>`,
      '</body>',
    ].join('\n');

    const result = await runInHeadlessBrowser(browserBin, html);
    result.reference = refTree.meta;
    result.current = curTree.meta;
    result.platform = `${process.platform}-${process.arch}`;

    if (!result.ok) {
      const outDir = failureDir || fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-render-fail-'));
      fs.mkdirSync(outDir, { recursive: true });
      const saved = {};
      if (result.artifacts) {
        if (result.artifacts.referencePng) {
          saved.referencePng = saveDataUrlPng(result.artifacts.referencePng, path.join(outDir, 'reference.png'));
        }
        if (result.artifacts.currentPng) {
          saved.currentPng = saveDataUrlPng(result.artifacts.currentPng, path.join(outDir, 'current.png'));
        }
        if (result.artifacts.diffPng) {
          saved.diffPng = saveDataUrlPng(result.artifacts.diffPng, path.join(outDir, 'diff.png'));
        }
        delete result.artifacts;
      }
      result.failureDir = outDir;
      result.savedArtifacts = saved;
      fs.writeFileSync(path.join(outDir, 'failure.json'), JSON.stringify(result, null, 2), 'utf8');
    }
    return result;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function replaceOnce(filePath, search, replacement) {
  const original = fs.readFileSync(filePath, 'utf8');
  if (!original.includes(search)) {
    throw new Error(`Self-test perturbation target not found in ${filePath}: ${search}`);
  }
  fs.writeFileSync(filePath, original.replace(search, replacement), 'utf8');
  return () => fs.writeFileSync(filePath, original, 'utf8');
}

async function runSelfTest(opts, browserBin) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-a1-selftest-'));
  const copyDir = path.join(workDir, 'workspace-copy');
  fs.mkdirSync(copyDir, { recursive: true });
  fs.cpSync(path.join(opts.current, 'src'), path.join(copyDir, 'src'), { recursive: true });

  const report = { ok: true, checks: [] };
  try {
    // 1. Clean baseline self-comparison (full or requested mode)
    const baseline = await runComparison({
      refSpec: opts.ref || 'HEAD',
      currentSpec: copyDir,
      mode: opts.mode,
      browserBin,
      failureDir: opts.failureDir,
    });
    report.checks.push({ name: 'baseline_self_compare', expected: 'PASS', ok: baseline.ok, stats: baseline.stats });
    if (!baseline.ok) throw new Error(`Baseline self-comparison failed unexpectedly: ${JSON.stringify(baseline)}`);

    // 2. Color perturbation -> must detect pixel_mismatch and emit PNG artifacts
    const restoreColor = replaceOnce(
      path.join(copyDir, 'src', 'bearScene.ts'),
      "fur: '#fffefd'",
      "fur: '#fffdfc'",
    );
    let colorRes;
    try {
      colorRes = await runComparison({
        refSpec: opts.ref || 'HEAD',
        currentSpec: copyDir,
        mode: 'quick',
        browserBin,
        failureDir: path.join(workDir, 'fail-color'),
      });
    } finally {
      restoreColor();
    }
    const colorDetected = !colorRes.ok && colorRes.kind === 'pixel_mismatch'
      && Boolean(colorRes.savedArtifacts?.diffPng)
      && fs.existsSync(colorRes.savedArtifacts.diffPng);
    report.checks.push({
      name: 'color_perturbation',
      expected: 'FAIL(pixel_mismatch)',
      ok: colorDetected,
      detectedKind: colorRes.kind,
      meta: colorRes.meta,
      detail: colorRes.detail,
    });
    if (!colorDetected) throw new Error(`Color perturbation was not detected properly: ${JSON.stringify(colorRes)}`);

    // 3. Hit-area perturbation -> must detect hit_mismatch even with identical pixels
    const restoreHit = replaceOnce(
      path.join(copyDir, 'src', 'bearScene.ts'),
      '  return head.hitArea;',
      '  return { ...head.hitArea, transform: head.hitArea.transform.translate(30, 0) };',
    );
    let hitRes;
    try {
      hitRes = await runComparison({
        refSpec: opts.ref || 'HEAD',
        currentSpec: copyDir,
        mode: 'quick',
        browserBin,
        failureDir: path.join(workDir, 'fail-hit'),
      });
    } finally {
      restoreHit();
    }
    const hitDetected = !hitRes.ok && hitRes.kind === 'hit_mismatch';
    report.checks.push({
      name: 'hit_area_perturbation',
      expected: 'FAIL(hit_mismatch)',
      ok: hitDetected,
      detectedKind: hitRes.kind,
      meta: hitRes.meta,
      detail: hitRes.detail,
    });
    if (!hitDetected) throw new Error(`Hit-area perturbation was not detected properly: ${JSON.stringify(hitRes)}`);

    // 4. Hold-timing perturbation -> must detect timing_mismatch
    const restoreTiming = replaceOnce(
      path.join(copyDir, 'src', 'characterSwitch.ts'),
      'return frame === lastPairFrame ? pairEnd : pairStart + (frame + 1) * poseMs;',
      'return (frame === lastPairFrame ? pairEnd : pairStart + (frame + 1) * poseMs) + 1;',
    );
    let timingRes;
    try {
      timingRes = await runComparison({
        refSpec: opts.ref || 'HEAD',
        currentSpec: copyDir,
        mode: 'quick',
        browserBin,
        failureDir: path.join(workDir, 'fail-timing'),
      });
    } finally {
      restoreTiming();
    }
    const timingDetected = !timingRes.ok && timingRes.kind === 'timing_mismatch';
    report.checks.push({
      name: 'timing_perturbation',
      expected: 'FAIL(timing_mismatch)',
      ok: timingDetected,
      detectedKind: timingRes.kind,
      meta: timingRes.meta,
      detail: timingRes.detail,
    });
    if (!timingDetected) throw new Error(`Timing perturbation was not detected properly: ${JSON.stringify(timingRes)}`);

    // 5. Post-revert check -> must return to PASS
    const afterRevert = await runComparison({
      refSpec: opts.ref || 'HEAD',
      currentSpec: copyDir,
      mode: 'quick',
      browserBin,
    });
    report.checks.push({ name: 'after_revert_compare', expected: 'PASS', ok: afterRevert.ok, stats: afterRevert.stats });
    if (!afterRevert.ok) throw new Error(`Post-revert comparison failed: ${JSON.stringify(afterRevert)}`);

    return report;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const browserBin = findBrowserBinary(opts.browser);

  if (opts.selfTest) {
    const report = await runSelfTest(opts, browserBin);
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      const base = report.checks[0].stats;
      console.log(
        `PASS A1 self-test (${base.mode}): ${base.frames} frames (V1=${base.v1Frames}, V2=${base.v2Frames}), ${base.hitChecks} hit areas (${base.hitPointsChecked} probes), ${base.timingChecks} timing checks, 0 diffs in ${base.durationMs}ms`,
      );
      for (const check of report.checks.slice(1)) {
        const extra = check.detectedKind ? ` -> detected ${check.detectedKind} at ${JSON.stringify(check.meta)}` : ' -> zero diffs';
        console.log(`  [OK] ${check.name}: ${check.expected}${extra}`);
      }
      console.log(`  Browser: ${base.userAgent} (DPR=${base.dpr})`);
    }
    return;
  }

  const result = await runComparison({
    refSpec: opts.ref || 'HEAD',
    currentSpec: opts.current,
    mode: opts.mode,
    viaRuntime: opts.viaRuntime,
    browserBin,
    failureDir: opts.failureDir,
  });

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    const s = result.stats;
    console.log(
      `PASS character rendering (${s.mode}): ${s.frames} frames (V1=${s.v1Frames}, V2=${s.v2Frames}), ${s.hitChecks} hit areas (${s.hitPointsChecked} probes), ${s.timingChecks} timing checks, 0 RGBA/hit/timing diffs in ${s.durationMs}ms`,
    );
    console.log(`  Ref: ${result.reference.source} | Cur: ${result.current.source} | Platform: ${result.platform}`);
    console.log(`  Browser: ${s.userAgent} (DPR=${s.dpr})`);
  } else {
    console.error(`FAIL character rendering (${result.kind}):`, JSON.stringify(result.meta));
    console.error('  Detail:', JSON.stringify(result.detail));
    if (result.failureDir) console.error('  Failure artifacts:', result.failureDir);
  }

  if (!result.ok) process.exit(1);
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
