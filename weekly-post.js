// Publishes an original "Top 10 Nigerian songs this week" post every Monday, written from WAVZO's own chart data
// (downloads, plays and views), with a link to each song page. Needs WZ_DB_KEY on Render. Set WZ_WEEKLY_POST=0 to switch off.
const crypto = require('crypto');
const BIN_ID = '6aa50e3aac6210605ac3c542';
const DB_BASE = 'https://wavzo-db.dakudinamoses.workers.dev/v3/b/' + BIN_ID;
const KEY = () => process.env.WZ_DB_KEY || '';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let wc = null; try { wc = require('./weekly-chart'); } catch (e) { /* needs weekly-chart.js */ }
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dec = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
const events = []; let running = false, started = false;
function say(m) { events.unshift({ t: Date.now(), m }); events.length = Math.min(events.length, 20); console.log('Weekly post: ' + m); }

const lagos = () => new Date(Date.now() + 3600e3); // Nigeria time (UTC+1)
function mondayOf(d) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; }
const iso = (d) => d.toISOString().slice(0, 10);
const nice = (d) => d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();

async function dbGet(key) {
  const r = await fetch(DB_BASE + '/latest', { headers: { 'X-Master-Key': key || 'public' }, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error('database read failed (' + r.status + ')');
  const j = await r.json(), doc = j && j.record;
  if (!doc || typeof doc !== 'object') throw new Error('database returned empty data, stopped so nothing is overwritten');
  doc.posts = doc.posts || [];
  return doc;
}
async function dbPut(doc, key) {
  const r = await fetch(DB_BASE, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Master-Key': key }, body: JSON.stringify(doc), signal: AbortSignal.timeout(40000) });
  if (!r.ok) throw new Error('database save failed (' + r.status + ')');
}

function build(doc, chart, monday) {
  const songs = new Map((doc.songs || []).map((s) => [s.slug, s])), artists = new Map((doc.artists || []).map((a) => [a.id, a]));
  const rows = chart.top.filter((t) => t.kind === 'song' && songs.has(t.key)).slice(0, 10);
  if (rows.length < 5) return null;
  const weekStart = new Date(monday.getTime() - 7 * 864e5), weekEnd = new Date(monday.getTime() - 864e5);
  const title = 'Top ' + rows.length + ' Nigerian Songs of the Week (' + nice(weekStart) + ' to ' + nice(weekEnd) + ')';
  const slug = 'top-' + rows.length + '-nigerian-songs-this-week-' + iso(monday);
  const names = rows.slice(0, 3).map((r) => dec(r.artist)).filter(Boolean);
  const genres = [...new Set(rows.map((r) => { const s = songs.get(r.key), a = artists.get(s.artistId) || {}; return String(s.genre || a.genre || '').trim(); }).filter(Boolean))];
  const hasMove = rows.some((r) => r.weekly);
  let html = '<p>Every week, WAVZO counts what Nigerians actually listen to and download on the site. This chart for the week from ' + nice(weekStart) + ' to ' + nice(weekEnd) + ' is built from those real numbers: downloads, plays and page views on WAVZO, not guesses and not a copy of anyone else\'s list. ' +
    'The week is led by ' + esc(dec(rows[0].title)) + ' by ' + esc(dec(rows[0].artist)) + (names.length > 1 ? ', with ' + names.slice(1).map(esc).join(' and ') + ' close behind' : '') + '.' +
    (genres.length ? ' This week\'s list covers ' + genres.slice(0, 5).map(esc).join(', ') + ' and more.' : '') + ' Tap any title to open its page, listen online and download the MP3 for free.</p>';
  const openers = ['Taking the number {n} spot is', 'At number {n} is', 'Holding number {n} is', 'Number {n} on the chart goes to'];
  rows.forEach((r, i) => {
    const s = songs.get(r.key), a = artists.get(s.artistId) || {}, n = i + 1, t = esc(dec(r.title)), who = esc(dec(r.artist || a.name || 'WAVZO'));
    const g = String(s.genre || a.genre || '').trim(), yr = String(s.year || '').trim(), al = s.album && !/^(single|none)$/i.test(String(s.album)) ? dec(s.album) : '';
    const parts = [];
    parts.push(openers[i % openers.length].replace('{n}', n) + ' <a href="/songs/' + encodeURIComponent(r.key) + '.html">' + t + '</a> by ' + who + (g ? ', a ' + esc(g) + ' ' + (/album/i.test(s.type || '') ? 'track' : 'release') : '') + (yr ? ' from ' + esc(yr) : '') + '.');
    if (al) parts.push('It comes from the album ' + esc(al) + '.');
    if (hasMove) {
      if (r.prev === 0) parts.push('It is a new entry on the WAVZO chart this week.');
      else if (r.delta > 0) parts.push('It climbed ' + r.delta + ' place' + (r.delta === 1 ? '' : 's') + ' from last week.');
      else if (r.delta < 0) parts.push('It dropped ' + (-r.delta) + ' place' + (r.delta === -1 ? '' : 's') + ' from last week but is still in the top ' + rows.length + '.');
      else parts.push('It held the same position as last week.');
    }
    const dl = Number(s.downloads) || 0;
    if (dl >= 20) parts.push('Listeners have downloaded it ' + dl.toLocaleString('en-US') + ' times on WAVZO so far.');
    if (a.name && a.bio) { const b = String(a.bio).replace(/\s+/g, ' ').trim(); parts.push(esc(b.length > 200 ? b.slice(0, 200).replace(/\s+\S*$/, '') + '\u2026' : b)); }
    html += '<h2>' + n + '. ' + t + ' \u2013 ' + who + '</h2><p>' + parts.join(' ') + '</p>';
  });
  html += '<h2>How this chart is made</h2><p>WAVZO adds up three things for every song: downloads count the most, then plays, then page views. We take a snapshot of those totals each day and compare it with a week earlier, so a song climbs the chart only when people are actively using it this week. Old hits with big lifetime numbers do not stay on top by default. A new chart is published here every Monday, so come back to see who moved.</p>' +
    '<p>Want your song on next week\'s chart? Send it through our <a href="/promote.html">Promote your song</a> page, and ask your fans to listen and download it on WAVZO.</p>';
  const words = html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
  const d = lagos();
  return {
    title, slug, category: 'MUSIC', excerpt: ('The WAVZO chart for ' + nice(weekStart) + ' to ' + nice(weekEnd) + ': ' + rows.slice(0, 5).map((r) => dec(r.title) + ' (' + dec(r.artist) + ')').join(', ') + ' and more.').slice(0, 200),
    content: html, coverImage: rows[0].cover || '', musicFile: null, videoFile: null,
    date: d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }), createdAt: Date.now(), _words: words
  };
}

async function runOnce(force) {
  if (running) return { ok: false, msg: 'already running' };
  running = true;
  try {
    const key = KEY(); if (!key) return { ok: false, msg: 'WZ_DB_KEY is not set' };
    if (!wc) return { ok: false, msg: 'weekly-chart.js missing' };
    const monday = mondayOf(lagos()), want = 'nigerian-songs-this-week-' + iso(monday);
    let doc = await dbGet(key);
    if (doc.posts.some((p) => p && String(p.slug).endsWith(want))) return { ok: true, msg: 'This week\'s chart post already exists' };
    const chart = await wc.compute(doc);
    if (!chart) return { ok: false, msg: 'Not enough chart history yet (needs a couple of days of data)' };
    const post = build(doc, chart, monday);
    if (!post) return { ok: false, msg: 'Fewer than 5 songs on the chart, skipped' };
    if (post._words < 400 && !force) return { ok: false, msg: 'Chart text only ' + post._words + ' words, skipped' };
    delete post._words;
    doc = await dbGet(key); // read again right before saving, so nothing you posted meanwhile is lost
    if (doc.posts.some((p) => p && p.slug === post.slug)) return { ok: true, msg: 'already exists' };
    doc.posts.push(post);
    await dbPut(doc, key);
    say('Published: ' + post.title);
    return { ok: true, posted: post.slug };
  } catch (e) { say('Error: ' + e.message); return { ok: false, msg: e.message }; }
  finally { running = false; }
}
async function tick() {
  try {
    if (process.env.WZ_WEEKLY_POST === '0' || !KEY()) return;
    const d = lagos(); if (d.getUTCDay() !== 1 || d.getUTCHours() < 9) return; // Mondays after 9am Nigeria time
    await runOnce(false);
  } catch (e) { say('Scheduler error: ' + e.message); }
}
function start() { if (started) return; started = true; setTimeout(tick, 3 * 60 * 1000); setInterval(tick, 30 * 60 * 1000); }
function register(app) {
  const authed = (req) => { const k = KEY(), h = String(req.get('x-master-key') || ''); return !!k && h.length === k.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(k)); };
  app.get('/admin/weekly-post/status', (req, res) => { if (!authed(req)) return res.status(401).json({ ok: false }); res.json({ ok: true, events }); });
  app.post('/admin/weekly-post/run', async (req, res) => { if (!authed(req)) return res.status(401).json({ ok: false }); res.json(await runOnce(true)); });
}
module.exports = { register, start, build, mondayOf, runOnce };
