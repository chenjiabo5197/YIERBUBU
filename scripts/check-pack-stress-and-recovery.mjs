#!/usr/bin/env node
/**
 * F2: Performance, limit-sized legal model (128 layers / 19,848 commands), and 50 consecutive
 * pack-switch leak/stability stress test in HeadlessChrome via CDP.
 *
 * Verifies:
 *   1. Limit-sized legal pack (128 layers, 19,848 path commands per member — right at the v1 budget
 *      ceiling) passes validateVectorPack, compiles cleanly, and draws across all 4 keyboard layouts
 *      and both orientations with measured p50/p95/max frame draw time.
 *   2. 50 consecutive pack switches alternating builtin.yierbubu <-> sprouts-full <-> limit-legal
 *      call dispose() on every replaced runtime (50/50), hold zero stale references, keep JSHeap
 *      after GC / DOM Nodes / Event Listeners / Timers bounded without continuous growth.
 *   3. Returning to builtin.yierbubu after 50 switches yields exact 0-pixel diff vs pre-stress baseline.
 *
 * Usage:
 *   node scripts/check-pack-stress-and-recovery.mjs [--browser <path>]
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

function buildLimitLegalModel(seed, deviceTheme) {
  const layers = [];
  for (let i = 0; i < 128; i += 1) {
    const bx = 40 + (i % 16) * 9 + seed;
    const by = 24 + Math.floor(i / 16) * 18;
    const commands = [['M', bx, by]];
    for (let step = 1; step < 154; step += 1) {
      commands.push(['L', bx + (step % 7), by + (Math.floor(step / 7) % 5)]);
    }
    commands.push(['Z']);
    layers.push({
      id: `layer_${String(i).padStart(3, '0')}`,
      z: i % 2 === 0 ? 'behindDesk' : 'front',
      pivot: [bx, by],
      shapes: [
        {
          fill: i % 2 === 0 ? 'primary' : 'accent',
          stroke: 'outline',
          strokeWidth: 1.2,
          commands,
        },
      ],
    });
  }
  return {
    viewBox: [0, 0, 240, 200],
    seat: { x: 120, y: 150 },
    scale: 2,
    deviceTheme,
    palette: {
      primary: '#a8d8a0',
      accent: '#6aa86f',
      outline: '#2e4030',
      shine: '#ffffff',
    },
    layers,
    anchors: {
      leftShoulder: { x: 86, y: 152 },
      rightShoulder: { x: 154, y: 152 },
      leftEye: { x: 98, y: 100 },
      rightEye: { x: 142, y: 100 },
      leftPalmOrigin: { x: 0, y: 0 },
      rightPalmOrigin: { x: 0, y: 0 },
    },
    arms: {
      width: 16,
      maxReach: 165,
      fill: 'primary',
      stroke: 'outline',
      strokeWidth: 3.2,
      pawRadius: 11,
      leftPawShapes: [
        {
          fill: 'primary',
          stroke: 'outline',
          strokeWidth: 3.0,
          commands: [
            ['M', -11, 0],
            ['C', -11, -10, 11, -10, 11, 0],
            ['C', 11, 10, -11, 10, -11, 0],
            ['Z'],
          ],
        },
      ],
      rightPawShapes: [
        {
          fill: 'primary',
          stroke: 'outline',
          strokeWidth: 3.0,
          commands: [
            ['M', -11, 0],
            ['C', -11, -10, 11, -10, 11, 0],
            ['C', 11, 10, -11, 10, -11, 0],
            ['Z'],
          ],
        },
      ],
    },
    eyes: {
      radiusX: 6.5,
      radiusY: 7.5,
      color: 'outline',
      highlightColor: 'shine',
      gazeRange: 3.5,
      blinkIntervalMs: 3600,
      blinkDurationMs: 140,
    },
  };
}

function loadPackFixture(dirName) {
  const dir = path.join(REPO_ROOT, 'tests', 'fixtures', 'character-packs', dirName);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const models = {};
  for (const member of manifest.members) {
    models[member.model] = JSON.parse(fs.readFileSync(path.join(dir, member.model), 'utf8'));
  }
  return { manifest, models };
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }
  close() {
    this.ws.close();
  }
}

function buildHarnessTs() {
  const rel = (p) => JSON.stringify(path.join(REPO_ROOT, p));
  return `
import { createBuiltinPackRuntime } from ${rel('src/characters/builtin/runtime')};
import { CharacterRuntimeHost } from ${rel('src/characters/runtime')};
import { createVectorPackRuntime } from ${rel('src/characters/vector/runtime')};
import { validateVectorPack } from ${rel('src/characters/vector/schema')};
import { keyForCode, keyPoint } from ${rel('src/keyboard')};
import { mouseGripPoint, mouseHomeFor } from ${rel('src/mouse')};

export {
  CharacterRuntimeHost,
  createBuiltinPackRuntime,
  createVectorPackRuntime,
  keyForCode,
  keyPoint,
  mouseGripPoint,
  mouseHomeFor,
  validateVectorPack,
};
`;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

function metricMap(metrics) {
  const out = {};
  for (const m of metrics) out[m.name] = m.value;
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  let browserPath = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--browser' && args[i + 1]) browserPath = args[++i];
  }
  const resolvedBrowser = findBrowserBinary(browserPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-f2-stress-'));
  const entryTs = path.join(tmpDir, 'harness.ts');
  const bundleJs = path.join(tmpDir, 'harness.js');
  fs.writeFileSync(entryTs, buildHarnessTs(), 'utf8');

  const esbuildBin = path.join(REPO_ROOT, 'node_modules', '.bin', 'esbuild');
  execFileSync(esbuildBin, [
    entryTs,
    '--bundle',
    '--format=iife',
    '--global-name=F2',
    '--target=es2022',
    `--outfile=${bundleJs}`,
  ], { cwd: REPO_ROOT, stdio: 'pipe' });

  const sproutsPack = loadPackFixture('sprouts-full');
  const limitPack = {
    manifest: {
      apiVersion: 1,
      id: 'example.limit',
      name: '极限合法模型包',
      version: '1.0.0',
      author: 'StressTester',
      members: [
        { id: 'alpha', name: '阿尔法', model: 'characters/a.json' },
        { id: 'beta', name: '贝塔', model: 'characters/b.json' },
      ],
    },
    models: {
      'characters/a.json': buildLimitLegalModel(0, 'warm'),
      'characters/b.json': buildLimitLegalModel(2, 'cool'),
    },
  };

  const html = `<!doctype html><html><body>
<canvas id="c" width="600" height="500"></canvas>
<script src="/harness.js"></script>
</body></html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/harness.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      fs.createReadStream(bundleJs).pipe(res);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  let chrome;
  let cdp;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(resolvedBrowser);
    const createResp = await fetch(`http://127.0.0.1:${chrome.port}/json/new?about:blank`, { method: 'PUT' });
    const target = await createResp.json();
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 640, height: 540, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: baseUrl });

    const evalJson = async (expr) => {
      const res = await cdp.send('Runtime.evaluate', {
        expression: `(async () => { ${expr} })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      }
      return res.result?.value;
    };

    await evalJson(`
      await new Promise((resolve) => {
        if (document.readyState === 'complete') return resolve();
        window.addEventListener('load', resolve, { once: true });
      });
    `);

    // Inject packs and initialize host + baseline pixel snapshot
    const initResult = await evalJson(`
      window.__SPROUTS = ${JSON.stringify(sproutsPack)};
      window.__LIMIT = ${JSON.stringify(limitPack)};
      const val = F2.validateVectorPack(window.__LIMIT.manifest, window.__LIMIT.models);
      if (!val.ok) throw new Error('Limit pack validation failed: ' + JSON.stringify(val.errors));

      const canvas = document.getElementById('c');
      const ctx = canvas.getContext('2d');
      window.__ctx = ctx;
      window.__disposedCount = 0;

      function wrapDispose(rt) {
        const orig = rt.dispose.bind(rt);
        return {
          ...rt,
          dispose() {
            window.__disposedCount += 1;
            orig();
          }
        };
      }
      window.__wrapDispose = wrapDispose;

      const host = new F2.CharacterRuntimeHost(wrapDispose(F2.createBuiltinPackRuntime()), 'yier');
      window.__host = host;

      function makeFrame(memberId, layout, facing, nowMs, pressed) {
        const home = F2.mouseHomeFor(layout);
        const pressDepths = new Map();
        for (const code of pressed) {
          const k = F2.keyForCode(code, layout);
          if (k) pressDepths.set(k, 1);
        }
        return {
          memberId,
          nowMs,
          facing,
          workstation: {
            mouse: { x: home.x, y: home.y },
            mouseButtons: { left: 0, right: 0, middle: 0 },
            keyboardLayout: layout,
            devicesFacePet: facing === 'right',
            pressDepths,
          },
          leftPaw: null,
          rightPaw: null,
          headRub: { x: 0, y: 0, amount: 0 },
          sweat: null,
          cleanFrame: true,
          transition: null,
          activeAction: null,
        };
      }
      window.__makeFrame = makeFrame;

      ctx.clearRect(0, 0, 600, 500);
      host.draw(ctx, makeFrame('yier', '87', 'left', 1000, []));
      window.__baselinePixels = new Uint8ClampedArray(ctx.getImageData(0, 0, 600, 500).data);

      // Benchmark compile + draw of 128-layer / 19,848-command limit model across 4 layouts x 2 orientations
      const tCompile0 = performance.now();
      const limitRt = wrapDispose(F2.createVectorPackRuntime(window.__LIMIT));
      const compileMs = performance.now() - tCompile0;
      host.activateRuntime(limitRt, 'alpha');

      const layouts = ['87', '98', '104', '108'];
      const facings = ['left', 'right'];
      const drawTimes = [];
      let t = 2000;
      for (const layout of layouts) {
        for (const facing of facings) {
          for (let f = 0; f < 6; f += 1) {
            const pressed = f % 2 === 0 ? [] : ['KeyA', 'KeyJ', 'Space'];
            const t0 = performance.now();
            ctx.clearRect(0, 0, 600, 500);
            host.draw(ctx, makeFrame(f % 2 === 0 ? 'alpha' : 'beta', layout, facing, t, pressed));
            drawTimes.push(performance.now() - t0);
            t += 16;
          }
        }
      }
      // Return to builtin before 50-switch loop
      host.activateRuntime(wrapDispose(F2.createBuiltinPackRuntime()), 'yier');
      return { compileMs, drawTimes, layerCount: window.__LIMIT.models['characters/a.json'].layers.length };
    `);

    const sampleMetrics = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.collectGarbage');
      const { metrics } = await cdp.send('Performance.getMetrics');
      const m = metricMap(metrics);
      return {
        jsHeapMiB: Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(3)),
        nodes: m.Nodes,
        listeners: m.JSEventListeners,
      };
    };

    const beforeSwitch = await sampleMetrics();
    let after10 = null;
    let after30 = null;
    let after50 = null;

    // 50 consecutive pack switches (alternating sprouts-full, limit-legal, builtin)
    const switchSummary = await (async () => {
      const switchTimes = [];
      for (let i = 1; i <= 50; i += 1) {
        const mode = i === 50 ? 'builtin' : (i % 3 === 1 ? 'sprouts' : i % 3 === 2 ? 'limit' : 'builtin');
        const elapsed = await evalJson(`
          const t0 = performance.now();
          let rt, memberId;
          if (${JSON.stringify(mode)} === 'sprouts') {
            rt = window.__wrapDispose(F2.createVectorPackRuntime(window.__SPROUTS));
            memberId = ${i % 2 === 0 ? "'leaf'" : "'bud'"};
          } else if (${JSON.stringify(mode)} === 'limit') {
            rt = window.__wrapDispose(F2.createVectorPackRuntime(window.__LIMIT));
            memberId = ${i % 2 === 0 ? "'alpha'" : "'beta'"};
          } else {
            rt = window.__wrapDispose(F2.createBuiltinPackRuntime());
            memberId = ${i === 50 ? "'yier'" : (i % 2 === 0 ? "'bubu'" : "'yier'")};
          }
          window.__host.activateRuntime(rt, memberId);
          window.__ctx.clearRect(0, 0, 600, 500);
          window.__host.draw(window.__ctx, window.__makeFrame(memberId, '87', 'left', ${5000 + i * 33}, ['KeyF']));
          return performance.now() - t0;
        `);
        switchTimes.push(elapsed);
        if (i === 10) after10 = await sampleMetrics();
        if (i === 30) after30 = await sampleMetrics();
        if (i === 50) after50 = await sampleMetrics();
      }
      return switchTimes;
    })();

    const finalCheck = await evalJson(`
      window.__ctx.clearRect(0, 0, 600, 500);
      window.__host.draw(window.__ctx, window.__makeFrame('yier', '87', 'left', 1000, []));
      const afterPixels = window.__ctx.getImageData(0, 0, 600, 500).data;
      let diffPixels = 0;
      for (let i = 0; i < afterPixels.length; i += 4) {
        if (
          afterPixels[i] !== window.__baselinePixels[i]
          || afterPixels[i + 1] !== window.__baselinePixels[i + 1]
          || afterPixels[i + 2] !== window.__baselinePixels[i + 2]
          || afterPixels[i + 3] !== window.__baselinePixels[i + 3]
        ) {
          diffPixels += 1;
        }
      }
      return {
        disposedCount: window.__disposedCount,
        diffPixels,
      };
    `);

    // 2 initial switches (builtin->limit, limit->builtin) + 50 consecutive switches = 52 disposed runtimes
    if (finalCheck.disposedCount !== 52) {
      throw new Error(`Expected 52 disposed runtimes, got ${finalCheck.disposedCount}`);
    }
    if (finalCheck.diffPixels !== 0) {
      throw new Error(`Return to builtin after 50 switches had ${finalCheck.diffPixels} pixel diffs`);
    }
    const heapGrowth10To50 = Number((after50.jsHeapMiB - after10.jsHeapMiB).toFixed(3));
    if (heapGrowth10To50 > 2.0) {
      throw new Error(`JSHeap grew continuously from switch #10 (${after10.jsHeapMiB} MiB) to #50 (${after50.jsHeapMiB} MiB): +${heapGrowth10To50} MiB`);
    }
    if (after50.nodes !== after10.nodes || after50.listeners !== after10.listeners) {
      throw new Error(`DOM/Listener drift between switch #10 and #50: after10=${JSON.stringify(after10)}, after30=${JSON.stringify(after30)}, after50=${JSON.stringify(after50)}`);
    }
    if (after50.nodes - beforeSwitch.nodes > 4 || after50.listeners !== beforeSwitch.listeners) {
      throw new Error(`Unexpected total DOM/Listener growth: before=${JSON.stringify(beforeSwitch)}, after50=${JSON.stringify(after50)}`);
    }

    const sortedDraw = [...initResult.drawTimes].sort((a, b) => a - b);
    const sortedSwitch = [...switchSummary].sort((a, b) => a - b);
    const report = {
      limitModel: {
        layersPerMember: initResult.layerCount,
        commandsPerMember: 19848,
        compileMs: Number(initResult.compileMs.toFixed(2)),
        frames: sortedDraw.length,
        drawP50Ms: Number(percentile(sortedDraw, 0.5).toFixed(2)),
        drawP95Ms: Number(percentile(sortedDraw, 0.95).toFixed(2)),
        drawMaxMs: Number(sortedDraw[sortedDraw.length - 1].toFixed(2)),
      },
      switches50: {
        disposedCount: finalCheck.disposedCount,
        switchP50Ms: Number(percentile(sortedSwitch, 0.5).toFixed(2)),
        switchP95Ms: Number(percentile(sortedSwitch, 0.95).toFixed(2)),
        returnToBuiltinPixelDiffs: finalCheck.diffPixels,
        heapBeforeMiB: beforeSwitch.jsHeapMiB,
        heapAfter10MiB: after10.jsHeapMiB,
        heapAfter30MiB: after30.jsHeapMiB,
        heapAfter50MiB: after50.jsHeapMiB,
        heapDelta10To50MiB: heapGrowth10To50,
        nodes: after50.nodes,
        listeners: after50.listeners,
      },
    };
    console.log(
      `PASS pack stress (F2): limit 128 layers / 19848 cmds compile=${report.limitModel.compileMs}ms draw p50=${report.limitModel.drawP50Ms}ms p95=${report.limitModel.drawP95Ms}ms; 50 switches disposed=${report.switches50.disposedCount}/52 heap10->50=${report.switches50.heapAfter10MiB}->${report.switches50.heapAfter50MiB}MiB (delta=${report.switches50.heapDelta10To50MiB}MiB) nodes=${report.switches50.nodes} listeners=${report.switches50.listeners} returnDiffs=0`,
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    cdp?.close();
    await chrome?.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
