import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parse, toTex, annuityForm, stageTex } from '../app/js/lfs.js';

const dir = new URL('../app/data/modules/', import.meta.url);
const modules = readdirSync(dir).map((f) => JSON.parse(readFileSync(new URL(f, dir))));
const allItems = Object.assign({}, ...modules.map((m) => m.items));

test('LFS substitutes student values, keeps unknown symbolic, no solving', () => {
  const st = { eq: 'I=P*r*t', out: 'I', operands: [{ sym: 'P', uid: 'u', fid: 'P' }, { sym: 'r', uid: 'u', fid: 'r' }, { sym: 't', uid: 'u', fid: 't' }] };
  const vals = { P: '15500', r: '0.07' }; // r is WRONG on purpose: must be shown as typed
  const { tex } = stageTex(st, (u, f) => vals[f]);
  assert.match(tex, /15500/); assert.match(tex, /0\.07/); assert.match(tex, /t$/);
  assert.doesNotMatch(tex, /1085/); // no product computed
});

test('only m*t exponent is evaluated, and only when both values present', () => {
  const st = { eq: 'S=P*(1+k/m)^(m*t)', out: 'S', mt_eval: true, operands: ['P', 'k', 'm', 't'].map((s) => ({ sym: s, uid: 'u', fid: s })) };
  let r = stageTex(st, (u, f) => ({ P: '1000', k: '0.06', m: '12', t: '2.5' })[f]);
  assert.match(r.tex, /\^\{\{\\color\{#0b6e75\}30\}\}/);
  assert.match(r.tex, /\\dfrac\{.*0\.06.*\}\{.*12.*\}/); // k/m stays a fraction
  r = stageTex(st, (u, f) => ({ P: '1000', k: '0.06', m: '12' })[f]);
  assert.doesNotMatch(r.tex, /\{30\}/);
  const unk = { ...st, eq: 'S=P*(1+k/m)^(m*t)', out: 't' };
  r = stageTex(unk, (u, f) => ({ S: '2000', P: '1000', k: '0.06', m: '12', t: '9' })[f]);
  assert.doesNotMatch(r.tex, /108/); // time is the unknown -> no evaluation
});

test('annuity neutral choice renders the student-selected form, even if wrong', () => {
  const eq = 'S=R*((1+k/m)^(m*t)-1)/(k/m)';
  const a = toTex(annuityForm(eq, 'A'), {});
  const s = toTex(annuityForm(eq, 'S'), {});
  assert.match(a, /^A = /); assert.match(a, /\^\{-\\left\(m \\times t\\right\)\}/);
  assert.match(s, /^S = /);
  assert.equal(stageTex({ eq, out: 'S', choice_field: 'formula_choice', operands: [] }, () => null, null).pending, 'choose');
});

test('every stored equation parses and every choice stage yields both forms', () => {
  const errs = []; let n = 0, c = 0;
  for (const it of Object.values(allItems)) for (const s of it.stages) {
    if (!s.eq || s.kind.startsWith('manual')) continue; n++;
    try { parse(s.eq); } catch (e) { errs.push(`${it.uid}: ${s.eq} (${e.message})`); }
    if (s.choice_field) { c++; for (const ch of ['A', 'S']) if (!annuityForm(s.eq, ch)) errs.push(`${it.uid}: no ${ch} form for ${s.eq}`); }
  }
  console.log(`equations: ${n}, choice-gated: ${c}`);
  assert.deepEqual(errs, []);
});

test('no answer key leaks into an empty LFS render', () => {
  const leaks = [];
  for (const it of Object.values(allItems)) for (const s of it.stages) {
    if (!s.eq) continue;
    const r = stageTex(s, () => undefined, 'S');
    if (!r || !r.tex) continue;
    const nums = (r.tex.match(/\d+(\.\d+)?/g) || []).filter((x) => !(s.eq.includes(x)));
    if (nums.length) leaks.push(`${it.uid}: ${nums.join(',')}`);
  }
  assert.deepEqual(leaks, []);
});

test('operand and owner references resolve inside the same parent', () => {
  const errs = [];
  for (const m of modules) for (const p of m.parents) {
    const members = new Set(p.members);
    for (const u of p.members) {
      const it = m.items[u];
      const fids = (uid) => new Set((m.items[uid]?.fields || []).map((f) => f.id).concat((m.items[uid]?.route?.retrospective?.route_fields || []).map((f) => f.id)));
      for (const s of it.stages) for (const o of s.operands || []) {
        if (!members.has(o.uid)) errs.push(`${u}: operand ${o.sym} from other parent ${o.uid}`);
        else if (!fids(o.uid).has(o.fid)) errs.push(`${u}: operand ${o.sym} -> missing field ${o.uid}/${o.fid}`);
      }
      for (const f of it.fields) if (f.owner) {
        if (!members.has(f.owner.uid)) errs.push(`${u}/${f.id}: owner in other parent ${f.owner.uid}`);
        else if (!fids(f.owner.uid).has(f.owner.field_id)) errs.push(`${u}/${f.id}: owner field missing`);
      }
    }
  }
  console.log(`reference problems: ${errs.length}`);
  assert.deepEqual(errs.slice(0, 20), []);
});

test('no annuity working is shown before an A/S formula choice is made', () => {
  const leaks = [];
  for (const it of Object.values(allItems)) {
    const hasChoice = it.fields.some((f) => f.options && f.options.map((o) => o.id).sort().join() === 'A,S');
    if (!hasChoice) continue;
    for (const s of it.stages) {
      if (!s.eq || s.kind.startsWith('manual') || !s.canon) continue;
      const r = stageTex(s, () => undefined, undefined);
      if (!r || !r.pending) leaks.push(`${it.uid}: ${s.eq}`);
      for (const ch of ['A', 'S']) { const t = stageTex(s, () => undefined, ch); if (!t?.tex?.startsWith(ch === s.canon ? '' : ch)) leaks.push(`${it.uid} ${ch}`); }
    }
  }
  assert.deepEqual(leaks, []);
});
