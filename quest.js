// Rippin' Lips web version extras: Meta Quest friendly controls and "install as an app".
// Loaded before the game. Only used on the GitHub Pages copy, not the Claude version.
(function () {
  var ua = navigator.userAgent || '';
  var quest = /OculusBrowser|Quest/i.test(ua);
  if (quest) {
    document.documentElement.classList.add('quest');
    // The Quest's laser pointer acts like a mouse, and the Quest has no keyboard, so show the on-screen
    // buttons (the same ones phones get) and pick the lighter graphics setting that phones use.
    var mm = window.matchMedia.bind(window);
    window.matchMedia = function (q) {
      if (/pointer:\s*coarse/.test(q)) return { matches: true, media: q, onchange: null, addListener: function () {}, removeListener: function () {}, addEventListener: function () {}, removeEventListener: function () {}, dispatchEvent: function () { return false; } };
      return mm(q);
    };
  }
  // Offline cache + installable app
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
  var deferred = null, btn = null;
  function hideBtn() { if (btn) { btn.remove(); btn = null; } }
  addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferred = e;
    if (btn || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches) return;
    btn = document.createElement('button');
    btn.textContent = 'Install app';
    btn.setAttribute('style', 'position:fixed;right:14px;top:14px;z-index:99999;padding:10px 16px;border-radius:999px;border:1px solid rgba(255,214,120,.7);background:rgba(6,33,31,.85);color:#ffd678;font:600 15px system-ui,sans-serif;cursor:pointer');
    btn.onclick = function () { if (!deferred) return; deferred.prompt(); deferred.userChoice.finally(function () { deferred = null; hideBtn(); }); };
    document.body.appendChild(btn);
    // only on the title screen: it goes away once a game starts
    addEventListener('pointerdown', function (ev) { if (ev.target && ev.target.tagName === 'CANVAS') hideBtn(); }, true);
  });
  addEventListener('appinstalled', hideBtn);
})();
