#!/usr/bin/env node
/**
 * E2 & E3: Headless Chromium UI verification for settings.html, pet-menu.html, and index.html.
 *
 * Tests the REAL production Vite build (no source code forks) in HeadlessChrome:
 *   1. E2 Browser mode (no window.__TAURI__):
 *      - index.html renders builtin canvas without errors
 *      - settings.html hides #character-packs-panel (does not expose unavailable import controls)
 *   2. E2 Desktop mode (settings.html with mocked window.__TAURI__):
 *      - Renders installed external packs with pure text (XSS payload renders literally, 0 injected tags)
 *      - Handles very long pack/member names & duplicate member display names across packs cleanly
 *      - Checks minimum settings viewport width (360px): no horizontal overflow (scrollWidth <= clientWidth)
 *      - Distinct (packId, memberId) buttons send exact request_character_selection payload
 *      - Displays capability tags, pending hidden-window status ("显示桌宠后生效"), fallback reason, errors
 *      - Active pack uninstall button is disabled ("使用中"); switching to builtin re-enables & completes uninstall
 *      - Changing opacity / keyboardLayout does NOT reset active external pack back to builtin
 *      - Keyboard focusability & aria-pressed semantics
 *   3. E3 Custom pet menu (pet-menu.html with mocked window.__TAURI__):
 *      - Builtin mode: warm/cool theme, 3-level categorized submenu intact, exclusive action label flips
 *      - External member with 0 menu actions: #interact-trigger hidden, layout width collapses to root-only
 *      - External member with custom actions: #interact-trigger visible, #submenu-custom-interact populated,
 *        clicking emits close_pet_menu with { interactAction: { actionId, selectionVersion } }
 *      - Text scaling simulation (150% font size): 3-level menu fits measured layout without clipping
 *
 * Usage:
 *   node scripts/check-desktop-ui.mjs [--browser <path>]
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

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.join(rootDir, rel);
      if (!fullPath.startsWith(rootDir) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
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

async function withPage(port, width, height, initScript, fn) {
  const createResp = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
  const target = await createResp.json();
  const cdp = new CdpClient(target.webSocketDebuggerUrl);
  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    if (initScript) {
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript });
    }
    const evalJson = async (expression) => {
      const res = await cdp.send('Runtime.evaluate', {
        expression: `(async () => { ${expression} })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text;
        throw new Error(`Page eval failed: ${text}`);
      }
      return res.result?.value;
    };
    const goto = async (url) => {
      await cdp.send('Page.navigate', { url });
      await evalJson(`
        await new Promise((resolve) => {
          if (document.readyState === 'complete') return setTimeout(resolve, 60);
          window.addEventListener('load', () => setTimeout(resolve, 60), { once: true });
        });
      `);
    };
    return await fn({ cdp, goto, evalJson });
  } finally {
    cdp.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

// Exercise the production index entry point. Only the desktop IPC, clock and
// pointer capture are simulated. Observe the actual canvas, never call the runtime.
function installPetMock(pack) {
  const handlers = {};
  let ready;
  const startup = new Promise(resolve => { ready = resolve; });
  let version = 1;
  const packId = pack?.manifest.id ?? 'builtin.yierbubu';
  const prefs = {
    character: '一二', devicesFacePet: false, keyProjection: !pack, opacity: 100,
    accessories: pack ? {
      [packId + ':leaf:hat']: { enabled: true, variant: 'red' },
      [packId + ':bud:hat']: { enabled: true, variant: 'blue' },
    } : { 'builtin:airpodsMax': { enabled: true } },
  };
  const selection = memberId => ({ packId, memberId });
  const emit = (name, payload) => handlers[name]({ payload });
  const confirmations = [];
  window.__TAURI__ = {
    window: { getCurrentWindow: () => ({ listen: async (key, handler) => { handlers[key] = handler; } }) },
    core: { async invoke(command, args) {
      if (command === 'get_pet_settings') {
        await startup;
        return { preferences: prefs, inputEnabled: true, characterSelection: selection(pack ? 'leaf' : 'yier'), selectionVersion: version };
      }
      if (command === 'load_character_pack') return pack;
      if (command === 'set_character_selection') {
        if (args.requestSeq !== version) throw new Error('Bad request sequence');
        const snapshot = { ...args, version: ++version };
        emit('pet-character-selection', snapshot);
        return snapshot;
      }
      if (command === 'confirm_pet_exit') confirmations.push(performance.now());
    } },
  };
  window.runPetChecks = async () => {
    const check = (value, message) => { if (!value) throw new Error(message + ' at ' + now); };
    let now = 1000;
    let seq = 0;
    const tasks = new Map();
    performance.now = () => now;
    window.setTimeout = (fn, ms) => {
      tasks.set(++seq, { at: now + ms, fn });
      return seq;
    };
    window.requestAnimationFrame = fn => setTimeout(() => fn(now), 16);
    window.cancelAnimationFrame = window.clearTimeout = key => tasks.delete(key);
    function tick(ms) {
      const until = now + ms;
      let count = 0;
      while (tasks.size) {
        const [id, job] = [...tasks].sort((a, b) => a[1].at - b[1].at)[0];
        if (job.at > until) break;
        check(++count < 10000, 'Timer spin');
        tasks.delete(id);
        now = job.at;
        job.fn();
      }
      now = until;
    }
    const canvas = document.querySelector('#bear-scene');
    canvas.setPointerCapture = () => {};
    const ctx = canvas.getContext('2d');
    const clear = ctx.clearRect.bind(ctx);
    const transform = ctx.transform.bind(ctx);
    const fill = ctx.fill.bind(ctx);
    let frames = 0;
    let matrices = [];
    let hats = [];
    ctx.clearRect = (...args) => { frames++; matrices = []; hats = []; clear(...args); };
    ctx.transform = (...args) => { matrices.push(args); transform(...args); };
    if (pack) ctx.fill = (...args) => {
      if (ctx.fillStyle === '#f30123' || ctx.fillStyle === '#3102ff') hats.push(ctx.fillStyle);
      fill(...args);
    };
    // A scale of 1 and a seat at (120,150) put the model origin at (180,168).
    const translated = dy => matrices.some(([a, , , d, x, y]) =>
      a === 1 && d === 1 && x === 180 && Math.abs(y - 168 - dy) < 0.01);
    const settle = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };
    const switchTo = async memberId => {
      emit('pet-activate-selection', { requestSeq: version, selection: selection(memberId) });
      await settle();
    };
    if (!pack) {
      // Force a daytime phone idle and skip random short actions.
      Date.prototype.getHours = () => 12;
      Math.random = () => 0.9;
      ready();
      await settle();
      const label = () => canvas.getAttribute('aria-label');
      const wearing = member => check(label() === member + '戴着耳机坐在键盘和鼠标前', 'Expected headphones, got ' + label());
      // A compatible action can start while putting on headphones. Its timer must survive.
      tick(3100);
      check(label().includes('戴上耳机'), 'Startup did not begin putting on headphones');
      emit('pet-interact', 'tea');
      tick(2000);
      check(label().includes('喝热茶'), 'Compatible action did not start');
      tick(6000);
      wearing('一二');

      // Track the silver band in canvas coordinates, including its motion after contact.
      const stroke = ctx.stroke;
      let bandY;
      ctx.stroke = function (...args) {
        if (this.strokeStyle === '#f2f4f8' && this.lineWidth === 6) {
          bandY = this.getTransform().transformPoint({ x: 119, y: 91 }).y / canvas.height;
        }
        return stroke.apply(this, args);
      };
      emit('pet-interact', 'headStack');
      check(label().includes('叠叠乐'), 'Head stack waited for a separate take-off');
      tick(620);
      check(bandY > 0 && bandY < 0.6, 'Headphones missing during peek');
      const wornY = bandY;
      tick(180);
      check(bandY > wornY + 0.15, 'Visitor did not knock headphones down toward the keyboard');
      tick(260);
      bandY = undefined;
      tick(500);
      check(bandY === undefined, 'Headphones returned before landing');
      ctx.stroke = stroke;
      // Sample the middle of each 80 ms slot, starting at 1520 + 40 ms.
      const painted = [];
      const firstStackFrame = frames;
      const drawImage = ctx.drawImage;
      ctx.drawImage = () => { throw new Error('Head stack must use vector paths'); };
      for (let i = 0; i < 36; i++) {
        if (i) tick(80);
        painted.push(canvas.toDataURL());
      }
      ctx.drawImage = drawImage;
      check(frames - firstStackFrame === 35, 'Head stack redrew between poses');
      check(new Set(painted.slice(0, 5)).size === 5, 'Missing head stack poses');
      check(painted.every((p, i) => p === painted[i % 6]), 'Head stack timing drifted');
      tick(1300);
      check(label().includes('戴上耳机'), 'Headphones did not resume after the visitor left');
      tick(2000);
      wearing('一二');

      // A new menu choice waits for the entire exit, including the return to the wall.
      emit('pet-interact', 'headStack');
      tick(800);
      emit('pet-interact', 'tea');
      check(label().includes('叠叠乐'), 'Menu interrupted the falling headset');
      tick(4100);
      emit('pet-interact', 'cheekRub');
      tick(500);
      check(!label().includes('揉脸') && !label().includes('喝热茶'), 'Menu interrupted the return jump');
      tick(300);
      check(label().includes('正在揉脸'), 'Last menu choice did not run after head stack');
      tick(9000);
      wearing('一二');

      emit('pet-interact', 'cheekRub');
      check(label().includes('摘下耳机'), 'Manual action skipped take-off');
      // Take-off ends at 1550 ms. Input at 1551 ms precedes the next 16 ms frame.
      tick(1551);
      emit('pet-input', { kind: 'activity' });
      tick(32);
      check(label().includes('正在揉脸'), 'Manual action was lost or interrupted by putting headphones back on');
      tick(9000);
      wearing('一二');
      emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: true });
      check(document.querySelector('#key-projections').childElementCount > 0, 'Manual action kept keyboard locked');
      emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: false });
      tick(500);

      // Simulate Win+L lock screen where key-up is lost and backend emits reset.
      emit('pet-input', { kind: 'backgroundKey', code: 'MetaLeft', down: true });
      emit('pet-input', { kind: 'backgroundKey', code: 'KeyL', down: true });
      tick(120);
      check(document.querySelector('#press-status').textContent.includes('按下'), 'Expected held key status before reset');
      emit('pet-input', { kind: 'reset' });
      tick(16);
      check(document.querySelector('#press-status').textContent === '', 'Reset did not clear stuck lock-screen keys');
      await switchTo('bubu');
      tick(300);
      check(label().includes('摘下耳机'), 'Switch skipped take-off');
      await switchTo('yier');
      tick(9000);
      wearing('一二');

      // Hold MetaLeft across a character-switch headphone take-off (which blocks input
      // without clearing held keys) and send reset mid-transition.
      emit('pet-input', { kind: 'backgroundKey', code: 'MetaLeft', down: true });
      tick(32);
      await switchTo('bubu');
      tick(300);
      check(label().includes('摘下耳机'), 'Switch skipped take-off');
      emit('pet-input', { kind: 'reset' });
      // Once take-off completes and handoff starts, input is unblocked before put-on runs.
      tick(1400);
      check(!document.querySelector('#press-status').textContent.includes('按下'), 'Unexpected press status before re-press');
      emit('pet-input', { kind: 'backgroundKey', code: 'MetaLeft', down: true });
      check(
        document.querySelector('#press-status').textContent.includes('按下'),
        'Reset during headphone transition did not clear held key',
      );
      emit('pet-input', { kind: 'backgroundKey', code: 'MetaLeft', down: false });
      tick(9000);
      wearing('布布');

      // Changing the preference during the peek must not start a second take-off or put-on.
      emit('pet-interact', 'headStack');
      tick(550);
      emit('pet-preferences', { ...prefs, accessories: { 'builtin:airpodsMax': { enabled: false } } });
      tick(250);
      check(label().includes('叠叠乐'), 'Accessory preference interrupted the peek');
      tick(7000);
      check(label() === '布布坐在键盘和鼠标前', 'Disabled headphones came back');
      emit('pet-preferences', prefs);
      tick(2200);
      wearing('布布');

      emit('pet-input', { kind: 'activity' });
      tick(125000);
      check(label().includes('玩手机'), 'Long idle did not start, got ' + label());
      emit('pet-input', { kind: 'activity' });
      tick(4000);
      wearing('布布');

      // After cooldown, a roll at the 50% threshold must skip the entire idle period.
      tick(55000);
      emit('pet-input', { kind: 'activity' });
      Math.random = () => 0.5;
      for (let elapsed = 0; elapsed < 45000; elapsed += 1000) {
        tick(1000);
        wearing('布布');
      }
      const triggerRandomStack = () => {
        emit('pet-input', { kind: 'activity' });
        Math.random = () => 0.4; // Pass the shared roll and pick headStack in [4/13, 6/13).
        tick(24999);
        wearing('布布');
        tick(1);
        for (let elapsed = 25000; elapsed < 45000 && !label().includes('叠叠乐'); elapsed += 100) tick(100);
        check(label().includes('叠叠乐'), 'Idle did not trigger head stack');
        Math.random = () => 0.9;
      };
      triggerRandomStack();
      tick(1000);
      emit('pet-input', { kind: 'activity' });
      emit('pet-input', { kind: 'mouse', dx: 30, dy: 10 });
      tick(1600);
      emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: true });
      check(label().includes('叠叠乐'), 'Input interrupted a random head stack');
      check(!document.querySelector('#key-projections').childElementCount, 'Typing leaked into head stack');
      emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: false });
      tick(2200);
      emit('pet-input', { kind: 'activity' });
      tick(300);
      check(!label().includes('戴上耳机'), 'Input skipped the return jump');
      tick(2600);
      wearing('布布');

      // Input during the peek must not cancel the swat or override the accessory preference.
      tick(90000);
      emit('pet-input', { kind: 'activity' });
      tick(90000);
      triggerRandomStack();
      tick(400);
      emit('pet-preferences', { ...prefs, accessories: { 'builtin:airpodsMax': { enabled: false } } });
      emit('pet-input', { kind: 'activity' });
      tick(3000);
      check(label().includes('叠叠乐'), 'Activity interrupted the peek');
      tick(2500);
      check(label() === '布布坐在键盘和鼠标前', 'Head stack ignored disabled headphones');
      emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: true });
      check(document.querySelector('#key-projections').childElementCount > 0, 'Head stack kept keyboard locked');
      emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: false });
      emit('pet-preferences', prefs);
      tick(2200);
      wearing('布布');

      emit('pet-interact', 'stretch');
      tick(500);
      emit('pet-interact', 'tea');
      tick(2000);
      check(label().includes('喝热茶'), 'Superseded action displaced the new menu selection');
      tick(6000);
      wearing('布布');

      emit('pet-interact', 'headStack');
      tick(500);
      emit('pet-interact', 'tea');
      await switchTo('yier');
      tick(3600);
      check(label().includes('叠叠乐'), 'Handoff interrupted head stack');
      tick(1700);
      check(label().includes('正在交接给一二'), 'Handoff did not start after head stack');
      tick(7000);
      wearing('一二');

      emit('pet-interact', 'headStack');
      tick(800);
      emit('pet-exit');
      tick(3000);
      check(confirmations.length === 1, 'Exit replayed take-off after the headphones were knocked off');
      return frames;
    }
    ready();
    await settle();
    check(translated(21), 'Missing external entrance');
    tick(480);
    check(!translated(21), 'Entrance did not finish');
    tick(1040);
    check(translated(17), 'Random action did not run');
    emit('pet-input', { kind: 'activity' });
    tick(48);
    check(translated(17), 'Input interrupted a protected random timeline');
    tick(1112);
    check(!translated(17), 'Random action ignored cooldown');
    const beforeBlink = frames;
    tick(130);
    check(frames > beforeBlink + 2, 'No blink while sitting still');
    tick(1800);
    check(translated(13), 'Idle threshold ignored');
    tick(500);
    check(translated(13), 'Looping idle ended');
    emit('pet-input', { kind: 'activity' });
    tick(48);
    check(!translated(13), 'Input did not stop idle');
    emit('pet-interact', { actionId: 'nod', version });
    tick(48);
    check(translated(19), 'Menu action missing');
    emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: true });
    tick(48);
    check(!translated(19), 'Keyboard did not interrupt menu action');
    emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: false });
    tick(300);
    const pointer = (type, dx = 0) => {
      const rect = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, isPrimary: true, pointerType: 'mouse', bubbles: true,
        button: 0, buttons: type === 'pointerup' ? 0 : 1,
        clientX: rect.left + (360 + dx) * rect.width / 600,
        clientY: rect.top + 218 * rect.height / 500,
      }));
    };
    emit('pet-interact', { actionId: 'wave', version });
    tick(48);
    pointer('pointerdown');
    pointer('pointerup');
    emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: true });
    emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: false });
    emit('pet-interact', { actionId: 'wave', version });
    emit('pet-interact', { actionId: 'nod', version });
    tick(144);
    check(translated(15), 'Input or another menu action interrupted a protected timeline');
    tick(128);
    check(translated(19), 'Last queued menu action did not start after the timeline');
    emit('pet-input', { kind: 'activity' });
    pointer('pointerdown');
    pointer('pointerup');
    tick(48);
    check(translated(23), 'Click action missing');
    tick(300);
    pointer('pointerdown');
    tick(448);
    check(translated(25), 'Hold action missing');
    pointer('pointerup');
    tick(300);
    pointer('pointerdown');
    pointer('pointermove', 16);
    tick(48);
    check(translated(16), 'Drag ignored model scale');
    pointer('pointerup', 16);
    tick(300);
    check(hats.join() === '#f30123', 'Outgoing accessory missing before handoff');
    emit('pet-interact', { actionId: 'wave', version });
    emit('pet-interact', { actionId: 'nod', version });
    await switchTo('bud');
    tick(160);
    check(translated(15), 'Handoff interrupted a protected timeline');
    tick(320);
    check(translated(-18), 'Missing directional handoff');
    check(hats.join() === '#f30123,#3102ff', 'Handoff mixed member colors or lost the partner accessory');
    tick(400);
    check(canvas.getAttribute('aria-label') === '小芽' && !translated(-18), 'Handoff did not finish');
    check(hats.join() === '#3102ff', 'Incoming accessory missing after handoff');
    const idleFrames = frames;
    tick(4200);
    check(frames > idleFrames && frames < idleFrames + 24, 'Zero-action member must blink and sleep between blinks');
    const reminder = { enabled: true, minutes: 1, condition: 'interval' };
    emit('pet-preferences', { ...prefs, keyProjection: true, restReminder: reminder });
    tick(63048);
    const button = document.querySelector('#rest-reminder-acknowledge');
    check(!button.hidden, 'Zero-action member lost the rest prompt');
    emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: true });
    check(document.querySelector('#key-projections').childElementCount > 0, 'Rest prompt locked keyboard input');
    emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: false });
    button.click();
    check(button.hidden, 'Zero-action acknowledgement failed');
    await switchTo('leaf');
    check(translated(0) && !translated(21), 'Unregistered reverse direction must switch immediately');
    emit('pet-preferences', { ...prefs, restReminder: reminder });
    emit('pet-input', { kind: 'backgroundKey', code: 'KeyA', down: true });
    tick(60048);
    check(translated(27), 'Rest start hook missing');
    tick(3000);
    check(!button.hidden, 'Rest button missing');
    button.click();
    tick(48);
    check(button.hidden && translated(29), 'Rest acknowledgement hook missing');
    const start = now;
    emit('pet-exit');
    tick(3000);
    check(!confirmations.length, 'Long exit truncated');
    tick(2100);
    check(confirmations.length === 1 && confirmations[0] - start >= 5000, 'Exit confirmation missing');
    return frames;
  };
}

async function checkPetHost(port, baseUrl) {
  const root = path.join(REPO_ROOT, 'examples/character-packs/sprouts-starter');
  const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
  const manifest = read('manifest.json');
  const models = Object.fromEntries(manifest.members.map(m => [m.model, read(m.model)]));
  for (const model of Object.values(models)) {
    model.accessories = [{
      id: 'hat', label: '帽子', z: 'overlay', layerId: 'head',
      variants: [
        { id: 'red', label: '红', palette: { hat: '#f30123' } },
        { id: 'blue', label: '蓝', palette: { hat: '#3102ff' } },
      ],
      shapes: [{ commands: [['M', 80, 40], ['L', 120, 20], ['L', 160, 40], ['Z']], fill: 'hat' }],
    }];
  }
  manifest.handoffs[0].partnerBehavior = { target: 'head.y', keyframes: [[0, 40], [520, 0]] };
  models['characters/a.json'].scale = 1;
  manifest.members[1].actions = [];
  const action = (id, trigger, dy, duration = 240, loop = false) => ({
    id, triggers: [trigger],
    behavior: { target: 'head.y', keyframes: [[0, dy], [duration, dy]], loop },
  });
  const pointer = gesture => ({ type: 'pointer', area: 'tip', gesture });
  manifest.members[0].actions = [
    action('enter', { type: 'entrance' }, 21, 400),
    action('leave', { type: 'exit' }, 31, 5000),
    action('sway', { type: 'idle', afterMs: 3000, loop: true }, 13),
    { ...action('flick', { type: 'random', intervalMs: 1000, chance: 1, cooldownMs: 9000 }, 17), interruptible: false },
    { ...action('wave', { type: 'menu' }, 15), interruptible: false },
    action('nod', { type: 'menu' }, 19, 240, true),
    action('click', pointer('click'), 23),
    action('hold', pointer('hold'), 25),
    { id: 'drag', triggers: [pointer('drag')], behavior: { bindings: [
      { input: 'drag.dx', range: [0, 40], target: 'head.y', values: [0, 40] },
    ] } },
    action('rest', { type: 'restReminder', phase: 'start' }, 27, 4000),
    action('ack', { type: 'restReminder', phase: 'acknowledge' }, 29),
  ];
  const init = '(' + installPetMock.toString() + ')(' + JSON.stringify({ manifest, models }) + ')';
  await withPage(port, 600, 500, init, async ({ goto, evalJson }) => {
    await goto(baseUrl + '/index.html');
    await evalJson('return window.runPetChecks()');
  });
}

async function runTests(port, baseUrl) {
  const results = [];

  // 1. Browser mode: index.html + settings.html without __TAURI__
  await withPage(port, 600, 500, null, async ({ goto, evalJson }) => {
    await goto(`${baseUrl}/index.html`);
    const info = await evalJson(`
      const canvas = document.querySelector('canvas');
      return { hasCanvas: !!canvas, w: canvas?.width ?? 0, h: canvas?.height ?? 0 };
    `);
    assert(info.hasCanvas && info.w > 0 && info.h > 0, `Browser index.html canvas failed: ${JSON.stringify(info)}`);
    results.push('browser-index-preview');
  });

  await withPage(port, 440, 720, null, async ({ goto, evalJson }) => {
    await goto(`${baseUrl}/settings.html`);
    const info = await evalJson(`
      const panel = document.querySelector('#character-packs-panel');
      const importBtn = document.querySelector('#import-pack-action');
      const radios = [...document.querySelectorAll('input[name="character"]')].map((r) => r.value);
      return {
        panelHidden: panel?.hidden === true,
        panelDisplay: panel ? getComputedStyle(panel).display : null,
        importVisible: importBtn ? importBtn.offsetParent !== null : false,
        radios,
      };
    `);
    assert(info.panelHidden && info.panelDisplay === 'none' && !info.importVisible, `Browser settings must hide pack panel: ${JSON.stringify(info)}`);
    assert(info.radios.includes('一二') && info.radios.includes('布布'), `Builtin radios missing: ${JSON.stringify(info)}`);
    results.push('browser-settings-hides-pack-panel');
  });

  // 2. Desktop mode: settings.html with mocked Tauri API at exact tauri.conf.json minWidth (340px)
  const settingsMockScript = `
    window.__mockState = {
      invokes: [],
      listeners: {},
      selection: { packId: 'example.sprouts', memberId: 'leaf' },
      selectionVersion: 2,
      deferNext: false,
      packs: [
        {
          id: 'example.sprouts',
          name: '超长角色包名称测试_SuperLongCharacterPackTitleForEllipsisOverflowCheck_0123456789',
          version: '1.0.0',
          author: '<img src=x onerror="window.__xss=1">Author',
          members: [
            { id: 'leaf', name: '小叶', supportedTriggers: ['pointer', 'menu', 'idle', 'random'], menuActions: [{ id: 'wiggle', label: '抖叶子' }],
              accessories: [{ id: 'hat', label: '帽子', defaultEnabled: true }, { id: 'bow', label: '蝴蝶结' }] },
            { id: 'bud', name: '超长成员名字测试_SuperLongMemberNameOverflowCheck', supportedTriggers: ['idle'], menuActions: [] }
          ]
        },
        {
          id: 'example.duplicate',
          name: '同名测试包',
          version: '0.2.0',
          author: 'Tester',
          members: [
            { id: 'dup_a', name: '小叶', supportedTriggers: [], menuActions: [] },
            { id: 'dup_b', name: '小豆', supportedTriggers: [], menuActions: [] }
          ]
        }
      ],
      emit(event, payload) {
        for (const fn of (this.listeners[event] || [])) fn({ payload });
      },
    };
    window.__TAURI__ = {
      window: {
        getCurrentWindow() {
          return {
            listen(event, cb) {
              (window.__mockState.listeners[event] ||= []).push(cb);
              return Promise.resolve(() => {});
            }
          };
        }
      },
      core: {
        async invoke(cmd, args) {
          window.__mockState.invokes.push({ cmd, args });
          if (cmd === 'get_pet_settings') {
            return {
              appVersion: '0.3.0',
              preferences: {
                character: '一二',
                scale: 1,
                opacity: 1,
                alwaysOnTop: true,
                keyProjection: true,
                devicesFacePet: true,
                keyboardLayout: '87',
                updateMode: 'manual',
                restReminder: { enabled: false, minutes: 30, condition: 'noFishing' }
              },
              characterSelection: window.__mockState.selection,
              selectionVersion: window.__mockState.selectionVersion,
              selectionFallbackReason: '上次使用的角色包已移除，已切回内置角色。',
              autostart: false,
              gameMode: false,
            };
          }
          if (cmd === 'list_character_packs') {
            return window.__mockState.packs;
          }
          if (cmd === 'request_character_selection') {
            if (window.__mockState.deferNext) {
              window.__mockState.deferNext = false;
              return { status: 'deferred', requestSeq: 10 };
            }
            window.__mockState.selection = args.selection;
            window.__mockState.selectionVersion += 1;
            queueMicrotask(() => {
              window.__mockState.emit('pet-character-selection', {
                selection: window.__mockState.selection,
                version: window.__mockState.selectionVersion,
              });
            });
            return { status: 'dispatched', requestSeq: 11 };
          }
          if (cmd === 'uninstall_character_pack') {
            if (window.__mockState.selection.packId === args.packId) {
              throw { code: 'PACK_IN_USE', message: '该角色包正在使用中' };
            }
            window.__mockState.packs = window.__mockState.packs.filter((p) => p.id !== args.packId);
            return null;
          }
          if (cmd === 'pick_character_pack_file') {
            return '/tmp/fake.ybpack';
          }
          if (cmd === 'install_character_pack') {
            throw { code: 'ARCHIVE_CORRUPT', message: '压缩包损坏', field: 'archive' };
          }
          if (cmd === 'set_pet_preference') {
            queueMicrotask(() => {
              window.__mockState.emit('pet-preferences', {
                character: '一二',
                scale: 1,
                opacity: args.change.kind === 'opacity' ? args.change.value : 1,
                alwaysOnTop: true,
                keyProjection: true,
                devicesFacePet: true,
                keyboardLayout: args.change.kind === 'keyboardLayout' ? args.change.value : '87',
                updateMode: 'manual',
                restReminder: { enabled: false, minutes: 30, condition: 'noFishing' }
              });
            });
            return null;
          }
          return null;
        }
      }
    };
  `;

  await withPage(port, 340, 760, settingsMockScript, async ({ goto, evalJson }) => {
    await goto(`${baseUrl}/settings.html`);
    const initial = await evalJson(`
      await new Promise((r) => setTimeout(r, 80));
      const panel = document.querySelector('#character-packs-panel');
      const cards = [...document.querySelectorAll('.pack-card')];
      const statusEl = document.querySelector('#pack-status');
      const injectedImgs = document.querySelectorAll('#character-pack-list img').length;
      const authorText = cards[0]?.querySelector('.pack-card-meta')?.textContent ?? '';
      const memberBtns = [...document.querySelectorAll('.pack-member-btn')];
      const activeUninstall = cards[0]?.querySelector('.pack-uninstall-btn');
      const inactiveUninstall = cards[1]?.querySelector('.pack-uninstall-btn');
      const switchBuiltin = document.querySelector('#switch-builtin-action');
      const overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return {
        panelVisible: panel && !panel.hidden,
        cardCount: cards.length,
        fallbackShown: statusEl?.textContent ?? '',
        injectedImgs,
        xssTriggered: Boolean(window.__xss),
        authorText,
        memberLabels: memberBtns.map((b) => ({ text: b.textContent, pressed: b.getAttribute('aria-pressed'), pack: b.closest('.pack-card')?.dataset.packId })),
        activeUninstallDisabled: activeUninstall?.disabled,
        activeUninstallText: activeUninstall?.textContent,
        inactiveUninstallDisabled: inactiveUninstall?.disabled,
        switchBuiltinVisible: switchBuiltin && !switchBuiltin.hidden,
        overflowX,
      };
    `);
    assert(initial.panelVisible, 'Desktop settings pack panel should be visible');
    assert(initial.cardCount === 2, `Expected 2 pack cards, got ${initial.cardCount}`);
    assert(initial.injectedImgs === 0 && !initial.xssTriggered, 'XSS payload must render as pure text');
    assert(initial.authorText.includes('<img src=x'), `Author text should render literal string: ${initial.authorText}`);
    assert(initial.fallbackShown.includes('已移除'), `Fallback reason missing: ${initial.fallbackShown}`);
    assert(initial.activeUninstallDisabled && initial.activeUninstallText === '使用中', 'Active pack uninstall must be disabled');
    assert(!initial.inactiveUninstallDisabled, 'Inactive pack uninstall must be enabled');
    assert(initial.switchBuiltinVisible, 'Switch-to-builtin button should be visible while external pack is active');
    assert(initial.overflowX <= 1, `Horizontal overflow at 340px minWidth viewport: ${initial.overflowX}px`);
    const toggles = await evalJson(`
      const checked = id => document.querySelector('[data-accessory-toggle="' + id + '"]').checked;
      const defaults = [checked('hat'), checked('bow')];
      window.__mockState.emit('pet-preferences', { accessories: {
        'example.sprouts:leaf:hat': { enabled: false },
        'example.sprouts:leaf:bow': { enabled: true },
      } });
      return [...defaults, checked('hat'), checked('bow')];
    `);
    assert(toggles.join() === 'true,false,false,true', 'Accessory defaults or saved overrides ignored: ' + toggles);

    // Verify duplicate display name ("小叶") in second pack selects (example.duplicate, dup_a)
    // and deferred hidden-window status shows "显示桌宠后生效"
    const interactRes = await evalJson(`
      window.__mockState.deferNext = true;
      const dupCard = document.querySelector('.pack-card[data-pack-id="example.duplicate"]');
      const dupLeafBtn = dupCard.querySelector('.pack-member-btn');
      dupLeafBtn.focus();
      const focusedOk = document.activeElement === dupLeafBtn;
      dupLeafBtn.click();
      await new Promise((r) => setTimeout(r, 60));
      const deferredMsg = document.querySelector('#pack-status').textContent;
      const lastReq = window.__mockState.invokes.filter((i) => i.cmd === 'request_character_selection').at(-1);

      // Now change keyboardLayout while external pack is active: must NOT reset active pack!
      const kb = document.querySelector('#keyboard-layout');
      kb.value = '104';
      kb.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      const stillExternal = document.querySelector('.pack-card[data-pack-id="example.sprouts"]').dataset.active === 'true';

      // Trigger failed import to verify structured error announcement
      document.querySelector('#import-pack-action').click();
      await new Promise((r) => setTimeout(r, 60));
      const errMsg = document.querySelector('#pack-status').textContent;
      const errTone = document.querySelector('#pack-status').dataset.tone;

      // Switch back to builtin, then uninstall example.sprouts
      document.querySelector('#switch-builtin-action').click();
      await new Promise((r) => setTimeout(r, 80));
      const builtinSwitchHidden = document.querySelector('#switch-builtin-action').hidden;
      const uninstallBtn = document.querySelector('.pack-card[data-pack-id="example.sprouts"] .pack-uninstall-btn');
      const canUninstallNow = !uninstallBtn.disabled;
      uninstallBtn.click();
      await new Promise((r) => setTimeout(r, 80));
      const remainingCards = document.querySelectorAll('.pack-card').length;

      // Uninstall last remaining pack to verify empty-state hint is NOT truncated/clipped
      document.querySelector('.pack-card[data-pack-id="example.duplicate"] .pack-uninstall-btn').click();
      await new Promise((r) => setTimeout(r, 80));
      const emptyEl = document.querySelector('.pack-empty');
      const emptyStyle = emptyEl ? getComputedStyle(emptyEl) : null;
      const emptyClipped = emptyEl ? emptyEl.scrollWidth > emptyEl.clientWidth + 1 : true;
      const importBtn = document.querySelector('#import-pack-action');
      const importClipped = importBtn ? importBtn.scrollWidth > importBtn.clientWidth + 1 : true;

      return {
        focusedOk,
        deferredMsg,
        lastReq,
        stillExternal,
        errMsg,
        errTone,
        builtinSwitchHidden,
        canUninstallNow,
        remainingCards,
        emptyVisible: Boolean(emptyEl && emptyEl.textContent.includes('导入 .ybpack')),
        emptyWhiteSpace: emptyStyle?.whiteSpace ?? null,
        emptyClipped,
        importClipped,
      };
    `);
    assert(interactRes.focusedOk, 'Member button should accept keyboard focus');
    assert(interactRes.deferredMsg.includes('显示桌宠后生效'), `Expected deferred message, got: ${interactRes.deferredMsg}`);
    assert(
      interactRes.lastReq?.args?.selection?.packId === 'example.duplicate'
        && interactRes.lastReq?.args?.selection?.memberId === 'dup_a',
      `Duplicate display name button sent wrong ref: ${JSON.stringify(interactRes.lastReq)}`,
    );
    assert(interactRes.stillExternal, 'Changing keyboardLayout must not reset external pack to builtin');
    assert(interactRes.errTone === 'error' && interactRes.errMsg.includes('ARCHIVE_CORRUPT'), `Error notice mismatch: ${JSON.stringify(interactRes)}`);
    assert(interactRes.builtinSwitchHidden && interactRes.canUninstallNow && interactRes.remainingCards === 1, `Switch-back & uninstall flow failed: ${JSON.stringify(interactRes)}`);
    assert(
      interactRes.emptyVisible && interactRes.emptyWhiteSpace !== 'nowrap' && !interactRes.emptyClipped && !interactRes.importClipped,
      `Empty-state hint or import button clipped: ${JSON.stringify(interactRes)}`,
    );
    results.push('desktop-settings-pack-ui');
  });

  // 3. Desktop mode: pet-menu.html (builtin 3-level + 0-action external + custom-action external + 150% font scaling)
  const menuMockScript = `
    window.__menuMock = {
      state: {
        paused: false,
        character: '一二',
        isBuiltin: true,
        theme: 'warm',
        switchLabel: '叫布布来顶班',
        selectionVersion: 1,
        menuActions: [],
        expandLeft: false,
        layoutSeq: 1,
      },
      fitCalls: [],
      closedActions: [],
      listeners: {},
      emit(event, payload) {
        for (const fn of (this.listeners[event] || [])) fn({ payload });
      },
    };
    window.__TAURI__ = {
      window: {
        getCurrentWindow() {
          return {
            listen(event, cb) {
              (window.__menuMock.listeners[event] ||= []).push(cb);
              return Promise.resolve(() => {});
            }
          };
        }
      },
      core: {
        async invoke(cmd, args) {
          if (cmd === 'pet_menu_state') return window.__menuMock.state;
          if (cmd === 'fit_pet_menu') {
            window.__menuMock.fitCalls.push(args);
            return false;
          }
          if (cmd === 'close_pet_menu') {
            window.__menuMock.closedActions.push(args);
            return null;
          }
          return null;
        }
      }
    };
  `;

  await withPage(port, 600, 420, menuMockScript, async ({ goto, evalJson }) => {
    await goto(`${baseUrl}/pet-menu.html`);
    const menuChecks = await evalJson(`
      await new Promise((r) => setTimeout(r, 80));
      const builtinFit = window.__menuMock.fitCalls.at(-1);
      const builtinInteractVisible = !document.querySelector('#interact-trigger').hidden;
      const builtinTheme = document.documentElement.dataset.theme;
      const builtinSwitch = document.querySelector('#switch-character').textContent;
      if (document.querySelector('#submenu-do [data-interact]')?.dataset.interact !== 'headStack') {
        throw new Error('Head stack should be first in the builtin action submenu');
      }

      // Switch to 0-action external member
      window.__menuMock.state = {
        paused: false,
        character: '一二',
        isBuiltin: false,
        theme: 'cool',
        switchLabel: '叫小芽来顶班',
        selectionVersion: 5,
        menuActions: [],
        expandLeft: false,
        layoutSeq: 2,
      };
      window.__menuMock.emit('pet-character-selection', {
        selection: { packId: 'example.zero', memberId: 'a' },
        version: 5,
      });
      await new Promise((r) => setTimeout(r, 80));
      const zeroInteractHidden = document.querySelector('#interact-trigger').hidden;
      const zeroTheme = document.documentElement.dataset.theme;
      const zeroSwitch = document.querySelector('#switch-character').textContent;
      const zeroFit = window.__menuMock.fitCalls.at(-1);

      // Fire pet-preferences while on 0-action external pack: must NOT overwrite switch label or theme
      window.__menuMock.emit('pet-preferences', { character: '布布' });
      await new Promise((r) => setTimeout(r, 40));
      const zeroSwitchAfterPrefs = document.querySelector('#switch-character').textContent;

      // Switch to external member with custom menu actions
      window.__menuMock.state = {
        paused: false,
        character: '一二',
        isBuiltin: false,
        theme: 'warm',
        switchLabel: '叫小芽来顶班',
        selectionVersion: 7,
        menuActions: [
          { id: 'wiggle', label: '抖抖叶子' },
          { id: 'stretch_leaf', label: '伸展枝条' },
        ],
        expandLeft: false,
        layoutSeq: 3,
      };
      window.__menuMock.emit('pet-character-selection', {
        selection: { packId: 'example.sprouts', memberId: 'leaf' },
        version: 7,
      });
      await new Promise((r) => setTimeout(r, 80));
      const customInteractVisible = !document.querySelector('#interact-trigger').hidden;
      const customFit = window.__menuMock.fitCalls.at(-1);
      // Open interact submenu & click second custom action
      document.querySelector('#interact-trigger').click();
      await new Promise((r) => setTimeout(r, 40));
      const customPanelVisible = !document.querySelector('#submenu-custom-interact').hidden;
      const customItems = [...document.querySelectorAll('#submenu-custom-interact [role="menuitem"]')];
      customItems[1].click();
      await new Promise((r) => setTimeout(r, 40));
      const dispatchedAction = window.__menuMock.closedActions.at(-1);

      // Simulate 150% Windows text scaling on 3-level builtin menu and confirm layout grows & has no clipping
      document.documentElement.style.fontSize = '24px';
      window.__menuMock.state = {
        paused: false,
        character: '布布',
        isBuiltin: true,
        theme: 'cool',
        switchLabel: '叫一二来顶班',
        selectionVersion: 8,
        menuActions: [],
        expandLeft: false,
        layoutSeq: 4,
      };
      window.__menuMock.emit('pet-character-selection', {
        selection: { packId: 'builtin.yierbubu', memberId: 'bubu' },
        version: 8,
      });
      await new Promise((r) => setTimeout(r, 80));
      const scaledFit = window.__menuMock.fitCalls.at(-1);
      const rootRect = document.querySelector('#menu-root').getBoundingClientRect();

      return {
        builtinFit,
        builtinInteractVisible,
        builtinTheme,
        builtinSwitch,
        zeroInteractHidden,
        zeroTheme,
        zeroSwitch,
        zeroSwitchAfterPrefs,
        zeroFit,
        customInteractVisible,
        customFit,
        customPanelVisible,
        customItemLabels: customItems.map((b) => b.textContent),
        dispatchedAction,
        scaledFit,
        rootOverflow: document.querySelector('#menu-root').scrollHeight - Math.ceil(rootRect.height),
      };
    `);

    assert(menuChecks.builtinInteractVisible && menuChecks.builtinTheme === 'warm', `Builtin menu check failed: ${JSON.stringify(menuChecks)}`);
    assert(menuChecks.zeroInteractHidden && menuChecks.zeroTheme === 'cool' && menuChecks.zeroSwitch === '叫小芽来顶班', `0-action external menu failed: ${JSON.stringify(menuChecks)}`);
    assert(menuChecks.zeroSwitchAfterPrefs === '叫小芽来顶班', 'pet-preferences must not clobber external pack menu label');
    assert(menuChecks.zeroFit.width < menuChecks.builtinFit.width - 100, `0-action menu width should collapse to root-only: ${menuChecks.zeroFit.width} vs ${menuChecks.builtinFit.width}`);
    assert(menuChecks.customInteractVisible && menuChecks.customPanelVisible, 'Custom interact submenu should open');
    assert(
      menuChecks.customItemLabels.join(',') === '抖抖叶子,伸展枝条',
      `Custom menu items mismatch: ${JSON.stringify(menuChecks.customItemLabels)}`,
    );
    assert(
      menuChecks.dispatchedAction?.action?.interactAction?.actionId === 'stretch_leaf'
        && menuChecks.dispatchedAction?.action?.interactAction?.selectionVersion === 7,
      `Custom menu action dispatch mismatch: ${JSON.stringify(menuChecks.dispatchedAction)}`,
    );
    assert(menuChecks.customFit.width > menuChecks.zeroFit.width && menuChecks.customFit.width < menuChecks.builtinFit.width, 'Custom 2-level width should sit between 1-level and 3-level');
    assert(menuChecks.scaledFit.width >= menuChecks.builtinFit.width && menuChecks.rootOverflow <= 1, `150% text scaling check failed: ${JSON.stringify(menuChecks)}`);
    results.push('desktop-pet-menu-dynamic-and-scaled');
  });

  await checkPetHost(port, baseUrl);
  results.push('desktop-main-vector-lifecycle');
  await withPage(port, 600, 500, '(' + installPetMock.toString() + ')(null)', async ({ goto, evalJson }) => {
    await goto(baseUrl + '/index.html');
    await evalJson('return window.runPetChecks()');
  });
  results.push('desktop-main-headphone-lifecycle');
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  let browserPath = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--browser' && args[i + 1]) browserPath = args[++i];
  }
  const resolvedBrowser = findBrowserBinary(browserPath);
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yierbubu-ui-dist-'));
  let server;
  let chrome;
  try {
    execFileSync('npm', ['run', 'build', '--', '--outDir', outDir], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
    });
    const started = await startStaticServer(outDir);
    server = started.server;
    chrome = await launchChrome(resolvedBrowser);
    const results = await runTests(chrome.port, started.baseUrl);
    console.log(`PASS desktop UI (E2/E3): ${results.length} suites passed (${results.join(', ')})`);
  } finally {
    await chrome?.close();
    server?.close();
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
