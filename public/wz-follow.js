/* WAVZO "Follow artist": tap Follow, allow notifications once, and get an alert when that artist's next song is posted. */
(function () {
  'use strict';
  if (window.WZFollow) return;
  var K = 'wz_follow_v1';
  function read() { try { var a = JSON.parse(localStorage.getItem(K) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function write(a) { try { localStorage.setItem(K, JSON.stringify(a.slice(0, 100))); } catch (e) {} }
  function toast(m) { var t = document.createElement('div'); t.textContent = m; t.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#111;color:#fff;padding:12px 18px;border-radius:999px;font:600 13px system-ui,sans-serif;z-index:950;max-width:86%;text-align:center'; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3500); }
  function paint() {
    var f = read();
    Array.prototype.forEach.call(document.querySelectorAll('[data-wz-follow]'), function (b) {
      var on = f.indexOf(b.getAttribute('data-wz-follow')) > -1, nm = b.getAttribute('data-wz-name') || 'artist';
      b.classList.toggle('on', on);
      var l = on ? '\u2713 Following' : '\uD83D\uDD14 Follow' + (b.closest('.wz-acts') ? ' ' + nm : '');
      if (b.textContent !== l) b.textContent = l;
    });
  }
  function loadPush() {
    return new Promise(function (ok) {
      if (window.wzPush) return ok(true);
      var s = document.createElement('script'); s.src = '/wz-push.js'; s.onload = function () { ok(!!window.wzPush); }; s.onerror = function () { ok(false); }; document.head.appendChild(s);
    });
  }
  async function endpoint(needPermission) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return null;
    if (needPermission) { if (!(await loadPush())) return null; if (!(await window.wzPush.enable())) return null; }
    try { var reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription(); return sub ? sub.endpoint : null; } catch (e) { return null; }
  }
  async function toggle(id, name) {
    var f = read(), on = f.indexOf(id) < 0;
    var ep = await endpoint(on);
    if (!ep) { toast(on ? 'Turn on notifications to follow ' + name + '.' : 'Could not update. Try again.'); return; }
    try {
      var r = await fetch('/api/push/follow', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: ep, artistId: id, on: on }) });
      var j = await r.json();
      if (!j.ok) throw new Error('no');
    } catch (e) { toast('Could not save. Try again in a moment.'); return; }
    f = f.filter(function (x) { return x !== id; }); if (on) f.unshift(id); write(f); paint();
    toast(on ? 'You will be alerted when ' + name + ' posts a new song \uD83C\uDFB5' : 'Unfollowed ' + name);
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-wz-follow]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    toggle(b.getAttribute('data-wz-follow'), b.getAttribute('data-wz-name') || 'this artist');
  }, true);
  var timer = 0;
  function boot() { paint(); try { new MutationObserver(function () { clearTimeout(timer); timer = setTimeout(paint, 150); }).observe(document.body, { childList: true, subtree: true }); } catch (e) {} }
  window.WZFollow = { list: read };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
