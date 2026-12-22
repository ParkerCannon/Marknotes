#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const flags = new Set(process.argv.slice(2));
const updateDependencies = flags.has('--update');
const runChecks = flags.has('--check');
const allowDirty = flags.has('--allow-dirty');

const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';
const cargo = isWindows ? 'cargo.exe' : 'cargo';
const git = 'git';

function spawn(command, args, options) {
  if (isWindows && command.endsWith('.cmd')) {
    // Node 22+ requires cmd.exe to launch .cmd shims reliably on Windows.
    return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command, ...args], options);
  }
  return spawnSync(command, args, options);
}

function run(command, args) {
  console.log(`\n> ${command} ${args.join(' ')}`);
  const result = spawn(command, args, { stdio: 'inherit' });
  if (result.error) {
    console.error(`Could not start ${command}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`\nCommand failed with exit code ${result.status}: ${command} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
}

function capture(command, args) {
  const result = spawn(command, args, { encoding: 'utf8' });
  if (result.error) {
    console.error(`Could not start ${command}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`Command failed: ${command} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
  return result.stdout.trim();
}

const inside = capture(git, ['rev-parse', '--is-inside-work-tree']);
if (inside !== 'true') {
  console.error('Run this from inside the Marknotes git repository.');
  process.exit(1);
}

if (!allowDirty) {
  const dirty = capture(git, ['status', '--porcelain']);
  if (dirty) {
    console.error(
      'The working tree has uncommitted changes. Commit or stash them first, or pass --allow-dirty.',
    );
    process.exit(1);
  }
}

console.log('Pulling the latest Marknotes source from origin…');
run(git, ['pull', '--ff-only']);

console.log('Installing JavaScript dependencies from package-lock.json…');
run(npm, ['install']);

if (updateDependencies) {
  console.log('Updating JavaScript dependencies within their declared semver ranges…');
  run(npm, ['update']);
  console.log('Updating Rust dependencies…');
  run(cargo, ['update']);
} else {
  console.log('Fetching Rust dependencies from Cargo.lock…');
  run(cargo, ['fetch']);
}

if (runChecks) {
  console.log('Building the frontend…');
  run(npm, ['run', 'build']);
  console.log('Running Rust workspace tests…');
  run(cargo, ['test', '--workspace']);
}

console.log('\nMarknotes is in sync. Start it with: npm run tauri:dev');
