// MATIX checker — exact decimal comparison against frozen 16D keys (Batch 17A2 policies).
// No floating point, no general tolerance, no error-carried-forward, no recomputation of answers.

// ---------- exact rationals on BigInt ----------
const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
export function Q(n, d = 1n) {
  if (d === 0n) throw new Error('zero denominator');
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d) || 1n;
  return { n: n / g, d: d / g };
}
export const qEq = (a, b) => a.n === b.n && a.d === b.d;
export function qFromKey(s) { // "p/q" or "123" or "-1.25"
  s = String(s).trim();
  if (s.includes('/')) { const [p, q] = s.split('/'); return Q(BigInt(p), BigInt(q)); }
  return parseDecimal(s).q;
}
const pow10 = (k) => 10n ** BigInt(k);

// Scale q to k decimals with rounding mode; returns BigInt scaled integer.
function scaled(q, k, mode) {
  const num = q.n * pow10(k), den = q.d;
  const neg = num < 0n, a = neg ? -num : num;
  let qt = a / den; const r = a % den;
  if (mode === 'round' && r * 2n >= den) qt += 1n; // half away from zero
  return neg ? -qt : qt;
}
export function toFixed(q, k) { // half away from zero, string with k decimals
  const v = scaled(q, k, 'round'); const neg = v < 0n; let s = (neg ? -v : v).toString();
  if (k > 0) { s = s.padStart(k + 1, '0'); s = s.slice(0, -k) + '.' + s.slice(-k); }
  return (neg ? '-' : '') + s;
}
export function exactDecimalString(q, maxDp = 6) { // exact terminating representation if short enough
  for (let k = 0; k <= maxDp; k++) if ((q.n * pow10(k)) % q.d === 0n) return toFixed(q, k);
  return null;
}

// ---------- input grammar (D17-03: plain numbers only) ----------
const DEC_RE = /^-?(\d+(\.\d*)?|\.\d+)$/;
export function parseDecimal(raw) {
  const s = String(raw ?? '').trim();
  if (!DEC_RE.test(s)) return { ok: false };
  const neg = s.startsWith('-'); const body = neg ? s.slice(1) : s;
  const [ip, fp = ''] = body.split('.');
  const digits = BigInt((ip || '0') + fp);
  return { ok: true, q: Q(neg ? -digits : digits, pow10(fp.length)), dp: fp.length, effDp: fp.replace(/0+$/, '').length };
}
const INT_RE = /^\d+$/;
const DATE_RE = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/;
export function parseDate(raw) {
  const m = DATE_RE.exec(String(raw ?? '').trim());
  if (!m) return null;
  const d = +m[1], mo = +m[2], y = +m[3];
  const dim = [31, (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (mo < 1 || mo > 12 || d < 1 || d > dim[mo - 1]) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// ---------- validation (does NOT consume an attempt) ----------
export function validate(field, value) {
  const t = field.type;
  const isBlank = (v) => v === undefined || v === null || String(v).trim() === '';
  if (t === 'duration_exact') {
    const v = value || {};
    if (isBlank(v.y) || isBlank(v.m)) return { ok: false, reason: 'blank' };
    if (!INT_RE.test(String(v.y).trim()) || !INT_RE.test(String(v.m).trim()) || +v.m > 11) return { ok: false, reason: 'format' };
    return { ok: true };
  }
  if (isBlank(value)) return { ok: false, reason: 'blank' };
  if (t === 'numeric') return parseDecimal(value).ok ? { ok: true } : { ok: false, reason: 'format' };
  if (t === 'integer') return INT_RE.test(String(value).trim()) ? { ok: true } : { ok: false, reason: 'format' };
  if (t === 'date') return parseDate(value) ? { ok: true } : { ok: false, reason: 'format' };
  if (t === 'choice') return (field.options || []).some((o) => o.id === value) ? { ok: true } : { ok: false, reason: 'format' };
  if (t === 'free_text_or_formula' || t === 'manual_review') return String(value).trim().length >= 2 ? { ok: true } : { ok: false, reason: 'blank' };
  return { ok: false, reason: 'format' };
}

// ---------- numeric acceptance ----------
// MIN_DP: input with d (>= min) decimals is accepted if it equals the key rounded (half away from zero)
// or truncated (toward zero) to d decimals. Exact values are accepted regardless of trailing zeros.
// Trailing zeros beyond the minimum precision are equivalent (269.770 == 269.77).
function minDpMatch(inp, target, minDp, dpLimit) {
  if (qEq(inp.q, target)) return true;
  let d = Math.max(inp.effDp, minDp);
  if (inp.effDp < minDp && inp.dp < minDp) return false; // not enough decimals typed
  if (dpLimit && d > dpLimit) d = dpLimit;              // approximate stored key: compare only within supported precision
  const iv = scaled(inp.q, d, 'round');
  return iv === scaled(target, d, 'round') || iv === scaled(target, d, 'trunc');
}
function printedMatch(inp, alt) { // documented printed-only alternative (e.g. 12.34): exact value at its printed precision
  return qEq(inp.q, alt) && inp.effDp <= 99;
}

export function checkField(field, value) {
  const v = validate(field, value);
  if (!v.ok) return { status: 'invalid', reason: v.reason };
  const p = field.policy;
  if (p === 'THEORY_REVIEW' || p === 'MANUAL_REVIEW') return { status: 'pending_review' };
  const k = field.key;
  switch (p) {
    case 'EXACT_INTEGER': {
      const inp = parseDecimal(value);
      return { status: inp.ok && inp.q.d === 1n && qEq(inp.q, qFromKey(k.v)) ? 'correct' : 'incorrect' };
    }
    case 'EXACT_NUMERIC': {
      const inp = parseDecimal(value);
      return { status: qEq(inp.q, qFromKey(k.v)) ? 'correct' : 'incorrect' };
    }
    case 'MIN_DP': {
      const inp = parseDecimal(value);
      if (minDpMatch(inp, qFromKey(k.v), field.min_dp, k.dp_limit)) return { status: 'correct' };
      for (const a of field.alternates || []) {
        const aq = qFromKey(a.v);
        if (a.printed_dp != null ? printedMatch(inp, aq) : minDpMatch(inp, aq, field.min_dp, null))
          return { status: 'correct', via: a.ref };
      }
      return { status: 'incorrect' };
    }
    case 'EXACT_DATE': return { status: parseDate(value) === k.date ? 'correct' : 'incorrect' };
    case 'EXACT_CHOICE': return { status: value === k.choice ? 'correct' : 'incorrect' };
    case 'EXACT_DURATION':
      return { status: +value.y === k.duration.y && +value.m === k.duration.m ? 'correct' : 'incorrect' };
    default: return { status: 'invalid', reason: 'no_policy' };
  }
}

// Display string of the stored answer (shown only after a committed check).
export function expectedText(field) {
  const k = field.key;
  if (field.policy === 'THEORY_REVIEW' || field.policy === 'MANUAL_REVIEW') return field.reference || '';
  if (!k) return '';
  if (k.date) { const [y, m, d] = k.date.split('-'); return `${d}/${m}/${y}`; }
  if (k.choice) return (field.options || []).find((o) => o.id === k.choice)?.label || k.choice;
  if (k.duration) return `${k.duration.y} years ${k.duration.m} months`;
  const q = qFromKey(k.v);
  if (field.policy === 'MIN_DP' && !(exactDecimalString(q, 4))) return toFixed(q, 4);
  return exactDecimalString(q, 6) ?? toFixed(q, 6);
}
