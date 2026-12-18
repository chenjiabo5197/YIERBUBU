import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findBrowserBinary(explicitPath) {
  explicitPath ??= process.env.BROWSER_BIN;
  if (explicitPath) {
    if (!fs.existsSync(explicitPath)) {
      throw new Error(`Specified browser does not exist: ${explicitPath}`);
    }
    return explicitPath;
  }

  const candidates = [];

  // 1. Playwright cached Chromium (Linux/macOS/Windows)
  const home = os.homedir();
  const pwRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(home, '.cache', 'ms-playwright'),
    path.join(home, 'Library', 'Caches', 'ms-playwright'),
    path.join(process.env.LOCALAPPDATA || '', 'ms-playwright'),
  ].filter(Boolean);

  for (const root of pwRoots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs.readdirSync(root).filter((d) => d.startsWith('chromium-') || d.startsWith('chromium_headless_shell-'));
    // Prefer full chromium over headless_shell, newest revision first.
    dirs.sort((a, b) => {
      const aFull = a.startsWith('chromium-') ? 0 : 1;
      const bFull = b.startsWith('chromium-') ? 0 : 1;
      if (aFull !== bFull) return aFull - bFull;
      return b.localeCompare(a, undefined, { numeric: true });
    });
    for (const dir of dirs) {
      for (const rel of [
        'chrome-linux64/chrome',
        'chrome-linux/chrome',
        'chrome-headless-shell-linux64/chrome-headless-shell',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
        'chrome-win64/chrome.exe',
        'chrome-win/chrome.exe',
        'chrome-headless-shell-win64/chrome-headless-shell.exe',
      ]) {
        candidates.push(path.join(root, dir, rel));
      }
    }
  }

  // 2. System Chrome / Chromium / Edge
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    try {
      const resolved = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (resolved) candidates.push(resolved);
    } catch {
      // not on PATH
    }
  }
  candidates.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  );

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    'No Chromium/Chrome/Edge binary found. Install Playwright Chromium or set BROWSER_BIN / --browser <path>.',
  );
}

// --remote-debugging-port=0 writes the selected port into the fresh profile.
// Some browser builds only announce it on a console stream.
function waitForDevTools(proc, profile) {
  const portFile = path.join(profile, 'DevToolsActivePort');
  let output = '';
  return new Promise((resolve, reject) => {
    function fail(reason) {
      cleanup();
      reject(new Error(`Chrome startup failed (${proc.spawnfile}): ${reason}\n${output.trim() || 'No browser output.'}`));
    }
    function ready(port) {
      cleanup();
      resolve(Number(port));
    }
    const onError = error => fail(error.message);
    const onExit = (code, signal) => fail(`exited before DevTools was ready (${signal ?? 'code ' + code})`);
    const onData = chunk => {
      output = (output + chunk).slice(-8192);
      const match = output.match(/DevTools listening on ws:\/\/[^/\s]+:(\d+)\//);
      if (match) ready(match[1]);
    };
    proc.once('error', onError);
    proc.once('exit', onExit);
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    const poll = setInterval(() => {
      try {
        const match = fs.readFileSync(portFile, 'utf8').match(/^(\d+)\r?\n/);
        if (match) ready(match[1]);
      } catch (error) {
        if (error.code !== 'ENOENT') fail(error.message);
      }
    }, 100);
    const timeout = setTimeout(() => fail('no DevTools port after 30s'), 30_000);
    function cleanup() {
      clearInterval(poll);
      clearTimeout(timeout);
      proc.off('error', onError);
      proc.off('exit', onExit);
      proc.stdout.off('data', onData);
      proc.stderr.off('data', onData);
    }
  });
}

export async function launchChrome(browserPath, extraArgs = []) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-chrome-'));
  let proc;
  let closed;
  async function close() {
    if (proc?.pid) {
      // Let Chrome flush its profile. Child processes can hold the pipes open
      // and finish writing Default/ after the main process emits 'exit'.
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGTERM');
      const timeout = setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
        proc.stdout.destroy();
        proc.stderr.destroy();
      }, 5000);
      await closed;
      clearTimeout(timeout);
    }
    try {
      await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      if (!['ENOTEMPTY', 'EBUSY', 'EPERM'].includes(error.code)) throw error;
      console.warn(`Chrome profile still in use after cleanup retries: ${error.message}`);
    }
  }
  try {
    proc = spawn(browserPath, [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
      `--user-data-dir=${profile}`, ...extraArgs, 'about:blank',
    ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    closed = new Promise(resolve => proc.once('close', resolve));
    const port = await waitForDevTools(proc, profile);
    return { port, close };
  } catch (error) {
    await close();
    throw error;
  }
}
