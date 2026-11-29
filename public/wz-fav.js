/* WAVZO favorites: a heart on songs, saved on this phone (no login), and a "Your favorites" shelf on the homepage with play buttons. */
(function () {
  'use strict';
  if (window.WZFav) return;
  var K = 'wz_fav_v1';
  function read() { try { var a = JSON.parse(localStorage.getItem(K) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function write(a) { try { localStorage.setItem(K, JSON.stringify(a.slice(0, 200))); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function has(key) { return read().some(function (t) { return t.key === key; }); }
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
  function later() { clearTimeout(timer); timer = setTimeout(function () { refresh(); if (!document.getElementById('wzFavs') && read().length) shelf(); }, 120); }
  function boot() { refresh(); shelf(); try { new MutationObserver(later).observe(document.body, { childList: true, subtree: true }); } catch (e) {} }
  window.WZFav = { toggle: toggle, has: has, list: read };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
