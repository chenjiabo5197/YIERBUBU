#!/usr/bin/env node
/**
 * A2 / V7: Reproducible browser-mode resource & frame-timing baseline measurement.
 *
 * Builds the production frontend into a temporary directory, serves it over localhost,
 * runs N rounds in headless Chromium (DPR=1, fixed 600x500 canvas stage), and records:
 *   - Process-tree RSS (Linux /proc VmRSS sum across browser + renderer + utility children)
 *   - CDP JSHeapUsedSize, DOM Nodes, JSEventListeners (after HeapProfiler.collectGarbage)
 *   - Active setTimeout timer count
 *   - Per-phase RAF frame callback durations (count, p50, p95, max in ms)
 *
 * Phases:
 *   1. cold-start   (load + settle)
 *   2. sit          (idle sitting)
 *   3. typing       (deterministic typing sequence with chords)
 *   4. switch       (bidirectional character switch: 一二 -> 布布 -> 一二)
 *   5. hide-restore (10 hide/restore visibility cycles)
 *   6. settle       (post-workload resting settle)
 *
 * Usage:
 *   node scripts/measure-resource-baseline.mjs [--rounds 3] [--profile a2|v7]
 *     [--browser <path>] [--out <file.json>]
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const PROFILES = {
  a2: {
    sitMs: 6_000,
    typingMs: 8_000,
    switchCycles: 2, // 1x 一二->布布 + 1x 布布->一二
    hideRestoreCycles: 10,
    settleMs: 6_000,
  },
  v7: {
    sitMs: 60_000,
    typingMs: 30_000,
    switchCycles: 10,
    hideRestoreCycles: 10,
    settleMs: 60_000,
  },
};

function parseArgs(argv) {
  const opts = {
    rounds: 3,
    profile: 'a2',
    browser: process.env.BROWSER_BIN || null,
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--rounds') opts.rounds = Number(argv[++i]);
    else if (arg === '--profile') opts.profile = argv[++i];
    else if (arg === '--browser') opts.browser = argv[++i];
    else if (arg === '--out') opts.out = path.resolve(argv[++i]);
    else if (arg === '-h' || arg === '--help') {
      console.log('Usage: node scripts/measure-resource-baseline.mjs [--rounds 3] [--profile a2|v7] [--browser <path>] [--out <file.json>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!PROFILES[opts.profile]) throw new Error(`Unknown --profile "${opts.profile}"`);
  if (!Number.isInteger(opts.rounds) || opts.rounds < 1) throw new Error('--rounds must be a positive integer');
  return opts;
}

function findBrowserBinary(explicitPath) {
  if (explicitPath) return explicitPath;
  const home = os.homedir();
  const pwRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(home, '.cache', 'ms-playwright'),
    path.join(home, 'Library', 'Caches', 'ms-playwright'),
  ].filter(Boolean);
  for (const root of pwRoots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs.readdirSync(root).filter((d) => d.startsWith('chromium-'));
    dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const dir of dirs) {
      for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium']) {
        const candidate = path.join(root, dir, rel);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  for (const name of ['chromium', 'chromium-browser', 'google-chrome']) {
    try {
      const resolved = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (resolved) return resolved;
    } catch {
      // ignore
    }
  }
  throw new Error('No Chromium/Chrome binary found. Set --browser or BROWSER_BIN.');
}

function readProcessTreeRssKiB(rootPid) {
  if (process.platform !== 'linux') return null;
  const pids = new Set([rootPid]);
  const entries = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  const ppidMap = new Map();
  for (const entry of entries) {
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, 'utf8');
      const rparen = stat.lastIndexOf(')');
      const fields = stat.slice(rparen + 2).split(' ');
      const ppid = Number(fields[1]);
      ppidMap.set(Number(entry), ppid);
    } catch {
      // process exited
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [pid, ppid] of ppidMap) {
      if (pids.has(ppid) && !pids.has(pid)) {
        pids.add(pid);
        changed = true;
      }
    }
  }
  let totalKiB = 0;
  let procCount = 0;
  for (const pid of pids) {
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const match = status.match(/^VmRSS:\s+(\d+)\s+kB/m);
      if (match) {
        totalKiB += Number(match[1]);
        procCount++;
      }
    } catch {
      // process exited
    }
  }
  return { rssMiB: Math.round((totalKiB / 1024) * 100) / 100, processCount: procCount };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanPath = (req.url || '/').split('?')[0];
      const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
      const fullPath = path.resolve(rootDir, rel);
      if (!fullPath.startsWith(rootDir) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

const PRELOAD_INSTRUMENTATION = `
(() => {
  const frameDurations = [];
  const activeTimers = new Set();
  const origRAF = window.requestAnimationFrame.bind(window);
  const origSetTimeout = window.setTimeout.bind(window);
  const origClearTimeout = window.clearTimeout.bind(window);

  window.requestAnimationFrame = (cb) => origRAF((ts) => {
    const t0 = performance.now();
    try {
      return cb(ts);
    } finally {
      frameDurations.push(performance.now() - t0);
    }
  });

  window.setTimeout = (fn, delay, ...args) => {
    let id;
    id = origSetTimeout((...a) => {
      activeTimers.delete(id);
      if (typeof fn === 'function') fn(...a);
    }, delay, ...args);
    activeTimers.add(id);
    return id;
  };

  window.clearTimeout = (id) => {
    activeTimers.delete(id);
    return origClearTimeout(id);
  };

  let forcedHidden = null;
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get() { return forcedHidden === null ? false : forcedHidden; },
  });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get() { return forcedHidden ? 'hidden' : 'visible'; },
  });

  window.__a2 = {
    resetFrames() { frameDurations.length = 0; },
    drainFrames() {
      const copy = frameDurations.slice();
      frameDurations.length = 0;
      return copy;
    },
    activeTimerCount() { return activeTimers.size; },
    setHidden(hidden) {
      forcedHidden = Boolean(hidden);
      document.dispatchEvent(new Event('visibilitychange'));
    },
  };
})();
`;

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * (sorted.length - 1)));
  return Math.round(sorted[idx] * 1000) / 1000;
}

function summarizeDurations(samples) {
  if (!samples.length) return { count: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    maxMs: Math.round(sorted[sorted.length - 1] * 1000) / 1000,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runRound(browserBin, url, profile, roundIndex) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-a2-chrome-'));
  const proc = spawn(
    browserBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${userDataDir}`,
      '--force-device-scale-factor=1',
      '--window-size=900,800',
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let ws = null;
  try {
    const browserWsUrl = await new Promise((resolve, reject) => {
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error(`Timeout starting Chromium:\n${stderr}`)); }
      }, 15_000);
      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
        const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m && !settled) { settled = true; clearTimeout(timer); resolve(m[1]); }
      });
    });

    const listUrl = browserWsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*/, '/json/list');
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

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++msgId;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    const waitEvent = (method, timeoutMs = 20_000) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), timeoutMs);
        const set = listeners.get(method) || new Set();
        const handler = (params) => { clearTimeout(timer); set.delete(handler); resolve(params); };
        set.add(handler);
        listeners.set(method, set);
      });
    const evalJson = async (expr) => {
      const res = await send('Runtime.evaluate', { expression: `JSON.stringify((${expr}) ?? null)`, returnByValue: true, awaitPromise: true });
      if (res.exceptionDetails) throw new Error(`Page error: ${JSON.stringify(res.exceptionDetails)}`);
      return res.result.value === undefined ? null : JSON.parse(res.result.value);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Performance.enable');
    await send('HeapProfiler.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: PRELOAD_INSTRUMENTATION });

    async function sampleSnapshot() {
      await send('HeapProfiler.collectGarbage');
      const { metrics } = await send('Performance.getMetrics');
      const map = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
      const pageState = await evalJson('({ timers: window.__a2.activeTimerCount(), frames: window.__a2.drainFrames() })');
      const rss = readProcessTreeRssKiB(proc.pid);
      return {
        jsHeapUsedMiB: Math.round(((map.JSHeapUsedSize || 0) / (1024 * 1024)) * 100) / 100,
        jsHeapTotalMiB: Math.round(((map.JSHeapTotalSize || 0) / (1024 * 1024)) * 100) / 100,
        domNodes: map.Nodes || 0,
        eventListeners: map.JSEventListeners || 0,
        activeTimers: pageState.timers,
        rssMiB: rss ? rss.rssMiB : null,
        processCount: rss ? rss.processCount : null,
        frameStats: summarizeDurations(pageState.frames),
      };
    }

    // 1. Cold start (wait > 3000ms entrance animation so sit phase is purely idle)
    const loaded = waitEvent('Page.loadEventFired');
    const tLoad0 = performance.now();
    await send('Page.navigate', { url });
    await loaded;
    await sleep(3_400);
    const loadMs = Math.round(performance.now() - tLoad0);
    const userAgent = await evalJson('navigator.userAgent');
    const coldStart = await sampleSnapshot();
    coldStart.loadSettleMs = loadMs;

    // 2. Sit (idle)
    await evalJson('window.__a2.resetFrames()');
    await sleep(profile.sitMs);
    const sit = await sampleSnapshot();

    // 3. Continuous deterministic typing (keys + occasional chords)
    await evalJson('window.__a2.resetFrames()');
    const keySeq = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL', 'KeyP', 'Space', 'Enter', 'Backspace', 'KeyQ', 'KeyO', 'ArrowRight'];
    const stepMs = 110;
    const steps = Math.floor(profile.typingMs / stepMs);
    for (let i = 0; i < steps; i++) {
      const code = keySeq[i % keySeq.length];
      const chord = i % 5 === 0 ? 'ShiftLeft' : null;
      await evalJson(`(() => {
        if (${JSON.stringify(chord)}) window.dispatchEvent(new KeyboardEvent('keydown', { code: ${JSON.stringify(chord)} }));
        window.dispatchEvent(new KeyboardEvent('keydown', { code: ${JSON.stringify(code)} }));
        return true;
      })()`);
      await sleep(55);
      await evalJson(`(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { code: ${JSON.stringify(code)} }));
        if (${JSON.stringify(chord)}) window.dispatchEvent(new KeyboardEvent('keyup', { code: ${JSON.stringify(chord)} }));
        return true;
      })()`);
      await sleep(stepMs - 55);
    }
    await sleep(500);
    const typing = await sampleSnapshot();

    // 4. Character switching (bidirectional)
    await evalJson('window.__a2.resetFrames()');
    let targetChar = '布布';
    for (let c = 0; c < profile.switchCycles; c++) {
      await evalJson(`(() => {
        const input = document.querySelector('input[name="character"][value="${targetChar}"]');
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      await sleep(5_000); // > 4720ms switch animation
      targetChar = targetChar === '布布' ? '一二' : '布布';
    }
    const switching = await sampleSnapshot();

    // 5. Hide / restore cycles
    await evalJson('window.__a2.resetFrames()');
    for (let c = 0; c < profile.hideRestoreCycles; c++) {
      await evalJson('window.__a2.setHidden(true)');
      await sleep(120);
      await evalJson('window.__a2.setHidden(false)');
      await sleep(180);
    }
    const hideRestore = await sampleSnapshot();

    // 6. Post-workload settle
    await evalJson('window.__a2.resetFrames()');
    await sleep(profile.settleMs);
    const settle = await sampleSnapshot();

    return {
      round: roundIndex + 1,
      userAgent,
      phases: { coldStart, sit, typing, switching, hideRestore, settle },
    };
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    proc.kill('SIGTERM');
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

function rangeSummary(values) {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!valid.length) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  const mean = Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 100) / 100;
  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean,
  };
}

function aggregateRounds(rounds) {
  const phaseNames = ['coldStart', 'sit', 'typing', 'switching', 'hideRestore', 'settle'];
  const summary = {};
  for (const phase of phaseNames) {
    summary[phase] = {
      rssMiB: rangeSummary(rounds.map((r) => r.phases[phase].rssMiB)),
      jsHeapUsedMiB: rangeSummary(rounds.map((r) => r.phases[phase].jsHeapUsedMiB)),
      domNodes: rangeSummary(rounds.map((r) => r.phases[phase].domNodes)),
      eventListeners: rangeSummary(rounds.map((r) => r.phases[phase].eventListeners)),
      activeTimers: rangeSummary(rounds.map((r) => r.phases[phase].activeTimers)),
      frameCount: rangeSummary(rounds.map((r) => r.phases[phase].frameStats.count)),
      frameP50Ms: rangeSummary(rounds.map((r) => r.phases[phase].frameStats.p50Ms)),
      frameP95Ms: rangeSummary(rounds.map((r) => r.phases[phase].frameStats.p95Ms)),
      frameMaxMs: rangeSummary(rounds.map((r) => r.phases[phase].frameStats.maxMs)),
    };
  }
  return summary;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const browserBin = findBrowserBinary(opts.browser);
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-a2-build-'));

  try {
    execFileSync('npm', ['run', 'build', '--', '--outDir', buildDir], { cwd: REPO_ROOT, stdio: 'pipe' });
    const { server, url } = await startStaticServer(buildDir);
    try {
      const rounds = [];
      for (let i = 0; i < opts.rounds; i++) {
        rounds.push(await runRound(browserBin, url, PROFILES[opts.profile], i));
      }
      const report = {
        sha,
        date: new Date().toISOString(),
        platform: `${process.platform}-${process.arch}`,
        node: process.version,
        browser: rounds[0]?.userAgent || browserBin,
        profile: opts.profile,
        profileParams: PROFILES[opts.profile],
        roundsCount: opts.rounds,
        scope: 'browser-preview production Vite build (HeadlessChrome process tree VmRSS + CDP Performance.getMetrics + RAF callback timing)',
        summary: aggregateRounds(rounds),
        rounds,
      };
      if (opts.out) fs.writeFileSync(opts.out, JSON.stringify(report, null, 2), 'utf8');
      console.log(JSON.stringify(report, null, 2));
    } finally {
      await new Promise((r) => server.close(r));
    }
  } finally {
    fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
