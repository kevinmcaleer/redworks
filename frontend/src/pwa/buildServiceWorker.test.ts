import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildServiceWorker, fillTemplate, shellFiles, shellVersion } from './buildServiceWorker';

let dir: string;
let template: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'redworks-sw-'));
  mkdirSync(join(dir, 'dist/assets'), { recursive: true });
  template = join(dir, 'template.js');
  writeFileSync(template, "const V = '__VERSION__';\nconst P = __PRECACHE__;\n");
  for (const file of ['index.html', 'sw.js', 'assets/a.js', 'assets/a.js.map', 'assets/f.woff', 'assets/f.woff2']) {
    writeFileSync(join(dir, 'dist', file), file);
  }
});

afterEach(() => rmSync(dir, { recursive: true }));

const built = () => {
  buildServiceWorker(template, join(dir, 'dist'));
  return readFileSync(join(dir, 'dist/sw.js'), 'utf8');
};

describe('the service worker build', () => {
  it('lists what the app needs, without the worker, source maps or old fonts', () => {
    expect(shellFiles(join(dir, 'dist'))).toEqual([
      '/assets/a.js',
      '/assets/f.woff2',
      '/index.html',
    ]);
  });

  it('fills in the version and the files', () => {
    expect(fillTemplate(readFileSync(template, 'utf8'), 'abc', ['/x'])).toBe(
      'const V = "abc";\nconst P = ["/x"];\n'
    );
  });

  it('keeps its version when nothing changed', () => {
    expect(built()).toBe(built());
  });

  it('changes its version when a file does, even under the same name', () => {
    const files = ['/index.html'];
    const before = shellVersion(join(dir, 'dist'), files);
    writeFileSync(join(dir, 'dist/index.html'), 'changed');

    expect(shellVersion(join(dir, 'dist'), files)).not.toBe(before);
  });

  it('changes its version when the worker itself does', () => {
    const before = built();
    writeFileSync(template, `${readFileSync(template, 'utf8')}// fixed\n`);

    expect(built().split('\n')[0]).not.toBe(before.split('\n')[0]);
  });
});
