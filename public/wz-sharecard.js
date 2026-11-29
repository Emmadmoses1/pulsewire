/* WAVZO share card: one tap makes a picture (cover art + "Download on WAVZO") and opens the phone's share sheet (WhatsApp, Status, Instagram...). */
(function () {
  'use strict';
  if (window.WZCard) return;
  function trackOf(b) { try { return JSON.parse(b.getAttribute('data-wz-t')); } catch (e) { return null; } }
  function toast(m) { var t = document.createElement('div'); t.textContent = m; t.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#111;color:#fff;padding:12px 18px;border-radius:999px;font:600 13px system-ui,sans-serif;z-index:950;max-width:86%;text-align:center'; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3200); }
  function loadImg(src) {
    return new Promise(function (ok) {
      if (!src) return ok(null);
      var i = new Image(); i.crossOrigin = 'anonymous'; i.onload = function () { ok(i); }; i.onerror = function () { ok(null); };
      i.src = src.charAt(0) === '/' ? location.origin + src : src;
    });
  }
  function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  function wrap(c, text, x, y, maxW, lh, maxLines) {
    var words = String(text).split(/\s+/), line = '', lines = [];
    words.forEach(function (w) { var t = line ? line + ' ' + w : w; if (c.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; });
    if (line) lines.push(line);
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '') + '…'; }
    lines.forEach(function (l, i) { c.fillText(l, x, y + i * lh); });
    return y + lines.length * lh;
  }
  async function make(t) {
    var W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H; var c = cv.getContext('2d');
    var g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#1a1a1a'); g.addColorStop(1, '#050505'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = '#e5202f'; c.fillRect(0, 0, W, 14);
    c.font = '800 54px system-ui,Segoe UI,Arial,sans-serif'; c.fillStyle = '#fff'; c.textBaseline = 'alphabetic'; c.fillText('WAV', 70, 120); var w1 = c.measureText('WAV').width; c.fillStyle = '#e5202f'; c.fillText('ZO', 70 + w1, 120);
    var img = await loadImg(t.cover), S = 740, x = (W - S) / 2, y = 165;
    c.save(); rr(c, x, y, S, S, 28); c.clip();
    if (img) { var s = Math.max(S / img.width, S / img.height), dw = img.width * s, dh = img.height * s; c.drawImage(img, x + (S - dw) / 2, y + (S - dh) / 2, dw, dh); }
    else { var g2 = c.createLinearGradient(x, y, x + S, y + S); g2.addColorStop(0, '#e5202f'); g2.addColorStop(1, '#3a0409'); c.fillStyle = g2; c.fillRect(x, y, S, S); c.font = '300px sans-serif'; c.fillStyle = 'rgba(255,255,255,.85)'; c.textAlign = 'center'; c.fillText('♫', W / 2, y + S / 2 + 100); c.textAlign = 'left'; }
    c.restore();
    c.fillStyle = '#fff'; c.font = '800 62px system-ui,Segoe UI,Arial,sans-serif'; var yy = wrap(c, t.title || '', 110, y + S + 95, W - 220, 72, 2);
    if (t.artist) { c.fillStyle = '#b5b5b5'; c.font = '600 42px system-ui,Segoe UI,Arial,sans-serif'; c.fillText(t.artist.length > 34 ? t.artist.slice(0, 33) + '…' : t.artist, 110, yy + 10); }
    var by = H - 150; c.fillStyle = '#e5202f'; rr(c, 110, by, W - 220, 96, 48); c.fill();
    c.fillStyle = '#fff'; c.font = '800 40px system-ui,Segoe UI,Arial,sans-serif'; c.textAlign = 'center'; c.fillText('⬇  Download on WAVZO', W / 2, by + 63);
    c.fillStyle = '#777'; c.font = '600 30px system-ui,Segoe UI,Arial,sans-serif'; c.fillText('wavzo.com.ng', W / 2, H - 28); c.textAlign = 'left';
    return new Promise(function (ok) { cv.toBlob(function (b) { ok(b); }, 'image/jpeg', 0.9); });
  }
  async function share(t) {
    var url = location.origin + (t.url || location.pathname), text = (t.title || 'New song') + (t.artist ? ' — ' + t.artist : '') + '\n⬇ Download on WAVZO: ' + url;
    toast('Making your share card…');
    var blob = await make(t), file = blob ? new File([blob], 'wavzo-' + String(t.key || 'song').slice(0, 40) + '.jpg', { type: 'image/jpeg' }) : null;
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text: text }); return; }
      if (navigator.share) { await navigator.share({ title: t.title, text: text, url: url }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    if (blob) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; document.body.appendChild(a); a.click(); a.remove(); }
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
  }
  function mount() {
    Array.prototype.forEach.call(document.querySelectorAll('.wz-acts'), function (box) {
      if (box.querySelector('.wz-card')) return;
      var h = box.querySelector('[data-wz-t]'); if (!h) return;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'wz-card'; b.textContent = '📤 Share card';
      b.style.cssText = 'border:0;background:#25d366;color:#fff;border-radius:999px;padding:9px 16px;font-size:13px;font-weight:800;cursor:pointer';
      b.addEventListener('click', function () { var t = trackOf(h); if (t) share(t); });
      box.appendChild(b);
    });
  }
  window.WZCard = { make: make, share: share };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
