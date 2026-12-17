import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
// Each case runs in a fresh process because the config reads location once at import.
const pick = (host) => execFileSync(process.execPath, ['--input-type=module', '-e',
  `globalThis.location={hostname:${JSON.stringify(host)}}; const m=await import(${JSON.stringify(new URL('../app/js/firebase-config.js', import.meta.url).href)}); process.stdout.write(m.firebaseConfig.projectId)`]).toString();
test('production address uses matix-prod; every other address uses matix-test', () => {
  assert.equal(pick('matix2026.netlify.app'), 'matix-prod');
  for (const h of ['dev--matix2026.netlify.app', 'abc123--matix2026.netlify.app', 'localhost', 'matix2026.netlify.app.evil.com']) assert.equal(pick(h), 'matix-test');
});
