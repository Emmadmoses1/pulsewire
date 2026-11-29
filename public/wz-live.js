/* WAVZO live bits for the homepage: "Trending now" ticker, "people on WAVZO now" counter, and the weekly "Vote your favorite song" poll. */
(function () {
  'use strict';
  if (window.WZLive) return;
  window.WZLive = 1;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var id; try { id = localStorage.getItem('wz_vid'); if (!id) { id = 'v' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36); localStorage.setItem('wz_vid', id); } } catch (e) { id = 'v' + Math.random().toString(36).slice(2, 14); }
  var st = document.createElement('style');
  st.textContent = '#wzTick{background:#0d0d0d;color:#fff;display:flex;align-items:center;gap:10px;margin:0 0 10px;overflow:hidden;font:700 12px system-ui,sans-serif;min-height:36px}' +
    '#wzTick .lb{background:#e5202f;color:#fff;padding:10px 12px;letter-spacing:.8px;font-size:11px;flex:none}#wzTick .mq{flex:1;overflow:hidden;white-space:nowrap;mask-image:linear-gradient(90deg,transparent,#000 4%,#000 96%,transparent)}' +
    '#wzTick .mq div{display:inline-block;padding-left:100%;animation:wztk 38s linear infinite}#wzTick .mq:hover div{animation-play-state:paused}#wzTick a{color:#fff;text-decoration:none;margin-right:34px}#wzTick a:before{content:"\\25B6\\00a0";color:#e5202f;font-size:9px}' +
    '#wzTick .on{flex:none;padding:0 12px 0 4px;font-weight:600;color:#bbb;font-size:11px}#wzTick .on i{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2ecc71;margin-right:6px;animation:wzbl 1.4s infinite}' +
    '@keyframes wztk{to{transform:translateX(-100%)}}@keyframes wzbl{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){#wzTick .mq div{animation:none;padding-left:0}}' +
    '#wzPoll{margin:14px 0}#wzPoll .pl-hd{display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #0d0d0d;margin-bottom:8px;padding-bottom:6px}#wzPoll h2{font:800 13px system-ui,sans-serif;letter-spacing:.8px;text-transform:uppercase;margin:0}#wzPoll small{color:#888;font-size:11px}' +
    '#wzPoll .op{position:relative;display:flex;align-items:center;gap:10px;width:100%;text-align:left;border:1px solid #ddd;background:#fff;padding:8px;margin:0 0 6px;cursor:pointer;overflow:hidden;font:inherit;color:inherit}' +
    '#wzPoll .op img{width:44px;height:44px;object-fit:cover;flex:none;background:#eee}#wzPoll .op .t{flex:1;min-width:0;position:relative;z-index:1}#wzPoll .op b{display:block;font-size:13px;line-height:1.3}#wzPoll .op span.a{font-size:11px;color:#777}' +
    '#wzPoll .op .bar{position:absolute;left:0;top:0;bottom:0;background:rgba(229,32,47,.14);width:0;transition:width .5s}#wzPoll .op .pc{position:relative;z-index:1;font-weight:800;font-size:13px}#wzPoll .op.me{border-color:#e5202f}#wzPoll .vt{font-size:11px;font-weight:800;color:#e5202f;position:relative;z-index:1}';
  document.head.appendChild(st);

  var tick = null;
  function drawTick(d) {
    var anchor = document.querySelector('.wz-intro') || document.getElementById('musicWrap'); if (!anchor) return;
    if (!tick) { tick = document.createElement('div'); tick.id = 'wzTick'; anchor.parentNode.insertBefore(tick, anchor); }
    var items = (d.hot || []).map(function (h) { return '<a href="' + esc(h.u) + '">' + esc(h.t) + '</a>'; }).join('');
    var key = items + '|' + d.n;
    if (tick.getAttribute('data-k') === key) return; tick.setAttribute('data-k', key);
    tick.innerHTML = (items ? '<span class="lb">TRENDING</span><div class="mq"><div>' + items + '</div></div>' : '<span class="lb">LIVE</span><div class="mq"></div>') + '<span class="on"><i></i>' + d.n + ' on WAVZO now</span>';
  }
  function ping() {
    if (document.hidden) return;
    fetch('/api/live?id=' + encodeURIComponent(id), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) { if (d && d.ok) drawTick(d); }).catch(function () {});
  }

  var box = null, mine = '';
  function drawPoll(p) {
    var anchor = document.getElementById('musicWrap'); if (!anchor || !p || !p.ok || !p.options.length) return;
    if (!box) { box = document.createElement('section'); box.id = 'wzPoll'; anchor.parentNode.insertBefore(box, anchor.nextSibling); }
    var voted = !!(p.voted || mine), tot = Math.max(1, p.total);
    box.innerHTML = '<div class="pl-hd"><h2>🗳 Vote: song of the week</h2><small>' + (p.total ? p.total + ' vote' + (p.total === 1 ? '' : 's') : 'Be the first to vote') + '</small></div>' +
      p.options.map(function (o) {
        var pc = Math.round(o.votes * 100 / tot);
        return '<button type="button" class="op' + (mine === o.key ? ' me' : '') + '" data-k="' + esc(o.key) + '">' + (voted ? '<i class="bar" style="width:' + pc + '%"></i>' : '') + (o.cover ? '<img src="' + esc(o.cover) + '" alt="" loading="lazy" width="44" height="44">' : '') +
          '<span class="t"><b>' + esc(o.title) + '</b><span class="a">' + esc(o.artist || '') + '</span></span>' + (voted ? '<span class="pc">' + pc + '%</span>' : '<span class="vt">VOTE</span>') + '</button>';
      }).join('') + (voted ? '<small>Thanks for voting! A new poll starts every Monday.</small>' : '');
  }
  function loadPoll() {
    fetch('/api/poll?id=' + encodeURIComponent(id), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (p) {
      try { mine = localStorage.getItem('wz_poll_' + p.week) || ''; } catch (e) {}
      var tries = 0; (function t() { if (document.getElementById('musicWrap') || ++tries > 25) drawPoll(p); else setTimeout(t, 300); })();
    }).catch(function () {});
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#wzPoll .op'); if (!b) return;
    var key = b.getAttribute('data-k');
    fetch('/api/poll/vote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key, id: id }) }).then(function (r) { return r.json(); }).then(function (p) {
      if (!p || !p.ok) return;
      mine = p.already ? mine : key; try { if (!p.already) localStorage.setItem('wz_poll_' + p.week, key); } catch (e) {}
      drawPoll(p);
    }).catch(function () {});
  });
  function boot() { ping(); setInterval(ping, 45000); loadPoll(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
