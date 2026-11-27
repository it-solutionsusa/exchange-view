#!/usr/bin/env node
// Exchange View: a private, self-hosted web reader for Microsoft 365 (Exchange Online) mailboxes.
// Copyright (c) 2026 Ioannis Alexander Konstas. See LICENSE.
//
// - Listens on the loopback interface only (plain HTTP on 127.0.0.1). Put your own authenticated
//   reverse proxy or VPN in front of it; the server itself has no sign-in page by design.
// - Talks to Microsoft Graph as an app registration that signs in with a certificate
//   (no password, no interactive codes). It serves only the mailboxes listed in config.json.
// - Reads mail, marks it read or unread, deletes, moves Junk back to the Inbox, replies, and blocks senders.
// - Optional junk job: a Junk sender that Microsoft verified (dmarc=pass) goes on the block list
//   (the whole domain, or the single address at public mail providers); Junk mail and mail from
//   blocked senders is then permanently deleted. Forged senders are deleted but not blocked.
//   New Junk waits a grace period first, so it can be rescued. Everything the job does is logged.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG_FILE = process.env.EXCHANGE_VIEW_CONFIG || path.join(ROOT, 'config.json');
if (!fs.existsSync(CFG_FILE)) { console.error('config.json not found. Copy config.example.json to config.json and fill it in (see docs/SETUP.md).'); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
const at = f => path.isAbsolute(f) ? f : path.join(path.dirname(CFG_FILE), f);
const lower = l => (Array.isArray(l) ? l : []).map(x => String(x).toLowerCase());
for (const k of ['tenant', 'clientId', 'thumbprint', 'keyFile']) if (!cfg[k]) { console.error(`config.json: "${k}" is required (see docs/SETUP.md).`); process.exit(1); }
const DATA = at(cfg.dataDir || 'data'); fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
const PORT = Number(cfg.port) || 9104, ORIGIN = `http://127.0.0.1:${PORT}`, HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const BOXES = lower(cfg.mailboxes);
if (!BOXES.length) { console.error('config.json: list at least one mailbox in "mailboxes".'); process.exit(1); }
// Mailboxes the junk job must never touch (for example one where a misfiled message must not vanish by itself).
const NO_AUTO_JUNK = lower(cfg.noAutoJunk);
// Senders that can never be blocked: your own domains, and providers whose mail you cannot afford to lose.
const OWN = [...lower(cfg.ownDomains), 'onmicrosoft.com'];
const NEVER = cfg.neverBlock ? lower(cfg.neverBlock) : ['microsoft.com', 'office.com', 'office365.com', 'microsoftonline.com', 'google.com', 'apple.com', 'github.com'];
// Public mail providers: only the single address is ever blocked there, never the whole domain.
const FREEMAIL = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'privaterelay.appleid.com'];
const KEY = fs.readFileSync(at(cfg.keyFile));
const JUNK = { enabled: false, intervalMinutes: 15, graceHours: 24, ...(cfg.junkJob || {}) };
const alog = m => fs.appendFileSync(path.join(DATA, 'activity.log'), `${new Date().toISOString()} ${m}\n`);
const b64u = b => Buffer.from(b).toString('base64url');
const under = (d, list) => list.some(p => d === p || d.endsWith('.' + p));

// ---- Microsoft Graph (app-only, certificate) ----
let tok = null, tokExp = 0;
async function token() {
  if (tok && Date.now() < tokExp - 120e3) return tok;
  const url = `https://login.microsoftonline.com/${cfg.tenant}/oauth2/v2.0/token`, now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', x5t: Buffer.from(cfg.thumbprint, 'hex').toString('base64url') }));
  const body = b64u(JSON.stringify({ aud: url, iss: cfg.clientId, sub: cfg.clientId, jti: crypto.randomUUID(), nbf: now - 60, exp: now + 540 }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), KEY).toString('base64url');
  const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ client_id: cfg.clientId, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
    client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: `${head}.${body}.${sig}` }) });
  const j = await r.json(); if (!j.access_token) throw new Error('sign-in to Microsoft failed: ' + (j.error_description || j.error || r.status).toString().split('\n')[0]);
  tok = j.access_token; tokExp = Date.now() + j.expires_in * 1000; return tok;
}
async function graph(method, url, body, raw) {
  const r = await fetch(url.startsWith('http') ? url : 'https://graph.microsoft.com/v1.0' + url, { method,
    headers: { authorization: 'Bearer ' + await token(), ...(body ? { 'content-type': 'application/json' } : {}), ...(method === 'GET' && url.includes('$search') ? { consistencylevel: 'eventual' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  if (raw) return r;
  if (r.status === 204 || r.status === 202) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(r.status === 403 ? 'Microsoft refused access to this mailbox (the mailbox permission is not active yet)' : (j.error?.message || 'Microsoft error ' + r.status)); e.status = r.status; throw e; }
  return j;
}
const U = b => '/users/' + encodeURIComponent(b);
async function all(url) { const out = []; while (url) { const j = await graph('GET', url); out.push(...(j.value || [])); url = j['@odata.nextLink']; } return out; }

// ---- block list ----
// Kept in data/blocklist.json. Mail from a listed address or domain is permanently deleted from every mailbox
// when the sender is blocked, and again on each run of the junk job.
const BL_FILE = path.join(DATA, 'blocklist.json');
const readBl = () => { try { return JSON.parse(fs.readFileSync(BL_FILE, 'utf8')); } catch { return { entries: [] }; } };
function blAdd(values, note) {
  const l = readBl(), added = [], skipped = [];
  for (const v of values) {
    const value = String(v).toLowerCase(), type = value.includes('@') ? 'address' : 'domain';
    if (l.entries.some(e => e.value === value)) { skipped.push(value + ' (already listed)'); continue; }
    l.entries.push({ type, value, note, added: new Date().toISOString() }); added.push(value);
  }
  if (added.length) { const tmp = BL_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(l, null, 1), { mode: 0o600 }); fs.renameSync(tmp, BL_FILE); }
  return { added, skipped };
}
async function blocklist() { const l = readBl(); return { dom: new Set(l.entries.filter(e => e.type === 'domain').map(e => e.value)), addr: new Set(l.entries.filter(e => e.type === 'address').map(e => e.value)) }; }
const isBlocked = (a, bl) => { a = (a || '').toLowerCase(); const d = a.split('@')[1] || ''; return bl.addr.has(a) || [...bl.dom].some(x => d === x || d.endsWith('.' + x)); };
// What to put on the block list for a sender: the single address at free-mail providers, otherwise the whole domain.
function blockTarget(a) { a = (a || '').toLowerCase(); const d = a.split('@')[1] || ''; if (!d || under(d, OWN) || under(d, NEVER)) return null; return under(d, FREEMAIL) ? a : d; }

// What the viewer may offer for a sender: nothing for protected senders, address only at public mail providers.
function blockInfo(a) { a = (a || '').toLowerCase(); const d = a.split('@')[1] || ''; if (!d || under(d, OWN) || under(d, NEVER)) return { canBlock: false }; return { canBlock: true, dom: under(d, FREEMAIL) ? '' : d }; }

// Senders you marked "Not junk" in the reader: the junk job never blocks them and never deletes their mail.
const NJ = path.join(DATA, 'notjunk.json');
const notJunk = () => { try { return new Set(JSON.parse(fs.readFileSync(NJ, 'utf8'))); } catch { return new Set(); } };
const addNotJunk = a => { const s = notJunk(); s.add(a.toLowerCase()); fs.writeFileSync(NJ, JSON.stringify([...s].sort(), null, 1)); };
const JUNK_GRACE_MS = JUNK.graceHours * 3600e3;      // new Junk waits this long before it is blocked and deleted, so it can be rescued

// ---- deleting ----
async function purge(box, id) { await graph('POST', `${U(box)}/messages/${id}/permanentDelete`); }
async function folderMessages(box, folder, extra = '') { return all(`${U(box)}/mailFolders/${folder}/messages?$top=100&$select=id,subject,from,receivedDateTime${extra}`); }
// Permanently delete every message from blocked senders in Inbox, Junk and Deleted Items of all mailboxes.
async function purgeBlocked(why) {
  const bl = await blocklist(); let n = 0;
  for (const box of BOXES) for (const f of ['inbox', 'junkemail', 'deleteditems']) {
    let ms; try { ms = await folderMessages(box, f); } catch (e) { alog(`cannot read ${box}/${f}: ${e.message}`); continue; }
    for (const m of ms) { const a = m.from?.emailAddress?.address; if (isBlocked(a, bl)) { try { await purge(box, m.id); n++; alog(`DELETED (${why}) ${box}/${f} from ${a} | ${m.subject || ''}`); } catch (e) { alog(`delete failed ${a}: ${e.message}`); } } }
  }
  return n;
}
// The junk job.
let jobBusy = false, lastJob = { at: null, note: 'not run yet' };
async function junkJob() {
  if (jobBusy) return lastJob; jobBusy = true; let blocked = [], deleted = 0, forged = 0;
  try {
    const bl = await blocklist(), add = new Set(), safe = notJunk(); let waiting = 0;
    for (const box of BOXES) {
      if (NO_AUTO_JUNK.includes(box)) continue;
      const ms = await all(`${U(box)}/mailFolders/junkemail/messages?$top=50&$select=id,subject,from,receivedDateTime,internetMessageHeaders`);
      for (const m of ms) {
        const a = (m.from?.emailAddress?.address || '').toLowerCase();
        if (safe.has(a)) continue;                                                              // marked Not junk: leave it alone
        if (!isBlocked(a, bl) && Date.now() - new Date(m.receivedDateTime).getTime() < JUNK_GRACE_MS) { waiting++; continue; }
        const auth = (m.internetMessageHeaders || []).filter(h => /^authentication-results$/i.test(h.name)).map(h => h.value).join(' ');
        const verified = /dmarc=pass|compauth=pass/i.test(auth), t = blockTarget(a);
        if (t && verified && !isBlocked(a, bl)) add.add(t); else if (!verified) forged++;
        try { await purge(box, m.id); deleted++; alog(`DELETED (junk) ${box} from ${a} ${verified ? 'verified' : 'forged/unverified'} | ${m.subject || ''}`); } catch (e) { alog(`delete failed ${a}: ${e.message}`); }
      }
    }
    if (add.size) { const r = blAdd([...add], 'auto: verified sender found in Junk'); blocked = r.added || []; alog(`BLOCKED ${blocked.join(', ') || '(none new)'}${r.skipped?.length ? ' skipped: ' + r.skipped.join('; ') : ''}`); }
    deleted += await purgeBlocked('blocked sender');
    lastJob = { at: new Date().toISOString(), note: `blocked ${blocked.length}, deleted ${deleted}, junk waiting ${JUNK.graceHours}h ${waiting}` };
  } catch (e) { lastJob = { at: new Date().toISOString(), note: 'problem: ' + e.message }; alog('JOB problem: ' + e.message); }
  jobBusy = false; return lastJob;
}
// Off unless config.json turns it on, because it deletes mail.
if (JUNK.enabled) { setInterval(junkJob, Math.max(1, JUNK.intervalMinutes) * 60e3); setTimeout(junkJob, 20e3); }

// ---- web ----
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data: https:; frame-src 'self' about: data:; base-uri 'none'; form-action 'none'" };
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { ...SEC, 'content-type': type }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const readBody = req => new Promise((ok, no) => { let b = ''; req.on('data', d => { b += d; if (b.length > 65536) { no(new Error('too big')); req.destroy(); } }); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { no(e); } }); });
const okBox = b => BOXES.includes(b), okId = s => typeof s === 'string' && /^[A-Za-z0-9_\-=+/%]{1,400}$/.test(s);
const SEL = 'id,subject,from,receivedDateTime,isRead,bodyPreview,hasAttachments,importance';

async function handler(req, res) {
  if (!HOSTS.has(req.headers.host || '')) return send(res, 421, { error: 'wrong host' });
  const u = new URL(req.url, ORIGIN), q = u.searchParams, box = q.get('box'), p = u.pathname;
  if (req.method === 'GET') {
    if (p === '/') return send(res, 200, fs.readFileSync(path.join(ROOT, 'public', 'index.html')), 'text/html; charset=utf-8');
    if (p === '/api/boxes') return send(res, 200, { boxes: BOXES, job: lastJob, junkJob: JUNK.enabled, brand: String(cfg.brand || 'Exchange View').slice(0, 60) });
    if (p === '/api/allinbox') {         // the newest Inbox mail of every mailbox in one list, newest first
      const bl = await blocklist().catch(() => ({ dom: new Set(), addr: new Set() })), counts = {}, items = [];
      await Promise.all(BOXES.map(async (bx) => {
        try {
          const f = await graph('GET', `${U(bx)}/mailFolders/inbox?$select=totalItemCount,unreadItemCount`); counts[bx] = f.totalItemCount || 0;
          const j = await graph('GET', `${U(bx)}/mailFolders/inbox/messages?$top=50&$select=${SEL}&$orderby=receivedDateTime desc`);
          for (const m of j.value || []) items.push({ box: bx, id: m.id, subject: m.subject || '(no subject)', name: m.from?.emailAddress?.name || '', addr: m.from?.emailAddress?.address || '',
            at: m.receivedDateTime, read: m.isRead, preview: m.bodyPreview || '', att: m.hasAttachments, high: m.importance === 'high', blocked: isBlocked(m.from?.emailAddress?.address, bl), can: blockInfo(m.from?.emailAddress?.address).canBlock });
        } catch (e) { counts[bx] = null; }
      }));
      items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
      return send(res, 200, { items, counts, total: Object.values(counts).reduce((s, n) => s + (n || 0), 0) });
    }
    if (!okBox(box)) return send(res, 400, { error: 'unknown mailbox' });
    if (p === '/api/folders') {
      const order = ['Inbox', 'Drafts', 'Sent Items', 'Junk Email', 'Deleted Items', 'Archive'];
      const f = (await all(`${U(box)}/mailFolders?$top=100&$select=id,displayName,unreadItemCount,totalItemCount`)).filter(x => !['Conversation History', 'Outbox', 'Sync Issues'].includes(x.displayName));
      f.sort((a, b) => ((order.indexOf(a.displayName) + 1) || 99) - ((order.indexOf(b.displayName) + 1) || 99) || a.displayName.localeCompare(b.displayName));
      return send(res, 200, f);
    }
    if (p === '/api/messages') {
      const folder = q.get('folder'), s = (q.get('q') || '').replace(/["\\]/g, ' ').trim().slice(0, 80), skip = Math.max(0, parseInt(q.get('skip') || '0', 10) || 0);
      if (!okId(folder)) return send(res, 400, { error: 'bad folder' });
      const url = s ? `${U(box)}/mailFolders/${folder}/messages?$top=50&$select=${SEL}&$search=${encodeURIComponent('"' + s + '"')}`
                    : `${U(box)}/mailFolders/${folder}/messages?$top=50&$skip=${skip}&$select=${SEL}&$orderby=receivedDateTime desc`;
      const j = await graph('GET', url), bl = await blocklist().catch(() => ({ dom: new Set(), addr: new Set() }));
      return send(res, 200, { more: !!j['@odata.nextLink'] && !s, items: (j.value || []).map(m => ({ id: m.id, subject: m.subject || '(no subject)', name: m.from?.emailAddress?.name || '', addr: m.from?.emailAddress?.address || '',
        at: m.receivedDateTime, read: m.isRead, preview: m.bodyPreview || '', att: m.hasAttachments, high: m.importance === 'high', blocked: isBlocked(m.from?.emailAddress?.address, bl), can: blockInfo(m.from?.emailAddress?.address).canBlock })) });
    }
    if (p === '/api/message') {
      const id = q.get('id'); if (!okId(id)) return send(res, 400, { error: 'bad id' });
      const m = await graph('GET', `${U(box)}/messages/${id}?$select=subject,from,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments,isRead`);
      if (!m.isRead) graph('PATCH', `${U(box)}/messages/${id}`, { isRead: true }).catch(() => {});
      const att = m.hasAttachments ? (await graph('GET', `${U(box)}/messages/${id}/attachments?$select=id,name,size,contentType,isInline`)).value.filter(a => !a.isInline).map(a => ({ id: a.id, name: a.name, size: a.size })) : [];
      const ppl = l => (l || []).map(r => r.emailAddress?.name && r.emailAddress.name !== r.emailAddress.address ? `${r.emailAddress.name} <${r.emailAddress.address}>` : r.emailAddress?.address).join(', ');
      return send(res, 200, { subject: m.subject || '(no subject)', name: m.from?.emailAddress?.name || '', addr: m.from?.emailAddress?.address || '', to: ppl(m.toRecipients), cc: ppl(m.ccRecipients),
        at: m.receivedDateTime, html: m.body?.contentType === 'html', body: m.body?.content || '', att, ...blockInfo(m.from?.emailAddress?.address) });
    }
    if (p === '/api/attachment') {
      const id = q.get('id'), aid = q.get('att'); if (!okId(id) || !okId(aid)) return send(res, 400, { error: 'bad id' });
      const meta = await graph('GET', `${U(box)}/messages/${id}/attachments/${aid}?$select=name`), r = await graph('GET', `${U(box)}/messages/${id}/attachments/${aid}/$value`, null, true);
      if (!r.ok) return send(res, 502, { error: 'attachment not available' });
      res.writeHead(200, { ...SEC, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(meta.name || 'attachment')}` });
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    return send(res, 404, { error: 'not found' });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  if ((req.headers.origin || '') !== ORIGIN) return send(res, 403, { error: 'forbidden origin' });
  let b; try { b = await readBody(req); } catch { return send(res, 400, { error: 'bad request' }); }
  if (p === '/api/job') return send(res, 200, JUNK.enabled ? await junkJob() : { at: null, note: 'the junk job is switched off in config.json' });
  if (p === '/api/emptyinboxes') {      // one button that clears every Inbox. Mail is MOVED to Deleted Items
    if (b.confirm !== 'DELETE ALL INBOX MAIL') return send(res, 400, { error: 'not confirmed' });   // (it can be taken back from there); nothing is destroyed.
    const out = {}; let total = 0;
    for (const bx of BOXES) {
      let n = 0;
      try {
        for (let round = 0; round < 200; round++) {
          const ids = ((await graph('GET', `${U(bx)}/mailFolders/inbox/messages?$top=100&$select=id`)).value || []).map((m) => m.id);
          if (!ids.length) break;
          for (let i = 0; i < ids.length; i += 4) await Promise.all(ids.slice(i, i + 4).map((id) => graph('POST', `${U(bx)}/messages/${id}/move`, { destinationId: 'deleteditems' }).then(() => { n++; }).catch(() => {})));
        }
      } catch (e) { alog(`empty inbox failed for ${bx}: ${e.message}`); }
      out[bx] = n; total += n; alog(`INBOX EMPTIED ${bx}: ${n} message(s) moved to Deleted Items`);
    }
    return send(res, 200, { moved: total, boxes: out });
  }
  if (!okBox(b.box)) return send(res, 400, { error: 'unknown mailbox' });
  if (p === '/api/delete') {           // forever:false = move to Deleted Items; forever:true = permanent
    const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).filter(okId).slice(0, 200); let n = 0;
    for (const id of ids) { if (b.forever) await purge(b.box, id); else await graph('POST', `${U(b.box)}/messages/${id}/move`, { destinationId: 'deleteditems' }); n++; }
    return send(res, 200, { deleted: n });
  }
  if (p === '/api/notjunk') {          // move a Junk message to the Inbox and remember the sender as safe
    if (!okId(b.id)) return send(res, 400, { error: 'bad id' });
    const m = await graph('GET', `${U(b.box)}/messages/${b.id}?$select=from`), a = (m.from?.emailAddress?.address || '').toLowerCase();
    await graph('POST', `${U(b.box)}/messages/${b.id}/move`, { destinationId: 'inbox' }); if (a) addNotJunk(a); alog(`NOT JUNK ${b.box} ${a} moved to Inbox`);
    return send(res, 200, { moved: true, sender: a });
  }
  if (p === '/api/reply') {            // reply (or reply all) from the mailbox the message is in; your text goes above the quoted original
    if (!okId(b.id)) return send(res, 400, { error: 'bad id' });
    const text = String(b.text || '').slice(0, 20000); if (!text.trim()) return send(res, 400, { error: 'The reply is empty.' });
    const d = await graph('POST', `${U(b.box)}/messages/${b.id}/${b.all ? 'createReplyAll' : 'createReply'}`, {});
    const html = '<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">' + text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\r?\n/g, '<br>') + '</div><br>';
    const old = d.body?.content || '', body = /<body[^>]*>/i.test(old) ? old.replace(/<body[^>]*>/i, x => x + html) : html + old;
    await graph('PATCH', `${U(b.box)}/messages/${d.id}`, { body: { contentType: 'html', content: body } });
    try { await graph('POST', `${U(b.box)}/messages/${d.id}/send`); }
    catch (e) { tok = null;   /* forget the sign-in so a newly granted permission is picked up on the next try */
      await graph('DELETE', `${U(b.box)}/messages/${d.id}`).catch(() => {}); return send(res, 200, { error: e.status === 403 ? 'Sending is not switched on yet: grant the app the Mail.Send permission (see docs/SETUP.md).' : 'Could not send: ' + e.message }); }
    alog(`REPLY sent from ${b.box} to ${(d.toRecipients || []).map(r => r.emailAddress?.address).join(', ')} | ${d.subject || ''}`);
    return send(res, 200, { sent: true, to: (d.toRecipients || []).map(r => r.emailAddress?.address) });
  }
  if (p === '/api/read') { if (!okId(b.id)) return send(res, 400, { error: 'bad id' }); await graph('PATCH', `${U(b.box)}/messages/${b.id}`, { isRead: !!b.read }); return send(res, 200, { ok: true }); }
  if (p === '/api/block') {            // mode: 'address' | 'domain' | 'both'. Puts the sender on the block list, deletes this message and all their mail.
    if (!okId(b.id)) return send(res, 400, { error: 'bad id' });
    const m = await graph('GET', `${U(b.box)}/messages/${b.id}?$select=from`), a = (m.from?.emailAddress?.address || '').toLowerCase(), d = a.split('@')[1] || '';
    if (!d || under(d, OWN) || under(d, NEVER)) return send(res, 200, { error: `${a || 'This sender'} is protected and cannot be blocked.` });
    const free = under(d, FREEMAIL), mode = ['address', 'domain', 'both'].includes(b.mode) ? b.mode : 'both', vals = [];
    if (mode !== 'domain' || free) vals.push(a);
    if (mode !== 'address' && !free) vals.push(d);
    const r = blAdd(vals, 'blocked from the mail viewer'); alog(`BLOCKED (viewer) ${vals.join(', ')}`);
    let n = 0; try { await purge(b.box, b.id); n++; } catch {}
    n += await purgeBlocked('blocked from viewer');
    return send(res, 200, { blocked: vals, added: r.added || [], skipped: r.skipped || [], deleted: n, note: free && mode !== 'address' ? `${d} is a public mail provider, so only the address was blocked.` : '' });
  }
  return send(res, 404, { error: 'not found' });
}
http.createServer((req, res) => handler(req, res).catch(e => { if (!res.headersSent) send(res, e.status === 403 ? 403 : 500, { error: e.message }); else res.end(); }))
  .listen(PORT, '127.0.0.1', () => console.log(`Exchange View on http://127.0.0.1:${PORT} (loopback only)`));
