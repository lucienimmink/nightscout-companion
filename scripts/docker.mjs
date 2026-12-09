#!/usr/bin/env node
/**
 * Docker helper, used by the `docker:*` scripts in package.json.
 *
 *   node scripts/docker.mjs build   Build the image locally (tags: local, :latest and :<version>)
 *   node scripts/docker.mjs push    Build for all platforms and push :<version> and :latest
 *   node scripts/docker.mjs up      docker compose up -d --build
 *   node scripts/docker.mjs down    docker compose down
 *   node scripts/docker.mjs logs    docker compose logs -f
 *
 * Settings (environment variables, or in .env):
 *   NSC_DOCKER_REPO       Repository to push to. Default: docker.io/jsmusicdb/nightscout-companion
 *   NSC_DOCKER_PLATFORMS  Platforms for `push`. Default: linux/amd64,linux/arm64
 *
 * Flags: --dry-run prints the commands without running them; --allow-dirty pushes even with
 * uncommitted changes.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Settings may live in .env next to compose.yaml; variables already set in the shell win.
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const repo = process.env.NSC_DOCKER_REPO || 'docker.io/jsmusicdb/nightscout-companion';
const platforms = process.env.NSC_DOCKER_PLATFORMS || 'linux/amd64,linux/arm64';
const LOCAL = 'nightscout-companion:latest'; // the name compose.yaml uses
/** The default "docker" builder can't build multi-platform images; this one can. */
const BUILDER = 'nsc-multiplatform';

const [command, ...rest] = process.argv.slice(2);
const dryRun = rest.includes('--dry-run');
const allowDirty = rest.includes('--allow-dirty');

function run(cmd, args, { capture = false } = {}) {
  console.warn(`$ ${cmd} ${args.join(' ')}`);
  if (dryRun && !capture) return '';
  const res = spawnSync(cmd, args, {
    cwd: root,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  });
  if (res.error) {
    console.error(`Could not run ${cmd}: ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) process.exit(res.status ?? 1);
  return res.stdout ?? '';
}

function gitRevision() {
  const res = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : 'unknown';
}

/**
 * Building for another CPU (arm64 on an amd64 machine) runs its binaries under QEMU, which
 * Linux needs registered with binfmt_misc. Docker Desktop has it built in.
 */
function checkEmulation(platformList) {
  if (process.platform !== 'linux') return;
  const native = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const qemu = { amd64: 'qemu-x86_64', arm64: 'qemu-aarch64' };
  const missing = platformList
    .map((p) => p.split('/')[1])
    .filter((arch) => arch && arch !== native && qemu[arch])
    .filter((arch) => !existsSync(`/proc/sys/fs/binfmt_misc/${qemu[arch]}`));
  if (missing.length && !dryRun) {
    console.error(
      `Building for ${missing.join(', ')} needs QEMU emulation, which is not set up.\n` +
        'Install it (Debian/Ubuntu/Mint: sudo apt install qemu-user-static), or limit the\n' +
        'platforms with NSC_DOCKER_PLATFORMS.',
    );
    process.exit(1);
  }
}

function labels() {
  return [
    '--label',
    `org.opencontainers.image.version=${version}`,
    '--label',
    `org.opencontainers.image.revision=${gitRevision()}`,
    '--label',
    'org.opencontainers.image.source=https://github.com/lucienimmink/nightscout-companion',
    '--label',
    'org.opencontainers.image.title=Nightscout Companion',
  ];
}

if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version)) {
  console.error(`package.json version "${version}" is not a valid semantic version.`);
  process.exit(1);
}

switch (command) {
  case 'build':
    run('docker', [
      'build',
      ...labels(),
      '-t',
      LOCAL,
      '-t',
      `${repo}:${version}`,
      '-t',
      `${repo}:latest`,
      '.',
    ]);
    break;

  case 'push': {
    const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
    if (dirty.stdout?.trim() && !allowDirty && !dryRun) {
      console.error(
        'The working tree has uncommitted changes, so the pushed image would not match any commit.\n' +
          'Commit first, or pass --allow-dirty.',
      );
      process.exit(1);
    }
    const platformList = platforms.split(',').map((p) => p.trim());
    checkEmulation(platformList);
    if (!dryRun && spawnSync('docker', ['buildx', 'version'], { cwd: root }).status !== 0) {
      console.error(
        'docker buildx is not installed (Debian/Ubuntu/Mint: sudo apt install docker-buildx).',
      );
      process.exit(1);
    }
    const builders = spawnSync('docker', ['buildx', 'inspect', BUILDER], { cwd: root });
    if (builders.status !== 0) {
      console.warn(
        `Creating buildx builder "${BUILDER}" (docker-container driver) for multi-platform builds`,
      );
      run('docker', ['buildx', 'create', '--name', BUILDER, '--driver', 'docker-container']);
    }
    console.warn(`Pushing ${repo}:${version} and ${repo}:latest for ${platforms}`);
    // buildx builds every platform and pushes in one go (a multi-platform image can't be
    // loaded into the local image store first).
    run('docker', [
      'buildx',
      'build',
      '--builder',
      BUILDER,
      '--platform',
      platforms,
      ...labels(),
      '-t',
      `${repo}:${version}`,
      '-t',
      `${repo}:latest`,
      '--push',
      '.',
    ]);
    break;
  }

  case 'up':
    run('docker', ['compose', 'up', '-d', '--build']);
    break;
  case 'down':
    run('docker', ['compose', 'down']);
    break;
  case 'logs':
    run('docker', ['compose', 'logs', '-f']);
    break;

  default:
    console.error(
      'Usage: node scripts/docker.mjs <build|push|up|down|logs> [--dry-run] [--allow-dirty]',
    );
    process.exit(64);
}
