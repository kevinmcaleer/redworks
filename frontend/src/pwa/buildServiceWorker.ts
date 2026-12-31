import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Every built file the app needs to run, as the path it is served at. */
export function shellFiles(outDir: string): string[] {
  return readdirSync(outDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(outDir, join(entry.parentPath, entry.name)))
    // .woff is only the fallback for browsers too old to run a service worker.
    .filter((path) => path !== 'sw.js' && !/\.(map|woff)$/.test(path))
    .map((path) => `/${path.split(sep).join('/')}`)
    .sort();
}

/**
 * Changes exactly when a shell file does, so a rebuild of the same source does
 * not tell anyone there is an update.
 */
export function shellVersion(outDir: string, files: string[]): string {
  const hash = createHash('sha256');
  for (const file of files) hash.update(file).update(readFileSync(join(outDir, file)));
  return hash.digest('hex').slice(0, 12);
}

export function fillTemplate(template: string, version: string, files: string[]): string {
  return template
    .replace("'__VERSION__'", () => JSON.stringify(version))
    .replace('= __PRECACHE__;', () => `= ${JSON.stringify(files)};`);
}

/** Writes `sw.js` into a finished build. */
export function buildServiceWorker(templatePath: string, outDir: string): void {
  const files = shellFiles(outDir);
  const template = readFileSync(templatePath, 'utf8');
  // The worker's own text counts too: a fix to it is a new version.
  const version = createHash('sha256')
    .update(template)
    .update(shellVersion(outDir, files))
    .digest('hex')
    .slice(0, 12);
  writeFileSync(join(outDir, 'sw.js'), fillTemplate(template, version, files));
}
