import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const read = (relativePath) => fs.readFileSync(path.join(DOCS, relativePath), 'utf8');

test('index.html no longer loads the Tailwind Play CDN', () => {
  assert.equal(read('index.html').includes('cdn.tailwindcss.com'), false);
});

test('index.html has no inline script blocks; every script is an external deferred file', () => {
  const html = read('index.html');
  const scriptTags = html.match(/<script\b[^>]*>/g) ?? [];
  assert.ok(scriptTags.length > 0, 'expected external script tags');
  for (const tag of scriptTags) {
    assert.match(tag, /\bsrc="[^"]+"/, `inline script tag found: ${tag}`);
    assert.match(tag, /\bdefer\b/, `script tag is not deferred: ${tag}`);
  }
});

test('docs/styles.css is committed, non-empty compiled Tailwind output', () => {
  const css = read('styles.css');
  assert.ok(css.length > 0, 'styles.css is empty');
  assert.equal(/@tailwind|@apply/.test(css), false, 'styles.css holds uncompiled directives');
  assert.ok(css.includes('--tw-'), 'missing Tailwind preflight');
  assert.ok(css.includes('.sr-only'), 'missing a utility that only the content scan emits');
  // input.css has its own `.hidden,[hidden]` rule, so match the bare utility exactly.
  assert.ok(css.includes('.hidden{display:none}'), 'missing .hidden: the content scan found nothing');
});

test('docs/styles.css includes the custom site rules and reduced-motion block', () => {
  const css = read('styles.css');
  assert.ok(css.includes('.sheet'), 'missing .sheet');
  assert.ok(css.includes('.stamp'), 'missing .stamp');
  assert.ok(css.includes('prefers-reduced-motion'), 'missing reduced-motion block');
});

// The registry data is about 28 MB, so it must not be part of the first load.
function registryLoaderWithFakePage() {
  const source = read('site.js').match(/\/\/ --- registry loader[^\n]*\n([\s\S]*?)\/\/ --- end registry loader/);
  assert.ok(source, 'registry loader markers not found in site.js');
  const create = vm.runInNewContext(`${source[1]}; createRegistryLoader;`);
  const added = [];
  const page = {
    createElement: () => ({ remove() { this.removed = true; } }),
    head: { appendChild: (node) => added.push(node) },
  };
  const win = {};
  return { load: create(page, win), added, win };
}

test('index.html does not load the registry data on first paint', () => {
  assert.equal(/<script[^>]*ecosystem-data\.js/.test(read('index.html')), false);
});

test('the registry loader requests the data once and reuses it', async () => {
  const { load, added, win } = registryLoaderWithFakePage();
  assert.equal(added.length, 0);
  const first = load();
  const second = load();
  assert.equal(added.length, 1);
  assert.equal(added[0].src, 'ecosystem-data.js');
  win.ECOSYSTEM_DATA = [];
  added[0].onload();
  assert.equal(await first, win.ECOSYSTEM_DATA);
  assert.equal(await second, win.ECOSYSTEM_DATA);
  await load();
  assert.equal(added.length, 1);
});

test('the registry loader can retry after a failed request or an empty script', async () => {
  const { load, added, win } = registryLoaderWithFakePage();
  const offline = load();
  added[0].onerror();
  await assert.rejects(offline, /did not load/);
  assert.equal(added[0].removed, true);

  const truncated = load();
  added[1].onload();
  await assert.rejects(truncated, /did not load/);

  const retry = load();
  win.ECOSYSTEM_DATA = [];
  added[2].onload();
  await retry;
  assert.equal(added.length, 3);
});

test('docs/site.js parses as a valid classic script', () => {
  assert.doesNotThrow(() => new vm.Script(read('site.js'), { filename: 'site.js' }));
});

test('every docs script parses as a valid classic script', () => {
  for (const file of ['app.js', 'site.js']) {
    assert.doesNotThrow(() => new vm.Script(read(file), { filename: file }), `${file} failed to parse`);
  }
});
