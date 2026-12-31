/// <reference types="node" />
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The design system is only a system while nothing goes round it. These tests
 * are the fence: a colour written by hand in a stylesheet, or a token used
 * that was never defined, fails here rather than drifting in unnoticed — which
 * is how the app came to have three different blues before it had tokens.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function filesUnder(dir: string, extension: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path, extension);
    return path.endsWith(extension) ? [path] : [];
  });
}

/** Every file of a kind under src with its text, keyed by its path from src. */
function read(extension: string): Record<string, string> {
  return Object.fromEntries(
    filesUnder(SRC, extension).map((path) => [relative(SRC, path), readFileSync(path, 'utf8')])
  );
}

// Read from disk, not imported: the test runner replaces every stylesheet it
// is asked to import with an empty one.
const TOKENS = join('styles', 'tokens.css');
const cssFiles = read('.css');
const componentFiles = Object.fromEntries(
  Object.entries(read('.tsx')).filter(([path]) => !path.endsWith('.test.tsx'))
);

/** CSS with its comments removed, so prose about a colour is not a colour. */
function rules(path: string): string {
  return cssFiles[path].replace(/\/\*[\s\S]*?\*\//g, '');
}

const stylesheets = Object.keys(cssFiles).filter((path) => path !== TOKENS);
const defined = new Set(
  [...rules(TOKENS).matchAll(/(--rw-[a-z0-9-]+)\s*:/g)].map((match) => match[1])
);

describe('design tokens', () => {
  it('finds the stylesheets it is guarding', () => {
    expect(stylesheets).toContain('App.css');
    expect(Object.keys(componentFiles).length).toBeGreaterThan(20);
  });

  it('defines a palette, roles, type, space, radius and shadow', () => {
    for (const token of [
      '--rw-red-600',
      '--rw-color-brand',
      '--rw-color-action',
      '--rw-color-focus',
      '--rw-font-sans',
      '--rw-text-base',
      '--rw-space-4',
      '--rw-radius-md',
      '--rw-shadow-md',
    ]) {
      expect(defined.has(token), token).toBe(true);
    }
  });

  it.each(stylesheets)(
    '%s writes no colour of its own',
    (path) => {
      const raw = rules(path).match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) ?? [];
      expect(raw).toEqual([]);
    }
  );

  it.each(stylesheets)(
    '%s uses only tokens that exist',
    (path) => {
      const used = [...rules(path).matchAll(/var\((--rw-[a-z0-9-]+)/g)].map((match) => match[1]);
      expect(used.filter((token) => !defined.has(token))).toEqual([]);
    }
  );

  it('resolves every token that points at another token', () => {
    const references = [...rules(TOKENS).matchAll(/var\((--rw-[a-z0-9-]+)/g)].map(
      (match) => match[1]
    );
    expect(references.filter((token) => !defined.has(token))).toEqual([]);
  });

  it('keeps inline styles in components off raw colours too', () => {
    const rawColour = /(outline|border|background|color):\s*'[^']*#[0-9a-fA-F]{3,8}/;
    const offenders = Object.keys(componentFiles).filter((path) =>
      rawColour.test(componentFiles[path])
    );
    expect(offenders).toEqual([]);
  });
});
