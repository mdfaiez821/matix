// Local-first sync policy (pure planning + a small runner). The FIRST attempt that reaches the
// database is the official one; local copies follow it. Nothing here re-grades an answer.

// local: {pid: attempt{attemptId, synced}}, server: {pid: {attemptId, values, results, at, bank}}
export function planSync(local, server) {
  const push = [], adopt = [], remove = [];
  for (const [pid, a] of Object.entries(local)) {
    const s = server[pid];
    if (!s) { if (a.synced) remove.push(pid); else push.push(pid); }      // synced but gone => admin reset
    else if (s.attemptId !== a.attemptId) adopt.push(pid);                  // another device committed first
  }
  for (const pid of Object.keys(server)) if (!local[pid]) adopt.push(pid); // checked on another device
  return { push, adopt, remove };
}

export const fromServer = (s) => ({ values: s.values || {}, results: s.results || {}, committedAt: s.at || Date.now(), attemptId: s.attemptId, bank: s.bank, synced: true });

export async function runSync({ profile, matric, classId, modules, store, cloud, moduleOf }) {
  const local = await store.allAttempts(profile);
  const server = await cloud.pullAttempts(matric, modules);
  const plan = planSync(local, server);
  for (const pid of plan.remove) await store.deleteAttempt(profile, pid);
  for (const pid of plan.adopt) await store.putAttempt(profile, pid, fromServer(server[pid]));
  let conflicts = 0;
  for (const pid of plan.push) {
    const r = await cloud.pushAttempt(matric, classId, moduleOf(pid), pid, local[pid]);
    if (r.status === 'conflict') { conflicts++; await store.putAttempt(profile, pid, fromServer(r.server)); }
    else await store.putAttempt(profile, pid, { ...local[pid], synced: true });
  }
  return { ...plan, conflicts };
}
