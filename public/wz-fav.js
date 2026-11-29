/* WAVZO favorites: a heart on songs (home, music, albums, song pages), saved on this phone with no login, and a "Your favorites" shelf on the homepage. */
(function () {
  'use strict';
  if (window.WZFav) return;
  var K = 'wz_fav_v1';
  function read() { try { var a = JSON.parse(localStorage.getItem(K) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function write(a) { try { localStorage.setItem(K, JSON.stringify(a.slice(0, 200))); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function has(key) { return read().some(function (t) { return t.key === key; }); }
  var st = document.createElement('style');
  st.textContent = '.hrt{font-family:inherit}.hrt.on{color:#e5202f}.rc{position:relative}.rc .hrt{position:absolute;right:6px;top:6px;width:32px;height:32px;border-radius:50%;border:0;background:rgba(0,0,0,.62);color:#fff;font-size:16px;line-height:1;cursor:pointer;display:grid;place-items:center;padding:0}.rc .hrt.on{color:#ff4d5a}' +
    '.tl li>.hrt{flex:0 0 auto;width:36px;height:36px;border-radius:50%;border:1px solid #ddd;background:#fff;color:#999;font-size:18px;cursor:pointer;padding:0}.tl li>.hrt.on{color:#e5202f;border-color:#e5202f}' +
    '.wz-acts{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.wz-acts .hrt.wide,.wz-follow{border:1px solid #ddd;background:#fff;color:#111;border-radius:999px;padding:9px 16px;font-size:13px;font-weight:800;cursor:pointer}' +
    '.wz-acts .hrt.wide.on{color:#e5202f;border-color:#e5202f}.wz-follow.on{background:#0d0d0d;color:#fff;border-color:#0d0d0d}';
  document.head.appendChild(st);
  function toggle(t) {
    var a = read(), i = a.findIndex(function (x) { return x.key === t.key; });
    if (i > -1) a.splice(i, 1); else a.unshift(t);
    write(a); refresh(); shelf();
    return i < 0;
  }
  function refresh() {
    var a = read(), keys = {}; a.forEach(function (t) { keys[t.key] = 1; });
    Array.prototype.forEach.call(document.querySelectorAll('[data-wz-fav]'), function (b) {
      var on = !!keys[b.getAttribute('data-wz-fav')];
      if (b.classList.contains('on') !== on) b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (b.classList.contains('wide')) { var l = on ? '\u2665 Saved' : '\u2665 Save'; if (b.textContent !== l) b.textContent = l; }
    });
  }
  // album pages: add a heart to every track row
  function album() {
    var cover = document.querySelector('.hero img'), art = document.querySelector('.hero p a, .hero p'), an = art ? art.textContent.split('\u00B7')[0].trim() : '';
    Array.prototype.forEach.call(document.querySelectorAll('.tl li'), function (li) {
      if (li.querySelector('[data-wz-fav]')) return;
      var a = li.querySelector('a[href^="/songs/"]'); if (!a) return;
      var slug = a.getAttribute('href').replace(/^\/songs\//, '').replace(/\.html$/, ''), b = li.querySelector('.tt b'), p = li.querySelector('.pl[data-src]');
      var t = { key: slug, title: b ? b.textContent : slug, artist: an, cover: cover ? cover.getAttribute('src') : '', src: p ? p.getAttribute('data-src') : '', url: a.getAttribute('href') };
      var h = document.createElement('button'); h.type = 'button'; h.className = 'hrt'; h.setAttribute('data-wz-fav', slug); h.setAttribute('data-wz-t', JSON.stringify(t)); h.setAttribute('aria-label', 'Favorite'); h.textContent = '\u2665';
      li.appendChild(h);
    });
  }
  function shelf() {
    var anchor = document.getElementById('musicWrap'); if (!anchor) return;
    var box = document.getElementById('wzFavs'), a = read();
    if (!a.length) { if (box) box.remove(); return; }
    if (!box) { box = document.createElement('div'); box.id = 'wzFavs'; anchor.parentNode.insertBefore(box, anchor); }
    box.innerHTML = '<section class="blk"><div class="blk-hd"><h2><i>\u2665</i> Your favorites</h2><span style="font-size:11px;color:var(--muted,#888)">' + a.length + ' saved on this phone</span></div><div class="rail2">' +
      a.map(function (t) {
        var play = t.src ? '<button type="button" class="mp big" data-wz-play=\'' + esc(JSON.stringify({ src: t.src, title: t.title, artist: t.artist, cover: t.cover, key: t.key, kind: 'song', url: t.url })).replace(/'/g, '&#39;') + '\' data-wz-list="favs" aria-label="Play">\u25B6</button>' : '';
        return '<div class="rel fav"><a href="' + esc(t.url || '#') + '" class="rc">' + (t.cover ? '<img src="' + esc(t.cover) + '" width="320" height="320" loading="lazy" alt="">' : '<span class="mph">\uD83C\uDFB5</span>') + '</a>' + play +
          '<button type="button" class="hrt on" data-wz-fav="' + esc(t.key) + '" data-wz-t="' + esc(JSON.stringify(t)) + '" aria-label="Remove from favorites">\u2665</button><b>' + esc(t.title) + '</b><small>' + esc(t.artist || '') + '</small></div>';
      }).join('') + '</div></section>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-wz-fav]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    var t = null; try { t = JSON.parse(b.getAttribute('data-wz-t')); } catch (x) {}
    if (!t || !t.key) return;
    toggle(t);
  }, true);
  var timer = 0;
  function later() { clearTimeout(timer); timer = setTimeout(function () { album(); refresh(); if (!document.getElementById('wzFavs') && read().length) shelf(); }, 120); }
  function boot() { album(); refresh(); shelf(); try { new MutationObserver(later).observe(document.body, { childList: true, subtree: true }); } catch (e) {} }
  window.WZFav = { toggle: toggle, has: has, list: read };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
