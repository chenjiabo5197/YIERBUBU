#!/usr/bin/env node
import { execSync, execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 1420;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';
const sleep = (ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* 短暂忙等，等待进程退出 */ }
};

function powershell(script) {
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
    });
  } catch {
    return '';
  }
}

// 占用 PORT 的 PID（所有进程，是否本项目由 isOurPid 判断）
function portPids() {
  const pids = new Set();
  try {
    if (IS_WIN) {
      const out = execSync('netstat -ano -p tcp', { encoding: 'utf8' });
      for (const line of out.split(/\r?\n/)) {
        if (!/LISTENING/i.test(line)) continue;
        const cols = line.trim().split(/\s+/);
        const local = cols[1] ?? '';
        if (!new RegExp(`:${PORT}$`).test(local)) continue;
        const pid = cols[cols.length - 1];
        if (/^\d+$/.test(pid)) pids.add(pid);
      }
    } else {
      const out = execSync(`lsof -ti tcp:${PORT} 2>/dev/null || true`, { encoding: 'utf8' });
      out.split(/\s+/).filter((s) => /^\d+$/.test(s)).forEach((p) => pids.add(p));
    }
  } catch { /* 端口空闲时命令可能报错，忽略 */ }
  return [...pids];
}

// 桌宠主进程 PID（按名称 + 可执行路径限定为本项目，避免误杀同名程序）
function petPids() {
  const pids = new Set();
  try {
    if (IS_WIN) {
      const script = [
        "Get-CimInstance Win32_Process",
        "  | Where-Object { $_.Name -like '*yierbubu*' -and $_.ExecutablePath -like '*YIERBUBU*' }",
        "  | Select-Object -ExpandProperty ProcessId",
      ].join('');
      powershell(script).split(/\r?\n/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).forEach((p) => pids.add(p));
    } else {
      const out = execSync("pgrep -f 'YIERBUBU.*yierbubu|yierbubu.*YIERBUBU' 2>/dev/null || true", { encoding: 'utf8' });
      out.split(/\s+/).filter((s) => /^\d+$/.test(s)).forEach((p) => pids.add(p));
    }
  } catch { /* 无进程时忽略 */ }
  return [...pids];
}

// 端口占用进程是否属于本项目（Vite 命令行带 YIERBUBU 或 vite）
function isOurPid(pid) {
  try {
    let cmd = '';
    if (IS_WIN) {
      cmd = powershell(`Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Select-Object -ExpandProperty CommandLine`);
    } else {
      cmd = execSync(`ps -p ${pid} -o command= 2>/dev/null || true`, { encoding: 'utf8' });
    }
    return /YIERBUBU/i.test(cmd) || /vite/i.test(cmd);
  } catch {
    return false;
  }
}

function killPids(pids, label) {
  for (const pid of pids) {
    try {
      if (IS_WIN) {
        execSync(`taskkill /PID ${pid} /F /T`, { stdio: 'ignore' });
      } else {
        process.kill(Number(pid), 'SIGTERM');
      }
      console.log(`  - 已终止${label} PID ${pid}`);
    } catch { /* 进程可能已自行退出 */ }
  }
}

function status() {
  const port = portPids();
  const pets = petPids();
  console.log(`端口 ${PORT}：${port.length ? `占用 (PID ${port.join(', ')})` : '空闲'}`);
  console.log(`桌宠进程：${pets.length ? pets.join(', ') : '无'}`);
  return { port, pets };
}

function stop() {
  console.log('停止 YIERBUBU…');
  const port = portPids().filter(isOurPid);
  const pets = petPids();
  if (!port.length && !pets.length) {
    console.log('  - 没有运行中的实例');
  } else {
    killPids(port, '前端服务');
    killPids(pets, '桌宠');
    sleep(500);
  }
  const left = portPids();
  console.log(`端口 ${PORT}：${left.length ? `仍被占用 (PID ${left.join(', ')})` : '已释放'}`);
  if (petPids().length) console.log('  ! 仍有桌宠进程残留，请手动检查');
}

function start() {
  stop();
  console.log(`启动 YIERBUBU（npm run tauri:dev）…`);
  const child = spawn('npm', ['run', 'tauri:dev'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: IS_WIN,
  });
  const cleanup = () => {
    try { child.kill(); } catch { /* 已退出 */ }
    stop();
  };
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  child.on('exit', (code) => process.exit(code ?? 0));
}

const cmd = (process.argv[2] ?? 'start').toLowerCase();
if (cmd === 'start') start();
else if (cmd === 'stop') stop();
else if (cmd === 'restart') start();
else if (cmd === 'status') status();
else {
  console.log('用法：npm run pet:<start|stop|restart|status>');
  process.exit(1);
}
