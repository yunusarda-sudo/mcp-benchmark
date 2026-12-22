import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('the npm package leaves out the registry data and keeps what the CLI needs', () => {
  const result = spawnSync('npm pack --dry-run --json --ignore-scripts', { encoding: 'utf8', shell: true });
  assert.equal(result.status, 0, result.stderr);
  const [{ files, unpackedSize }] = JSON.parse(result.stdout);
  const paths = files.map((file) => file.path);

  assert.deepEqual(paths.filter((file) => file.startsWith('registry/')), []);
  for (const file of ['dist/cli.js', 'dist/index.js', 'dist/index.d.ts', 'package.json']) assert.ok(paths.includes(file), file);
  assert.ok(unpackedSize < 1_000_000, `unpacked size is ${unpackedSize} bytes`);
});

test('--ecosystem explains how to get the registry data when it is not installed', (t) => {
  // Same layout as the npm package: dist/ and package.json without registry/.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-benchmark-package-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync('dist', path.join(dir, 'dist'), { recursive: true });
  fs.copyFileSync('package.json', path.join(dir, 'package.json'));

  const run = (...args) => spawnSync(process.execPath, [path.join(dir, 'dist', 'cli.js'), '--ecosystem', ...args], { encoding: 'utf8' });

  const missing = run();
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, '');
  assert.match(missing.stderr, /git clone .*mcp-benchmark\.git/);
  assert.match(missing.stderr, /--registry-dir mcp-benchmark\/registry\/servers/);

  const provided = run('--json', '--registry-dir', path.resolve('fixtures/registry-sample'));
  assert.equal(provided.status, 0, provided.stderr);
  assert.equal(JSON.parse(provided.stdout).length, 2);
});
