import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const links = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'sh3d-room', 'test', 'fixtures', 'links.json'), 'utf8'));

test('F17c headless render smoke test (opt-in RENDER_TEST=1)', { skip: process.env.RENDER_TEST !== '1' }, () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'room3d-render-'));
  execFileSync('node', [
    path.join(__dirname, '..', 'cli.mjs'),
    '--link', links['rat-5x4x3-treadmill'].link,
    '--out', tmpDir,
    '--render',
    '--res', '640x360',
    '--samples', '32'
  ], { stdio: 'inherit' });
  const hero = path.join(tmpDir, 'Hero.png');
  assert.ok(fs.existsSync(hero), 'Hero.png must exist');
  const size = fs.statSync(hero).size;
  assert.ok(size > 5000, `Hero.png looks blank/too small: ${size} bytes`);
});
