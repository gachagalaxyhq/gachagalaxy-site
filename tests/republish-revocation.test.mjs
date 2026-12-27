import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRevoked, needsRepublish, plan } from '../scripts/republish_marks.mjs';

test('republish opens at 27 days, skips fresh records and rejects absent or future timestamps', () => {
  const published = BigInt(Date.parse('2026-12-01T20:43:48Z') / 1000);
  const boundary = published + 27n * 86400n;
  assert.equal(needsRepublish(published, boundary - 1n), false);
  assert.equal(needsRepublish(published, boundary), true);
  assert.equal(needsRepublish(published, boundary + 4n * 86400n), true);
  assert.equal(needsRepublish(boundary, boundary), false);
  assert.throws(() => needsRepublish(0n, boundary));
  assert.throws(() => needsRepublish(boundary + 1n, boundary));
});

test('revoked Marks are skipped, others republished', () => {
  const r = loadRevoked(JSON.stringify({ revoked: [{ grader: 'psa', cert: '109308847', reason: 'x', at: '2026-11-09' }] }));
  assert.deepEqual(plan(['109308847', '100863346'], r), { publish: ['100863346'], skipped: ['109308847'] });
});
test('malformed revocation list fails closed', () => {
  for (const bad of ['{}', '{"revoked":{}}', '{"revoked":[{"grader":"PSA","cert":"../x"}]}', 'nope'])
    assert.throws(() => loadRevoked(bad));
});
test('shipped revocation list is valid', () => {
  loadRevoked(fs.readFileSync(new URL('../src/revoked.json', import.meta.url), 'utf8'));
});
