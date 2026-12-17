import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groupParts, accPct, radarSvg, kindOf } from '../app/js/viz.js';
import { moduleAccuracy } from '../app/js/model.js';

const man = JSON.parse(readFileSync(new URL('../app/data/manifest.json', import.meta.url)));

test('learning path parts end with each assessment and the final', () => {
  const parts = groupParts(man.modules);
  assert.deepEqual(parts.map((p) => [p.chapters.map((c) => c.id).join(','), p.end?.id]),
    [['C1,C2', 'ASSESSMENT1'], ['C3,C4', 'ASSESSMENT2'], ['C5,C6,C7', 'ASSESSMENT3'], ['C8', 'FINAL2026']]);
  assert.equal(parts[0].label, 'Part 1 · Chapters 1–2');
  assert.deepEqual(parts[2].covers, ['Ch 5', 'Ch 6', 'Ch 7']);
  assert.equal(kindOf('FINAL2026'), 'f'); assert.equal(kindOf('ASSESSMENT2'), 'a'); assert.equal(kindOf('C4'), 'c');
});

test('module accuracy counts only evaluated components; untouched modules are absent (not zero)', () => {
  const att = {
    'C1::Q1': { results: { a: { status: 'correct' }, b: { status: 'incorrect' } } },
    'C1::Q2': { results: { a: { status: 'correct' } } },
    'C2::Q1': { results: { t: { status: 'pending_review' } } },
  };
  const acc = moduleAccuracy(att);
  assert.deepEqual(acc, { C1: { c: 2, n: 3 } });
  assert.equal(accPct(acc.C1), 67);
  assert.equal(accPct(acc.C2), null);
});

test('radar never plots a missing module as zero', () => {
  const svg = radarSvg(['C1', 'C2', 'C3'], { C1: 90, C2: null, C3: 50 });
  assert.equal((svg.match(/<circle /g) || []).length, 2);
  assert.match(svg, /—/);
});
