import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_DATA = 'docs/ecosystem-data.js';
// GitHub warns at 50 MB and rejects a push with a file over 100 MB.
const MAX_BYTES = 40 * 1024 * 1024;

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

test('no file in the repository comes near GitHub\'s 100 MB limit', () => {
  // Includes new files that are not committed yet, so the sync fails before it pushes one.
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
  assert.ok(files.includes('LEADERBOARD.md'));
  const large = [...new Set(files)]
    .map(file => ({ file, stat: fs.lstatSync(path.join(ROOT, file), { throwIfNoEntry: false }) }))
    .filter(({ stat }) => stat?.isFile() && stat.size > MAX_BYTES)
    .map(({ file, stat }) => `${file} (${Math.round(stat.size / 1024 / 1024)} MB)`);
  assert.deepEqual(large, []);
});

test('the site data is not committed, and every workflow that deploys the site generates it first', () => {
  assert.equal(git('ls-files', '--', SITE_DATA), '');
  assert.equal(git('check-ignore', '--no-index', SITE_DATA).trim(), SITE_DATA);

  const dir = path.join(ROOT, '.github', 'workflows');
  const deploying = fs.readdirSync(dir)
    .map(name => ({ name, text: fs.readFileSync(path.join(dir, name), 'utf8') }))
    .filter(({ text }) => text.includes('actions/upload-pages-artifact@'));
  assert.deepEqual(deploying.map(w => w.name).sort(), ['deploy-pages.yml', 'sync-ecosystem.yml']);
  for (const { name, text } of deploying) {
    const upload = text.indexOf('actions/upload-pages-artifact@');
    // Look only at the job that uploads: other jobs run on another machine.
    const job = text.slice(text.lastIndexOf('runs-on:', upload), upload);
    const build = job.indexOf('run: npm run build');
    const generate = job.indexOf('run: npm run generate-ecosystem');
    assert.ok(build !== -1 && generate > build, `${name} uploads the site without generating ${SITE_DATA}`);
  }
});
