import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Flags } from '../args.js';
import { destinations } from './destinations.js';
import { loadTimeouts } from '../config.js';
import { stateDir } from '../settingsPaths.js';
import { withLock } from '../stateLock.js';
import { installSkills, maybeRefreshSkills } from './updater.js';
import type { InstallReport } from './updaterState.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function packageMeta(): { name: string; version: string } {
  const parsed = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
  };
  return parsed;
}

export { stateDir };

export function templatesDir(): string {
  return path.join(packageRoot, 'skills');
}

export function runUpdate(): number {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['i', '-g', `${packageMeta().name}@latest`], {
    stdio: ['inherit', 'inherit', 'inherit'],
    windowsHide: false,
    shell: process.platform === 'win32',
  });
  return result.status ?? 1;
}

export async function runInit(f: Flags): Promise<InstallReport | null> {
  const bases = await destinations(f);
  if (!bases.length) return null;
  await keepInstalledSkillsFresh(f.profile);
  const meta = packageMeta();
  return withLock(
    stateDir(),
    () =>
      installSkills({
        pkgName: meta.name,
        version: meta.version,
        templates: templatesDir(),
        stateDir: stateDir(),
        bases,
      }),
    undefined,
    undefined,
    loadTimeouts({ profile: f.profile }, process.env, true).lockMs,
  );
}

export async function keepInstalledSkillsFresh(profile?: string): Promise<void> {
  try {
    if (process.stdout.isTTY) {
      const { default: updateNotifier } = await import('update-notifier');
      updateNotifier({ pkg: packageMeta(), updateCheckInterval: 1000 * 60 * 60 * 24 }).notify();
    }
    const meta = packageMeta();
    await withLock(
      stateDir(),
      () =>
        maybeRefreshSkills({
          pkgName: meta.name,
          version: meta.version,
          templates: templatesDir(),
          stateDir: stateDir(),
        }),
      undefined,
      undefined,
      loadTimeouts({ profile }, process.env, true).lockMs,
    );
  } catch {
    return;
  }
}
