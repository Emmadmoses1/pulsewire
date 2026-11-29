/* WAVZO birthday cards: shows artists whose birthday is today (and the next few days) on the homepage, with a share-picture button. */
(function () {
  'use strict';
  if (window.WZBday) return;
  window.WZBday = 1;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var st = document.createElement('style');
  st.textContent = '#wzBday{margin:0 0 12px;background:linear-gradient(135deg,#1a1a1a,#3a0409);color:#fff;border-radius:6px;padding:12px;font-family:system-ui,sans-serif}' +
    '#wzBday h2{margin:0 0 8px;font-size:12px;letter-spacing:.9px;text-transform:uppercase;color:#ffd24a}' +
    '#wzBday .b{display:flex;align-items:center;gap:12px;margin:0 0 8px}#wzBday .b:last-of-type{margin:0}' +
    '#wzBday img,#wzBday .ph{width:54px;height:54px;border-radius:50%;object-fit:cover;flex:none;background:#444;display:flex;align-items:center;justify-content:center;font-size:24px}' +
    '#wzBday .t{flex:1;min-width:0}#wzBday .t a{color:#fff;font-weight:800;font-size:15px;text-decoration:none}#wzBday .t small{display:block;color:#ccc;font-size:12px}' +
    '#wzBday button{border:0;background:#25d366;color:#fff;border-radius:999px;padding:8px 14px;font-weight:800;font-size:12px;cursor:pointer;flex:none}' +
    '#wzBday .soon{margin-top:8px;font-size:12px;color:#ccc}#wzBday .soon a{color:#ffd24a;text-decoration:none;font-weight:700}';
  document.head.appendChild(st);
  function loadImg(src) {
    return new Promise(function (ok) {
      if (!src) return ok(null);
      var i = new Image(); i.crossOrigin = 'anonymous'; i.onload = function () { ok(i); }; i.onerror = function () { ok(null); };
      i.src = src.charAt(0) === '/' ? location.origin + src : src;
    });
  }
  async function make(a) {
    var W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H; var c = cv.getContext('2d');
    var g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#3a0409'); g.addColorStop(1, '#0a0a0a'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = '#ffd24a'; c.fillRect(0, 0, W, 14);
    c.textAlign = 'center'; c.font = '800 46px system-ui,Segoe UI,Arial,sans-serif'; c.fillStyle = '#ffd24a'; c.fillText('\uD83C\uDF82  HAPPY BIRTHDAY  \uD83C\uDF89', W / 2, 130);
    var img = await loadImg(a.photo), R = 330, cx = W / 2, cy = 560;
    c.save(); c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.closePath(); c.clip();
    if (img) { var s = Math.max(2 * R / img.width, 2 * R / img.height), dw = img.width * s, dh = img.height * s; c.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh); }
    else { c.fillStyle = '#e5202f'; c.fillRect(cx - R, cy - R, 2 * R, 2 * R); c.font = '300px sans-serif'; c.fillStyle = '#fff'; c.fillText('\u266B', cx, cy + 100); }
    c.restore(); c.lineWidth = 12; c.strokeStyle = '#ffd24a'; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#fff'; c.font = '800 78px system-ui,Segoe UI,Arial,sans-serif';
    var nm = String(a.name || ''); while (c.measureText(nm).width > W - 120 && nm.length > 4) nm = nm.slice(0, -2);
    c.fillText(nm === a.name ? nm : nm + '\u2026', cx, 1030);
    c.fillStyle = '#ddd'; c.font = '600 40px system-ui,Segoe UI,Arial,sans-serif'; c.fillText('Wishing you more hits and blessings', cx, 1100);
    c.font = '800 44px system-ui,Segoe UI,Arial,sans-serif'; var w1 = c.measureText('WAV').width, w2 = c.measureText('ZO').width, x0 = cx - (w1 + w2) / 2;
    c.textAlign = 'left'; c.fillStyle = '#fff'; c.fillText('WAV', x0, 1230); c.fillStyle = '#e5202f'; c.fillText('ZO', x0 + w1, 1230);
    c.textAlign = 'center'; c.fillStyle = '#888'; c.font = '600 30px system-ui,Segoe UI,Arial,sans-serif'; c.fillText('wavzo.com.ng', cx, 1290);
    return new Promise(function (ok) { cv.toBlob(function (b) { ok(b); }, 'image/jpeg', 0.9); });
  }
  async function share(a) {
    var url = location.origin + a.url, text = '\uD83C\uDF82 Happy birthday ' + a.name + '!\n' + url;
    var blob = await make(a), file = blob ? new File([blob], 'birthday-' + String(a.slug || 'artist').slice(0, 40) + '.jpg', { type: 'image/jpeg' }) : null;
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text: text }); return; }
      if (navigator.share) { await navigator.share({ title: a.name, text: text, url: url }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    if (blob) { var l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = file.name; document.body.appendChild(l); l.click(); l.remove(); }
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
  }
  window.WZBday = { make: make, share: share };
  function draw(d) {
    if (!d || !d.ok || !d.today.length) return;
    var anchor = document.getElementById('wzTick') || document.querySelector('.wz-intro') || document.getElementById('musicWrap'); if (!anchor) return;
    var box = document.createElement('section'); box.id = 'wzBday';
    box.innerHTML = '<h2>\uD83C\uDF82 Birthday today</h2>' + d.today.map(function (a, i) {
      return '<div class="b"><a href="' + esc(a.url) + '">' + (a.photo ? '<img src="' + esc(a.photo) + '" alt="" width="54" height="54" loading="lazy">' : '<span class="ph">\uD83C\uDFA4</span>') + '</a><div class="t"><a href="' + esc(a.url) + '">' + esc(a.name) + '</a><small>' + esc(a.genre || 'Artist') + ' \u00B7 Happy birthday!</small></div><button type="button" data-i="' + i + '">\uD83D\uDCE4 Share</button></div>';
    }).join('') + (d.soon.length ? '<div class="soon">Coming up: ' + d.soon.map(function (a) { return '<a href="' + esc(a.url) + '">' + esc(a.name) + '</a> (' + (a.in === 1 ? 'tomorrow' : 'in ' + a.in + ' days') + ')'; }).join(', ') + '</div>' : '');
    anchor.parentNode.insertBefore(box, anchor);
    box.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button[data-i]'); if (b) share(d.today[+b.getAttribute('data-i')]); });
  }
  function boot() {
    fetch('/api/birthdays', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
      var n = 0; (function t() { if (document.querySelector('.wz-intro') || document.getElementById('musicWrap') || ++n > 25) draw(d); else setTimeout(t, 300); })();
    }).catch(function () {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
