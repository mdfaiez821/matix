// MATIX LFS — live formula substitution.
// Renders a stored symbolic equation with the STUDENT's own typed values substituted.
// Unknowns stay symbolic; nothing is solved, rearranged or simplified. The only arithmetic allowed
// is the approved exponent product m*t (frequency x time) when both student values are present and
// the time is not the unknown. A wrong student value is shown as typed — never replaced by a key.
import { parseDecimal, Q } from './checker.js';

// ---------- tokenizer / parser ----------
function tokenize(src) {
  const toks = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) { let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++; toks.push({ t: 'num', v: src.slice(i, j) }); i = j; continue; }
    if (/[A-Za-z_]/.test(c)) { let j = i; while (j < src.length && /[A-Za-z_0-9]/.test(src[j])) j++; toks.push({ t: 'id', v: src.slice(i, j) }); i = j; continue; }
    if ('+-*/^()='.includes(c)) { toks.push({ t: c }); i++; continue; }
    throw new Error('bad char ' + c);
  }
  return toks;
}
export function parse(src) {
  const toks = tokenize(src); let p = 0;
  const peek = () => toks[p]; const eat = (t) => { if (toks[p]?.t !== t) throw new Error('expected ' + t); return toks[p++]; };
  function primary() {
    const tk = peek();
    if (!tk) throw new Error('eof');
    if (tk.t === 'num') { p++; return { k: 'num', v: tk.v }; }
    if (tk.t === 'id') { p++; return { k: 'id', v: tk.v }; }
    if (tk.t === '(') { p++; const e = add(); eat(')'); return { k: 'par', e }; }
    if (tk.t === '-') { p++; return { k: 'neg', e: power() }; }
    throw new Error('unexpected ' + tk.t);
  }
  function power() { const b = primary(); if (peek()?.t === '^') { p++; return { k: 'pow', b, e: unary() }; } return b; }
  function unary() { if (peek()?.t === '-') { p++; return { k: 'neg', e: unary() }; } return power(); }
  function mul() { let l = unary(); while (peek() && (peek().t === '*' || peek().t === '/')) { const op = toks[p++].t; l = { k: op === '*' ? 'mul' : 'div', l, r: unary() }; } return l; }
  function add() { let l = mul(); while (peek() && (peek().t === '+' || peek().t === '-')) { const op = toks[p++].t; l = { k: op === '+' ? 'add' : 'sub', l, r: mul() }; } return l; }
  const lhs = add();
  if (peek()?.t === '=') { p++; const rhs = add(); if (p !== toks.length) throw new Error('trailing'); return { k: 'eq', l: lhs, r: rhs }; }
  if (p !== toks.length) throw new Error('trailing');
  return lhs;
}

// ---------- LaTeX rendering with student values ----------
const GREEK = {};
export function symTex(name) {
  const esc = (s) => s.replace(/_/g, '\\_');
  const m = /^([A-Za-z])(\d*)_(.+)$/.exec(name);
  if (m) return `${m[1]}_{${m[2] ? m[2] + ',' : ''}\\mathrm{${esc(m[3])}}}`;
  const n = /^([A-Za-z]+)(\d+)$/.exec(name);
  if (n) return `${n[1].length === 1 ? n[1] : `\\mathrm{${n[1]}}`}_{${n[2]}}`;
  if (name.length === 1) return name;
  if (GREEK[name]) return GREEK[name];
  return `\\mathrm{${esc(name)}}`;
}
const strip = (e) => (e.k === 'par' ? strip(e.e) : e);

// env: symbol -> student's raw string (already validated as decimal) or undefined
export function toTex(ast, env, opts = {}) {
  const val = (name) => { const v = env[name]; return v !== undefined && v !== null && String(v).trim() !== '' && parseDecimal(v).ok ? String(v).trim() : null; };
  const numTex = (s) => (s.startsWith('-') ? `(${s})` : s);
  function prodOfKnown(e) { // approved m*t only: both operands are identifiers with student values
    e = strip(e);
    if (!opts.mtEval || e.k !== 'mul') return null;
    const a = strip(e.l), b = strip(e.r);
    if (a.k !== 'id' || b.k !== 'id') return null;
    if (opts.unknown && (a.v === opts.unknown || b.v === opts.unknown)) return null;
    const va = val(a.v), vb = val(b.v);
    if (va === null || vb === null) return null;
    const qa = parseDecimal(va).q, qb = parseDecimal(vb).q;
    const prod = Q(qa.n * qb.n, qa.d * qb.d);
    // render exact product as decimal when terminating, else as fraction
    let k = 0; while (k <= 12 && (prod.n * 10n ** BigInt(k)) % prod.d !== 0n) k++;
    if (k > 12) return `\\tfrac{${prod.n}}{${prod.d}}`;
    const sc = (prod.n * 10n ** BigInt(k)) / prod.d; const neg = sc < 0n; let s = (neg ? -sc : sc).toString();
    if (k > 0) { s = s.padStart(k + 1, '0'); s = s.slice(0, -k) + '.' + s.slice(-k); }
    return (neg ? '-' : '') + s;
  }
  function r(e, ctx) {
    switch (e.k) {
      case 'num': return e.v;
      case 'id': { const v = val(e.v); return v === null ? symTex(e.v) : `{\\color{#0b6e75}${numTex(v)}}`; }
      case 'par': return `\\left(${r(e.e)}\\right)`;
      case 'neg': return `-${r(e.e, 'neg')}`;
      case 'add': return `${r(e.l)} + ${r(e.r)}`;
      case 'sub': return `${r(e.l)} - ${r(e.r, 'sub')}`;
      case 'mul': return `${r(e.l, 'mul')} \\times ${r(e.r, 'mul')}`;
      case 'div': return `\\dfrac{${r(strip(e.l))}}{${r(strip(e.r))}}`;
      case 'pow': {
        const pk = prodOfKnown(e.e);
        const ex = pk !== null ? `{\\color{#0b6e75}${pk}}` : r(strip(e.e));
        const base = strip(e.b);
        const bt = base.k === 'id' || base.k === 'num' ? r(base) : `\\left(${r(base)}\\right)`;
        return `${bt}^{${ex}}`;
      }
      case 'eq': return `${r(e.l)} = ${r(e.r)}`;
      default: return '';
    }
  }
  return r(ast);
}

// Build the student's selected annuity form (A or S) from the stored canonical equation,
// reusing its own rate (i) and period (n) sub-expressions. Display only — never evaluated.
export function annuityForm(eq, choice) {
  const ast = parse(eq);
  let I = null, N = null, R = null;
  (function find(e) {
    if (!e || I) return;
    if (e.k === 'pow') { const b = strip(e.b); if (b.k === 'add' && strip(b.l).k === 'num' && strip(b.l).v === '1') { I = b.r; N = strip(strip(e.e).k === 'neg' ? strip(e.e).e : e.e); return; } }
    for (const key of ['l', 'r', 'e', 'b']) if (e[key]) find(e[key]);
  })(ast.r);
  (function findR(e) { e = strip(e); if (e.k === 'div') return findR(e.l); if (e.k === 'mul') { R = e.l; } })(ast.r);
  if (!I || !N || !R) return null;
  const P = (x) => ({ k: 'par', e: x });
  const one = { k: 'num', v: '1' };
  const base = P({ k: 'add', l: one, r: I });
  const rhs = choice === 'A'
    ? { k: 'div', l: { k: 'mul', l: R, r: P({ k: 'sub', l: one, r: { k: 'pow', b: base, e: { k: 'neg', e: (N.k === 'id' || N.k === 'num') ? N : P(N) } } }) }, r: I }
    : { k: 'div', l: { k: 'mul', l: R, r: P({ k: 'sub', l: { k: 'pow', b: base, e: (N.k === 'id' || N.k === 'num') ? N : P(N) }, r: one }) }, r: I };
  return { k: 'eq', l: { k: 'id', v: choice }, r: rhs };
}

// env builder: stage operands map symbol -> source (uid, fid) inside the same parent
export function stageTex(stage, getValue, choiceValue) {
  if (!stage.eq || String(stage.kind || '').startsWith('manual')) return null;
  const env = {};
  for (const o of stage.operands || []) env[o.sym] = getValue(o.uid, o.fid);
  delete env[stage.out]; // the stage's unknown always stays symbolic
  let ast;
  if (stage.choice_field) {
    if (!choiceValue) return { pending: 'choose' };
    if (choiceValue === stage.canon) ast = parse(stage.eq);
    else {
      // rebuild the student's chosen form from the same i and n; if the stored formula has extra
      // structure (e.g. deferred arrears), show the plain textbook form with i and n symbolic instead
      const rt = annuityForm(stage.eq, stage.canon);
      const same = rt && toTex(rt.r, {}) === toTex(parse(stage.eq).r, {});
      ast = same ? annuityForm(stage.eq, choiceValue)
        : parse(choiceValue === 'A' ? 'A=R*(1-(1+i)^(-n))/i' : 'S=R*((1+i)^n-1)/i');
    }
  } else ast = parse(stage.eq);
  return { tex: toTex(ast, env, { mtEval: !!stage.mt_eval, unknown: stage.out }) };
}
