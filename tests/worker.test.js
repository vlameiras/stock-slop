import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { cleanName, dateInWindow, isDate, parseSubmission } from '../worker/core.js';

const PINNED_NOW = Date.parse('2026-11-24T12:00:00Z');

describe('Worker validation logic (worker/core.js)', () => {
  it('validates YYYY-MM-DD dates in isDate', () => {
    assert.equal(isDate('2026-11-24'), true);
    assert.equal(isDate('2020-02-29'), true);
    assert.equal(isDate(''), false);
    assert.equal(isDate(null), false);
    assert.equal(isDate(12345), false);
    assert.equal(isDate('2026-1-1'), false);
    assert.equal(isDate('2026/11/24'), false);
    assert.equal(isDate('2026-13-01'), false);
    assert.equal(isDate('2026-11-24T00:00:00Z'), false);
  });

  it('accepts +/-1 UTC day and rejects +/-2 UTC days in dateInWindow', () => {
    assert.equal(dateInWindow('2026-11-23', PINNED_NOW), true);
    assert.equal(dateInWindow('2026-11-24', PINNED_NOW), true);
    assert.equal(dateInWindow('2026-11-25', PINNED_NOW), true);
    assert.equal(dateInWindow('2026-11-22', PINNED_NOW), false);
    assert.equal(dateInWindow('2026-11-26', PINNED_NOW), false);
  });

  it('sanitizes XSS/control chars, collapses whitespace, caps at 16 chars, and falls back in cleanName', () => {
    assert.equal(cleanName('  Alice   Bob  '), 'Alice Bob');
    assert.equal(cleanName('<script>alert(1)</script>'), 'scriptalert(1)/s');
    assert.equal(cleanName('A'.repeat(25)), 'A'.repeat(16));
    assert.equal(cleanName('<>"\'&\x00\x1f\x7f   '), 'Anonymous Degen');
    assert.equal(cleanName(''), 'Anonymous Degen');
    assert.equal(cleanName(null), 'Anonymous Degen');
    assert.equal(cleanName(undefined), 'Anonymous Degen');
  });

  it('validates and normalizes valid payloads in parseSubmission', () => {
    const res = parseSubmission({
      date: '2026-11-24',
      clientId: 'client_12345678',
      name: '  <b>Degen</b>   King  ',
      score: 12345.6,
      act: 3.9,
      days: 28.7,
      level: 7.4,
      modifier: 'bull!@#$%^&*()_extra_long_string',
      won: true,
    }, PINNED_NOW);

    assert.deepEqual(res, {
      entry: {
        date: '2026-11-24',
        clientId: 'client_12345678',
        name: 'bDegen/b King',
        score: 12346,
        act: 3,
        days: 28,
        level: 7,
        modifier: 'bull_extra_lon',
        won: 1,
      },
    });
  });

  it('rejects malformed bodies, expired dates, bad clientIds, and out-of-range numbers', () => {
    const valid = {
      date: '2026-11-24',
      clientId: 'client_12345678',
      name: 'Player',
      score: 500,
      act: 1,
      days: 10,
      level: 2,
      modifier: 'bull',
      won: false,
    };

    assert.deepEqual(parseSubmission(null, PINNED_NOW), { error: 'bad body' });
    assert.deepEqual(parseSubmission('str', PINNED_NOW), { error: 'bad body' });

    assert.deepEqual(parseSubmission({ ...valid, date: '2026-11-20' }, PINNED_NOW), { error: 'bad date' });
    assert.deepEqual(parseSubmission({ ...valid, date: 'invalid' }, PINNED_NOW), { error: 'bad date' });

    assert.deepEqual(parseSubmission({ ...valid, clientId: 'short' }, PINNED_NOW), { error: 'bad client' });
    assert.deepEqual(parseSubmission({ ...valid, clientId: 'bad client id!' }, PINNED_NOW), { error: 'bad client' });
    assert.deepEqual(parseSubmission({ ...valid, clientId: 12345678 }, PINNED_NOW), { error: 'bad client' });

    assert.deepEqual(parseSubmission({ ...valid, score: -1 }, PINNED_NOW), { error: 'bad numbers' });
    assert.deepEqual(parseSubmission({ ...valid, score: 1e14 }, PINNED_NOW), { error: 'bad numbers' });
    assert.deepEqual(parseSubmission({ ...valid, score: NaN }, PINNED_NOW), { error: 'bad numbers' });
    assert.deepEqual(parseSubmission({ ...valid, act: 0 }, PINNED_NOW), { error: 'bad numbers' });
    assert.deepEqual(parseSubmission({ ...valid, act: 6 }, PINNED_NOW), { error: 'bad numbers' });
    assert.deepEqual(parseSubmission({ ...valid, days: -1 }, PINNED_NOW), { error: 'bad numbers' });
    assert.deepEqual(parseSubmission({ ...valid, days: 5001 }, PINNED_NOW), { error: 'bad numbers' });
    assert.deepEqual(parseSubmission({ ...valid, level: 0 }, PINNED_NOW), { error: 'bad numbers' });
    assert.deepEqual(parseSubmission({ ...valid, level: 501 }, PINNED_NOW), { error: 'bad numbers' });
  });
});
