// INSTANT PAGES: builds post / song / artist pages on demand from the live database,
// so a new item has a working, crawlable address the moment it is published.
const fs = require('fs');
const path = require('path');
const DB_URL = 'https://wavzo-db.dakudinamoses.workers.dev/v3/b/main/latest';
const SITE = 'https://www.wavzo.com.ng';
let cache = { t: 0, doc: null };
const os = require('os');
const DOC_TMP = path.join(os.tmpdir(), 'wavzo-doc-cache.json');
const DOC_SEED = path.join(__dirname, 'data', 'doc-seed.json');
let lastFail = 0, lastSave = 0;
function loadSavedDoc() {
  for (const f of [DOC_TMP, DOC_SEED]) {
    try {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (d && Array.isArray(d.posts) && d.posts.length) { console.log("[doc] using saved copy " + path.basename(f) + " (" + d.posts.length + " posts)"); return d; }
    } catch (e) {}
  }
  return null;
}
function saveDoc(doc) {
  if (!doc || !Array.isArray(doc.posts) || !doc.posts.length || Date.now() - lastSave < 60000) return;
  lastSave = Date.now();
  const tmp = DOC_TMP + '.part';
  fs.writeFile(tmp, JSON.stringify(doc), (e) => { if (!e) fs.rename(tmp, DOC_TMP, () => {}); });
}
// Imported stories (auto:true) are hidden from the public site unless pinned; set WZ_INDEX_AUTO=1 on Render to show them again. Nothing is deleted.
let hiddenSlugs = new Set();
function publicDoc(d) {
  if (process.env.WZ_INDEX_AUTO === '1' || !d || !Array.isArray(d.posts)) return d;
  const hid = new Set();
  const posts = d.posts.filter((p) => { if (p && p.auto && !p.pinned) { if (p.slug) hid.add(p.slug); return false; } return true; });
  hiddenSlugs = hid;
  return Object.assign({}, d, { posts });
}
cache.doc = publicDoc(loadSavedDoc());

let inflight = null;
async function fetchDocJson() {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(DB_URL, { headers: { 'X-Master-Key': 'public', 'User-Agent': 'wavzo-server/1.0' }, signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error('database returned ' + r.status);
      const j = await r.json();
      if (!j || !j.record || !Array.isArray(j.record.posts)) throw new Error('database reply has no posts');
      return j;
    } catch (e) {
      last = e;
      console.error('[doc] try ' + (i + 1) + '/4 failed: ' + (e && e.message));
      if (i < 3) await new Promise((ok) => setTimeout(ok, 2500 * (i + 1)));
    }
  }
  throw last;
}
const docDiag = { okAt: 0, errAt: 0, err: '', ms: 0 };
const newestOf = (d) => { const p = d && d.posts && d.posts[d.posts.length - 1]; return p ? String(p.date || '') + ' | ' + String(p.title || '').slice(0, 50) : ''; };
function refreshDoc() {
  if (inflight) return inflight;
  inflight = (async () => {
    const t0 = Date.now();
    try {
      const j = await fetchDocJson();
      cache = { t: Date.now(), doc: publicDoc(j.record || {}) }; lastFail = 0; saveDoc(cache.doc);
      docDiag.okAt = Date.now(); docDiag.ms = Date.now() - t0;
      return cache.doc;
    } catch (e) {
      docDiag.errAt = Date.now(); docDiag.err = String(e && e.message || e).slice(0, 160); docDiag.ms = Date.now() - t0;
      console.error('[doc] refresh failed after ' + docDiag.ms + 'ms: ' + docDiag.err);
      throw e;
    }
  })().finally(() => { inflight = null; });
  return inflight;
}
function docStatus() {
  const d = cache.doc;
  return { now: new Date().toISOString(), serverUptimeMin: Math.round(process.uptime() / 60), haveDoc: !!d, docAgeSec: cache.t ? Math.round((Date.now() - cache.t) / 1000) : null,
    posts: d && d.posts ? d.posts.length : 0, newest: newestOf(d), lastOkSecAgo: docDiag.okAt ? Math.round((Date.now() - docDiag.okAt) / 1000) : null,
    lastError: docDiag.err || null, lastErrorSecAgo: docDiag.errAt ? Math.round((Date.now() - docDiag.errAt) / 1000) : null, lastRefreshMs: docDiag.ms };
}
let lastProbe = 0;
async function probeDoc() {
  if (Date.now() - lastProbe < 15000) return { skipped: 'probe ran less than 15s ago' };
  lastProbe = Date.now();
  const t0 = Date.now();
  try {
    const r = await fetch(DB_URL, { headers: { 'X-Master-Key': 'public', 'User-Agent': 'wavzo-server/1.0' }, signal: AbortSignal.timeout(45000) });
    const txt = await r.text();
    let n = 0, newest = '';
    try { const j = JSON.parse(txt); const d = j.record || j; n = (d.posts || []).length; newest = newestOf(d); } catch (e) { newest = 'not JSON: ' + txt.slice(0, 80).replace(/\s+/g, ' '); }
    return { status: r.status, ms: Date.now() - t0, bytes: txt.length, posts: n, newest };
  } catch (e) { return { error: String(e && e.message || e).slice(0, 160), ms: Date.now() - t0 }; }
}
// Old data is served instantly while fresh data loads in the background
async function getDoc(maxAgeMs) {
  if (cache.doc && Date.now() - cache.t < maxAgeMs) return cache.doc;
  if (cache.doc && Date.now() - lastFail < 30000) return cache.doc;
  if (cache.doc && maxAgeMs > 0) { refreshDoc().catch(() => { lastFail = Date.now(); }); return cache.doc; }
  try { return await refreshDoc(); } catch (e) { lastFail = Date.now(); if (cache.doc) return cache.doc; throw e; }
}
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const js = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const attr = (s, n) => esc(String(s || '').slice(0, n).replace(/"/g, "'"));
const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
const put = (tpl, from, to) => tpl.split(from).join(to); // no special replacement patterns

function head(o) {
  return '<title>' + o.title + '</title>\n  <meta name="description" content="' + o.desc + '">\n  <link rel="canonical" href="' + o.url + '">\n' +
    '  <meta property="og:site_name" content="WAVZO">\n  <meta property="og:type" content="' + o.type + '">\n  <meta property="og:title" content="' + o.ogTitle + '">\n  <meta property="og:description" content="' + o.desc + '">\n' +
    '  <meta property="og:image" content="' + o.image + '">\n  <meta property="og:image:secure_url" content="' + o.image + '">\n  <meta property="og:image:width" content="1200">\n  <meta property="og:image:height" content="630">\n  <meta property="og:image:alt" content="' + o.ogTitle + '">\n' +
    '  <meta property="og:url" content="' + o.url + '">\n  <meta name="twitter:card" content="summary_large_image">\n' +
    '  <meta name="twitter:title" content="' + o.ogTitle + '">\n  <meta name="twitter:description" content="' + o.desc + '">\n  <meta name="twitter:image" content="' + o.image + '">\n  <meta name="twitter:image:alt" content="' + o.ogTitle + '">' +
    (o.robots ? '\n  <meta name="robots" content="' + o.robots + '">' : '') +
    (o.ld ? '\n  <script type="application/ld+json">' + js(o.ld) + '</script>' : '') +
    '\n  <script src="/wz-share.js" defer></script>\n  <script src="/wz-fav.js" defer></script>\n  <script src="/wz-follow.js" defer></script>\n  <script src="/wz-sharecard.js" defer></script>';
}
const DEFAULT_IMG = SITE + '/images/wavzo-og-image.png';
// Share-ready image: always https, 1200x630, small enough for WhatsApp (< 300 KB)
function ogImage(u) {
  u = String(u == null ? '' : u).trim().replace(/&amp;/g, '&');
  if (!u || /^(none|null|undefined)$/i.test(u) || /^data:/i.test(u)) return DEFAULT_IMG;
  if (u.startsWith('//')) u = 'https:' + u;
  else if (u.startsWith('/')) u = SITE + u;
  if (!/^https?:\/\//i.test(u)) return DEFAULT_IMG;
  if (/^https?:\/\/res\.cloudinary\.com\//i.test(u) && u.indexOf('/image/upload/') > -1) {
    return u.replace('/image/upload/', '/image/upload/c_fill,g_auto,w_1200,h_630,q_auto,f_jpg/').replace(/^http:/, 'https:');
  }
  if (u.indexOf(SITE) === 0) return u;
  return 'https://wsrv.nl/?url=' + encodeURIComponent(u) + '&w=1200&h=630&fit=cover&output=jpg&q=80';
}
// Full, UNCROPPED cover for the article page (ogImage above is a 1200x630 crop, only meant for link previews / Google)
function coverImg(u) {
  u = String(u == null ? '' : u).trim().replace(/&amp;/g, '&');
  if (u.startsWith('//')) u = 'https:' + u;
  if (/^https?:\/\/res\.cloudinary\.com\//i.test(u) && u.indexOf('/image/upload/') > -1) return u.replace('/image/upload/', '/image/upload/f_auto,q_auto,w_1000/').replace(/^http:/, 'https:');
  if (u.indexOf(SITE) === 0) return u;
  return 'https://wsrv.nl/?url=' + encodeURIComponent(u) + '&w=1000&output=webp&q=80';
}
const plain = (h) => String(h == null ? '' : h).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

const safeId = (v) => String(v == null ? '' : v).replace(/[^\w.-]/g, '');

function postLd(post, url) {
  const n = Number(post.createdAt);
  let d = new Date(isNaN(n) ? post.createdAt : n);
  if (isNaN(d)) d = new Date(post.date);
  const iso = isNaN(d) ? undefined : d.toISOString();
  return {
    '@context': 'https://schema.org', '@type': 'NewsArticle', mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    headline: String(post.title || 'WAVZO').slice(0, 110), description: String(post.excerpt || plain(post.content)).slice(0, 200),
    image: [ogImage(post.coverImage)], datePublished: iso, dateModified: iso,
    author: post.authorName ? { '@type': 'Person', name: post.authorName } : { '@type': 'Organization', name: 'WAVZO', url: SITE },
    publisher: { '@type': 'Organization', name: 'WAVZO', logo: { '@type': 'ImageObject', url: SITE + '/images/wavzo-icon-512.png' } }
  };
}
function breadcrumbLd(post) {
  const items = [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' }];
  if (post.category) items.push({ '@type': 'ListItem', position: 2, name: String(post.category), item: SITE + '/category/' + catSlug(post.category) });
  items.push({ '@type': 'ListItem', position: items.length + 1, name: String(post.title || 'WAVZO').slice(0, 110) });
  return { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items };
}
// ---- Search quality rules: only strong, unique posts are offered to Google ----
const SEO_INDEX_AUTO = process.env.WZ_INDEX_AUTO === '1'; // imported stories (auto:true) are not offered to Google unless this is 1
const tsOf = (p) => Number(p.createdAt) || Date.parse(p.date) || 0; // posts without createdAt fall back to their printed date
const SEO_MIN_TEXT = 300; // posts with less text (and no audio/video) are kept for readers but hidden from Google
const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const hasMedia = (p) => [p.musicFile, p.videoFile].some((v) => v && v !== 'None');
const textLen = (p) => plain(p.content).length;
let seoDoc = null, seoBest = null;
function seoBestMap(doc) {
  if (seoDoc === doc && seoBest) return seoBest;
  const best = new Map();
  for (const p of doc.posts || []) {
    if (!p || !p.slug) continue;
    const k = normTitle(p.title);
    if (!k) continue;
    const cur = best.get(k);
    const better = !cur || textLen(p) > textLen(cur) ||
      (textLen(p) === textLen(cur) && (Number(p.createdAt) || 0) < (Number(cur.createdAt) || 0));
    if (better) best.set(k, p);
  }
  seoDoc = doc; seoBest = best;
  return best;
}
function seoState(doc, post) {
  const main = seoBestMap(doc).get(normTitle(post.title));
  const dupOf = main && main.slug !== post.slug ? main.slug : null;
  const thin = !hasMedia(post) && textLen(post) < SEO_MIN_TEXT;
  const auto = !SEO_INDEX_AUTO && !!post.auto && !post.pinned;
  return { dupOf, thin, auto, index: !dupOf && !thin && !auto };
}
// ---- Author line + author box (same look on the server page and in the browser) ----
const authorName = (p) => String(p.authorName || 'WAVZO Newsroom');
function authorAvatar(p, cls) {
  const nm = authorName(p);
  return p.authorPhoto && /^https?:\/\//i.test(p.authorPhoto) ? '<img class="' + cls + '" src="' + esc(sqImg(p.authorPhoto, 96)) + '" width="44" height="44" alt="' + esc(nm) + '">' : '<span class="' + cls + ' ini">' + esc(nm.trim().charAt(0).toUpperCase()) + '</span>';
}
const readMins = (p) => Math.max(1, Math.round(plain(p.content).split(/\s+/).length / 200));
function bylineHtml(p) { return authorAvatar(p, 'by-ph') + '<span class="by-t"><b>By ' + esc(authorName(p)) + '</b><small>' + esc(p.date || '') + ' &middot; ' + readMins(p) + ' min read' + ((+p.views || 0) >= 50 ? ' &middot; ' + (+p.views >= 1e3 ? (+p.views / 1e3).toFixed(1).replace('.0', '') + 'K' : +p.views) + ' views' : '') + '</small></span>'; }
function authorBox(p) {
  return '<div class="author-box">' + authorAvatar(p, 'ab-ph') + '<div><small>Written by</small><b>' + esc(authorName(p)) + '</b><p>' + esc(p.authorBio || 'WAVZO brings you Nigerian music, news and culture.') + '</p></div></div>';
}
// ---- Google News sitemap: stories from the last 2 days ----
function renderNewsSitemap(doc) {
  const since = Date.now() - 2 * 864e5;
  const items = (doc.posts || []).filter((p) => p && p.slug && p.title && (Number(p.createdAt) || 0) > since && (p.pinned || typeof seoState !== 'function' || seoState(doc, p).index))
    .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)).slice(0, 1000);
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n' +
    items.map((p) => '<url><loc>' + SITE + '/posts/' + safeId(p.slug) + '.html</loc><news:news><news:publication><news:name>WAVZO</news:name><news:language>en</news:language></news:publication><news:publication_date>' +
      new Date(Number(p.createdAt)).toISOString() + '</news:publication_date><news:title>' + esc(p.title) + '</news:title></news:news></url>').join('\n') + '\n</urlset>\n';
}
function newsSitemapRoute() {
  return async (req, res, next) => { try { res.set('Cache-Control', 'public, max-age=120').type('application/xml; charset=utf-8').send(renderNewsSitemap(await getDoc(20000))); } catch (e) { next(); } };
}

// Previous / next story in the same category, and what is trending (most viewed lately)
function postNav(doc, post) {
  const posts = (doc.posts || []).filter((p) => p && p.slug && p.title);
  const t = Number(post.createdAt) || 0, slim = (p) => ({ slug: p.slug, title: String(p.title).slice(0, 140), category: p.category || '', coverImage: p.coverImage || '', views: Number(p.views) || 0 });
  let prev = null, next = null;
  for (const p of posts) {
    if (p.slug === post.slug || p.category !== post.category) continue;
    const c = Number(p.createdAt) || 0;
    if (c < t && (!prev || c > (Number(prev.createdAt) || 0))) prev = p;
    if (c > t && (!next || c < (Number(next.createdAt) || 0))) next = p;
  }
  const pool = (days) => posts.filter((p) => p.slug !== post.slug && (Number(p.createdAt) || 0) > Date.now() - days * 864e5 && (Number(p.views) || 0) > 0);
  let hot = pool(7); if (hot.length < 5) hot = pool(30);
  hot.sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0));
  return { prev: prev && slim(prev), next: next && slim(next), trending: hot.slice(0, 5).map(slim) };
}
// some posts were saved with their HTML tags escaped (&lt;p&gt;): turn them back into real tags
const unesc = (c) => { c = String(c == null ? '' : c); return /&lt;\/?(p|strong|br|div|h[1-6]|em|b|a|ul|ol|li|img|span)\b/i.test(c) ? c.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&') : c; };
function ssrArticle(post, doc) {
  const cat = esc(post.category || ''), title = esc(post.title || '');
  const catLink = '<a href="/category/' + catSlug(post.category) + '">' + cat + '</a>';
  const rel = (doc.posts || []).filter((p) => p.slug !== post.slug && p.category === post.category).slice(-3).reverse();
  const nav = postNav(doc, post);
  return '<div class="article-breadcrumb"><a href="/">Home</a> <span>/</span> ' + catLink + '</div>' +
    '<div class="article-cat-tag">' + cat + '</div><h1 class="article-title">' + title + '</h1>' +
    '<div class="views-bar byline">' + bylineHtml(post) + '</div>' +
    (/^https?:\/\//i.test(post.coverImage || '') ? '<img src="' + esc(coverImg(post.coverImage)) + '" class="article-cover" decoding="async" fetchpriority="high" alt="' + title + '">' : '') +
    '<div class="article-body">' + unesc(post.content || '') + '</div>' + authorBox(post) +
    (rel.length ? '<div class="related-section"><h3 class="related-title">More from ' + cat + '</h3>' +
      rel.map((r) => '<p><a href="/posts/' + safeId(r.slug) + '.html">' + esc(r.title || '') + '</a></p>').join('') + '</div>' : '') +
    (nav.trending.length ? '<div class="related-section"><h3 class="related-title">Trending now</h3>' + nav.trending.map((r) => '<p><a href="/posts/' + safeId(r.slug) + '.html">' + esc(r.title) + '</a></p>').join('') + '</div>' : '');
}
function renderPost(doc, post) {
  const slug = safeId(post.slug);
  const st = seoState(doc, post);
  const url = SITE + '/posts/' + (st.dupOf ? safeId(st.dupOf) : slug) + '.html';
  let page = put(read('post.html'), '<title>WAVZO</title>', head({
    title: esc(post.title || 'WAVZO') + ' — WAVZO', desc: attr(post.excerpt || plain(post.content), 200), url, type: 'article',
    ogTitle: esc(post.title || 'WAVZO'), image: esc(ogImage(post.coverImage)), ld: [postLd(post, url), breadcrumbLd(post)], robots: (st.thin || st.auto) && !st.dupOf ? 'noindex,follow' : ''
  }));
  page = put(page, "let slug=new URLSearchParams(window.location.search).get('slug');", "const slug='" + slug + "';");
  page = put(page, '<div class="article-inner" id="articleInner"></div>', '<div class="article-inner" id="articleInner">' + ssrArticle(post, doc) + '</div>');
  const same = (doc.posts || []).filter((p) => p.slug !== post.slug && p.category === post.category).slice(-3)
    .map((p) => ({ slug: p.slug, title: p.title, category: p.category, coverImage: p.coverImage, date: p.date }));
  return put(page, "const CACHE_KEY='pw_posts';", "const CACHE_KEY='pw_posts';\nconst PREPOST=" + js({ post, related: same, more: postNav(doc, post) }) + ';');
}
function songAbout(song, aname, artist, title) {
  const W = require('./public/wz-home.js'), type = /album/i.test(song.type || '') ? 'track' : (/ep/i.test(song.type || '') ? 'EP track' : 'song');
  const bits = [esc(title) + ' is a ' + (song.genre || artist.genre ? esc(String(song.genre || artist.genre)) + ' ' : '') + type + ' by ' + esc(aname)];
  if (song.album && !/^(single|none)$/i.test(String(song.album))) bits[0] += ', from the album ' + esc(W.dec(song.album));
  if (song.year) bits[0] += ', released in ' + esc(String(song.year));
  bits[0] += '.';
  const hasDl = /^https:\/\/res\.cloudinary\.com\//.test(String(song.downloadUrl || ''));
  bits.push(hasDl ? 'You can listen to it online and download the MP3 for free on WAVZO, the home of Nigerian music.' : 'You can find it on WAVZO, the home of Nigerian music.');
  const bio = String(artist.bio || '').replace(/\s+/g, ' ').trim();
  if (bio) bits.push('<b>About ' + esc(aname) + ':</b> ' + esc(bio.length > 320 ? bio.slice(0, 320).replace(/\s+\S*$/, '') + '\u2026' : bio));
  return '<section class="song-about" style="margin:0 0 18px;font-size:15px;line-height:1.7"><h2 style="font-size:16px;margin:0 0 6px">About this ' + type + '</h2><p style="margin:0 0 8px">' + bits.join('</p><p style="margin:0 0 8px">') + '</p></section>';
}
function renderSong(doc, song) {
  const artist = (doc.artists || []).find((a) => a.id === song.artistId) || {};
  const aname = artist.name || 'WAVZO', slug = safeId(song.slug), title = require('./public/wz-home.js').dec(song.title || 'Song');
  const url = SITE + '/songs/' + slug + '.html';
  const W5 = require('./public/wz-home.js');
  const songLd = { '@context': 'https://schema.org', '@type': 'MusicRecording', name: title, url, byArtist: { '@type': 'MusicGroup', name: aname }, image: ogImage(song.cover), datePublished: song.year || undefined, genre: song.genre || undefined,
    inAlbum: song.albumId ? { '@type': 'MusicAlbum', name: W5.dec(song.album || ''), url: SITE + '/albums/' + W5.albumSlug(song.album, song.albumId) + '.html' } : undefined };
  let page = put(read('song.html'), '<title>WAVZO</title>', head({
    title: esc(title) + ' — ' + esc(aname) + ' | WAVZO', desc: attr(song.excerpt || (title + ' by ' + aname + (song.genre ? ' - ' + song.genre : '') + '. Listen online and download the MP3 free on WAVZO.'), 200), url, type: 'music.song', ld: songLd,
    ogTitle: esc(title) + ' — ' + esc(aname), image: esc(ogImage(song.cover))
  }));
  page = put(page, "const songId='__SONG_ID__';", "const songId='" + safeId(song.id) + "';");
  if (String(song.lyrics || '').trim()) {
    page = put(page, 'id="lyricsBlock" style="display:none"', 'id="lyricsBlock"');
    page = put(page, '<div id="lyricsText" style="white-space:pre-wrap;line-height:1.8;font-size:15px"></div>', '<div id="lyricsText" style="white-space:pre-wrap;line-height:1.8;font-size:15px">' + esc(String(song.lyrics).trim().slice(0, 20000)) + '</div>');
  }
  {
    const u = String(song.downloadUrl || ''), ok = /^https:\/\/res\.cloudinary\.com\//.test(u);
    const wzT = { key: slug, title, artist: aname, cover: sqImg(song.cover, 320) || '', src: ok ? u : '', url: '/songs/' + slug + '.html' };
    page = put(page, '<img id="songCover" class="article-cover" src="" alt="">', '<img id="songCover" class="article-cover" src="" alt="">\n    <div class="wz-acts"><button type="button" class="hrt wide" data-wz-fav="' + esc(slug) + '" data-wz-t="' + esc(JSON.stringify(wzT)) + '">\u2665 Save</button>' +
      (artist.id ? '<button type="button" class="wz-follow" data-wz-follow="' + esc(safeId(artist.id)) + '" data-wz-name="' + esc(aname) + '">\uD83D\uDD14 Follow ' + esc(aname) + '</button>' : '') + '</div>');
  }
  let albumBox = '';
  if (song.albumId) {
    const W = require('./public/wz-home.js');
    const al = W.releases(doc.songs || []).find((r) => r.kind === 'album' && String(r.id) === String(song.albumId));
    if (al && al.tracks.length > 1) {
      const link = '/albums/' + W.albumSlug(al.name, al.id) + '.html', pos = al.tracks.findIndex((t) => t.id === song.id) + 1;
      const chip = 'display:inline-block;padding:6px 12px;border:1px solid rgba(225,17,17,.3);border-radius:999px;font-size:13px;font-weight:600;color:inherit;text-decoration:none;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      albumBox = '<div style="background:rgba(225,17,17,.07);border:1px solid rgba(225,17,17,.25);border-radius:14px;padding:12px 14px;margin:0 0 18px"><div style="font-size:13px">\uD83D\uDCBF From the album <a href="' + link + '" style="color:#e11;font-weight:800;text-decoration:none">' + esc(W.dec(al.name)) + '</a>' + (pos ? ' \u00B7 track ' + pos + ' of ' + al.tracks.length : '') + '</div><div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">' +
        al.tracks.filter((t) => t.id !== song.id).slice(0, 6).map((t) => '<a href="/songs/' + safeId(t.slug) + '.html" style="' + chip + '">' + esc(W.dec(t.title)) + '</a>').join('') +
        '<a href="' + link + '" style="' + chip + ';background:#e11;border-color:#e11;color:#fff">See full album \u2192</a></div></div>';
    }
  }
  let playerBox = '', moreBox = '';
  if (/^https:\/\/res\.cloudinary\.com\//.test(String(song.downloadUrl || ''))) playerBox = '<audio controls preload="none" src="' + esc(song.downloadUrl) + '" style="width:100%;margin:0 0 16px"></audio>';
  {
    const more = (doc.songs || []).filter((s) => s && s.slug && s.id !== song.id && s.artistId === song.artistId && !(song.albumId && s.albumId === song.albumId)).sort((a, b) => (+b.createdAt || 0) - (+a.createdAt || 0)).slice(0, 6);
    if (more.length) moreBox = '<div style="margin:0 0 18px"><div style="font-weight:800;font-size:15px;margin-bottom:8px">More from ' + esc(aname) + '</div><div style="display:grid;gap:8px">' + more.map((s) => '<a href="/songs/' + safeId(s.slug) + '.html" style="display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid rgba(128,128,128,.25);border-radius:12px;color:inherit;text-decoration:none"><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:14px">' + esc(W5.dec(s.title)) + '</span><span style="color:#e11;font-weight:800;font-size:12px">Download</span></a>').join('') + '</div></div>';
  }
  page = put(page, '<p class="article-body" id="songExcerpt"></p>', '<p class="article-body" id="songExcerpt"></p>' + songAbout(song, aname, artist, title) + moreBox);
  page = put(page, "<p style=\"margin-top:-10px;margin-bottom:20px\"><a id=\"artistLink\" style=\"font-weight:700;color:#e11\"></a></p>", "<p style=\"margin-top:-10px;margin-bottom:20px\"><a id=\"artistLink\" style=\"font-weight:700;color:#e11\"></a></p>" + playerBox + albumBox);
  const pre = js({ song: Object.assign({}, song, { title: title }), artist: artist.id ? artist : null, titles: (doc.posts || []).slice(0, 6).map((p) => p.title || '') });
  return put(page, "const songId='" + safeId(song.id) + "';", "const songId='" + safeId(song.id) + "';\nconst PRE=" + pre + ';');
}
// ---- Artists: server-built list page + richer artist pages (so Google sees every artist and song) ----
function sqImg(u, n) {
  u = String(u || '').trim().replace(/&amp;/g, '&');
  if (!/^https?:\/\//i.test(u)) return '';
  if (/^https?:\/\/res\.cloudinary\.com\//i.test(u) && u.indexOf('/image/upload/') > -1 && u.indexOf('/c_fill') < 0) return u.replace('/image/upload/', '/image/upload/c_fill,g_auto,w_' + n + ',h_' + n + ',q_auto,f_auto/');
  if (u.indexOf(SITE) === 0) return u;
  return 'https://wsrv.nl/?url=' + encodeURIComponent(u) + '&w=' + n + '&h=' + n + '&fit=cover&output=webp&q=78';
}
function artistCards(doc) {
  const count = {};
  (doc.songs || []).forEach((s) => { count[s.artistId] = (count[s.artistId] || 0) + 1; });
  return (doc.artists || []).filter((a) => a && a.slug).sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (count[b.id] || 0) - (count[a.id] || 0) || String(a.name).localeCompare(String(b.name))).map((a) => {
    const n = count[a.id] || 0, im = sqImg(a.photo, 320);
    return '<a class="artist-grid-card" href="/artists/' + safeId(a.slug) + '.html"><div class="artist-grid-img">' +
      (im ? '<img src="' + esc(im) + '" width="320" height="320" loading="lazy" alt="' + esc(a.name) + '">' : '<div class="artist-grid-img-placeholder">&#127908;</div>') + '</div>' +
      '<div class="artist-grid-name">' + esc(a.name) + (a.verified ? ' <span class="vf">&#10004;</span>' : '') + '</div><div class="artist-grid-genre">' + esc(a.genre || '') + (n ? ' &middot; ' + n + ' song' + (n === 1 ? '' : 's') : '') + '</div></a>';
  }).join('');
}
function renderArtistsIndex(doc) {
  const total = (doc.artists || []).length;
  const desc = 'Browse ' + total + ' music artists on WAVZO: Afrobeats, gospel, hip-hop and more. Find their songs and downloads.';
  const page = put(read('artists.html'), '<title>All Artists \u2014 WAVZO</title>', head({
    title: 'Music Artists \u2014 WAVZO', desc: attr(desc, 200), url: SITE + '/artists.html', type: 'website', ogTitle: 'Music Artists \u2014 WAVZO', image: DEFAULT_IMG,
    ld: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Music Artists \u2014 WAVZO', url: SITE + '/artists.html', description: desc }
  }));
  return put(page, '<div class="artist-grid" id="artistGrid"></div>', '<div class="artist-grid" id="artistGrid">' + artistCards(doc) + '</div>');
}
function artistsRoute() {
  return async (req, res, next) => {
    try { res.set('Cache-Control', 'public, max-age=60').type('html').send(renderArtistsIndex(await getDoc(8000))); } catch (e) { next(); }
  };
}
function artistLd(doc, artist, url) {
  return { '@context': 'https://schema.org', '@type': 'MusicGroup', name: artist.name, url, image: ogImage(artist.photo), description: String(artist.bio || '').slice(0, 300), genre: artist.genre || undefined, sameAs: Object.values(artist.social || {}).filter((u) => /^https:\/\//i.test(u)),
    track: (doc.songs || []).filter((s) => s.artistId === artist.id).slice(0, 25).map((s) => ({ '@type': 'MusicRecording', name: s.title, url: SITE + '/songs/' + safeId(s.slug) + '.html' })) };
}
function artistSsr(page, artist, songs, name) {
  const im = sqImg(artist.photo, 400);
  page = put(page, '<h1 class="article-title" id="artistName" style="margin-bottom:4px"></h1>', '<h1 class="article-title" id="artistName" style="margin-bottom:4px">' + esc(name) + '</h1>');
  page = put(page, '<span class="article-cat-tag" id="artistGenre"></span>', '<button type="button" class="wz-follow" data-wz-follow="' + esc(safeId(artist.id)) + '" data-wz-name="' + esc(name) + '">\uD83D\uDD14 Follow</button> <span class="article-cat-tag" id="artistGenre">' + esc(artist.genre || '') + '</span>');
  page = put(page, '<p class="article-body" id="artistBio"></p>', '<p class="article-body" id="artistBio">' + esc(artist.bio || '') + '</p>');
  page = put(page, '<span id="crumbArtist"></span>', '<span id="crumbArtist">' + esc(name) + '</span>');
  if (im) page = put(page, '<img id="artistPhoto" src="" alt="" style="width:96px;height:96px;border-radius:50%;object-fit:cover;flex-shrink:0;display:none">', '<img id="artistPhoto" src="' + esc(im) + '" alt="' + esc(name) + '" style="width:96px;height:96px;border-radius:50%;object-fit:cover;flex-shrink:0">');
  if (songs.length) {
    page = put(page, '<div class="media-block" id="songsBlock" style="display:none">', '<div class="media-block" id="songsBlock">');
    page = put(page, '<div id="artistSongsList" style="display:flex;flex-direction:column;gap:10px;margin-top:10px"></div>', '<div id="artistSongsList" style="display:flex;flex-direction:column;gap:10px;margin-top:10px">' +
      songs.map((s) => '<a href="/songs/' + safeId(s.slug) + '.html" style="padding:8px;border:1px solid #eee;border-radius:6px;color:inherit;text-decoration:none;font-weight:600">' + esc(s.title) + '</a>').join('') + '</div>');
  }
  return page;
}

// ---- Artist page extras: social links, country, banner, verified badge, news about the artist, related artists ----
const SOCIAL_LABELS = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['x', 'X'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['audiomack', 'Audiomack'], ['spotify', 'Spotify'], ['apple', 'Apple Music'], ['website', 'Website']];
function wideImg(u, w) {
  u = String(u || '').trim().replace(/&amp;/g, '&');
  if (!/^https?:\/\//i.test(u)) return '';
  if (/^https?:\/\/res\.cloudinary\.com\//i.test(u) && u.indexOf('/image/upload/') > -1) return u.replace('/image/upload/', '/image/upload/f_auto,q_auto,w_' + w + '/');
  return u.indexOf(SITE) === 0 ? u : 'https://wsrv.nl/?url=' + encodeURIComponent(u) + '&w=' + w + '&output=webp&q=75';
}
function artistExtras(page, artist, songs, name, doc) {
  const soc = artist.social || {};
  const links = SOCIAL_LABELS.filter((x) => /^https:\/\//i.test(soc[x[0]] || '')).map((x) => '<a href="' + esc(soc[x[0]]) + '" target="_blank" rel="noopener nofollow me">' + x[1] + '</a>').join('');
  const chips = [songs.length ? '&#127925; ' + songs.length + ' song' + (songs.length === 1 ? '' : 's') : '', artist.country ? '&#128205; ' + esc(artist.country) : '', artist.verified ? '&#10004; Verified' : ''].filter(Boolean).map((c) => '<span>' + c + '</span>').join('');
  const meta = '<div class="ar-meta">' + (chips ? '<div class="ar-chips2">' + chips + '</div>' : '') + '<div class="ar-actions">' + links +
    '<button type="button" class="ar-share" data-t="' + esc(name) + '" data-u="' + SITE + '/artists/' + safeId(artist.slug) + '.html">Share</button></div></div>';
  const me = normTitle(name);
  const news = me.length < 3 ? [] : (doc.posts || []).slice().reverse().filter((p) => p && p.slug && p.title && normTitle(p.title + ' ' + (p.excerpt || '')).indexOf(me) > -1 && (p.pinned || typeof seoState !== 'function' || seoState(doc, p).index)).slice(0, 4);
  const related = (doc.artists || []).filter((a) => a && a.slug && a.id !== artist.id && a.genre && a.genre === artist.genre).slice(0, 8);
  let extra = '';
  if (news.length) extra += '<div class="media-block"><div class="media-label">Latest news about ' + esc(name) + '</div><div class="ar-news">' + news.map((p) => '<a href="/posts/' + safeId(p.slug) + '.html">' +
    (p.coverImage ? '<img src="' + esc(sizedImg(p.coverImage, 320, 180)) + '" width="320" height="180" loading="lazy" alt="' + esc(p.title) + '">' : '') + '<span>' + esc(p.title) + '</span></a>').join('') + '</div></div>';
  if (related.length) extra += '<div class="media-block"><div class="media-label">More ' + esc(artist.genre) + ' artists</div><div class="ar-rel">' + related.map((a) => {
    const im = sqImg(a.photo, 160);
    return '<a href="/artists/' + safeId(a.slug) + '.html">' + (im ? '<img src="' + esc(im) + '" width="160" height="160" loading="lazy" alt="' + esc(a.name) + '">' : '<em>&#127908;</em>') + '<b>' + esc(a.name) + '</b></a>';
  }).join('') + '</div></div>';
  const bn = wideImg(artist.banner, 1200);
  page = put(page, '<div style="display:flex;align-items:center;gap:16px;margin-bottom:10px">', '<div class="ar-hero' + (bn ? ' has-bn' : '') + '"' + (bn ? ' style="--bn:url(&quot;' + esc(bn) + '&quot;)"' : '') + '>');
  page = put(page, '<p class="article-body" id="artistBio">', meta + '<p class="article-body" id="artistBio">');
  return put(page, '<div class="article-back">', extra + '<div class="article-back">');
}

// ---- Your own news feed for readers, aggregators and Google (/feed.xml) ----
function renderFeed(doc) {
  const items = (doc.posts || []).slice().reverse().filter((p) => p && p.slug && p.title && p.coverImage && (p.pinned || typeof seoState !== 'function' || seoState(doc, p).index)).slice(0, 40);
  const x = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">\n<channel>\n<title>WAVZO</title>\n<link>' + SITE + '/</link>\n' +
    '<description>Nigerian music, breaking news, entertainment and gist</description>\n<language>en</language>\n<atom:link href="' + SITE + '/feed.xml" rel="self" type="application/rss+xml"/>\n<atom:link href="https://pubsubhubbub.appspot.com/" rel="hub"/>\n' +
    items.map((p) => {
      const u = SITE + '/posts/' + safeId(p.slug) + '.html', d = new Date(Number(p.createdAt) || Date.now());
      return '<item>\n<title>' + x(p.title) + '</title>\n<link>' + u + '</link>\n<guid isPermaLink="true">' + u + '</guid>\n<pubDate>' + d.toUTCString() + '</pubDate>\n<category>' + x(p.category) + '</category>\n' +
        '<description>' + x(String(p.excerpt || plain(p.content)).slice(0, 300)) + '</description>\n<media:content url="' + x(ogImage(p.coverImage)) + '" medium="image"/>\n</item>';
    }).join('\n') + '\n</channel>\n</rss>\n';
}
function feedRoute() {
  return async (req, res, next) => {
    try { res.set('Cache-Control', 'public, max-age=300').type('application/rss+xml; charset=utf-8').send(renderFeed(await getDoc(60000))); } catch (e) { next(); }
  };
}

function renderArtist(doc, artist) {
  const slug = safeId(artist.slug), name = artist.name || 'Artist';
  const url = SITE + '/artists/' + slug + '.html';
  let page = put(read('artist.html'), '<title>WAVZO</title>', head({
    title: esc(name) + ' — WAVZO', desc: attr(artist.bio, 200), url, type: 'profile', ogTitle: esc(name) + ' — WAVZO',
    image: esc(ogImage(artist.photo)), ld: artistLd(doc, artist, url)
  }));
  page = put(page, "const artistId='__ARTIST_ID__';", "const artistId='" + safeId(artist.id) + "';");
  const songs = (doc.songs || []).filter((s) => s.artistId === artist.id);
  page = artistExtras(artistSsr(page, artist, songs, name), artist, songs, name, doc);
  const pre = js({ artist, songs, titles: (doc.posts || []).slice(0, 6).map((p) => p.title || '') });
  return put(page, "const artistId='" + safeId(artist.id) + "';", "const artistId='" + safeId(artist.id) + "';\nconst PREART=" + pre + ';');
}

const LISTS = { post: 'posts', song: 'songs', artist: 'artists' };
const RENDER = { post: renderPost, song: renderSong, artist: renderArtist };
async function page(kind, slug) {
  let doc = await getDoc(8000);
  let item = (doc[LISTS[kind]] || []).find((x) => x && x.slug === slug);
  if (!item && Date.now() - cache.t > 4000) {          // maybe it was just published: look again
    doc = await getDoc(0);
    item = (doc[LISTS[kind]] || []).find((x) => x && x.slug === slug);
  }
  return item ? RENDER[kind](doc, item) : null;
}
const day = (ms) => { const n = Number(ms); const d = new Date(isNaN(n) ? ms : n); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };
async function sitemap() {
  const doc = await getDoc(15000);
  const rows = [[SITE + '/', ''], [SITE + '/artists.html', ''], [SITE + '/about.html', ''], [SITE + '/contact.html', ''], [SITE + '/dmca.html', ''], [SITE + '/privacy-policy.html', ''], [SITE + '/terms.html', '']];
  for (const p of doc.posts || []) if (p.slug && seoState(doc, p).index) rows.push([SITE + '/posts/' + p.slug + '.html', day(p.createdAt)]);
  for (const c of categoryList(doc)) if ((typeof seoState !== 'function' ? c.all.length : c.good.length) >= CAT_MIN_INDEX) rows.push([SITE + '/category/' + c.slug, day(c.latest)]);
  for (const s of doc.songs || []) if (s.slug) rows.push([SITE + '/songs/' + s.slug + '.html', day(s.createdAt)]);
  rows.push([SITE + '/music', '']);
  { const W = require('./public/wz-home.js'); for (const r of W.releases(doc.songs || [])) if (r.kind === 'album') rows.push([SITE + '/albums/' + W.albumSlug(r.name, r.id) + '.html', day(r.t)]); }
  for (const a of doc.artists || []) if (a.slug) rows.push([SITE + '/artists/' + a.slug + '.html', day(a.createdAt)]);
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    rows.map(([u, d]) => '  <url><loc>' + esc(u) + '</loc>' + (d ? '<lastmod>' + d + '</lastmod>' : '') + '</url>').join('\n') + '\n</urlset>\n';
}
// Fresh-content sitemap: everything published in the last 7 days (posts, songs, albums, artists), exact times, 1 minute cache
async function latestSitemap() {
  const doc = await getDoc(15000), since = Date.now() - 7 * 864e5, rows = [[SITE + '/', Date.now()]];
  const t = (x) => Number(x.createdAt) || 0;
  for (const p of doc.posts || []) if (p && p.slug && t(p) > since && (p.pinned || seoState(doc, p).index)) rows.push([SITE + '/posts/' + safeId(p.slug) + '.html', t(p)]);
  for (const s of doc.songs || []) if (s && s.slug && t(s) > since) rows.push([SITE + '/songs/' + safeId(s.slug) + '.html', t(s)]);
  for (const a of doc.artists || []) if (a && a.slug && t(a) > since) rows.push([SITE + '/artists/' + safeId(a.slug) + '.html', t(a)]);
  try { const W = require('./public/wz-home.js'); for (const r of W.releases((doc.songs || []).filter((s) => t(s) > since))) if (r.kind === 'album') rows.push([SITE + '/albums/' + W.albumSlug(r.name, r.id) + '.html', Number(r.t) || Date.now()]); } catch (e) { /* albums optional */ }
  rows.sort((x, y) => y[1] - x[1]);
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    rows.slice(0, 1000).map(([u, m]) => '  <url><loc>' + esc(u) + '</loc><lastmod>' + new Date(m).toISOString() + '</lastmod></url>').join('\n') + '\n</urlset>\n';
}
function latestSitemapRoute() {
  return async (req, res, next) => { try { res.set('Cache-Control', 'public, max-age=60').type('application/xml; charset=utf-8').send(await latestSitemap()); } catch (e) { next(); } };
}
async function dbJson() {
  const doc = await getDoc(20000);
  return { posts: (doc.posts || []).map((p) => Object.assign({}, p, { q: homeQ(doc, p) })), songs: doc.songs || [], artists: doc.artists || [] };
}
// Small, compressed list for the home page (no article bodies): ~2 MB becomes ~100 KB
const crypto = require('crypto');
const zlib = require('zlib');
let homeFor = null, homeOut = null;
function homePayload(doc) {
  if (homeFor === doc && homeOut) return homeOut;
  const posts = (doc.posts || []).map((p) => {
    const rest = Object.assign({}, p);
    delete rest.content;
    rest.excerpt = String(p.excerpt || plain(p.content)).slice(0, 220);
    rest.q = homeQ(doc, p);
    return rest;
  });
  const body = Buffer.from(JSON.stringify({ posts, songs: doc.songs || [], artists: doc.artists || [] }));
  homeOut = { body, gz: zlib.gzipSync(body, { level: 9 }), etag: '"' + crypto.createHash('md5').update(body).digest('hex').slice(0, 16) + '"' };
  homeFor = doc;
  return homeOut;
}
// ---- Category pages: /category/music, /category/news ... (crawlable lists of posts) ----
const CAT_INFO = {
  NEWS: 'Latest Nigerian and world news headlines from WAVZO.',
  MUSIC: 'New music, Afrobeats releases, lyrics and downloads on WAVZO.',
  GOSPEL: 'Gospel songs, worship music and Christian news on WAVZO.',
  SPORTS: 'Football and sports news, scores and updates on WAVZO.',
  ENTERTAINMENT: 'Entertainment news, movies, celebrities and showbiz on WAVZO.',
  TRENDING: 'What Nigerians are talking about right now on WAVZO.',
  CULTURE: 'Nigerian and African culture, lifestyle and stories on WAVZO.'
};
const CAT_PER_PAGE = 24, CAT_MIN_INDEX = 5; // a category with fewer strong posts stays visible but is hidden from Google
const catSlug = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const catName = (c) => { const s = String(c || '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
function sizedImg(u, w, h) {
  const full = ogImage(u);
  if (full.indexOf('w_1200,h_630') > -1) return full.replace('w_1200,h_630', 'w_' + w + ',h_' + h);
  if (full.indexOf('https://wsrv.nl/') === 0) return full.replace('w=1200&h=630', 'w=' + w + '&h=' + h);
  return full;
}
function categoryList(doc) {
  const map = new Map();
  for (const p of doc.posts || []) {
    if (!p || !p.slug || !p.category) continue;
    const k = catSlug(p.category);
    if (!k) continue;
    if (!map.has(k)) map.set(k, { slug: k, name: String(p.category).toUpperCase(), all: [], good: [], latest: 0 });
    const c = map.get(k);
    c.all.push(p);
    if (typeof seoState !== 'function' || seoState(doc, p).index) c.good.push(p);
    const t = Number(p.createdAt) || 0;
    if (t > c.latest) c.latest = t;
  }
  return [...map.values()].sort((a, b) => b.all.length - a.all.length);
}
function pagerHtml(cur, pages, urlOf) {
  if (pages <= 1) return '';
  const set = new Set([1, pages]);
  for (let i = cur - 2; i <= cur + 2; i++) if (i >= 1 && i <= pages) set.add(i);
  const nums = [...set].sort((a, b) => a - b);
  let out = '', prev = 0;
  if (cur > 1) out += '<a class="pgn" href="' + urlOf(cur - 1) + '" rel="prev" aria-label="Newer page">&laquo;</a>';
  for (const n of nums) {
    if (prev && n - prev > 1) out += '<span class="pgd">&hellip;</span>';
    out += n === cur ? '<b class="pgn on" aria-current="page">' + n + '</b>' : '<a class="pgn" href="' + urlOf(n) + '">' + n + '</a>';
    prev = n;
  }
  if (cur < pages) out += '<a class="pgn" href="' + urlOf(cur + 1) + '" rel="next" aria-label="Older page">&raquo;</a>';
  return '<nav class="pager" aria-label="Pages">' + out + '</nav>';
}
const CAT_THEME_CSS = '<style>html body{background:#fff;color:#111;font-family:Montserrat,Inter,"Segoe UI",system-ui,sans-serif}' +
  '.hdr{background:#0d0d0d;border-bottom:3px solid #e5202f}.hdr-in{max-width:1000px;margin:0 auto;padding:0 14px;height:56px;display:flex;align-items:center;justify-content:space-between;gap:12px}' +
  '.hdr .logo{font-weight:900;font-size:22px;letter-spacing:2px;color:#fff;text-decoration:none;flex:0 0 auto}.hdr .logo span{color:#e5202f}' +
  '.hdr nav{display:flex;overflow-x:auto;white-space:nowrap;scrollbar-width:none}.hdr nav::-webkit-scrollbar{display:none}' +
  '.hdr nav a{color:#ddd;font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;padding:8px 10px;text-decoration:none}.hdr nav a:hover{color:#fff;box-shadow:inset 0 -3px #e5202f}' +
  '.top{display:none}h1{font-size:clamp(20px,5vw,28px);font-weight:900;letter-spacing:.5px;text-transform:uppercase}' +
  '.chip{border-radius:0;border:0;border-bottom:2px solid #e5202f;background:none;padding:4px 0;margin-right:10px;font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase}.chip.on{background:none;color:#e5202f}' +
  '.grid{display:block}.card{display:flex;gap:14px;align-items:flex-start;background:none;border:0;border-bottom:1px solid #e4e4e4;border-radius:0;padding:12px 0}' +
  '.card img{width:120px;height:120px;flex:0 0 120px;aspect-ratio:1/1;object-fit:cover}.ct{padding:0}.ct h2{font-size:15px;line-height:1.3}.ct p{display:none}' +
  '@media(min-width:900px){.grid{display:grid;grid-template-columns:1fr 1fr;column-gap:32px}.ct p{display:block}}' +
  '.pager{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin:26px 0}' +
  '.pgn{min-width:40px;height:40px;display:inline-flex;align-items:center;justify-content:center;padding:0 10px;border:1px solid #e4e4e4;color:#111;font-weight:800;font-size:14px;text-decoration:none;background:#fff}' +
  '.pgn.on{background:#0d0d0d;border-color:#0d0d0d;color:#fff}.pgd{align-self:center;color:#6b6b6b}</style>\n' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;700;800;900&display=swap">\n<link rel="stylesheet" href="/css/wz-type.css?v=1">\n<link rel=\"stylesheet\" href=\"/css/wz-pro.css?v=1\">\n';
const CAT_HEADER = '<header class="hdr"><div class="hdr-in"><a class="logo" href="/" aria-label="WAVZO home">WAV<span>ZO</span></a><nav aria-label="Main">' +
  '<a href="/category/news">News</a><a href="/category/music">Music</a><a href="/category/entertainment">Entertainment</a><a href="/category/trending">Trending</a><a href="/category/sports">Sports</a><a href="/artists.html">Artists</a><a href="/charts.html">Charts</a><a href="/livescores.html">Live scores</a></nav></div></header>\n';
function renderCategory(doc, slug, pageNo) {
  const list = categoryList(doc);
  const c = list.find((x) => x.slug === slug);
  if (!c) return null;
  const indexable = c.good.length >= CAT_MIN_INDEX;
  const shown = c.all.filter((p) => p.pinned || !seoState(doc, p).dupOf).sort((a, b) => tsOf(b) - tsOf(a));
  const pages = Math.max(1, Math.ceil(shown.length / CAT_PER_PAGE));
  if (!(pageNo >= 1 && pageNo <= pages)) return null;
  const base = SITE + '/category/' + c.slug;
  const urlOf = (n) => (n === 1 ? base : base + '/page/' + n);
  const name = catName(c.name);
  const title = pageNo === 1 ? name + ' — Latest ' + name + ' Stories | WAVZO' : name + ' — Page ' + pageNo + ' | WAVZO';
  const desc = CAT_INFO[c.name] || ('Latest ' + name.toLowerCase() + ' stories on WAVZO.');
  const cards = shown.slice((pageNo - 1) * CAT_PER_PAGE, pageNo * CAT_PER_PAGE).map((p) =>
    '<a class="card" href="/posts/' + safeId(p.slug) + '.html"><img src="' + esc(sizedImg(p.coverImage, 480, 270)) + '" width="480" height="270" loading="lazy" alt="' + esc(p.title) + '">' +
    '<div class="ct"><h2>' + esc(p.title) + '</h2><p>' + esc(String(p.excerpt || plain(p.content)).slice(0, 140)) + '</p><span>' + esc(p.date || '') + '</span></div></a>').join('\n');
  const musicBlock = (c.slug === 'music' && pageNo === 1 && (doc.songs || []).length) ? (function () {
    const WZH = require('./public/wz-home.js'), am = {};
    (doc.artists || []).forEach((a) => { am[a.id] = a; });
    return '<h2 class="mh">New music &amp; albums</h2>\n<div class="relgrid">' + WZH.releases(doc.songs).slice(0, 24).map((r) => WZH.relCard(r, am, Date.now())).join('') + '</div>\n<h2 class="mh">Music news</h2>\n';
  })() : '';
  const chips = list.map((x) => '<a class="chip' + (x.slug === c.slug ? ' on' : '') + '" href="/category/' + x.slug + '">' + esc(catName(x.name)) + '</a>').join('');
  const nav = (pageNo > 1 ? '<a class="pg" href="' + urlOf(pageNo - 1) + '">&larr; Newer</a>' : '<span></span>') +
    '<span class="pn">Page ' + pageNo + ' of ' + pages + '</span>' +
    (pageNo < pages ? '<a class="pg" href="' + urlOf(pageNo + 1) + '">Older &rarr;</a>' : '<span></span>');
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: name + ' — WAVZO', url: urlOf(pageNo), description: desc,
    isPartOf: { '@type': 'WebSite', name: 'WAVZO', url: SITE },
    breadcrumb: { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: name, item: base }] } };
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
    '<title>' + esc(title) + '</title>\n<meta name="description" content="' + esc(desc) + '">\n<link rel="canonical" href="' + urlOf(pageNo) + '">\n' +
    (indexable ? '' : '<meta name="robots" content="noindex,follow">\n') +
    (pageNo > 1 ? '<link rel="prev" href="' + urlOf(pageNo - 1) + '">\n' : '') + (pageNo < pages ? '<link rel="next" href="' + urlOf(pageNo + 1) + '">\n' : '') +
    '<link rel="icon" type="image/png" sizes="32x32" href="/images/wavzo-favicon-32.png">\n' +
    '<meta property="og:site_name" content="WAVZO">\n<meta property="og:type" content="website">\n<meta property="og:title" content="' + esc(title) + '">\n<meta property="og:description" content="' + esc(desc) + '">\n' +
    '<meta property="og:image" content="' + DEFAULT_IMG + '">\n<meta property="og:url" content="' + urlOf(pageNo) + '">\n<meta name="twitter:card" content="summary_large_image">\n' +
    '<script type="application/ld+json">' + js(ld) + '</script>\n' +
    '<style>body{font-family:"Segoe UI",system-ui,-apple-system,sans-serif;background:#f5f5f5;color:#111;margin:0;line-height:1.5}.wrap{max-width:1000px;margin:0 auto;padding:18px 14px 60px}' +
    '.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}.brand{font-weight:800;font-size:22px;letter-spacing:1px;color:#111;text-decoration:none}.brand span{color:#e11}' +
    'h1{font-size:26px;margin:14px 0 4px}.sub{font-size:14px;color:#555;margin:0 0 14px}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}' +
    '.chip{background:#fff;border:1px solid #ddd;border-radius:999px;padding:6px 14px;font-size:13px;font-weight:600;color:#111;text-decoration:none}.chip.on{background:#e11;border-color:#e11;color:#fff}' +
    '.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}.card{display:block;background:#fff;border:1px solid #e5e5e5;border-radius:12px;overflow:hidden;color:inherit;text-decoration:none}' +
    '.card img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;background:#ddd}.ct{padding:10px 12px 12px}.ct h2{font-size:15px;margin:0 0 6px;line-height:1.3}.ct p{font-size:13px;color:#555;margin:0 0 6px}.ct span{font-size:11px;color:#888}' +
    '.nav{display:flex;align-items:center;justify-content:space-between;margin:22px 0}.pg{background:#e11;color:#fff;font-weight:700;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px}.pn{font-size:13px;color:#555}' +
    '.links{margin-top:30px;font-size:12px;color:#777}.links a{color:#e11;margin-right:12px}' + (c.slug === 'music' ? REL_CSS : '') + '</style>\n' + CAT_THEME_CSS + '<script src="/wz-player.js" defer></script>\n</head>\n<body>\n' + CAT_HEADER + '<div class="wrap">\n' +
    '<div class="top"><a class="brand" href="/">WAV<span>ZO</span></a><a href="/" style="font-size:13px;font-weight:700;color:#e11;text-decoration:none">Home</a></div>\n' +
    '<h1>' + esc(name) + '</h1>\n<p class="sub">' + esc(desc) + '</p>\n<div class="chips">' + chips + '</div>\n' + musicBlock + '<div class="grid">\n' + cards + '\n</div>\n' + pagerHtml(pageNo, pages, urlOf) + '\n' +
    '<div class="links"><a href="/">Home</a><a href="/about.html">About</a><a href="/contact.html">Contact</a><a href="/dmca.html">DMCA</a><a href="/privacy-policy.html">Privacy</a><a href="/terms.html">Terms</a></div>\n</div>\n</body>\n</html>\n';
}
function categoryRoute() {
  return async (req, res, next) => {
    try {
      const slugQ = String(req.params.slug || '').toLowerCase(), nQ = req.params.n ? parseInt(req.params.n, 10) : 1;
      const html = memoDoc('cat:' + slugQ + ':' + nQ, await getDoc(8000), renderCategory, slugQ, nQ);
      if (!html) return next();
      res.set('Cache-Control', 'public, max-age=60').type('html').send(html);
    } catch (e) { next(); }
  };
}

// ---- Homepage built on the server from the live database (same renderer as the browser: public/wz-home.js) ----
const homeQ = (doc, p) => (p.pinned ? 1 : (typeof seoState === 'function' ? (seoState(doc, p).dupOf ? 0 : 1) : 1));
function renderHome(doc) {
  const WZH = require('./public/wz-home.js');
  const posts = (doc.posts || []).slice().reverse().filter((p) => p && p.slug && p.title).map((p) => ({
    slug: p.slug, title: p.title, category: p.category, excerpt: p.excerpt || plain(p.content).slice(0, 200), coverImage: p.coverImage, date: p.date, createdAt: p.createdAt, musicFile: p.musicFile, views: p.views, pinned: p.pinned || 0, q: homeQ(doc, p)
  }));
  const o = WZH.build({ posts, songs: doc.songs || [], artists: doc.artists || [] });
  let html = read('index.html');
  const rep = (k, v) => { html = html.split('<!--SSR:' + k + '-->').join(v); };
  rep('ticker', o.ticker); rep('bars', o.bars); rep('hero', o.hero); rep('trending', o.trending); rep('music', o.music);
  rep('artists', o.artists); rep('sections', o.sections); rep('chips', o.chips); rep('latest', o.latest);
  rep('preload', o.preload ? '<link rel="preload" as="image" href="' + esc(o.preload) + '" fetchpriority="high">' : '');
  return html.split('/*SSR:SIG*/').join('window.__SIG=' + JSON.stringify(o.sig) + ';');
}
function homeRoute() {
  return async (req, res, next) => {
    try {
      res.set('Cache-Control', 'public, max-age=10, stale-while-revalidate=20').type('html').send(memoDoc('home', await getDoc(8000), renderHome));
    } catch (e) { next(); }
  };
}

const SF = '<form class="sf" action="/" method="get"><input type="search" name="q" placeholder="Search songs, artists, news..." aria-label="Search"><button type="submit">Search</button></form>\n';
const memoMap = new WeakMap(); // built pages are kept until the database copy changes, so busy pages are not rebuilt on every visit
function memoDoc(key, doc, fn, ...a) {
  let m = memoMap.get(doc);
  if (!m) { m = new Map(); memoMap.set(doc, m); }
  if (m.has(key)) return m.get(key);
  const v = fn(doc, ...a);
  if (m.size < 60) m.set(key, v);
  return v;
}
const REL_CSS = ".rail2{display:flex;gap:12px;overflow-x:auto;padding:2px 2px 10px;-webkit-overflow-scrolling:touch;scroll-snap-type:x proximity}.relgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:14px;margin-bottom:22px}.rel{display:block;min-width:0;color:inherit;text-decoration:none;scroll-snap-align:start}.rail2 .rel{flex:0 0 150px}.rc{position:relative;display:block;width:100%;aspect-ratio:1/1;border-radius:14px;overflow:hidden;background:#222}.rc img{width:100%;height:100%;object-fit:cover;display:block}.rc .mph{width:100%;height:100%;flex:none;border-radius:0}.rtag,.rnew{position:absolute;font-style:normal;font-size:10px;font-weight:800;padding:3px 7px;border-radius:999px;color:#fff}.rtag{left:6px;bottom:6px;background:rgba(0,0,0,.72)}.rnew{right:6px;top:6px;background:var(--brand,#e11)}.rel b{display:block;margin-top:7px;font-size:13px;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rel small{display:block;font-size:12px;color:var(--muted,#666);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mh{font-size:18px;margin:18px 0 10px}.sf{display:flex;gap:8px;margin:0 0 14px}.sf input{flex:1;min-width:0;padding:10px 14px;border:1px solid #ddd;border-radius:999px;font-size:14px;background:#fff;color:#111}.sf button{background:#e11;color:#fff;border:0;border-radius:999px;padding:0 18px;font-weight:800;cursor:pointer}";
const ALBUM_CSS = ".tl li{display:flex;align-items:center;gap:8px;min-width:0}.tl li a{flex:1}.pl{flex:0 0 40px;width:40px;height:40px;border-radius:50%;border:0;background:#111;color:#fff;font-size:13px;cursor:pointer}.pl.on{background:#e11}.pl.off{background:transparent;cursor:default}";
const ALBUM_JS = "(function(){var a=document.getElementById('wzA'),cur=null;function set(b,t){if(b){b.textContent=t;}}document.querySelectorAll('.pl[data-src]').forEach(function(b){b.onclick=function(){if(cur===b&&!a.paused){a.pause();return;}if(cur&&cur!==b){set(cur,'\\u25B6');cur.classList.remove('on');}cur=b;if(a.getAttribute('data-b')!==b.dataset.src){a.src=b.dataset.src;a.setAttribute('data-b',b.dataset.src);}a.play();b.classList.add('on');};});a.onplay=function(){set(cur,'\\u275A\\u275A');};a.onpause=function(){set(cur,'\\u25B6');};a.onended=function(){var n=cur&&cur.closest('li').nextElementSibling;if(n){var nb=n.querySelector('.pl[data-src]');if(nb){cur.classList.remove('on');nb.click();}}};})();";
function renderAlbum(doc, id) {
  const WZH = require('./public/wz-home.js');
  const rel = WZH.releases(doc.songs || []);
  const al = rel.find((r) => r.kind === 'album' && (String(r.id) === id || WZH.albumSlug(r.name, r.id) === id));
  if (!al) return null;
  const artist = (doc.artists || []).find((a) => a.id === al.artistId) || {};
  const aname = artist.name || 'Various artists', name = WZH.dec(al.name), slug = WZH.albumSlug(al.name, al.id);
  const url = SITE + '/albums/' + slug + '.html', n = al.tracks.length, year = (al.tracks.find((t) => t.year) || {}).year;
  const am = {}; (doc.artists || []).forEach((a) => { am[a.id] = a; });
  const more = rel.filter((r) => r !== al).slice(0, 8);
  const desc = 'Download ' + name + ' by ' + aname + ' on WAVZO. ' + n + ' track' + (n === 1 ? '' : 's') + ': open any track and choose which song to download.';
  const ld = { '@context': 'https://schema.org', '@type': 'MusicAlbum', name, url, image: ogImage(al.cover), byArtist: { '@type': 'MusicGroup', name: aname }, numTracks: n, datePublished: year || undefined,
    track: al.tracks.map((t, i) => ({ '@type': 'MusicRecording', position: i + 1, name: WZH.dec(t.title), url: SITE + '/songs/' + safeId(t.slug) + '.html' })) };
  const hd = head({ title: esc(name + ' by ' + aname + ' \u2014 Download Album | WAVZO'), desc: attr(desc, 200), url, type: 'music.album', ogTitle: esc(name + ' \u2014 ' + aname), image: esc(ogImage(al.cover)), ld });
  const rows = al.tracks.map((t, i) => '<li>' + (/^https:\/\/res\.cloudinary\.com\//.test(String(t.downloadUrl || '')) ? '<button class="pl" type="button" data-wz-list="album" data-wz-play="' + esc(JSON.stringify({ src: t.downloadUrl, title: WZH.dec(t.title), artist: aname, cover: sqImg(al.cover, 200) || '', key: String(t.slug || ''), kind: 'song', url: '/songs/' + safeId(t.slug) + '.html' })) + '" aria-label="Play ' + esc(WZH.dec(t.title)) + '">\u25B6</button>' : '<span class="pl off"></span>') + '<a href="/songs/' + safeId(t.slug) + '.html"><span class="tn">' + (i + 1) + '</span><span class="tt"><b>' + esc(WZH.dec(t.title)) + '</b><small>' + esc(aname) + '</small></span><span class="dl">Download</span></a></li>').join('');
  const cov = sqImg(al.cover, 400);
  const html = '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' + hd +
    '\n<link rel="icon" type="image/png" sizes="32x32" href="/images/wavzo-favicon-32.png">\n<style>body{font-family:"Segoe UI",system-ui,-apple-system,sans-serif;background:#f5f5f5;color:#111;margin:0;line-height:1.5}.wrap{max-width:760px;margin:0 auto;padding:18px 14px 70px}' +
    '.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}.brand{font-weight:800;font-size:22px;letter-spacing:1px;color:#111;text-decoration:none}.brand span{color:#e11}' +
    '.crumb{font-size:12px;color:#777;margin-bottom:12px}.crumb a{color:#e11;text-decoration:none}.hero{display:flex;gap:16px;align-items:flex-end;margin-bottom:16px}' +
    '.hero img{width:140px;height:140px;flex:0 0 140px;border-radius:16px;object-fit:cover;background:#222}.hero h1{font-size:24px;line-height:1.2;margin:4px 0}.hero p{margin:0;color:#555;font-size:14px}.hero a{color:#e11;font-weight:700;text-decoration:none}' +
    '.badge{display:inline-block;background:#e11;color:#fff;font-size:11px;font-weight:800;padding:3px 9px;border-radius:999px}.note{font-size:13px;color:#555;margin:0 0 12px}' +
    '.tl{list-style:none;margin:0 0 26px;padding:0;display:grid;gap:8px}.tl a{display:flex;align-items:center;gap:12px;background:#fff;border:1px solid #e5e5e5;border-radius:14px;padding:10px 12px;color:inherit;text-decoration:none;min-width:0}' +
    '.tn{flex:0 0 26px;text-align:center;font-weight:900;color:#e11}.tt{flex:1;min-width:0}.tt b{display:block;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tt small{color:#777;font-size:12px}' +
    '.dl{flex:0 0 auto;background:#e11;color:#fff;font-weight:800;font-size:12px;padding:9px 14px;border-radius:999px;white-space:nowrap}' + REL_CSS + ALBUM_CSS + '</style>\n<script src="/wz-player.js" defer></script>\n</head>\n<body>\n<div class="wrap">\n' +
    '<div class="top"><a class="brand" href="/">WAV<span>ZO</span></a><a href="/music" style="font-size:13px;font-weight:700;color:#e11;text-decoration:none">All music</a></div>\n' +
    SF + '<div class="crumb"><a href="/">Home</a> / <a href="/music">Music</a> / ' + esc(name) + '</div>\n' +
    '<div class="hero">' + (cov ? '<img src="' + esc(cov) + '" width="140" height="140" alt="' + esc(name) + '">' : '') + '<div><span class="badge">ALBUM \u00B7 ' + n + ' TRACK' + (n === 1 ? '' : 'S') + '</span><h1>' + esc(name) + '</h1><p>' +
    (artist.slug ? '<a href="/artists/' + safeId(artist.slug) + '.html">' + esc(aname) + '</a>' : esc(aname)) + (year ? ' \u00B7 ' + esc(year) : '') + '</p></div></div>\n' +
    '<p class="note">Tap a track to open it, then download the one you want.</p>\n<ol class="tl">' + rows + '</ol>\n' +
    (more.length ? '<h2 class="mh">More new music</h2>\n<div class="rail2">' + more.map((r) => WZH.relCard(r, am, Date.now())).join('') + '</div>\n' : '') + '</div>\n<audio id="wzA" preload="none"></audio><script>' + ALBUM_JS + '</script>\n</body>\n</html>\n';
  return { html, slug };
}
function albumRoute() {
  return async (req, res, next) => {
    try {
      const raw = String(req.params.slug || '').replace(/\.html$/, '');
      if (!/^[\w.%-]{1,200}$/.test(raw)) return next();
      const aid = raw;
      const out = memoDoc('album:' + aid, await getDoc(8000), renderAlbum, aid);
      if (!out) return next();
      if (out.slug !== raw) return res.redirect(301, '/albums/' + out.slug + '.html');
      res.set('Cache-Control', 'public, max-age=60').type('html').send(out.html);
    } catch (e) { next(); }
  };
}
// the sponsored slot: edit sponsor.json in the project folder (see the file); with no file, a "your ad here" card is shown
let sponsorCache = { t: 0, v: null };
function sponsorHtml() {
  if (Date.now() - sponsorCache.t > 60000) { let v = null; try { v = JSON.parse(fs.readFileSync(path.join(__dirname, 'sponsor.json'), 'utf8')); } catch (e) { /* no file */ } sponsorCache = { t: Date.now(), v }; }
  const v = sponsorCache.v || {};
  if (v.enabled === false) return '';
  const own = v.enabled === true && v.title && /^https?:\/\//i.test(v.url || '');
  const title = own ? v.title : 'Your song here', text = own ? (v.text || '') : 'Reach Nigerian music fans. Get your song, album or video on the top of WAVZO.', url = own ? v.url : '/promote.html';
  const img = own && /^https?:\/\//i.test(v.image || '') ? '<img src="' + esc(v.image) + '" alt="" width="64" height="64" loading="lazy">' : '';
  return '<aside class="spons"><style>.spons{display:flex;gap:12px;align-items:center;background:#fff;border:1px solid #ddd;border-left:4px solid #e11;padding:10px 12px;margin:0 0 16px;text-decoration:none}.spons img{width:64px;height:64px;object-fit:cover;flex:none}.spons .sl{font-size:10px;font-weight:800;letter-spacing:1px;color:#999;text-transform:uppercase}.spons b{display:block;font-size:15px;color:#111}.spons span.tx{font-size:13px;color:#555}.spons a{display:flex;gap:12px;align-items:center;color:inherit;text-decoration:none;width:100%}</style>' +
    '<a href="' + esc(url) + '" rel="sponsored noopener"' + (own ? ' target="_blank"' : '') + '>' + img + '<div><div class="sl">' + esc(own ? (v.label || 'Sponsored') : 'Advertise') + '</div><b>' + esc(title) + '</b><span class="tx">' + esc(text) + '</span></div></a></aside>\n';
}
function renderMusic(doc, mode, pageNo, genre) {
  const WZH = require('./public/wz-home.js'), am = {};
  (doc.artists || []).forEach((a) => { am[a.id] = a; });
  let rel = WZH.releases(doc.songs || []);
  if (mode === 'albums') rel = rel.filter((r) => r.kind === 'album');
  else if (mode === 'singles') rel = rel.filter((r) => r.kind === 'single');
  const gk = String(genre || '').toLowerCase();
  const gOf = (r) => String((am[r.kind === 'album' ? r.artistId : r.song.artistId] || {}).genre || '').trim();
  const genres = [...new Set(rel.map(gOf).filter(Boolean))].sort();
  if (gk) { rel = rel.filter((r) => gOf(r).toLowerCase() === gk); if (!rel.length) return null; }
  const gq = gk ? '?genre=' + encodeURIComponent(gk) : '';
  const PER = 24, pages = Math.max(1, Math.ceil(rel.length / PER));
  if (!(pageNo >= 1 && pageNo <= pages)) return null;
  const base = SITE + '/music' + (mode ? '/' + mode : ''), urlOf = (n) => (n === 1 ? base : base + '/page/' + n);
  const label = mode === 'albums' ? 'Albums' : mode === 'singles' ? 'Singles' : 'New Music';
  const h1 = mode === 'albums' ? 'Latest albums' : mode === 'singles' ? 'Latest singles' : 'New music & albums';
  const title = label + ' \u2014 Download Nigerian Music' + (pageNo > 1 ? ' (Page ' + pageNo + ')' : '') + ' | WAVZO';
  const desc = 'Download the latest Afrobeats songs and full albums on WAVZO. Open an album to see every track and pick the song you want.';
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: label + ' \u2014 WAVZO', url: urlOf(pageNo), description: desc, isPartOf: { '@type': 'WebSite', name: 'WAVZO', url: SITE } };
  const hd = head({ title: esc(title), desc: attr(desc, 200), url: urlOf(pageNo), type: 'website', ogTitle: esc(title), image: DEFAULT_IMG, ld });
  const chip = (m, t) => '<a class="chip' + (m === mode ? ' on' : '') + '" href="/music' + (m ? '/' + m : '') + '">' + t + '</a>';
  const cards = rel.slice((pageNo - 1) * PER, pageNo * PER).map((r) => WZH.relCard(r, am, Date.now())).join('');
  const nav = (pageNo > 1 ? '<a class="pg" href="' + urlOf(pageNo - 1).replace(SITE, '') + gq + '">&larr; Newer</a>' : '<span></span>') + '<span class="pn">Page ' + pageNo + ' of ' + pages + '</span>' +
    (pageNo < pages ? '<a class="pg" href="' + urlOf(pageNo + 1).replace(SITE, '') + gq + '">Older &rarr;</a>' : '<span></span>');
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' + hd + (gk ? '\n<meta name="robots" content="noindex,follow">' : '') +
    '\n<link rel="icon" type="image/png" sizes="32x32" href="/images/wavzo-favicon-32.png">\n<style>body{font-family:"Segoe UI",system-ui,-apple-system,sans-serif;background:#f5f5f5;color:#111;margin:0;line-height:1.5}.wrap{max-width:1000px;margin:0 auto;padding:18px 14px 70px}' +
    '.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}.brand{font-weight:800;font-size:22px;letter-spacing:1px;color:#111;text-decoration:none}.brand span{color:#e11}' +
    'h1{font-size:26px;margin:14px 0 4px}.sub{font-size:14px;color:#555;margin:0 0 14px}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}' +
    '.chip{background:#fff;border:1px solid #ddd;border-radius:999px;padding:6px 14px;font-size:13px;font-weight:600;color:#111;text-decoration:none}.chip.on{background:#e11;border-color:#e11;color:#fff}' +
    '.nav{display:flex;align-items:center;justify-content:space-between;margin:22px 0}.pg{background:#e11;color:#fff;font-weight:700;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px}.pn{font-size:13px;color:#555}' +
    REL_CSS + '</style>\n<script src="/wz-player.js" defer></script>\n</head>\n<body>\n<div class="wrap">\n<div class="top"><a class="brand" href="/">WAV<span>ZO</span></a><a href="/" style="font-size:13px;font-weight:700;color:#e11;text-decoration:none">Home</a></div>\n' +
    SF + '<h1>' + esc(h1) + '</h1>\n<p class="sub">' + esc(desc) + '</p>\n<div class="chips">' + chip('', 'All') + chip('albums', 'Albums') + chip('singles', 'Singles') + '</div>\n' +
    (genres.length > 1 ? '<div class="chips">' + [['', 'All genres']].concat(genres.map((g) => [g.toLowerCase(), g])).map((x) => '<a class="chip' + (x[0] === gk ? ' on' : '') + '" href="/music' + (mode ? '/' + mode : '') + (x[0] ? '?genre=' + encodeURIComponent(x[0]) : '') + '">' + esc(x[1]) + '</a>').join('') + '</div>\n' : '') + sponsorHtml() +
    (cards ? '<div class="relgrid">' + cards + '</div>' : '<p class="sub">Nothing here yet.</p>') + '\n<div class="nav">' + nav + '</div>\n</div>\n<script src="/wz-fav.js" defer></script>\n</body>\n</html>\n';
}
function musicRoute() {
  return async (req, res, next) => {
    try {
      const mode = String(req.params.mode || '');
      if (mode && mode !== 'albums' && mode !== 'singles') return next();
      const nQ = req.params.n ? parseInt(req.params.n, 10) : 1;
      const gq = String(req.query.genre || '').toLowerCase().replace(/[^a-z0-9&\- ]/g, '').slice(0, 30);
      const html = memoDoc('music:' + mode + ':' + nQ + ':' + gq, await getDoc(8000), renderMusic, mode, nQ, gq);
      if (!html) return next();
      res.set('Cache-Control', 'public, max-age=60').type('html').send(html);
    } catch (e) { next(); }
  };
}
function handler(kind) {
  return async (req, res, next) => {
    try {
      const slug = String(req.params.slug || '').replace(/\.html$/, '');
      if (!/^[\w.%-]{1,160}$/.test(slug)) return next();
      if (kind === 'post' && hiddenSlugs.has(decodeURIComponent(slug))) return res.status(410).set('X-Robots-Tag', 'noindex').type('html').send('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Story removed | WAVZO</title></head><body style="font-family:system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 18px;text-align:center"><h1>This story is no longer available</h1><p><a href="/" style="color:#e5202f;font-weight:700">Go to the WAVZO home page</a></p></body></html>');
      const html = await page(kind, decodeURIComponent(slug));
      if (!html) return next();
      res.set('Cache-Control', 'public, max-age=60').type('html').send(html);
    } catch (e) { next(); }
  };
}
// Notifies search engines (IndexNow) about new posts/songs/artists, no admin action needed
const INDEXNOW_KEY = process.env.INDEXNOW_KEY || 'wavzo2026indexnow';
let known = null;
async function submitIndexNow(urls) {
  if (!urls.length) return;
  try {
    const r = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: 'www.wavzo.com.ng', key: INDEXNOW_KEY, keyLocation: SITE + '/' + INDEXNOW_KEY + '.txt', urlList: urls.slice(0, 100) })
    });
    console.log('IndexNow: sent ' + Math.min(urls.length, 100) + ' url(s), status ' + r.status);
  } catch (e) { console.log('IndexNow failed: ' + e.message); }
  // WebSub: tells Google's feed hub that /feed.xml has something new
  try {
    const h = await fetch('https://pubsubhubbub.appspot.com/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'hub.mode=publish&hub.url=' + encodeURIComponent(SITE + '/feed.xml') });
    console.log('WebSub ping status ' + h.status);
  } catch (e) { console.log('WebSub ping failed: ' + e.message); }
}
// new stories also go out as picture notifications (one notification, at most 6 an hour)
function pushNew(doc, rows) {
  try {
    const slugs = new Set(rows.filter((r) => r.url.indexOf('/posts/') > -1).map((r) => r.url.split('/posts/')[1].replace(/\.html$/, '')));
    const posts = (doc.posts || []).filter((p) => slugs.has(p.slug));
    if (posts.length) require('./push-service').notifyNew(posts, doc).catch(() => {});
    const sslugs = new Set(rows.filter((r) => r.url.indexOf('/songs/') > -1).map((r) => r.url.split('/songs/')[1].replace(/\.html$/, '')));
    const songs = (doc.songs || []).filter((x) => sslugs.has(x.slug));
    if (songs.length) require('./push-service').notifyNewSongs(songs, doc).catch(() => {});
  } catch (e) { /* notifications are optional */ }
}
async function checkNew() {
  try {
    const doc = await getDoc(0);
    const rows = [];
    for (const k of ['posts', 'songs', 'artists']) for (const x of doc[k] || []) if (x && x.slug && (k !== 'posts' || seoState(doc, x).index)) rows.push({ url: SITE + '/' + k + '/' + x.slug + '.html', t: Number(x.createdAt) || 0 });
    if (known === null) {
      known = new Set(rows.map((r) => r.url));
      await submitIndexNow(rows.filter((r) => r.t > Date.now() - 6 * 3600 * 1000).map((r) => r.url)); // published while the server slept
      pushNew(doc, rows.filter((r) => r.t > Date.now() - 10 * 60 * 1000));
      return;
    }
    const fresh = rows.filter((r) => !known.has(r.url));
    fresh.forEach((r) => known.add(r.url));
    if (fresh.length) { await submitIndexNow(fresh.map((r) => r.url).concat(SITE + '/')); pushNew(doc, fresh); }
  } catch (e) { console.log('IndexNow check failed: ' + e.message); }
}
// called by the admin right after publishing: reload the data now, then tell search engines + push
// small ready-made summary for the admin dashboard (built from the server's own copy of the data, so it opens instantly)
function dashLite(doc) {
  const posts = doc.posts || [], S = { ok: true, dbOk: true, total: posts.length, views: 0, downloads: 0, audio: 0, video: 0, cats: {}, postDays: [] };
  const ms = (p) => { const t = Number(p.createdAt); if (t > 1e12) return t; const d = Date.parse(p.date || ''); return isNaN(d) ? 0 : d; };
  posts.forEach((p) => { const v = +p.views || 0; S.views += v; S.downloads += (+p.downloads || 0); if (p.musicFile) S.audio++; if (p.videoFile) S.video++; const c = p.category || 'OTHER', o = S.cats[c] || (S.cats[c] = { views: 0, count: 0 }); o.views += v; o.count++; const m = ms(p); if (m) S.postDays.push(new Date(m).toISOString().slice(0, 10)); });
  S.songs = (doc.songs || []).length; S.artists = (doc.artists || []).length;
  S.pinned = posts.filter((p) => p.pinned).sort((a, b) => (+b.pinned || 0) - (+a.pinned || 0)).slice(0, 12).map((p) => ({ slug: p.slug, title: p.title, pinned: p.pinned }));
  const card = (p) => ({ title: p.title, cat: p.category, img: p.coverImage, views: +p.views || 0, ms: ms(p) });
  S.top = posts.slice().sort((a, b) => (+b.views || 0) - (+a.views || 0)).slice(0, 6).map(card);
  S.recent = posts.slice().sort((a, b) => ms(b) - ms(a)).slice(0, 6).map(card);
  S.countries = Object.keys(doc.countryViews || {}).map((k) => ({ code: k, v: +doc.countryViews[k] || 0 })).sort((a, b) => b.v - a.v).slice(0, 12);
  return S;
}
let lastKick = 0;
async function kick() {
  if (Date.now() - lastKick < 3000) return { skipped: true };
  lastKick = Date.now();
  await refreshDoc();
  await checkNew();
  return { ok: true };
}
let watching = false;
function startIndexNowWatcher() {
  if (watching) return;
  watching = true; refreshDoc().catch(() => {}); setTimeout(checkNew, 15000); setInterval(checkNew, 60000); }

module.exports = { docStatus, probeDoc, newsSitemapRoute, latestSitemapRoute, latestSitemap, feedRoute, homeRoute, artistsRoute, categoryRoute, albumRoute, musicRoute, homePayload, dbDoc: () => getDoc(5000), kick, dashLite: async () => dashLite(await getDoc(10000)), startIndexNowWatcher, page, sitemap, dbJson, handler, _cache: () => cache, _reset: () => { cache = { t: 0, doc: null }; } };
