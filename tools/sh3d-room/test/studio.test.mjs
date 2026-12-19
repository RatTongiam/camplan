import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { isValidCamplanLink, formatJobFolderName, safeResolveInside, createQueueController } from '../studio/server.mjs';

test('F16 link validation', () => {
  assert.equal(isValidCamplanLink('https://camplan.primamotion.tech/?w=5&l=4&h=3&n=8&md=f3'), true);
  assert.equal(isValidCamplanLink('https://evil.example/?foo=bar'), false);
  assert.equal(isValidCamplanLink('javascript:alert(1)'), false);
  assert.equal(isValidCamplanLink('not-a-url'), false);
  assert.equal(isValidCamplanLink(''), false);
});

test('F16 job folder naming', () => {
  const link = 'https://camplan.primamotion.tech/?w=5&l=4&h=3&n=8&md=f3';
  const name = formatJobFolderName(link, new Date(2026, 11, 19, 22, 30));
  assert.equal(name, '2026-12-19 2230 5x4x3 f3 x8');
});

test('F16 path traversal blocked', () => {
  const base = path.resolve('/tmp/prima-rooms-test');
  assert.equal(safeResolveInside(base, '../etc/passwd'), null);
  assert.equal(safeResolveInside(base, 'job/../../secret'), null);
  assert.equal(safeResolveInside(base, '%2e%2e/etc/passwd'), null);
  assert.equal(safeResolveInside(base, 'job/Hero.jpg'), path.join(base, 'job', 'Hero.jpg'));
});

test('F16 queue limit (max 5 waiting)', () => {
  const q = createQueueController(5);
  let release;
  const blocker = new Promise((r) => { release = r; });
  // First task runs immediately
  assert.equal(q.enqueue(() => blocker).ok, true);
  // Next 5 tasks enter waiting queue
  for (let i = 1; i <= 5; i++) {
    const r = q.enqueue(() => Promise.resolve());
    assert.equal(r.ok, true, `Waiting task ${i} should be accepted`);
    assert.equal(r.position, i);
  }
  // 6th waiting task is rejected
  assert.equal(q.enqueue(() => Promise.resolve()).ok, false);
  release();
});
