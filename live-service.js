// "Now trending" ticker, "people on WAVZO now" counter and the weekly "Vote your favorite song" poll.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
let sb = null; try { sb = require('./supabase/lib'); } catch (e) { /* optional */ }

const seen = new Map(); // visitor id -> last seen (ms)
const rate = new Map();
function limited(ip, max) { const n = Date.now(), a = (rate.get(ip) || []).filter((x) => n - x < 3600e3); if (a.length >= max) return true; a.push(n); rate.set(ip, a); if (rate.size > 5000) rate.clear(); return false; }
const ipOf = (req) => String(req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim();
function online() { const n = Date.now(); for (const [k, t] of seen) if (n - t > 3 * 60e3) seen.delete(k); return seen.size; }

// ---- week + poll storage ----
const weekOf = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const FILE = (w) => path.join(__dirname, 'data', 'poll-' + w + '.json');
let poll = null, loading = null, dirty = false, lastFlush = 0;
async function loadPoll(w) {
  if (poll && poll.week === w) return poll;
  if (loading) return loading;
  loading = (async () => {
    let v = null;
    try { const r = await sb.rest('GET', 'site_secrets', { query: 'select=value&key=eq.poll_' + w + '&limit=1' }); if (r && r[0] && r[0].value) v = r[0].value; } catch (e) { /* local copy */ }
    if (!v) { try { v = JSON.parse(fs.readFileSync(FILE(w), 'utf8')); } catch (e) { /* new week */ } }
    poll = v && v.week === w ? v : { week: w, opts: [], votes: {}, voters: [] };
    return poll;
  })().finally(() => { loading = null; });
  return loading;
}
async function flush(force) {
  if (!poll || !dirty || (!force && Date.now() - lastFlush < 15000)) return;
  dirty = false; lastFlush = Date.now();
  try { fs.mkdirSync(path.dirname(FILE(poll.week)), { recursive: true }); fs.writeFileSync(FILE(poll.week), JSON.stringify(poll)); } catch (e) { /* ignore */ }
  try { await sb.upsert('site_secrets', [{ key: 'poll_' + poll.week, value: poll }], 'key'); } catch (e) { console.log('poll not saved to Supabase: ' + e.message); }
}
async function candidates(doc, wc) {
  let list = [];
  try { const c = await wc.compute(doc); if (c && c.top) list = c.top; } catch (e) { /* none */ }
  if (list.length < 5) { const have = new Set(list.map((x) => x.kind + ':' + x.key)); wc.items(doc).sort((a, b) => b.score - a.score).forEach((i) => { if (list.length < 5 && !have.has(i.k)) list.push({ kind: i.kind, key: i.key, title: i.title, artist: i.artist, cover: i.cover, url: i.url }); }); }
  return list.slice(0, 5).map((x) => ({ key: x.kind + ':' + x.key, title: x.title, artist: x.artist, cover: x.cover, url: x.url }));
}
async function ensure(doc, wc) {
  const p = await loadPoll(weekOf());
  if (!p.opts.length) { p.opts = await candidates(doc, wc); dirty = true; flush(true); }
  return p;
}
// one vote per device (shared mobile networks make IP-based checks unfair, so the phone's own id is used)
const voter = (id) => (/^[\w-]{6,40}$/.test(String(id || '')) ? crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 12) : '');
const view = (p, voted) => ({ ok: true, week: p.week, total: Object.values(p.votes).reduce((a, b) => a + b, 0), voted: voted || '', options: p.opts.map((o) => Object.assign({}, o, { votes: p.votes[o.key] || 0 })) });

function register(app, instant, wc) {
  const J = require('express').json({ limit: '2kb' });
  app.get('/api/live', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = String(req.query.id || '');
    if (/^[\w-]{6,40}$/.test(id)) seen.set(id, Date.now());
    let hot = [];
    try {
      const doc = await instant.dbDoc(), c = await wc.compute(doc).catch(() => null);
      const src = c ? (c.trending && c.trending.length ? c.trending : c.top) : wc.items(doc).sort((a, b) => b.score - a.score).slice(0, 8);
      hot = src.slice(0, 8).map((x) => ({ t: x.title + (x.artist ? ' — ' + x.artist : ''), u: x.url }));
    } catch (e) { /* ticker just stays empty */ }
    res.json({ ok: true, n: Math.max(1, online()), hot });
  });
  app.get('/api/poll', async (req, res) => {
    try { const p = await ensure(await instant.dbDoc(), wc), me = voter(req.query.id); res.set('Cache-Control', 'no-store').json(view(p, me && p.voters.indexOf(me) > -1 ? 'yes' : '')); }
    catch (e) { res.status(503).json({ ok: false }); }
  });
  app.post('/api/poll/vote', J, async (req, res) => {
    try {
      const ip = ipOf(req); if (limited(ip, 30)) return res.status(429).json({ ok: false });
      const p = await ensure(await instant.dbDoc(), wc), key = String((req.body || {}).key || '');
      if (!p.opts.some((o) => o.key === key)) return res.json({ ok: false });
      const me = voter((req.body || {}).id); if (!me) return res.json({ ok: false });
      if (p.voters.indexOf(me) > -1) return res.json(Object.assign(view(p, key), { already: true }));
      p.votes[key] = (p.votes[key] || 0) + 1; p.voters.push(me); if (p.voters.length > 20000) p.voters.shift();
      dirty = true; flush();
      res.json(view(p, key));
    } catch (e) { res.status(503).json({ ok: false }); }
  });
  // artists with a birthday (stored as "MM-DD" on the artist) today or in the next 7 days, Lagos time
  app.get('/api/birthdays', async (req, res) => {
    try {
      const doc = await instant.dbDoc(), now = new Date(Date.now() + 3600e3), y = now.getUTCFullYear();
      const t0 = Date.UTC(y, now.getUTCMonth(), now.getUTCDate()), today = [], soon = [];
      for (const a of doc.artists || []) {
        const m = /^(\d{2})-(\d{2})$/.exec(String(a.bday || '')); if (!m || !a.slug) continue;
        let d = Date.UTC(y, +m[1] - 1, +m[2]); if (d < t0) d = Date.UTC(y + 1, +m[1] - 1, +m[2]);
        const n = Math.round((d - t0) / 864e5), o = { name: String(a.name || ''), slug: String(a.slug), url: '/artists/' + encodeURIComponent(String(a.slug)) + '.html', photo: typeof a.photo === 'string' && /^(https?:)?\//.test(a.photo) ? a.photo : '', genre: String(a.genre || ''), in: n };
        if (n === 0) today.push(o); else if (n <= 7) soon.push(o);
      }
      soon.sort((p, q) => p.in - q.in);
      res.set('Cache-Control', 'public, max-age=300').json({ ok: true, today: today.slice(0, 6), soon: soon.slice(0, 5) });
    } catch (e) { res.json({ ok: true, today: [], soon: [] }); }
  });
  setInterval(() => flush(), 20000).unref();
}
module.exports = { register, _view: view, weekOf };
