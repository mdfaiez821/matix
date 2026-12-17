// Firebase layer (Checkpoint B): login, roster lookup, attempt sync, progress, lecturer/admin data.
// Local-first: the student app keeps working from IndexedDB; this module only syncs.
import {
  initializeApp, deleteApp, getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged,
  sendEmailVerification, sendPasswordResetEmail, initializeAuth, inMemoryPersistence, indexedDBLocalPersistence,
  initializeFirestore, memoryLocalCache, doc, getDoc, getDocs, setDoc, deleteDoc, collection, query, where, runTransaction,
  serverTimestamp, writeBatch, FieldPath, deleteField, addDoc,
} from '../vendor/firebase/firebase.mjs';
import { firebaseConfig } from './firebase-config.js';

export const STUDENT_DOMAIN = 'students.matix.app';
export const studentEmail = (matric) => `${normMatric(matric)}@${STUDENT_DOMAIN}`;
export const normMatric = (m) => String(m || '').trim().toLowerCase().replace(/\s+/g, '');
export const isStudentEmail = (e) => String(e || '').toLowerCase().endsWith('@' + STUDENT_DOMAIN);
export const matricOf = (e) => String(e).toLowerCase().split('@')[0];
export const attemptDocId = (matric, module) => `${normMatric(matric)}__${module}`;

const app = initializeApp(firebaseConfig);
export const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence] });
export const db = initializeFirestore(app, { localCache: memoryLocalCache(), experimentalAutoDetectLongPolling: true }); // long-polling fallback for campus/antivirus proxies

export function onAuth(cb) { return onAuthStateChanged(auth, cb); }
export const logout = () => signOut(auth);

// ---------- students: password = matric (D17-04) ----------
// Admin import normally creates accounts; if not, the first login creates it, then the roster decides access.
export async function studentLogin(matric) {
  const m = normMatric(matric);
  if (!/^[a-z0-9]{6,20}$/.test(m)) throw new Error('Enter your matric number (letters and digits only).');
  const email = studentEmail(m);
  try {
    await signInWithEmailAndPassword(auth, email, m);
  } catch (e) {
    if (!['auth/invalid-credential', 'auth/user-not-found', 'auth/invalid-login-credentials'].includes(e.code)) throw friendly(e);
    try { await createUserWithEmailAndPassword(auth, email, m); }
    catch (e2) {
      if (e2.code === 'auth/email-already-in-use') throw new Error('This matric number cannot sign in. Please contact your lecturer.');
      throw friendly(e2);
    }
  }
  const r = await getDoc(doc(db, 'roster', m)).catch(() => null);
  if (!r || !r.exists() || r.data().active !== true) {
    await signOut(auth);
    throw new Error('Your matric number is not registered for MAT112 this semester. Please contact your lecturer.');
  }
  return { matric: m, ...r.data() };
}

export async function getRoster(matric) {
  const r = await getDoc(doc(db, 'roster', normMatric(matric)));
  return r.exists() ? { matric: r.id, ...r.data() } : null;
}

// ---------- staff (lecturer / admin): own email + password, verified email ----------
export async function staffLogin(email, password) {
  try { const c = await signInWithEmailAndPassword(auth, email.trim(), password); return c.user; } catch (e) { throw friendly(e); }
}
export async function staffSignup(email, password) {
  try {
    const c = await createUserWithEmailAndPassword(auth, email.trim(), password);
    await sendEmailVerification(c.user);
    return c.user;
  } catch (e) { throw friendly(e); }
}
export const resendVerification = () => sendEmailVerification(auth.currentUser);
export async function resetStaffPassword(email) { try { await sendPasswordResetEmail(auth, email.trim()); } catch (e) { throw friendly(e); } }
export async function staffRole(user) {
  // After clicking the verification link the saved login token still says "not verified" until it is
  // refreshed; the security rules read the token, so refresh it before deciding the role.
  try { await user.reload(); await user.getIdToken(true); } catch {}
  user = auth.currentUser || user;
  const email = user.email.toLowerCase();
  const cfg = await getConfig();
  if ((cfg.adminEmails || []).map((x) => x.toLowerCase()).includes(email) && user.emailVerified) return { role: 'admin', email };
  if (!user.emailVerified) return { role: 'unverified', email };
  const l = await getDoc(doc(db, 'lecturers', email)).catch(() => null);
  if (l && l.exists() && l.data().active) return { role: 'lecturer', email, ...l.data() };
  return { role: 'none', email };
}

function friendly(e) {
  const map = {
    'auth/network-request-failed': 'No internet connection. Try again when online.',
    'auth/too-many-requests': 'Too many attempts. Please wait a few minutes.',
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/email-already-in-use': 'This email already has an account. Use Sign in or Forgot password.',
    'auth/weak-password': 'Password must be at least 8 characters.',
    'auth/invalid-email': 'Invalid email address.',
  };
  return new Error(map[e.code] || e.message || String(e));
}

// ---------- config ----------
let cfgCache = null;
export async function getConfig() {
  if (cfgCache) return cfgCache;
  try {
    const s = await getDoc(doc(db, 'config', 'app'));
    cfgCache = s.exists() ? s.data() : {};
    localStorage.setItem('matix.cfg', JSON.stringify({ semester: cfgCache.semester || '' }));
  } catch { cfgCache = JSON.parse(localStorage.getItem('matix.cfg') || '{}'); }
  cfgCache.adminEmails = ADMIN_EMAILS;
  return cfgCache;
}
export const ADMIN_EMAILS = ['pleomaxcorporation@gmail.com'];

// ---------- attempt sync (first committed attempt wins) ----------
// Pushes one local attempt. Returns {status:'synced'} or {status:'conflict', server} when another device got there first.
export async function pushAttempt(matric, classId, module, parentId, attempt) {
  const ref = doc(db, 'attempts', attemptDocId(matric, module));
  // Firestore rejects `undefined` anywhere in a document, so send a JSON-clean copy.
  const payload = clean({ values: attempt.values, results: attempt.results, at: attempt.committedAt, attemptId: attempt.attemptId, bank: attempt.bank });
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists()) {
      const existing = snap.data().parents?.[parentId];
      if (existing) return existing.attemptId === attempt.attemptId ? { status: 'synced' } : { status: 'conflict', server: existing };
      tx.update(ref, new FieldPath('parents', parentId), payload, 'updatedAt', serverTimestamp());
    } else {
      tx.set(ref, { matric: normMatric(matric), classId, module, parents: { [parentId]: payload }, updatedAt: serverTimestamp() });
    }
    return { status: 'synced' };
  });
}
export async function pullAttempts(matric, modules) {
  const out = {};
  await Promise.all(modules.map(async (m) => {
    const s = await getDoc(doc(db, 'attempts', attemptDocId(matric, m)));
    if (s.exists()) Object.assign(out, s.data().parents || {});
  }));
  return out;
}
export const clean = (o) => JSON.parse(JSON.stringify(o ?? null));
export async function writeProgress(matric, data) {
  await setDoc(doc(db, 'progress', normMatric(matric)), { ...clean(data), matric: normMatric(matric), updatedAt: serverTimestamp() }, { merge: true });
}

// ---------- lecturer / admin reads ----------
export async function listClasses() { return (await getDocs(collection(db, 'classes'))).docs.map((d) => ({ id: d.id, ...d.data() })); }
export async function classRoster(classId) { return (await getDocs(query(collection(db, 'roster'), where('classId', '==', classId)))).docs.map((d) => ({ matric: d.id, ...d.data() })); }
export async function classProgress(classId) { return (await getDocs(query(collection(db, 'progress'), where('classId', '==', classId)))).docs.map((d) => ({ matric: d.id, ...d.data() })); }
export async function studentAttempts(matric, classId, modules) {
  const out = {};
  const snaps = await getDocs(query(collection(db, 'attempts'), where('classId', '==', classId), where('matric', '==', normMatric(matric))));
  for (const s of snaps.docs) Object.assign(out, s.data().parents || {});
  return out;
}

// ---------- admin writes ----------
export async function audit(action, target, detail = {}) {
  await addDoc(collection(db, 'audit'), { actor: auth.currentUser.email.toLowerCase(), action, target, detail, at: serverTimestamp() });
}
export async function saveClass(id, data) { await setDoc(doc(db, 'classes', id), data, { merge: true }); await audit('class.save', id, data); }
export async function deleteClass(id) { await deleteDoc(doc(db, 'classes', id)); await audit('class.delete', id); }
export async function listLecturers() { return (await getDocs(collection(db, 'lecturers'))).docs.map((d) => ({ email: d.id, ...d.data() })); }
export async function saveLecturer(email, data) { const e = email.trim().toLowerCase(); await setDoc(doc(db, 'lecturers', e), data, { merge: true }); await audit('lecturer.save', e, data); }
export async function deleteLecturer(email) { await deleteDoc(doc(db, 'lecturers', email)); await audit('lecturer.delete', email); }
export async function listRoster() { return (await getDocs(collection(db, 'roster'))).docs.map((d) => ({ matric: d.id, ...d.data() })); }
export async function saveConfig(data) { await setDoc(doc(db, 'config', 'app'), data, { merge: true }); cfgCache = null; await audit('config.save', 'app', data); }

// Import students: roster docs + (best effort) Auth accounts with password = matric, through a separate
// Firebase app instance so the admin stays signed in. Firebase limits new accounts to ~100/hour per IP;
// students not created here get their account at first login instead.
export async function importStudents(rows, semester, onProgress) {
  const batchSize = 400; let done = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const b = writeBatch(db);
    for (const r of rows.slice(i, i + batchSize)) b.set(doc(db, 'roster', normMatric(r.matric)), { name: r.name, classId: r.classId, active: true, semester, importedAt: serverTimestamp() });
    await b.commit(); done += Math.min(batchSize, rows.length - i); onProgress?.({ phase: 'roster', done, total: rows.length });
  }
  await audit('roster.import', semester, { count: rows.length });
  const sec = initializeApp(firebaseConfig, 'import-' + Date.now());
  const secAuth = initializeAuth(sec, { persistence: inMemoryPersistence });
  const res = { created: 0, existed: 0, deferred: 0 };
  for (const [n, r] of rows.entries()) {
    const m = normMatric(r.matric);
    try { await createUserWithEmailAndPassword(secAuth, studentEmail(m), m); res.created++; await signOut(secAuth); }
    catch (e) {
      if (e.code === 'auth/email-already-in-use') res.existed++;
      else if (e.code === 'auth/too-many-requests') { res.deferred += rows.length - n; break; }
      else res.deferred++;
    }
    onProgress?.({ phase: 'accounts', done: n + 1, total: rows.length, ...res });
  }
  await deleteApp(sec);
  return res;
}
export async function setStudentActive(matric, active) { await setDoc(doc(db, 'roster', matric), { active }, { merge: true }); await audit(active ? 'student.activate' : 'student.deactivate', matric); }
export async function deleteStudent(matric, modules) {
  const b = writeBatch(db);
  b.delete(doc(db, 'roster', matric)); b.delete(doc(db, 'progress', matric));
  for (const m of modules) b.delete(doc(db, 'attempts', attemptDocId(matric, m)));
  await b.commit(); await audit('student.delete', matric);
}
// D17-09 (revised 17B, like the original GAS portal): admin resets ONE MODULE for ONE student.
// The checked answers are not destroyed: they are copied to /resets with the reason (status RESET),
// then removed from the live attempt so the student can answer the module again.
export async function resetModule(matric, classId, module, reason) {
  const m = normMatric(matric);
  const ref = doc(db, 'attempts', attemptDocId(m, module));
  const snap = await getDoc(ref);
  if (!snap.exists() || !Object.keys(snap.data().parents || {}).length) throw new Error('This student has no checked answers in this module.');
  const parents = snap.data().parents;
  const prog = await getDoc(doc(db, 'progress', m));
  const b = writeBatch(db);
  b.set(doc(collection(db, 'resets')), { matric: m, classId, module, count: Object.keys(parents).length, parents, reason, status: 'RESET', actor: auth.currentUser.email.toLowerCase(), at: serverTimestamp() });
  b.delete(ref);
  if (prog.exists()) {
    const p = prog.data(); const n = (p.byModule || {})[module] || 0;
    b.update(doc(db, 'progress', m), { [`byModule.${module}`]: 0, [`accByModule.${module}`]: deleteField(), done: Math.max(0, (p.done || 0) - n) });
  }
  await b.commit();
  await audit('module.reset', `${m}/${module}`, { reason, count: Object.keys(parents).length });
  return Object.keys(parents).length;
}
export async function listResets(classId) {
  return (await getDocs(query(collection(db, 'resets'), where('classId', '==', classId)))).docs.map((d) => ({ id: d.id, ...d.data() }));
}

// D17-11: full export, then close the semester (only after the export has been downloaded).
export async function exportAll() {
  const [roster, progress, attempts, classes, lecturers, resets] = await Promise.all(['roster', 'progress', 'attempts', 'classes', 'lecturers', 'resets']
    .map((c) => getDocs(collection(db, c)).then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() })))));
  return { exportedAt: new Date().toISOString(), config: await getConfig(), classes, lecturers, roster, progress, attempts, resets };
}
export async function closeSemester(onProgress) {
  let n = 0;
  for (const c of ['attempts', 'resets', 'progress', 'roster']) {
    const snaps = await getDocs(collection(db, c));
    for (let i = 0; i < snaps.docs.length; i += 450) {
      const b = writeBatch(db); snaps.docs.slice(i, i + 450).forEach((d) => b.delete(d.ref)); await b.commit();
      n += Math.min(450, snaps.docs.length - i); onProgress?.(n);
    }
  }
  await audit('semester.close', (await getConfig()).semester || '', { deleted: n });
  return n;
}

// ---------- Security Rules self-test (runs in the admin's browser against the live rules) ----------
// Uses two throw-away test students in a test class. Each check must be DENIED or ALLOWED as expected.
export async function rulesSelfTest(log) {
  const A = 'zztest000001', B = 'zztest000002', cls = 'ZZRULETEST';
  const tok = await auth.currentUser.getIdTokenResult(true);
  log?.({ name: `Admin token: ${tok.claims.email} · email_verified = ${tok.claims.email_verified}`, ok: tok.claims.email_verified === true, got: 'info' });
  const results = []; const expect = async (name, want, fn) => {
    try { await fn(); results.push({ name, ok: want === 'allow', got: 'allowed' }); }
    catch (e) { results.push({ name, ok: want === 'deny' && /permission|insufficient/i.test(e.message || e.code), got: e.code || e.message }); }
    log?.(results[results.length - 1]);
  };
  try { await setDoc(doc(db, 'classes', cls), { name: 'Rules self-test', semester: 'test' }); }
  catch (e) { throw new Error(`Admin write was refused (${e.code || e.message}). Check that the latest firestore.rules is published and contains pleomaxcorporation@gmail.com, and that the admin email is verified.`); }
  for (const m of [A, B]) await setDoc(doc(db, 'roster', m), { name: 'Test ' + m, classId: cls, active: true, semester: 'test' });
  const sec = initializeApp(firebaseConfig, 'rt-' + Date.now());
  const sAuth = initializeAuth(sec, { persistence: inMemoryPersistence });
  const sdb = initializeFirestore(sec, { localCache: memoryLocalCache() });
  for (const m of [A, B]) { try { await createUserWithEmailAndPassword(sAuth, studentEmail(m), m); await signOut(sAuth); } catch {} }
  await signInWithEmailAndPassword(sAuth, studentEmail(A), A);
  const P = 'TEST::Q1';
  await expect('student writes own first attempt', 'allow', () => setDoc(doc(sdb, 'attempts', attemptDocId(A, 'C1')), { matric: A, classId: cls, module: 'C1', parents: { [P]: { attemptId: 'x', values: {}, results: {} } }, updatedAt: serverTimestamp() }));
  await expect('student adds a second question', 'allow', () => setDoc(doc(sdb, 'attempts', attemptDocId(A, 'C1')), { parents: { 'TEST::Q2': { attemptId: 'y' } }, updatedAt: serverTimestamp() }, { merge: true }));
  await expect('student changes an already-checked answer', 'deny', () => setDoc(doc(sdb, 'attempts', attemptDocId(A, 'C1')), { parents: { [P]: { attemptId: 'hacked' } } }, { merge: true }));
  await expect('student deletes own checked answer', 'deny', () => setDoc(doc(sdb, 'attempts', attemptDocId(A, 'C1')), { parents: { [P]: deleteField() } }, { merge: true }));
  await expect('student writes into another student', 'deny', () => setDoc(doc(sdb, 'attempts', attemptDocId(B, 'C1')), { matric: B, classId: cls, module: 'C1', parents: {}, updatedAt: serverTimestamp() }));
  await expect('student claims another class', 'deny', () => setDoc(doc(sdb, 'attempts', attemptDocId(A, 'C2')), { matric: A, classId: 'other', module: 'C2', parents: {}, updatedAt: serverTimestamp() }));
  await expect('student reads another student', 'deny', () => getDoc(doc(sdb, 'attempts', attemptDocId(B, 'C1'))).then((s) => { if (!s) throw 0; }));
  await expect('student reads own progress', 'allow', () => setDoc(doc(sdb, 'progress', A), { matric: A, classId: cls, done: 1 }).then(() => getDoc(doc(sdb, 'progress', A))));
  await expect('student lists the roster', 'deny', () => getDocs(collection(sdb, 'roster')));
  await expect('student edits own roster entry', 'deny', () => setDoc(doc(sdb, 'roster', A), { classId: 'other' }, { merge: true }));
  await expect('student writes audit log', 'deny', () => addDoc(collection(sdb, 'audit'), { actor: studentEmail(A) }));
  await expect('student reads reset history', 'deny', () => getDocs(collection(sdb, 'resets')));
  await expect('student writes reset history', 'deny', () => addDoc(collection(sdb, 'resets'), { matric: A, classId: cls, module: 'C1' }));
  await expect('student makes self lecturer', 'deny', () => setDoc(doc(sdb, 'lecturers', studentEmail(A)), { active: true, classIds: [cls] }));
  await signOut(sAuth);
  await setDoc(doc(db, 'roster', A), { active: false }, { merge: true });
  await signInWithEmailAndPassword(sAuth, studentEmail(A), A);
  await expect('deactivated student writes', 'deny', () => setDoc(doc(sdb, 'attempts', attemptDocId(A, 'C3')), { matric: A, classId: cls, module: 'C3', parents: {}, updatedAt: serverTimestamp() }));
  await signOut(sAuth); await deleteApp(sec);
  // clean up test data (admin)
  const b = writeBatch(db);
  for (const m of [A, B]) { b.delete(doc(db, 'roster', m)); b.delete(doc(db, 'progress', m)); for (const mod of ['C1', 'C2', 'C3']) b.delete(doc(db, 'attempts', attemptDocId(m, mod))); }
  b.delete(doc(db, 'classes', cls)); await b.commit();
  return results;
}
