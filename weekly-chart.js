// Weekly Top 10 + Trending with rank arrows. Once a day we save every song's total score; "this week" = today's total minus the total a week ago.
const fs = require('fs');
const path = require('path');
const KEY = 'chart_snaps', FILE = path.join(__dirname, 'data', 'chart-snaps.json');
const AUDIO = /\.(mp3|m4a|aac|wav|ogg|opus)(\?|#|$)/i;
let snaps = null, loading = null, lastSave = 0;
let sb = null; try { sb = require('./supabase/lib'); } catch (e) { /* optional */ }

const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const ageDays = (d) => (Date.parse(dayOf(Date.now())) - Date.parse(d)) / 864e5;
async function load() {
  if (snaps) return snaps;
  if (loading) return loading;
  loading = (async () => {
    let v = null;
    try { const r = await sb.rest('GET', 'site_secrets', { query: 'select=value&key=eq.' + KEY + '&limit=1' }); if (r && r[0] && r[0].value) v = r[0].value; } catch (e) { /* use local copy */ }
    if (!v) { try { v = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { /* none yet */ } }
    snaps = (v && typeof v === 'object') ? v : {};
    return snaps;
  })().finally(() => { loading = null; });
  return loading;
}
async function save() {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(snaps)); } catch (e) { /* ignore */ }
  try { await sb.upsert('site_secrets', [{ key: KEY, value: snaps }], 'key'); lastSave = Date.now(); } catch (e) { console.log('chart snapshot not saved to Supabase: ' + e.message); }
}
function items(doc) {
  const out = [], ar = {}; (doc.artists || []).forEach((a) => { ar[a.id] = a.name; });
  const W = require('./public/wz-home.js');
  (doc.songs || []).forEach((s) => {
    if (!s || !s.slug || !AUDIO.test(String(s.downloadUrl || ''))) return;
    out.push({ k: 'song:' + s.slug, kind: 'song', key: s.slug, title: W.dec(s.title), artist: ar[s.artistId] || '', cover: s.cover, src: s.downloadUrl, url: '/songs/' + s.slug + '.html', score: (+s.downloads || 0) * 3 + (+s.plays || 0) * 2 + (+s.views || 0) });
  });
  (doc.posts || []).forEach((p) => {
    if (!p || !p.slug || !p.musicFile || !/^(MUSIC|GOSPEL)$/i.test(p.category || '')) return;
    const x = String(p.title || '').replace(/\[[^\]]*\]/g, ' ').replace(/[-|\u2013\u2014]?\s*\(?\s*mp3(\s*download)?\s*\)?/ig, ' ').replace(/\s+/g, ' ').trim();
    const m = x.match(/^(.+?)\s*\|\s*(.+)$/) || x.match(/^(.+?)\s+by\s+(.+)$/i);
    out.push({ k: 'post:' + p.slug, kind: 'post', key: p.slug, title: m ? m[1].trim() : x, artist: m ? m[2].replace(/[-|\s]+$/, '').trim() : '', cover: p.coverImage, src: p.musicFile, url: '/posts/' + p.slug + '.html', score: (+(p.audioDownloads || p.downloads) || 0) * 3 + (+p.views || 0) });
  });
  return out;
}
async function snapshot(doc) {
  await load();
  const day = dayOf(Date.now());
  if (snaps[day]) return false;
  const s = {}; items(doc).forEach((i) => { if (i.score > 0) s[i.k] = i.score; });
  snaps[day] = s;
  Object.keys(snaps).sort().slice(0, Math.max(0, Object.keys(snaps).length - 16)).forEach((d) => delete snaps[d]);
  await save();
  return true;
}
function pick(days, minAge, maxAge, prefer) { // the snapshot whose age is closest to `prefer` days, inside [minAge, maxAge]
  const c = days.filter((d) => ageDays(d) >= minAge && ageDays(d) <= maxAge);
  c.sort((a, b) => Math.abs(ageDays(a) - prefer) - Math.abs(ageDays(b) - prefer));
  return c[0] || null;
}
async function compute(doc) {
  await load();
  const days = Object.keys(snaps).sort();
  const base7 = pick(days, 1, 9, 7); if (!base7) return null;
  const older = pick(days.filter((d) => ageDays(d) > ageDays(base7) + 2), 0, 16, 14);
  const b1 = pick(days, 1, 3, 1);
  const now = items(doc), B7 = snaps[base7], BO = older ? snaps[older] : null, B1 = b1 ? snaps[b1] : null;
  const wk = now.map((i) => Object.assign({}, i, { w: Math.max(0, i.score - (B7[i.k] || 0)), pw: BO ? Math.max(0, (B7[i.k] || 0) - (BO[i.k] || 0)) : 0 })).filter((i) => i.w > 0)
    .sort((a, b) => b.w - a.w || b.score - a.score);
  const prevRank = {}; if (BO) wk.slice().sort((a, b) => b.pw - a.pw).filter((i) => i.pw > 0).forEach((i, n) => { prevRank[i.k] = n + 1; });
  const strip = (i) => ({ kind: i.kind, key: i.key, title: i.title, artist: i.artist, cover: i.cover, src: i.src, url: i.url });
  const top = wk.slice(0, 10).map((i, n) => Object.assign(strip(i), { weekly: !!BO, prev: prevRank[i.k] || 0, delta: prevRank[i.k] ? prevRank[i.k] - (n + 1) : 0 }));
  let trending = [];
  if (B1) trending = now.map((i) => Object.assign(strip(i), { delta: i.score - (B1[i.k] || 0) })).filter((i) => i.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 10);
  if (!top.length) return null;
  return { ok: true, weekly: true, top, trending, since: base7 };
}
function register(app, instant) {
  const tick = () => instant.dbDoc().then(snapshot).catch(() => {});
  setTimeout(tick, 30000).unref(); setInterval(tick, 3 * 3600e3).unref();
  app.get('/api/charts', async (req, res) => {
    try {
      const out = await compute(await instant.dbDoc());
      if (!out) return res.status(404).json({ ok: false });
      res.set('Cache-Control', 'public, max-age=300').json(out);
    } catch (e) { res.status(502).json({ ok: false }); }
  });
}
module.exports = { register, compute, snapshot, _set: (s) => { snaps = s; }, items };
