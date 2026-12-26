#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WINDOWS = process.platform === 'win32';
const DEV_PORT = 1420;
const TAURI_CLI = path.join(ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const ANDROID_TARGETS = [
  'aarch64-linux-android',
  'armv7-linux-androideabi',
  'i686-linux-android',
  'x86_64-linux-android',
];

const HELP = `Marknotes launcher

Usage:
  node scripts/launch.mjs [options]
  npm start -- [options]

Modes:
  (default)           Start the desktop app in development mode
  --build             Build the desktop app for production
  --doctor            Check the local development environment without changing it
  --android           Run the app on an Android device or emulator
  --restart           Stop a stale dev-server listener on port 1420 before launching
  -h, --help          Show this help

Android options (use with --android):
  --open, -o          Open Android Studio instead of running on a connected device
  --host [address]    Use a public network address for the dev server
  --device <name>     Target a specific adb device or emulator
  --release           Run in release mode
  --no-watch          Disable the Rust file watcher
  --force-ip-prompt   Prompt for the dev-server IP
  --no-dev-server-wait
                      Skip waiting for the frontend dev server
  --exit-on-panic, -e Exit on Rust panic

Anything after -- is passed to the Tauri CLI.

Examples:
  npm start
  npm start -- --restart
  npm start -- --build
  npm start -- --doctor
  npm run launch:doctor -- --android
  npm start -- --android
  npm start -- --android --open
  npm start -- --android --host 192.168.1.20 --device emulator-5554
`;

class LauncherError extends Error {}

export function parseArgs(argv) {
  const options = {
    help: false,
    build: false,
    doctor: false,
    android: false,
    restart: false,
    androidArgs: [],
    passthrough: [],
  };
  let androidOptionUsed = false;
  const pushAndroid = (...args) => {
    options.androidArgs.push(...args);
    androidOptionUsed = true;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--') {
      options.passthrough.push(...argv.slice(index + 1));
      break;
    }
    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '--build') {
      options.build = true;
    } else if (arg === '--doctor') {
      options.doctor = true;
    } else if (arg === '--android') {
      options.android = true;
    } else if (arg === '--restart') {
      options.restart = true;
    } else if (arg === '--open' || arg === '-o') {
      pushAndroid('--open');
    } else if (arg === '--host' || arg.startsWith('--host=')) {
      if (arg.startsWith('--host=')) {
        pushAndroid('--host', arg.slice('--host='.length));
      } else {
        pushAndroid('--host');
        const next = argv[index + 1];
        if (next !== undefined && !next.startsWith('-')) {
          options.androidArgs.push(next);
          index += 1;
        }
      }
    } else if (arg === '--device') {
      const device = argv[index + 1];
      if (!device || device.startsWith('-')) {
        throw new LauncherError('--device requires a device or emulator name.');
      }
      pushAndroid(device);
      index += 1;
    } else if (
      arg === '--release' ||
      arg === '--no-watch' ||
      arg === '--force-ip-prompt' ||
      arg === '--no-dev-server-wait' ||
      arg === '--no-dev-server' ||
      arg === '--exit-on-panic' ||
      arg === '-e'
    ) {
      pushAndroid(arg);
    } else if (arg.startsWith('-')) {
      throw new LauncherError(`Unknown option: ${arg}`);
    } else {
      throw new LauncherError(`Unexpected argument: ${arg}`);
    }
  }

  if (androidOptionUsed && !options.android && !options.doctor) {
    throw new LauncherError('Android options such as --open, --host, and --device can only be used with --android.');
  }
  if (options.android && options.build) {
    throw new LauncherError('--build and --android cannot be combined. Use Tauri directly for Android release builds.');
  }
  if (options.restart && options.build) {
    throw new LauncherError('--restart only applies to development launches, not --build.');
  }
  if (options.restart && options.doctor) {
    throw new LauncherError('--restart cannot be combined with --doctor.');
  }

  return options;
}

function npmCommand() {
  return IS_WINDOWS ? 'npm.cmd' : 'npm';
}

function spawnPortable(command, args, options = {}) {
  const spawnOptions = { cwd: ROOT, windowsHide: true, ...options };
  if (IS_WINDOWS && /\.(cmd|bat)$/i.test(command)) {
    // Node 22+ requires cmd.exe to launch .cmd shims reliably on Windows.
    return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command, ...args], spawnOptions);
  }
  return spawnSync(command, args, spawnOptions);
}

function capture(command, args, options = {}) {
  const result = spawnPortable(command, args, {
    encoding: 'utf8',
    timeout: 15000,
    ...options,
  });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  return {
    ok: !result.error && result.status === 0,
    status: result.status,
    stdout,
    stderr,
    output: `${stdout}\n${stderr}`.trim(),
    error: result.error,
  };
}

function firstLine(value) {
  return value.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
}

function runChecked(command, args, options = {}) {
  const { label = `${command} ${args.join(' ')}` } = options;
  console.log(`\n> ${label}`);
  const result = spawnPortable(command, args, { stdio: 'inherit', ...options });
  if (result.error) {
    throw new LauncherError(`Could not start ${label}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new LauncherError(`Command failed with exit code ${result.status ?? 1}: ${label}`);
  }
  return result;
}

function runMain(command, args, options = {}) {
  const { label = `${command} ${args.join(' ')}` } = options;
  console.log(`\n> ${label}`);
  const result = spawnPortable(command, args, { stdio: 'inherit', ...options });
  if (result.error) {
    throw new LauncherError(`Could not start ${label}: ${result.error.message}`);
  }
  if (result.signal) return 130;
  return result.status ?? 1;
}

function printChecks(title, checks, { optional = false } = {}) {
  console.log(`\n${title}`);
  for (const check of checks) {
    const mark = check.ok ? '[ok]' : optional ? '[!!]' : '[x]';
    console.log(`  ${mark.padEnd(5)} ${check.name}: ${check.detail}`);
    if (!check.ok && check.hint) console.log(`        ${check.hint}`);
  }
}

function baseToolChecks() {
  const checks = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);

  checks.push({
    name: 'Node.js',
    ok: nodeMajor >= 20,
    detail: `v${process.versions.node}${nodeMajor >= 20 ? '' : ' (requires 20 or newer)'}`,
    hint: 'Install Node.js 20 or newer from https://nodejs.org/ and reopen your terminal.',
  });

  const npm = capture(npmCommand(), ['--version']);
  checks.push({
    name: 'npm',
    ok: npm.ok,
    detail: npm.ok ? `v${firstLine(npm.stdout)}` : 'not found',
    hint: 'Install Node.js 20 or newer, which includes npm.',
  });

  const cargo = capture('cargo', ['--version']);
  checks.push({
    name: 'Cargo',
    ok: cargo.ok,
    detail: cargo.ok ? firstLine(cargo.stdout) : 'not found',
    hint: 'Install Rust with rustup from https://rustup.rs/ and reopen your terminal.',
  });

  const rustc = capture('rustc', ['--version']);
  checks.push({
    name: 'Rust compiler',
    ok: rustc.ok,
    detail: rustc.ok ? firstLine(rustc.stdout) : 'not found',
    hint: 'Install Rust with rustup from https://rustup.rs/ and reopen your terminal.',
  });

  return checks;
}

function dependencyState() {
  const modules = path.join(ROOT, 'node_modules');
  const hiddenLock = path.join(modules, '.package-lock.json');

  if (!existsSync(modules)) {
    return { needed: true, reason: 'node_modules is missing' };
  }
  if (!existsSync(TAURI_CLI) || !existsSync(hiddenLock)) {
    return { needed: true, reason: '@tauri-apps/cli is not installed' };
  }

  const inputFiles = ['package.json', 'package-lock.json']
    .map((file) => path.join(ROOT, file))
    .filter((file) => existsSync(file));
  const newestInput = Math.max(...inputFiles.map((file) => statSync(file).mtimeMs));
  const installedAt = statSync(hiddenLock).mtimeMs;
  if (newestInput > installedAt + 1000) {
    return { needed: true, reason: 'package.json or package-lock.json changed since the last install' };
  }
  return { needed: false, reason: 'installed and current' };
}

function installStateChecks() {
  const deps = dependencyState();
  const tauriCli = existsSync(TAURI_CLI);
  return [
    {
      name: 'JavaScript dependencies',
      ok: !deps.needed,
      detail: deps.reason,
      hint: 'Run npm start (it installs automatically) or npm install.',
    },
    {
      name: 'Tauri CLI',
      ok: tauriCli,
      detail: tauriCli ? 'installed locally' : 'not installed',
      hint: 'Run npm install, or just use npm start which bootstraps dependencies.',
    },
  ];
}

function ensureDependencies() {
  const state = dependencyState();
  if (!state.needed) {
    console.log('\nDependencies are installed and current.');
    return;
  }

  console.log(`\nDependencies need attention: ${state.reason}.`);
  runChecked(npmCommand(), ['install'], { label: 'npm install' });

  if (!existsSync(TAURI_CLI)) {
    throw new LauncherError('Dependencies were installed, but @tauri-apps/cli is still missing. Run npm install and try again.');
  }
  console.log('\nDependencies installed.');
}

function resolveAndroidNdk(sdk) {
  const explicit = process.env.NDK_HOME?.trim() || process.env.ANDROID_NDK_HOME?.trim();
  if (explicit) return { path: explicit, source: process.env.NDK_HOME?.trim() ? 'NDK_HOME' : 'ANDROID_NDK_HOME' };

  if (!sdk) return null;
  const ndkRoot = path.join(sdk, 'ndk');
  if (!existsSync(ndkRoot)) return null;
  const versions = readdirSync(ndkRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  if (versions.length === 0) return null;
  return { path: path.join(ndkRoot, versions[0]), source: `auto-detected in ${ndkRoot}` };
}

function androidChecks(options = {}) {
  const checks = [];

  const javaHome = process.env.JAVA_HOME?.trim();
  const javaExe = javaHome ? path.join(javaHome, 'bin', IS_WINDOWS ? 'java.exe' : 'java') : null;
  if (!javaHome) {
    checks.push({
      name: 'JDK',
      ok: false,
      detail: 'JAVA_HOME is not set',
      hint: 'Install JDK 17+ (Android Studio includes one) and set JAVA_HOME to the JDK folder.',
    });
  } else if (!existsSync(javaExe)) {
    checks.push({
      name: 'JDK',
      ok: false,
      detail: `JAVA_HOME is set to ${javaHome}, but bin/java was not found`,
      hint: 'Point JAVA_HOME at a JDK 17+ installation (not a JRE).',
    });
  } else {
    const java = capture(javaExe, ['-version']);
    const output = java.output;
    const versionMatch = /version "([^"]+)"/.exec(output);
    const rawVersion = versionMatch?.[1] ?? '';
    const parts = rawVersion.split(/[._+-]/);
    const major = Number(parts[0] === '1' ? parts[1] : parts[0]);
    const oldJava = Number.isFinite(major) && major < 17;
    checks.push({
      name: 'JDK',
      ok: java.ok && !oldJava,
      detail: java.ok
        ? `${firstLine(output) || rawVersion || 'installed'}${oldJava ? ' (requires 17 or newer)' : ''}`
        : 'java -version failed',
      hint: oldJava ? 'Install JDK 17 or newer and update JAVA_HOME.' : 'Check the JDK installation referenced by JAVA_HOME.',
    });
  }

  const sdk = process.env.ANDROID_HOME?.trim() || process.env.ANDROID_SDK_ROOT?.trim();
  const sdkSource = process.env.ANDROID_HOME?.trim() ? 'ANDROID_HOME' : process.env.ANDROID_SDK_ROOT?.trim() ? 'ANDROID_SDK_ROOT' : null;
  if (!sdk) {
    checks.push({
      name: 'Android SDK',
      ok: false,
      detail: 'ANDROID_HOME / ANDROID_SDK_ROOT is not set',
      hint: 'Install the Android SDK through Android Studio and set ANDROID_HOME to the SDK folder.',
    });
  } else if (!existsSync(sdk)) {
    checks.push({
      name: 'Android SDK',
      ok: false,
      detail: `${sdkSource} points to ${sdk}, which does not exist`,
      hint: 'Set ANDROID_HOME to your Android SDK folder (for example %LOCALAPPDATA%\\Android\\Sdk).',
    });
  } else {
    checks.push({
      name: 'Android SDK',
      ok: true,
      detail: `${sdk} (${sdkSource})`,
    });
  }

  const ndk = resolveAndroidNdk(sdk);
  if (!ndk) {
    checks.push({
      name: 'Android NDK',
      ok: false,
      detail: 'NDK_HOME / ANDROID_NDK_HOME is not set and no SDK NDK was found',
      hint: 'Install an NDK through Android Studio SDK Manager, then set NDK_HOME to its folder.',
    });
  } else if (!existsSync(ndk.path)) {
    checks.push({
      name: 'Android NDK',
      ok: false,
      detail: `${ndk.source} points to ${ndk.path}, which does not exist`,
      hint: 'Point NDK_HOME at an installed NDK folder.',
    });
  } else {
    checks.push({
      name: 'Android NDK',
      ok: true,
      detail: `${ndk.path} (${ndk.source})`,
    });
  }

  const sdkAdb = sdk ? path.join(sdk, 'platform-tools', IS_WINDOWS ? 'adb.exe' : 'adb') : null;
  const adbCommand = sdkAdb && existsSync(sdkAdb) ? sdkAdb : 'adb';
  const adb = capture(adbCommand, ['version']);
  checks.push({
    name: 'adb',
    ok: adb.ok,
    detail: adb.ok ? `${firstLine(adb.stdout)}${adbCommand === 'adb' ? ' (from PATH)' : ''}` : 'not found',
    hint: 'Install Android SDK Platform-Tools and add the platform-tools folder to PATH.',
  });

  const rustup = capture('rustup', ['target', 'list', '--installed']);
  if (!rustup.ok) {
    checks.push({
      name: 'Rust Android targets',
      ok: false,
      detail: 'rustup is not available',
      hint: 'Install Rust with rustup, then run: rustup target add ' + ANDROID_TARGETS.join(' '),
    });
  } else {
    const installed = new Set(rustup.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    const missing = ANDROID_TARGETS.filter((target) => !installed.has(target));
    checks.push({
      name: 'Rust Android targets',
      ok: missing.length === 0,
      detail: missing.length === 0 ? ANDROID_TARGETS.join(', ') : `missing: ${missing.join(', ')}`,
      hint: `Run: rustup target add ${missing.join(' ')}`,
    });
  }

  if (adb.ok) {
    const devices = capture(adbCommand, ['devices']);
    const ready = [];
    const unauthorized = [];
    const offline = [];
    if (devices.ok) {
      for (const rawLine of devices.stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue;
        const [serial, state] = line.split(/\s+/);
        if (state === 'device') ready.push(serial);
        else if (state === 'unauthorized') unauthorized.push(serial);
        else if (state === 'offline') offline.push(serial);
      }
    }

    if (options.open) {
      checks.push({
        name: 'Android device',
        ok: true,
        detail: 'Not required with --open; Android Studio handles device selection',
      });
    } else if (ready.length > 0) {
      checks.push({
        name: 'Android device',
        ok: true,
        detail: ready.join(', '),
      });
    } else {
      const extra = unauthorized.length > 0
        ? ` Unauthorized: ${unauthorized.join(', ')}. Accept the USB debugging prompt on the device.`
        : offline.length > 0
          ? ` Offline: ${offline.join(', ')}. Reconnect the device.`
          : '';
      checks.push({
        name: 'Android device',
        ok: false,
        detail: `no ready device or emulator${extra}`,
        hint: 'Start an Android emulator or connect a device with USB debugging enabled, then verify with adb devices.',
      });
    }
  }

  const androidProject = path.join(ROOT, 'src-tauri', 'gen', 'android');
  checks.push({
    name: 'Android project',
    ok: true,
    detail: existsSync(androidProject)
      ? 'src-tauri/gen/android is present'
      : 'src-tauri/gen/android will be created with tauri android init on first launch',
  });

  return checks;
}

function androidLaunchEnv() {
  const env = { ...process.env };
  const sdk = env.ANDROID_HOME?.trim() || env.ANDROID_SDK_ROOT?.trim();
  if (!env.NDK_HOME?.trim() && !env.ANDROID_NDK_HOME?.trim()) {
    const ndk = resolveAndroidNdk(sdk);
    if (ndk) env.NDK_HOME = ndk.path;
  }
  return env;
}

function probeHost(port, host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    let settled = false;
    const finish = (inUse) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(600);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

export async function portInUse(port = DEV_PORT) {
  const results = await Promise.all([probeHost(port, '127.0.0.1'), probeHost(port, '::1')]);
  return results.some(Boolean);
}

function uniqueNumbers(values) {
  return [...new Set(values.map(Number).filter((value) => Number.isInteger(value) && value > 0))];
}

export function findPortListeners(port = DEV_PORT) {
  if (IS_WINDOWS) {
    const netstat = capture('netstat.exe', ['-ano']);
    const pids = [];
    if (netstat.ok) {
      const pattern = new RegExp(`^\\s*TCP\\s+\\S+:${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)\\s*$`, 'i');
      for (const line of netstat.stdout.split(/\r?\n/)) {
        const match = pattern.exec(line);
        if (match) pids.push(Number(match[1]));
      }
    }
    if (pids.length > 0) return uniqueNumbers(pids);

    const fallback = capture('powershell.exe', [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`,
    ]);
    if (fallback.ok) {
      return uniqueNumbers(fallback.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    }
    return [];
  }

  const lsof = capture('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']);
  if (lsof.ok) {
    const pids = uniqueNumbers(lsof.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    if (pids.length > 0) return pids;
  }

  const ss = capture('ss', ['-ltnp', `sport = :${port}`]);
  if (ss.ok) {
    const pids = [];
    for (const match of ss.stdout.matchAll(/pid=(\d+)/g)) pids.push(Number(match[1]));
    if (pids.length > 0) return uniqueNumbers(pids);
  }
  return [];
}

export function processInfo(pid) {
  if (IS_WINDOWS) {
    const tasklist = capture('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
    const nameMatch = tasklist.ok ? /^"([^"]+)"/.exec(firstLine(tasklist.stdout)) : null;
    const commandLine = capture('powershell.exe', [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue).CommandLine`,
    ]);
    return {
      pid,
      name: nameMatch?.[1] ?? 'unknown',
      command: commandLine.ok ? firstLine(commandLine.stdout) : '',
    };
  }

  const name = capture('ps', ['-p', String(pid), '-o', 'comm=']);
  const command = capture('ps', ['-p', String(pid), '-o', 'args=']);
  return {
    pid,
    name: name.ok ? firstLine(name.stdout) : 'unknown',
    command: command.ok ? firstLine(command.stdout) : '',
  };
}

function isNodeProcess(info) {
  const base = path.basename(info.name).toLowerCase().replace(/\.exe$/, '');
  return base === 'node';
}

function isDevServerProcess(info) {
  if (!isNodeProcess(info)) return false;
  if (!info.command) return true;
  return /\b(?:vite|tauri)\b/i.test(info.command);
}

async function waitForFreePort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await portInUse(port))) return true;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return !(await portInUse(port));
}

async function terminateProcess(info, port) {
  if (IS_WINDOWS) {
    const result = capture('taskkill.exe', ['/PID', String(info.pid), '/T', '/F']);
    if (!result.ok) {
      throw new LauncherError(`Could not stop PID ${info.pid} (${info.name}). Try running your terminal as administrator.`);
    }
  } else {
    try {
      process.kill(info.pid, 'SIGTERM');
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        throw new LauncherError(`Could not stop PID ${info.pid} (${info.name}): ${error.message}`);
      }
    }
    if (!(await waitForFreePort(port, 2000))) {
      try {
        process.kill(info.pid, 'SIGKILL');
      } catch (error) {
        if (error?.code !== 'ESRCH') {
          throw new LauncherError(`Could not force-stop PID ${info.pid} (${info.name}): ${error.message}`);
        }
      }
    }
  }

  if (!(await waitForFreePort(port, 3000))) {
    throw new LauncherError(`Port ${port} is still in use after stopping PID ${info.pid}.`);
  }
}

function describeListener(info) {
  return `PID ${info.pid} (${info.name})${info.command ? `: ${info.command}` : ''}`;
}

export async function prepareDevPort({ restart = false, port = DEV_PORT } = {}) {
  console.log(`\nChecking dev server port ${port}...`);
  if (!(await portInUse(port))) {
    console.log(`Port ${port} is free.`);
    return;
  }

  const pids = findPortListeners(port);
  if (pids.length === 0) {
    throw new LauncherError(
      `Port ${port} is in use, but the listener could not be identified. Stop the process using port ${port}, then try again.`,
    );
  }

  const listeners = pids.map((pid) => processInfo(pid));
  console.log(`Port ${port} is in use by:\n${listeners.map((info) => `  ${describeListener(info)}`).join('\n')}`);

  if (!restart) {
    throw new LauncherError(
      `Port ${port} is already in use. Stop the process above, or rerun with --restart to terminate it automatically.`,
    );
  }

  const unsafe = listeners.filter((info) => !isDevServerProcess(info));
  if (unsafe.length > 0) {
    throw new LauncherError(
      `Refusing to stop a listener that does not look like a Vite/Tauri dev server:\n${unsafe
        .map((info) => `  ${describeListener(info)}`)
        .join('\n')}\nStop it manually if it is yours, or choose another port.`,
    );
  }

  for (const info of listeners) {
    console.log(`Stopping stale dev-server listener ${describeListener(info)}...`);
    await terminateProcess(info, port);
  }
  console.log(`Port ${port} is free.`);
}

async function runDoctor(options) {
  console.log('Marknotes environment check');
  const base = [...baseToolChecks(), ...installStateChecks()];
  const android = androidChecks({ open: options.androidArgs.includes('--open'), doctor: true });

  printChecks('Desktop development', base);
  printChecks('Android development (informational)', android, { optional: !options.android });

  const baseReady = base.every((check) => check.ok);
  const ready = baseReady && (!options.android || android.every((check) => check.ok));

  if (!options.android && !android.every((check) => check.ok)) {
    console.log('\nAndroid checks are informational here. Run with --doctor --android to make them required.');
  }
  console.log(ready ? '\nEnvironment is ready.' : '\nSome required checks need attention.');
  return ready ? 0 : 1;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof LauncherError) {
      console.error(`\n${error.message}\n\nRun with --help to see available options.`);
      return 2;
    }
    throw error;
  }

  if (options.help) {
    console.log(HELP);
    return 0;
  }
  if (options.doctor) {
    return runDoctor(options);
  }

  console.log('Marknotes launcher');
  const tools = baseToolChecks();
  printChecks('Environment', tools);
  if (tools.some((check) => !check.ok)) {
    console.error('\nFix the items marked [x], then run the launcher again.');
    return 1;
  }

  if (options.android) {
    const checks = androidChecks({ open: options.androidArgs.includes('--open') });
    printChecks('Android environment', checks);
    if (checks.some((check) => !check.ok)) {
      console.error('\nAndroid is not ready. Fix the items marked [x], or run npm run launch:doctor -- --android for details.');
      return 1;
    }
  }

  ensureDependencies();

  const tauriArgs = [];
  if (options.build) {
    tauriArgs.push('build');
  } else if (options.android) {
    const androidProject = path.join(ROOT, 'src-tauri', 'gen', 'android');
    const env = androidLaunchEnv();
    if (!existsSync(androidProject)) {
      runChecked(process.execPath, [TAURI_CLI, 'android', 'init', '--ci'], {
        label: 'tauri android init --ci',
        env,
      });
      if (!existsSync(androidProject)) {
        throw new LauncherError('tauri android init finished, but src-tauri/gen/android was not created.');
      }
    }
    tauriArgs.push('android', 'dev', ...options.androidArgs);
  } else {
    tauriArgs.push('dev');
  }

  if (options.passthrough.length > 0) {
    tauriArgs.push('--', ...options.passthrough);
  }

  if (!options.build) {
    await prepareDevPort({ restart: options.restart });
  }

  return runMain(process.execPath, [TAURI_CLI, ...tauriArgs], {
    label: `tauri ${tauriArgs.join(' ')}`,
    env: options.android ? androidLaunchEnv() : process.env,
  });
}

const isEntryPoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntryPoint) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      if (error instanceof LauncherError) {
        console.error(`\n${error.message}`);
      } else {
        console.error(error);
      }
      process.exitCode = 1;
    });
}
