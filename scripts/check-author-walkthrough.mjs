#!/usr/bin/env node
/**
 * F3: Clean-room author walkthrough E2E verification.
 *
 * Follows docs/character-pack-guide.md step-by-step in an isolated temp workspace:
 *   1. Copies examples/character-packs/sprouts-starter/
 *   2. Renames pack ID, name, members, modifies palette & silhouette coordinates, renames hitArea/action
 *   3. Runs `node scripts/ybpack.mjs validate <dir>` -> PASS
 *   4. Runs `node scripts/ybpack.mjs pack <dir> -o <out.ybpack>` -> PASS
 *   5. Runs `node scripts/ybpack.mjs validate <out.ybpack>` -> PASS
 *   6. Confirms CLI rejects disallowed extra file (`ERR_ARCHIVE_ENTRY`) and bad path command (`ERR_INVALID_PATH_COMMAND`)
 *   7. Loads the packed `.ybpack` via `createVectorPackRuntime` in HeadlessChrome, draws both members,
 *      verifies non-empty pixels & renamed `leaf_tip` hit area
 *   8. Confirms production `src/` contains zero references to `examples/character-packs`
 *
 * Usage:
 *   node scripts/check-author-walkthrough.mjs [--browser <path>]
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

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function runCli(args, expectOk = true) {
  try {
    const stdout = execFileSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'ybpack.mjs'), ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (!expectOk) throw new Error(`Expected ybpack ${args.join(' ')} to fail, but succeeded:\n${stdout}`);
    return { ok: true, output: stdout };
  } catch (err) {
    if (expectOk) {
      throw new Error(`ybpack ${args.join(' ')} failed unexpectedly:\n${err.stdout || ''}\n${err.stderr || ''}`);
    }
    return { ok: false, output: `${err.stdout || ''}\n${err.stderr || ''}` };
  }
}

function assertNoExamplesInSrc() {
  const srcRoot = path.join(REPO_ROOT, 'src');
  const hits = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const text = fs.readFileSync(full, 'utf8');
        if (text.includes('examples/character-packs')) hits.push(path.relative(REPO_ROOT, full));
      }
    }
  }
  walk(srcRoot);
  assert(hits.length === 0, `Production src/ must not reference examples/character-packs: ${hits.join(', ')}`);
}

async function verifyRenderInChrome(browserPath, manifest, models) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-f3-chrome-'));
  const entryTs = path.join(tmpDir, 'entry.ts');
  const bundleJs = path.join(tmpDir, 'bundle.js');
  const rel = (p) => JSON.stringify(path.join(REPO_ROOT, p));
  fs.writeFileSync(
    entryTs,
    `
import { CharacterRuntimeHost } from ${rel('src/characters/runtime')};
import { createVectorPackRuntime } from ${rel('src/characters/vector/runtime')};
import { mouseHomeFor } from ${rel('src/mouse')};
export { CharacterRuntimeHost, createVectorPackRuntime, mouseHomeFor };
`,
    'utf8',
  );
  execFileSync(
    path.join(REPO_ROOT, 'node_modules', '.bin', 'esbuild'),
    [entryTs, '--bundle', '--format=iife', '--global-name=F3', '--target=es2022', `--outfile=${bundleJs}`],
    { cwd: REPO_ROOT, stdio: 'pipe' },
  );

  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      fs.createReadStream(bundleJs).pipe(res);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body><canvas id="c" width="600" height="500"></canvas><script src="/bundle.js"></script></body></html>');
  });

  let chrome;
  let ws;
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}`;
    chrome = await launchChrome(browserPath);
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
    return await evalJson(`
      const pack = ${JSON.stringify({ manifest, models })};
      const rt = F3.createVectorPackRuntime(pack);
      const host = new F3.CharacterRuntimeHost(rt, 'clover_a');
      const canvas = document.getElementById('c');
      const ctx = canvas.getContext('2d');
      const home = F3.mouseHomeFor('87');
      const frame = (memberId) => ({
        memberId,
        nowMs: 1000,
        facing: 'left',
        workstation: { mouse: { x: home.x, y: home.y }, mouseButtons: { left: 0, right: 0, middle: 0 }, keyboardLayout: '87', devicesFacePet: false, pressDepths: new Map() },
        leftPaw: null, rightPaw: null, headRub: { x: 0, y: 0, amount: 0 }, sweat: null, cleanFrame: true, transition: null, activeAction: null,
      });
      ctx.clearRect(0, 0, 600, 500);
      const regionsA = host.draw(ctx, frame('clover_a'));
      const dataA = ctx.getImageData(0, 0, 600, 500).data;
      let nonTransparentA = 0;
      for (let i = 3; i < dataA.length; i += 4) if (dataA[i] > 0) nonTransparentA += 1;

      host.selectMember('clover_b');
      ctx.clearRect(0, 0, 600, 500);
      const regionsB = host.draw(ctx, frame('clover_b'));
      const dataB = ctx.getImageData(0, 0, 600, 500).data;
      let diffAB = 0;
      for (let i = 0; i < dataA.length; i += 4) {
        if (dataA[i] !== dataB[i] || dataA[i + 1] !== dataB[i + 1] || dataA[i + 2] !== dataB[i + 2] || dataA[i + 3] !== dataB[i + 3]) diffAB += 1;
      }
      host.dispose();
      return {
        nonTransparentA,
        diffAB,
        hitIdsA: regionsA.map((r) => r.id),
        hitIdsB: regionsB.map((r) => r.id),
      };
    `);
  } finally {
    ws?.close();
    await chrome?.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  let browserPath = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--browser' && args[i + 1]) browserPath = args[++i];
  }
  const resolvedBrowser = findBrowserBinary(browserPath);

  // 0. Starter pack itself passes offline validation
  const starterDir = path.join(REPO_ROOT, 'examples', 'character-packs', 'sprouts-starter');
  runCli(['validate', starterDir], true);
  assertNoExamplesInSrc();

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-f3-walkthrough-'));
  try {
    // 1. Copy starter pack into a fresh working folder
    const authorDir = path.join(workDir, 'my-clover-pack');
    fs.cpSync(starterDir, authorDir, { recursive: true });

    // 2. Rename pack, members, palette, silhouette, and hitArea/action per guide
    const manifestPath = path.join(authorDir, 'manifest.json');
    const modelAPath = path.join(authorDir, 'characters', 'a.json');
    const modelBPath = path.join(authorDir, 'characters', 'b.json');

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.id = 'author.clover';
    manifest.name = '三叶草搭档';
    manifest.version = '1.0.1';
    manifest.author = 'CleanRoomAuthor';
    manifest.members[0].id = 'clover_a';
    manifest.members[0].name = '青青';
    manifest.members[1].id = 'clover_b';
    manifest.members[1].name = '翠翠';
    manifest.members[0].actions[0].id = 'pull_leaf';
    manifest.members[0].actions[0].label = '扯叶片';
    manifest.members[0].actions[0].triggers[0].area = 'leaf_tip';
    manifest.handoffs[0].from = 'clover_a';
    manifest.handoffs[0].to = 'clover_b';
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const modelA = JSON.parse(fs.readFileSync(modelAPath, 'utf8'));
    modelA.palette.leaf = '#3fa34d';
    modelA.layers[0].shapes[0].commands[1] = ['Q', 28, 130, 20, 102]; // modified silhouette
    modelA.hitAreas[0].id = 'leaf_tip';
    fs.writeFileSync(modelAPath, `${JSON.stringify(modelA, null, 2)}\n`, 'utf8');
    const modelB = JSON.parse(fs.readFileSync(modelBPath, 'utf8'));

    // 3–5. Validate dir -> Pack .ybpack -> Validate .ybpack
    const dirVal = runCli(['validate', authorDir], true);
    assert(dirVal.output.includes('author.clover'), `Unexpected validate output: ${dirVal.output}`);

    const outYbpack = path.join(workDir, 'author.clover-1.0.1.ybpack');
    const packRes = runCli(['pack', authorDir, '-o', outYbpack], true);
    assert(fs.existsSync(outYbpack) && packRes.output.includes('PASS ybpack pack'), `Pack failed: ${packRes.output}`);

    const zipVal = runCli(['validate', outYbpack], true);
    assert(zipVal.output.includes('author.clover') && zipVal.output.includes('archive='), `Archive validate failed: ${zipVal.output}`);

    // 6. Negative CLI checks (extra file & invalid path command)
    const badDir1 = path.join(workDir, 'bad-extra');
    fs.cpSync(authorDir, badDir1, { recursive: true });
    fs.writeFileSync(path.join(badDir1, 'preview.png'), Buffer.from([1, 2, 3]));
    const neg1 = runCli(['validate', badDir1], false);
    assert(neg1.output.includes('ERR_ARCHIVE_ENTRY'), `Expected ERR_ARCHIVE_ENTRY, got:\n${neg1.output}`);

    const badDir2 = path.join(workDir, 'bad-cmd');
    fs.cpSync(authorDir, badDir2, { recursive: true });
    const badModel = JSON.parse(fs.readFileSync(path.join(badDir2, 'characters', 'a.json'), 'utf8'));
    badModel.layers[0].shapes[0].commands[1] = ['H', 90];
    fs.writeFileSync(path.join(badDir2, 'characters', 'a.json'), JSON.stringify(badModel), 'utf8');
    const neg2 = runCli(['validate', badDir2], false);
    assert(neg2.output.includes('ERR_INVALID_PATH_COMMAND'), `Expected ERR_INVALID_PATH_COMMAND, got:\n${neg2.output}`);

    // 7. Render the author-customized pack in HeadlessChrome
    const render = await verifyRenderInChrome(resolvedBrowser, manifest, {
      'characters/a.json': modelA,
      'characters/b.json': modelB,
    });
    assert(render.nonTransparentA > 1000, `Rendered canvas looks empty: ${JSON.stringify(render)}`);
    assert(render.diffAB > 100, `Members clover_a and clover_b should render distinct silhouettes: ${JSON.stringify(render)}`);
    assert(render.hitIdsA.includes('leaf_tip'), `Renamed hit area leaf_tip missing: ${JSON.stringify(render.hitIdsA)}`);

    console.log(
      `PASS author walkthrough (F3): starter validated, customized pack author.clover packed (${fs.statSync(outYbpack).size}B) & validated, negative CLI checks passed, HeadlessChrome rendered (${render.nonTransparentA}px, diffAB=${render.diffAB}px, hitAreas=[${render.hitIdsA.join(',')}])`,
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
