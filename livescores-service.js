// Live scores: one shared, cached copy for every visitor, and the first scores are already inside the page.
const fs = require('fs');
const path = require('path');
const UP = 'https://wavzo-db.dakudinamoses.workers.dev/football';
const cache = new Map(), inflight = new Map();
let lastAsked = 0;

const today = () => new Date().toISOString().slice(0, 10);
function ttlFor(qs) {
  const p = new URLSearchParams(qs), t = p.get('type');
  if (t === 'live') return 15000;
  if (t === 'details') return 20000;
  const d = p.get('date') || today();
  return d < today() ? 3600000 : d > today() ? 600000 : 120000;
}
function clean(q) {
  const t = String(q.type || 'live');
  if (!['live', 'date', 'details'].includes(t)) return null;
  const p = new URLSearchParams({ type: t });
  if (t === 'date') { const d = String(q.date || today()); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null; p.set('date', d); }
  if (t === 'details') { const id = String(q.id || ''); if (!/^[\w-]{1,40}$/.test(id)) return null; p.set('id', id); }
  return p.toString();
}

// ---- When the paid sports API runs out of quota (HTTP 429) we switch to a free feed (ESPN) and retry the paid one every 6 hours ----
let blockedUntil = 0;
const LEAGUES = ['eng.1', 'eng.2', 'eng.fa', 'eng.league_cup', 'esp.1', 'esp.copa_del_rey', 'ita.1', 'ger.1', 'fra.1', 'ned.1', 'por.1', 'tur.1', 'sco.1', 'bra.1', 'arg.1', 'usa.1', 'mex.1', 'uefa.champions', 'uefa.europa', 'uefa.europa.conf', 'uefa.nations', 'caf.champions', 'caf.nations', 'fifa.world', 'fifa.friendly', 'conmebol.libertadores', 'conmebol.sudamericana', 'nga.1'];
async function espnDay(day) {
  const ymd = day.replace(/-/g, '');
  const rs = await Promise.allSettled(LEAGUES.map(async (lg) => {
    const r = await fetch('https://site.api.espn.com/apis/site/v2/sports/soccer/' + lg + '/scoreboard?dates=' + ymd, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return [];
    const j = await r.json(), name = (j.leagues && j.leagues[0] && (j.leagues[0].name || j.leagues[0].abbreviation)) || lg;
    return (j.events || []).map((ev) => {
      const comp = (ev.competitions || [])[0] || {}, cs = comp.competitors || [];
      const h = cs.find((x) => x.homeAway === 'home') || cs[0] || {}, w = cs.find((x) => x.homeAway === 'away') || cs[1] || {};
      const st = (ev.status && ev.status.type) || {}, state = st.state;
      const status = /POSTPONED|CANCELED|CANCELLED|SUSPENDED/i.test(st.name || '') ? 'postponed' : state === 'in' ? 'inprogress' : state === 'post' ? 'finished' : 'notstarted';
      const sc = (x) => (status === 'inprogress' || status === 'finished') && x.score != null && x.score !== '' ? Number(x.score) : null;
      return { id: 'e' + ev.id, status, statusText: status === 'inprogress' ? ((ev.status && ev.status.displayClock) || st.shortDetail || 'LIVE') : (st.shortDetail || ''), start: Date.parse(ev.date) || 0,
        home: (h.team && (h.team.displayName || h.team.name)) || '', away: (w.team && (w.team.displayName || w.team.name)) || '', homeScore: sc(h), awayScore: sc(w), tournament: name, country: '' };
    });
  }));
  return [].concat(...rs.filter((x) => x.status === 'fulfilled').map((x) => x.value)).filter((e) => e.home && e.away);
}
async function espnFallback(qs) {
  const p = new URLSearchParams(qs), t = p.get('type');
  if (t === 'details') return { status: 200, text: JSON.stringify({ ok: true, incidents: { ok: false }, lineups: { ok: false } }) };
  let events = await espnDay(t === 'date' ? p.get('date') : today());
  if (t === 'live') events = events.filter((e) => e.status === 'inprogress');
  events.sort((x, y) => x.start - y.start);
  return { status: 200, text: JSON.stringify({ ok: true, source: 'espn', events }) };
}
async function upstream(qs) {
  if (Date.now() < blockedUntil) return espnFallback(qs);
  const r = await fetch(UP + '?' + qs, { signal: AbortSignal.timeout(9000) });
  const text = await r.text();
  if (r.ok) return { status: 200, text };
  if (r.status === 429 || /quota/i.test(text)) { blockedUntil = Date.now() + 6 * 3600000; console.log('[livescores] paid API quota used up, using free feed for 6h'); return espnFallback(qs); }
  return { status: r.status, text };
}
async function get(qs) {
  const c = cache.get(qs), ttl = ttlFor(qs);
  if (c && Date.now() - c.t < ttl) return c;
  if (inflight.has(qs)) return c || inflight.get(qs);          // everyone shares one request; old data is served meanwhile
  const p = (async () => {
    try {
      const u = await upstream(qs);
      if (u.status === 200) { const e = { t: Date.now(), status: 200, text: u.text }; cache.set(qs, e); return e; }
      return c || { t: Date.now(), status: u.status, text: u.text };
    } catch (e) { if (c) return c; throw e; }
    finally { inflight.delete(qs); }
  })();
  inflight.set(qs, p);
  return c || p;
}
function register(app) {
  app.get('/api/football', async (req, res) => {
    const qs = clean(req.query);
    if (!qs) return res.status(400).json({ ok: false, error: 'bad request' });
    lastAsked = Date.now();
    try {
      const e = await get(qs);
      res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + Math.round(ttlFor(qs) / 2000) + ', stale-while-revalidate=60' }).status(e.status).send(e.text);
    } catch (err) { res.status(502).json({ ok: false, error: 'scores unavailable' }); }
  });
  app.get('/livescores.html', async (req, res, next) => {
    try {
      let html = fs.readFileSync(path.join(__dirname, 'livescores.html'), 'utf8');
      let inject = '';
      try {
        const e = await Promise.race([get('type=live'), new Promise((r) => setTimeout(() => r(null), 2500))]);
        if (e && e.status === 200) { JSON.parse(e.text); inject = '<script>window.__LS=' + e.text.replace(/</g, '\\u003c') + ';</script>'; }
      } catch (x) { /* page still works without it */ }
      res.set('Cache-Control', 'public, max-age=15').type('html').send(html.split('<!--SSR:LS-->').join(inject));
    } catch (e) { next(); }
  });
  // keep the live list warm while people are watching
  setInterval(() => { if (Date.now() - lastAsked < 5 * 60000) get('type=live').catch(() => {}); }, 15000).unref();
}
module.exports = { register, _get: get, _clean: clean };
