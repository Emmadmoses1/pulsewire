// "Watch live": official live streams that their owners allow on other websites (YouTube live, embeddable only).
// Needs WZ_YT_KEY (YouTube Data API v3 key) on Render for the automatic list; live.json (optional) adds your own picks.
const fs = require('fs');
const path = require('path');
const TABS = { all: { q: 'Nigeria live', cat: '' }, music: { q: 'Nigerian music live concert', cat: '10' }, sports: { q: 'Nigeria sports live', cat: '17' }, news: { q: 'Nigeria news live', cat: '25' } };
const cache = {};
const TTL = 60 * 60 * 1000; // one hour per tab keeps us inside YouTube's free daily quota
const okId = (s) => /^[\w-]{11}$/.test(String(s || ''));

function manual() {
  try {
    const a = JSON.parse(fs.readFileSync(path.join(__dirname, 'live.json'), 'utf8'));
    return (Array.isArray(a) ? a : []).filter((x) => x && okId(x.id)).slice(0, 12).map((x) => ({ id: x.id, title: String(x.title || 'Live').slice(0, 120), channel: String(x.note || ''), thumb: 'https://i.ytimg.com/vi/' + x.id + '/hqdefault.jpg', pick: true }));
  } catch (e) { return []; }
}
async function search(tab) {
  const key = process.env.WZ_YT_KEY || '', t = TABS[tab] || TABS.all;
  if (!key) return { items: [], reason: 'no-key' };
  const c = cache[tab];
  if (c && Date.now() - c.t < TTL) return { items: c.items };
  const u = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=live&videoEmbeddable=true&safeSearch=moderate&regionCode=NG&maxResults=12&order=viewCount&q=' + encodeURIComponent(t.q) + (t.cat ? '&videoCategoryId=' + t.cat : '') + '&key=' + encodeURIComponent(key);
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    if (!r.ok) { console.log('Live: YouTube said ' + r.status + ' ' + (j && j.error && j.error.message || '').slice(0, 100)); if (c) return { items: c.items }; return { items: [], reason: 'youtube-' + r.status }; }
    const items = (j.items || []).filter((x) => x && x.id && okId(x.id.videoId) && x.snippet && x.snippet.liveBroadcastContent === 'live')
      .map((x) => ({ id: x.id.videoId, title: String(x.snippet.title || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').slice(0, 120), channel: String(x.snippet.channelTitle || ''), thumb: 'https://i.ytimg.com/vi/' + x.id.videoId + '/hqdefault.jpg' }));
    cache[tab] = { t: Date.now(), items };
    return { items };
  } catch (e) { if (c) return { items: c.items }; return { items: [], reason: 'network' }; }
}
function register(app) {
  const page = (req, res) => res.sendFile(path.join(__dirname, 'watch.html'));
  app.get('/watch', page); app.get('/watch.html', page);
  app.get('/api/live-streams', async (req, res) => {
    const tab = Object.prototype.hasOwnProperty.call(TABS, req.query.tab) ? req.query.tab : 'all';
    const m = manual(), s = await search(tab), seen = new Set(m.map((x) => x.id));
    res.set('Cache-Control', 'public, max-age=120').json({ ok: true, tab, picks: tab === 'all' ? m : [], live: s.items.filter((x) => !seen.has(x.id)), reason: s.reason || '' });
  });
}
module.exports = { register, _search: search, _manual: manual };
