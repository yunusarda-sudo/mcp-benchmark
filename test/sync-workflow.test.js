import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, '.github', 'scripts', 'apply-sync-patch.sh');

const WRITES = /contents: write|write-all/;

const jobs = text => Object.fromEntries(
  text.slice(text.indexOf('\njobs:\n') + 6).split(/\n(?=  [a-z][\w-]*:\n)/).slice(1)
    .map(part => [part.slice(2, part.indexOf(':')), part]));

test('no workflow job both runs npm and can write to the repository', () => {
  const dir = path.join(ROOT, '.github', 'workflows');
  for (const name of fs.readdirSync(dir)) {
    const workflow = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.doesNotMatch(workflow.slice(0, workflow.indexOf('\njobs:\n')), WRITES, name);
    for (const [job, text] of Object.entries(jobs(workflow))) {
      const runsPackages = /\b(npm|npx|node) /.test(text) || text.includes('actions/setup-node@');
      assert.ok(!(runsPackages && WRITES.test(text)), `${name}, job ${job}`);
    }
  }
  const sync = jobs(fs.readFileSync(path.join(dir, 'sync-ecosystem.yml'), 'utf8')).sync;
  assert.match(sync, /persist-credentials: false/);
});

/** Makes a patch in a small repository, puts the repository back, and runs the script on it. */
function applyPatch(t, change) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-patch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'repo');
  const patch = path.join(dir, 'sync.patch');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  fs.mkdirSync(repo);
  git('init', '-q');
  write('README.md', 'old\n');
  write('registry/servers/old.json', '{}\n');
  write('package.json', '{}\n');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'base');
  change({ repo, write });
  git('add', '-A');
  fs.writeFileSync(patch, git('diff', '--cached', '--binary', '--no-renames'));
  git('reset', '-q', '--hard');
  const run = spawnSync('bash', [SCRIPT, patch], { cwd: repo, encoding: 'utf8' });
  return { ...run, staged: git('diff', '--cached', '--name-only', '--no-renames').trim().split('\n').filter(Boolean) };
}

test('registry data from the sync job is staged', t => {
  const run = applyPatch(t, ({ repo, write }) => {
    write('README.md', 'new\n');
    write('registry/servers/io-example.json', '{"a":1}\n');
    fs.rmSync(path.join(repo, 'registry/servers/old.json'));
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.staged, ['README.md', 'registry/servers/io-example.json', 'registry/servers/old.json']);
});

const refused = {
  'an agent settings file': ({ write }) => write('.claude/settings.json', '{}\n'),
  'a workflow': ({ write }) => write('.github/workflows/x.yml', 'on: push\n'),
  'package.json': ({ write }) => write('package.json', '{"scripts":{}}\n'),
  'a script among the registry data': ({ write }) => write('registry/servers/x.js', '1\n'),
  'a symlink with an allowed name': ({ repo }) => fs.symlinkSync('/etc/passwd', path.join(repo, 'registry/servers/x.json')),
  'an executable with an allowed name': ({ repo, write }) => {
    write('registry/servers/x.json', '{}\n');
    fs.chmodSync(path.join(repo, 'registry/servers/x.json'), 0o755);
  },
};
for (const [name, change] of Object.entries(refused)) {
  test(`${name} from the sync job is refused, with everything next to it`, t => {
    const run = applyPatch(t, helpers => {
      helpers.write('README.md', 'new\n');
      change(helpers);
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Refused change/);
    assert.deepEqual(run.staged, []);
  });
}
