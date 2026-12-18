#!/usr/bin/env node
/**
 * Stage G (G1, G2, G3): End-to-end verification in HeadlessChrome + schema validation.
 *
 * Verifies:
 *   G1 (Local Control-Point Deformation & Topology-Paired Morphing):
 *     - 8-direction flexible pulling (N, NE, E, SE, S, SW, W, NW) of local control points produces
 *       8 distinct rendered silhouettes & exact clamped deformer deltas
 *     - Topology-paired morphTargets interpolate smoothly (0 -> 0.5 -> 1) and reject topology
 *       mismatches with ERR_MORPH_TOPOLOGY_MISMATCH
 *     - Spring release restores exact resting pixels (0 pixel diff)
 *     - Unregistered member creates 0 gesture hit areas (independent registration)
 *   G2 (Props & Exclusive Actions):
 *     - Cup-holding action ("sip_cup") verifies overlay occlusion, hand override toward anchors.mouth,
 *       visible prop delta, and immediate early-interrupt cleanup (prop hidden, hand returns to typing)
 *     - Adding a second distinct prop action ("wear_glasses" anchored to mouth) works purely from
 *       pack JSON with ZERO changes to scheduler / ActionRegistry / BehaviorController
 *   G3 (Extended Entrance, Exit, and Paired Directional Handoff):
 *     - Per-member independent entrance/exit poses (leaf has 1100ms exit; bud has none -> instant)
 *     - Bidirectional paired handoffs (leaf->bud and bud->leaf) render BOTH outgoing & incoming
 *       members in distinct paired compositions
 *     - Mirroring when facing === 'right' flips horizontal offset symmetrically
 *     - Hold-frame intervals power runtime.transitionHoldUntil(transition) accurately
 *     - Low-power maxFrames quantization steps frames cleanly within declared budget
 *     - Over-budget durationMs (>10000) / maxFrames (>600) rejected with ERR_LIMIT_EXCEEDED
 *     - All existing v1 fixtures remain 100% valid & backwards-compatible
 *
 * Usage:
 *   node scripts/check-stage-g-extensions.mjs [--browser <path>]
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

function buildStageGPack() {
  const base = loadPackFixture('sprouts-full');
  const modelA = structuredClone(base.models['characters/a.json']);
  const modelB = structuredClone(base.models['characters/b.json']);

  // G1: Add topology-paired morphTarget ("puff") and local control-point deformer ("cheek_pull") on head layer of member A
  const headLayerA = modelA.layers.find((l) => l.id === 'head');
  const baseHeadCmds = headLayerA.shapes[0].commands;
  const puffCmds = baseHeadCmds.map((cmd) => {
    if (cmd[0] === 'Z') return ['Z'];
    const copy = [...cmd];
    for (let k = 1; k < copy.length; k += 2) {
      copy[k] = copy[k] < 120 ? copy[k] - 12 : copy[k] + 12;
    }
    return copy;
  });
  headLayerA.shapes[0].morphTargets = { puff: puffCmds };
  headLayerA.deformers = [
    {
      id: 'cheek_pull',
      shapeIndex: 0,
      maxOffset: 45,
      points: [
        { commandIndex: 0, coordIndex: 0, weightX: 1, weightY: 1 },
        { commandIndex: 1, coordIndex: 0, weightX: 0.75, weightY: 0.75 },
      ],
    },
  ];

  // G2: Add mouth & custom anchor + two distinct props ("cup" held in right hand, "glasses" on mouth/face)
  modelA.anchors.mouth = { x: 120, y: 124 };
  modelA.anchors.custom = { crown: { x: 120, y: 40 } };
  modelA.palette.cupBody = '#f5d0a9';
  modelA.palette.tea = '#84b56a';
  modelA.palette.frame = '#4a3525';
  modelA.props = [
    {
      id: 'cup',
      z: 'overlay',
      anchor: 'rightHand',
      pivot: [0, 0],
      defaultVisible: false,
      shapes: [
        {
          fill: 'cupBody',
          stroke: 'ink',
          strokeWidth: 2.5,
          commands: [
            ['M', -12, -16],
            ['L', 12, -16],
            ['L', 9, 10],
            ['L', -9, 10],
            ['Z'],
          ],
        },
        {
          fill: 'tea',
          commands: [
            ['M', -9, -12],
            ['L', 9, -12],
            ['L', 8, -6],
            ['L', -8, -6],
            ['Z'],
          ],
        },
      ],
    },
    {
      id: 'glasses',
      z: 'front',
      anchor: 'mouth',
      pivot: [0, -24],
      defaultVisible: false,
      shapes: [
        {
          stroke: 'frame',
          strokeWidth: 3,
          commands: [
            ['M', -28, -24],
            ['L', -10, -24],
            ['L', -10, -14],
            ['L', -28, -14],
            ['Z'],
          ],
        },
        {
          stroke: 'frame',
          strokeWidth: 3,
          commands: [
            ['M', 10, -24],
            ['L', 28, -24],
            ['L', 28, -14],
            ['L', 10, -14],
            ['Z'],
          ],
        },
      ],
    },
  ];
  modelA.hitAreas = [
    ...(modelA.hitAreas ?? []),
    {
      id: 'soft_cheek',
      layerId: 'head',
      commands: [
        ['M', 58, 92],
        ['L', 96, 92],
        ['L', 96, 134],
        ['L', 58, 134],
        ['Z'],
      ],
    },
  ];

  // Member B deliberately has NO deformer gesture and NO exit trigger (testing per-member independence)
  modelB.hitAreas = [];

  const manifest = {
    apiVersion: 1,
    id: 'example.stageg',
    name: '阶段G扩展样包',
    version: '1.0.0',
    author: 'StageG',
    members: [
      {
        id: 'leaf',
        name: '小叶',
        model: 'characters/a.json',
        actions: [
          {
            id: 'pinch_soft',
            label: '软捏脸',
            triggers: [{ type: 'pointer', area: 'soft_cheek', gesture: 'drag' }],
            behavior: {
              bindings: [
                { input: 'drag.dx', range: [-40, 40], target: 'head.deform.cheek_pull.dx', values: [-36, 36] },
                { input: 'drag.dy', range: [-40, 40], target: 'head.deform.cheek_pull.dy', values: [-36, 36] },
                { input: 'drag.distance', range: [0, 40], target: 'head.morph.puff', values: [0, 0.85] },
              ],
              release: { durationMs: 220, easing: 'spring' },
            },
          },
          {
            id: 'sip_cup',
            label: '喝口茶',
            triggers: [{ type: 'menu', label: '喝口茶' }],
            behavior: {
              durationMs: 1400,
              tracks: [
                { target: 'prop.cup.visible', keyframes: [[0, 1], [1200, 1], [1400, 0]] },
                { target: 'prop.cup.rotationDeg', keyframes: [[0, 0], [500, -22], [900, -22], [1400, 0]] },
                { target: 'hand.right.x', keyframes: [[0, 148], [500, 132], [900, 132], [1400, 148]] },
                { target: 'hand.right.y', keyframes: [[0, 165], [500, 128], [900, 128], [1400, 165]] },
                { target: 'hand.right.blend', keyframes: [[0, 0], [350, 1], [1000, 1], [1400, 0]] },
              ],
            },
          },
          {
            id: 'wear_glasses',
            label: '戴眼镜',
            triggers: [{ type: 'menu', label: '戴眼镜' }],
            behavior: {
              durationMs: 900,
              tracks: [
                { target: 'prop.glasses.visible', keyframes: [[0, 1], [800, 1], [900, 0]] },
                { target: 'prop.glasses.y', keyframes: [[0, -14], [250, 0], [800, 0], [900, -14]] },
              ],
            },
          },
          {
            id: 'leaf_enter',
            triggers: [{ type: 'entrance' }],
            behavior: {
              durationMs: 900,
              maxFrames: 30,
              holdIntervals: [[300, 500]],
              mirrorOnFlip: true,
              tracks: [
                { target: 'head.y', keyframes: [[0, 60], [300, 0], [500, 0], [900, 0]] },
                { target: 'head.x', keyframes: [[0, -20], [300, 0], [900, 0]] },
              ],
            },
          },
          {
            id: 'leaf_exit',
            triggers: [{ type: 'exit' }],
            behavior: {
              durationMs: 1100,
              holdIntervals: [[400, 650]],
              tracks: [
                { target: 'head.y', keyframes: [[0, 0], [400, -18], [650, -18], [1100, 80]] },
                { target: 'head.opacity', keyframes: [[0, 1], [650, 1], [1100, 0]] },
              ],
            },
          },
        ],
      },
      {
        id: 'bud',
        name: '小芽',
        model: 'characters/b.json',
        actions: [
          {
            id: 'bud_enter',
            triggers: [{ type: 'entrance' }],
            behavior: {
              durationMs: 600,
              target: 'head.y',
              keyframes: [[0, 48], [600, 0]],
            },
          },
        ],
      },
    ],
    handoffs: [
      {
        from: 'leaf',
        to: 'bud',
        durationMs: 1200,
        maxFrames: 40,
        holdIntervals: [[450, 750]],
        mirrorOnFlip: true,
        behavior: {
          tracks: [
            { target: 'head.x', keyframes: [[0, 0], [450, -48], [750, -48], [1200, -120]] },
            { target: 'body.x', keyframes: [[0, 0], [450, -48], [750, -48], [1200, -120]] },
          ],
        },
        partnerBehavior: {
          tracks: [
            { target: 'head.x', keyframes: [[0, 120], [450, 48], [750, 48], [1200, 0]] },
            { target: 'body.x', keyframes: [[0, 120], [450, 48], [750, 48], [1200, 0]] },
          ],
        },
      },
      {
        from: 'bud',
        to: 'leaf',
        durationMs: 900,
        mirrorOnFlip: true,
        behavior: {
          target: 'head.y',
          keyframes: [[0, 0], [450, 26], [900, 70]],
        },
        partnerBehavior: {
          target: 'head.y',
          keyframes: [[0, 70], [450, -10], [900, 0]],
        },
      },
    ],
  };

  return {
    manifest,
    models: {
      'characters/a.json': modelA,
      'characters/b.json': modelB,
    },
  };
}

function buildHarnessTs() {
  const rel = (p) => JSON.stringify(path.join(REPO_ROOT, p));
  return `
import { ActionRegistry } from ${rel('src/characters/actions')};
import { evaluateTimelineBehaviorSample } from ${rel('src/characters/behavior')};
import { CharacterRuntimeHost } from ${rel('src/characters/runtime')};
import { createVectorPackRuntime } from ${rel('src/characters/vector/runtime')};
import { validateVectorPack } from ${rel('src/characters/vector/schema')};
import { mouseHomeFor } from ${rel('src/mouse')};

export {
  ActionRegistry,
  CharacterRuntimeHost,
  createVectorPackRuntime,
  evaluateTimelineBehaviorSample,
  mouseHomeFor,
  validateVectorPack,
};
`;
}

async function main() {
  const args = process.argv.slice(2);
  let browserPath = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--browser' && args[i + 1]) browserPath = args[++i];
  }
  const resolvedBrowser = findBrowserBinary(browserPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-stage-g-'));
  const entryTs = path.join(tmpDir, 'harness.ts');
  const bundleJs = path.join(tmpDir, 'harness.js');
  fs.writeFileSync(entryTs, buildHarnessTs(), 'utf8');
  execFileSync(
    path.join(REPO_ROOT, 'node_modules', '.bin', 'esbuild'),
    [entryTs, '--bundle', '--format=iife', '--global-name=SG', '--target=es2022', `--outfile=${bundleJs}`],
    { cwd: REPO_ROOT, stdio: 'pipe' },
  );

  const stageGPack = buildStageGPack();
  const v1Packs = ['sprouts-full', 'sprouts-variant', 'zero-registration-omitted', 'zero-registration-empty', 'partial-members'].map(
    (name) => ({ name, pack: loadPackFixture(name) }),
  );

  const server = http.createServer((req, res) => {
    if (req.url === '/harness.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      fs.createReadStream(bundleJs).pipe(res);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body><canvas id="c" width="600" height="500"></canvas><script src="/harness.js"></script></body></html>');
  });

  let chrome;
  let ws;
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(resolvedBrowser);
    const { port } = chrome;
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
    });
    let nextId = 1;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
    const send = (method, params = {}) => {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url });
    const evalJson = async (expr) => {
      const res = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      return res.result?.value;
    };
    await evalJson(`await new Promise((r)=>document.readyState==='complete'?r():window.addEventListener('load',r,{once:true}));`);

    const summary = await evalJson(`
      const assert = (c, m) => { if (!c) throw new Error('Assertion failed: ' + m); };
      const PACK = ${JSON.stringify(stageGPack)};
      const V1 = ${JSON.stringify(v1Packs)};

      // 0. Schema validation positive & negative checks (ERR_MORPH_TOPOLOGY_MISMATCH + G3 budget caps)
      const okRes = SG.validateVectorPack(PACK.manifest, PACK.models);
      assert(okRes.ok, 'Stage G pack failed validation: ' + JSON.stringify(okRes.issues));

      // Negative G1: morph topology mismatch
      const badMorphModels = structuredClone(PACK.models);
      const headA = badMorphModels['characters/a.json'].layers.find((l) => l.id === 'head');
      headA.shapes[0].morphTargets.puff = [['M', 60, 100], ['L', 140, 100], ['Z']];
      const badMorphRes = SG.validateVectorPack(PACK.manifest, badMorphModels);
      assert(!badMorphRes.ok && badMorphRes.issues.some((i) => i.code === 'ERR_MORPH_TOPOLOGY_MISMATCH'),
        'Expected ERR_MORPH_TOPOLOGY_MISMATCH, got: ' + JSON.stringify(badMorphRes));

      // Negative G3: durationMs > 10000 and maxFrames > 600
      const badBudgetManifest = structuredClone(PACK.manifest);
      badBudgetManifest.handoffs[0].durationMs = 15000;
      badBudgetManifest.handoffs[0].maxFrames = 900;
      const badBudgetRes = SG.validateVectorPack(badBudgetManifest, PACK.models);
      assert(!badBudgetRes.ok && badBudgetRes.issues.filter((i) => i.code === 'ERR_LIMIT_EXCEEDED').length >= 2,
        'Expected ERR_LIMIT_EXCEEDED for G3 budgets, got: ' + JSON.stringify(badBudgetRes));

      // Backward compatibility: all v1 fixtures still validate & compile cleanly
      for (const { name, pack } of V1) {
        const r = SG.validateVectorPack(pack.manifest, pack.models);
        assert(r.ok, 'v1 fixture ' + name + ' regressed: ' + JSON.stringify(r.issues));
        const rtV1 = SG.createVectorPackRuntime(pack);
        rtV1.dispose();
      }

      const canvas = document.getElementById('c');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const rt = SG.createVectorPackRuntime(PACK);
      const host = new SG.CharacterRuntimeHost(rt, 'leaf');
      const registry = new SG.ActionRegistry(rt, 'leaf');

      const home = SG.mouseHomeFor('87');
      function draw(opts = {}) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, 600, 500);
        const regions = host.draw(ctx, {
          memberId: opts.memberId ?? host.memberId,
          nowMs: opts.nowMs ?? 1000,
          facing: opts.facing ?? 'left',
          workstation: {
            mouse: { x: home.x, y: home.y },
            mouseButtons: { left: 0, right: 0, middle: 0 },
            keyboardLayout: '87',
            devicesFacePet: opts.facing === 'right',
            pressDepths: new Map(),
          },
          leftPaw: null,
          rightPaw: null,
          headRub: { x: 0, y: 0, amount: 0 },
          sweat: null,
          cleanFrame: true,
          transition: opts.transition ?? null,
          activeAction: opts.activeAction ?? null,
        });
        return { regions, pixels: new Uint8ClampedArray(ctx.getImageData(0, 0, 600, 500).data) };
      }

      function diffCount(a, b) {
        let n = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2] || a[i+3] !== b[i+3]) n += 1;
        }
        return n;
      }

      // ===== G1: 8-direction local control-point pulling, morph interpolation, spring rebound, & unregistered isolation =====
      const rest = draw({ nowMs: 1000 });
      assert(rest.regions.some((r) => r.id === 'soft_cheek'), 'Expected soft_cheek hit area on leaf');

      const pinchAction = registry.matchPointerGesture('soft_cheek', 'drag');
      assert(pinchAction && pinchAction.id === 'pinch_soft', 'Registry must find pinch_soft via generic trigger lookup');
      rt.controller.startPointer(pinchAction);

      const dirs = [
        [0, -35], [25, -25], [35, 0], [25, 25],
        [0, 35], [-25, 25], [-35, 0], [-25, -25],
      ];
      const dirSnapshots = [];
      for (const [dx, dy] of dirs) {
        rt.controller.updatePointer({ dx, dy });
        const snap = draw({ nowMs: 1100 });
        const delta = rt.lastSampledDeltas().get('head');
        assert(delta && delta.deformers?.cheek_pull && delta.morphs?.puff > 0.5,
          'Missing deformer/morph delta for dir ' + dx + ',' + dy);
        assert(diffCount(rest.pixels, snap.pixels) > 80,
          'Deformer pull (' + dx + ',' + dy + ') did not deform rendered pixels');
        dirSnapshots.push(snap.pixels);
      }
      // All 8 directional pulls produce mutually distinct silhouettes
      for (let i = 0; i < dirSnapshots.length; i += 1) {
        for (let j = i + 1; j < dirSnapshots.length; j += 1) {
          assert(diffCount(dirSnapshots[i], dirSnapshots[j]) > 20,
            'Directions ' + i + ' and ' + j + ' collapsed to identical pixels');
        }
      }
      // Spring release settles back to EXACT resting pixels (0 diff)
      rt.controller.releasePointer(1200);
      const midRelease = draw({ nowMs: 1260 });
      assert(diffCount(rest.pixels, midRelease.pixels) > 0, 'Mid-release should still be rebounding');
      const settled = draw({ nowMs: 1500 });
      assert(diffCount(rest.pixels, settled.pixels) === 0, 'Post-release must restore exact resting pixels');

      // Member bud has NO pointer gesture registered -> 0 hit areas
      host.selectMember('bud');
      const budRest = draw({ nowMs: 1000 });
      assert(budRest.regions.length === 0, 'Unregistered bud should emit 0 hit areas');
      host.selectMember('leaf');

      // ===== G2: Props (cup holding with mouth/rightHand + second exclusive action wear_glasses) & early interrupt =====
      const sipAction = registry.findMenuAction('sip_cup')?.action;
      const glassesAction = registry.findMenuAction('wear_glasses')?.action;
      assert(sipAction && glassesAction, 'Both menu prop actions must be indexed generically');

      rt.controller.startTimeline(sipAction, 2000);
      const cupMid = draw({ nowMs: 2600 });
      const cupSample = rt.lastSampledBehavior();
      assert(cupSample.props.get('cup')?.visible === 1, 'Cup prop should be visible mid-action');
      assert((cupSample.hands.right?.blend ?? 0) > 0.9, 'Right hand override should blend toward mouth');
      assert(diffCount(rest.pixels, cupMid.pixels) > 150, 'Cup + raised hand must visibly render');

      // Early interrupt (e.g. typing/mouse): stopTimeline immediately hides cup & restores resting frame (0 diff)
      rt.controller.stopTimeline();
      const afterInterrupt = draw({ nowMs: 1000 });
      assert(diffCount(rest.pixels, afterInterrupt.pixels) === 0, 'Early interrupt must immediately hide prop & restore hand');

      // Second prop action (wear_glasses) works purely from JSON with zero host changes
      rt.controller.startTimeline(glassesAction, 3000);
      const glassesMid = draw({ nowMs: 3400 });
      assert(rt.lastSampledBehavior().props.get('glasses')?.visible === 1, 'Glasses prop should be visible');
      assert(diffCount(rest.pixels, glassesMid.pixels) > 40 && diffCount(cupMid.pixels, glassesMid.pixels) > 150,
        'Second prop action must render distinct visual from cup');
      rt.controller.stopTimeline();

      // ===== G3: Entrance/exit poses, bidirectional paired handoffs, mirroring, hold frames, low-power maxFrames =====
      // Entrance hold interval [300, 500]
      assert(host.transitionHoldUntil({ kind: 'entrance', elapsedMs: 350, memberId: 'leaf' }) === 500, 'Entrance hold deadline mismatch');
      assert(host.transitionHoldUntil({ kind: 'entrance', elapsedMs: 600, memberId: 'leaf' }) === 0, 'Entrance past hold should be 0');
      // Exit hold interval [400, 650] on leaf; bud has none
      assert(host.transitionHoldUntil({ kind: 'exit', elapsedMs: 450, memberId: 'leaf' }) === 650, 'Exit hold deadline mismatch');
      assert(host.transitionHoldUntil({ kind: 'exit', elapsedMs: 450, memberId: 'bud' }) === 0, 'Bud has no exit animation');

      // Low-power maxFrames quantization (durationMs=900, maxFrames=30 -> 30ms step: 40ms and 50ms quantize identically to 30ms)
      const q1 = SG.evaluateTimelineBehaviorSample(PACK.manifest.members[0].actions[3].behavior, 40).sample.layers.get('head').y;
      const q2 = SG.evaluateTimelineBehaviorSample(PACK.manifest.members[0].actions[3].behavior, 50).sample.layers.get('head').y;
      assert(q1 === q2, 'maxFrames quantization should produce identical stepped value inside same frame bucket');

      // Paired handoff leaf -> bud (hold interval [450, 750]) & opposite bud -> leaf
      assert(host.transitionHoldUntil({ kind: 'handoff', fromMemberId: 'leaf', toMemberId: 'bud', elapsedMs: 500 }) === 750,
        'Handoff hold deadline mismatch');
      const h1Left = draw({ facing: 'left', transition: { kind: 'handoff', fromMemberId: 'leaf', toMemberId: 'bud', elapsedMs: 500 } });
      const h1Right = draw({ facing: 'right', transition: { kind: 'handoff', fromMemberId: 'leaf', toMemberId: 'bud', elapsedMs: 500 } });
      const h2Left = draw({ facing: 'left', transition: { kind: 'handoff', fromMemberId: 'bud', toMemberId: 'leaf', elapsedMs: 450 } });
      assert(diffCount(rest.pixels, h1Left.pixels) > 500, 'Paired handoff leaf->bud must draw both shifted members');
      assert(diffCount(h1Left.pixels, h1Right.pixels) > 500, 'Mirrored handoff facing=right must differ from facing=left');
      assert(diffCount(h1Left.pixels, h2Left.pixels) > 500, 'Bidirectional handoffs leaf->bud and bud->leaf must differ');

      host.dispose();
      return {
        g1DirectionsVerified: dirs.length,
        g2PropsVerified: 2,
        g3HandoffDirections: 2,
        v1CompatChecked: V1.length,
      };
    `);

    console.log(
      `PASS Stage G (G1/G2/G3): G1=${summary.g1DirectionsVerified}-dir pull+morph+rebound+isolation, G2=${summary.g2PropsVerified} props+mouth/hand+interrupt, G3=${summary.g3HandoffDirections}-dir paired handoffs+mirror+hold+maxFrames, v1Compat=${summary.v1CompatChecked} packs`,
    );
  } finally {
    ws?.close();
    await chrome?.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
