/* ── Cleanup auto-finish: fast delete (Max OK 12/20/2026) ───────────────────
   Gina deleted ~430 automations + 20 pipelines in 20 wiped accounts on
   12/20 from a signed-in GoHighLevel tab, without clicking (the automations
   screen has ignored clicks before). This is the same recipe as ONE script
   the Mac Mini runs with browser_evaluate on any page of the account:

   - token: IndexedDB firebaseLocalStorageDb / firebaseLocalStorage → the row
     with stsTokenManager → accessToken (never printed)
   - headers token-id / channel APP / source WEB_USER / version 2021-07-28
   - list   GET  backend…/workflows/?locationId=LOC, …/opportunities/pipelines?locationId=LOC
   - delete DELETE backend…/workflow/LOC/<id>, …/opportunities/pipelines/<id>?locationId=LOC
   - pipelines list is cached right after a delete: wait ~6 s, re-read no-store
   - a fetch can fail halfway ("Failed to fetch", Ebony Eyez): re-list, repeat

   Guards (Max): before anything is deleted the script re-reads the account
   name and checks it is wiped (0 contacts, 0 custom values); it deletes ONLY
   the ids the dashboard saved for this one account, and refuses outright when
   that list is longer than MAX_DELETE. Anything it could not do → the Mini
   falls back to clicking; the dashboard's own check after the task decides,
   and every failure is an Alerts box (lib/pool-leftovers). */

export const MAX_DELETE = 80; // biggest account on 12/20 had 31 automations + 1 pipeline

export type FastItems = { workflows: Array<{ id: string; name: string }>; pipelines: Array<{ id: string; name: string }> };

export type FastResult = {
  ok: boolean;
  error?: string;
  name?: string;
  deleted: { workflows: string[]; pipelines: string[] };
  left: { workflows: string[]; pipelines: string[] };
};

/* The script as a string (an async IIFE, like the CloseBot probes). Pure
   text in, JSON text out: {"ok":…, "deleted":{…}, "left":{…}, "error"?}. */
export function fastDeleteScript(locationId: string, expectedName: string, items: FastItems): string {
  const cfg = {
    loc: locationId,
    name: expectedName,
    wf: items.workflows.map((w) => w.id),
    pl: items.pipelines.map((p) => p.id),
    max: MAX_DELETE,
  };
  return `(async () => {
  const C = ${JSON.stringify(cfg)};
  const out = { ok: false, deleted: { workflows: [], pipelines: [] }, left: { workflows: [], pipelines: [] } };
  const done = (error) => { if (error) out.error = error; return JSON.stringify(out); };
  if (C.wf.length + C.pl.length > C.max) return done('refused: ' + (C.wf.length + C.pl.length) + ' items is over the limit of ' + C.max);
  if (!location.pathname.includes('/location/' + C.loc + '/')) return done('wrong page: open a page of this account first');
  const token = await new Promise((res) => {
    try {
      const r = indexedDB.open('firebaseLocalStorageDb');
      r.onerror = () => res(null);
      r.onsuccess = () => {
        try {
          const q = r.result.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAll();
          q.onerror = () => res(null);
          q.onsuccess = () => { const row = (q.result || []).find((x) => x && x.value && x.value.stsTokenManager); res(row ? row.value.stsTokenManager.accessToken : null); };
        } catch (e) { res(null); }
      };
    } catch (e) { res(null); }
  });
  if (!token) return done('not signed in (no token in this tab)');
  const H = { 'token-id': token, channel: 'APP', source: 'WEB_USER', version: '2021-07-28', 'content-type': 'application/json' };
  const B = 'https://backend.leadconnectorhq.com/';
  const get = async (path) => { const r = await fetch(B + path + (path.includes('?') ? '&' : '?') + '_=' + Date.now(), { headers: H, cache: 'no-store' }); if (!r.ok) throw new Error('GET ' + path.split('?')[0] + ' ' + r.status); return r.json(); };
  const del = async (path) => { const r = await fetch(B + path, { method: 'DELETE', headers: H }); return r.ok; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const loc = await get('locations/' + C.loc);
    const name = String((loc.location || loc).name || '').trim();
    out.name = name;
    if (name !== C.name) return done('account name is "' + name + '", expected "' + C.name + '" — nothing deleted');
    const contacts = await get('contacts/?locationId=' + C.loc + '&limit=1');
    const nContacts = Number((contacts.meta && contacts.meta.total) || (contacts.contacts || []).length || 0);
    const cvs = await get('locations/' + C.loc + '/customValues');
    const nValues = (cvs.customValues || []).length;
    if (nContacts > 0 || nValues > 0) return done('not a wiped account (' + nContacts + ' contacts, ' + nValues + ' custom values) — nothing deleted');
  } catch (e) { return done('could not check the account: ' + (e && e.message || e)); }
  const wfAllowed = new Set(C.wf), plAllowed = new Set(C.pl);
  let lastErr = null;
  for (let pass = 1; pass <= 3; pass++) {
    let wfs = [], pls = [];
    try {
      wfs = ((await get('workflows/?locationId=' + C.loc)).workflows || []).filter((w) => wfAllowed.has(w.id));
      pls = ((await get('opportunities/pipelines?locationId=' + C.loc)).pipelines || []).filter((p) => plAllowed.has(p.id));
    } catch (e) { lastErr = String(e && e.message || e); await wait(3000); continue; }
    out.left = { workflows: wfs.map((w) => w.name), pipelines: pls.map((p) => p.name) };
    if (!wfs.length && !pls.length) { out.ok = true; return done(); }
    for (const w of wfs) {
      try { if (await del('workflow/' + C.loc + '/' + w.id)) { if (!out.deleted.workflows.includes(w.name)) out.deleted.workflows.push(w.name); } }
      catch (e) { lastErr = String(e && e.message || e); }
      await wait(250);
    }
    for (const p of pls) {
      try { if (await del('opportunities/pipelines/' + p.id + '?locationId=' + C.loc)) { if (!out.deleted.pipelines.includes(p.name)) out.deleted.pipelines.push(p.name); } }
      catch (e) { lastErr = String(e && e.message || e); }
    }
    await wait(pls.length ? 6000 : 1500);
  }
  try {
    const wfs = ((await get('workflows/?locationId=' + C.loc)).workflows || []).filter((w) => wfAllowed.has(w.id));
    const pls = ((await get('opportunities/pipelines?locationId=' + C.loc)).pipelines || []).filter((p) => plAllowed.has(p.id));
    out.left = { workflows: wfs.map((w) => w.name), pipelines: pls.map((p) => p.name) };
    out.ok = !wfs.length && !pls.length;
  } catch (e) { lastErr = String(e && e.message || e); }
  return done(out.ok ? null : 'still left after 3 passes' + (lastErr ? ' (' + lastErr + ')' : ''));
})()`;
}
