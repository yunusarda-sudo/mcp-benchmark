import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const validator = fileURLToPath(new URL('../scripts/validate-registry.mjs', import.meta.url));
const entry = {
  name: 'Test Server', category: 'Other', tools: [{ name: 'read' }],
  source: { type: 'manual', submittedAt: '2026-01-01T00:00:00Z' },
};

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-registry-validation-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', `core.hooksPath=${path.join(dir, 'no-hooks')}`, ...args], { cwd: dir, encoding: 'utf8' });
  const registry = path.join(dir, 'registry', 'servers');
  const write = (name, value) => fs.writeFileSync(path.join(registry, name), typeof value === 'string' ? value : JSON.stringify(value));
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD').trim(); };
  git('init', '-q');
  fs.mkdirSync(registry, { recursive: true });
  write('legacy.json', '{}'); // Out of scope: an unchanged, invalid historical record.
  write('delete-me.json', '{}');
  write('edit-me.json', entry);
  const base = commit();
  const run = (revision = base) => spawnSync(process.execPath, [validator, revision], { cwd: dir, encoding: 'utf8' });
  return { dir, registry, write, commit, run, base, git };
}

test('submission gate accepts changed valid records and ignores deleted or unchanged legacy entries', (t) => {
  const w = workspace(t);
  w.write('manual new.json', entry);
  w.write('registry-live.json', { ...entry, source: {
    type: 'registry', registry: 'registry.modelcontextprotocol.io', name: 'io.example/server',
    version: '1.0.0', remoteUrl: 'https://example.invalid/mcp', fetchedAt: '2026-01-01T00:00:00Z',
    toolsSha256: '0'.repeat(64),
  } });
  fs.rmSync(path.join(w.registry, 'delete-me.json'));
  w.commit();
  const result = w.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Validated 2 registry files/);
  assert.equal(result.stderr, '');
});

test('submission gate rejects malformed, schema-invalid and modified records by filename and field', (t) => {
  const w = workspace(t);
  w.write('manual-bad.json', { ...entry, tools: 'not-an-array' });
  w.write('manual-broken.json', '{broken');
  w.write('edit-me.json', { ...entry, source: { type: 'manual', submittedAt: 'not-a-date' } });
  w.write('manual-missing.json', { tools: [] });
  w.write('manual-nested.json', { ...entry, tools: [{}] });
  w.write('manual-extra.json', { ...entry, source: { ...entry.source, unverified: true } });
  fs.renameSync(path.join(w.registry, 'legacy.json'), path.join(w.registry, 'renamed legacy.json'));
  w.commit();
  const result = w.run();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /manual-bad\.json.*\/tools.*array/);
  assert.match(result.stderr, /manual-broken\.json.*invalid JSON/);
  assert.match(result.stderr, /edit-me\.json.*\/source\/submittedAt.*date-time/);
  assert.match(result.stderr, /manual-missing\.json.*required property 'name'/);
  assert.match(result.stderr, /manual-nested\.json.*\/tools\/0.*required property 'name'/);
  assert.match(result.stderr, /manual-extra\.json.*\/source.*additional properties: unverified/);
  assert.match(result.stderr, /renamed legacy\.json.*required property 'name'/);
  assert.doesNotMatch(result.stderr, /registry\/servers\/legacy\.json|delete-me\.json/);
});

test('submission gate fails closed on an invalid or missing base revision', (t) => {
  const w = workspace(t);
  for (const revision of ['--help', '0'.repeat(40)]) {
    const result = w.run(revision);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /base revision/i);
  }
});


test('a shallow PR merge checkout validates all commits against the target base', (t) => {
  const w = workspace(t);
  w.git('checkout', '-qb', 'feature');
  w.write('bad-from-first-commit.json', { ...entry, category: 'not a category' });
  w.commit();
  w.write('good-from-second-commit.json', entry);
  w.commit();
  w.git('checkout', '-qb', 'target', w.base);
  fs.writeFileSync(path.join(w.dir, 'target-only.txt'), 'unrelated base changes');
  const targetBase = w.commit();
  w.git('merge', '--no-ff', '-qm', 'PR merge', 'feature');

  const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-registry-shallow-'));
  t.after(() => fs.rmSync(clone, { recursive: true, force: true }));
  execFileSync('git', ['clone', '-q', '--depth=2', '--branch', 'target', pathToFileURL(w.dir).href, clone]);
  const result = spawnSync(process.execPath, [validator, targetBase], { cwd: clone, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /bad-from-first-commit\.json.*\/category/);
  assert.match(result.stderr, /1 of 2 changed registry files failed validation/);
});


test('the submission workflow uses the schema gate against the PR base, not leaderboard generation', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/validate-server.yml', import.meta.url), 'utf8');
  assert.match(workflow, /fetch-depth: 2/);
  assert.match(workflow, /BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.match(workflow, /node scripts\/validate-registry\.mjs "\$BASE_SHA"/);
  assert.doesNotMatch(workflow, /--update-leaderboard/);
});
