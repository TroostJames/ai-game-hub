// Include from a game page: <script src="../../shared/enable-coi.js"></script>
// Registers the COI service worker and reloads once so the page becomes
// cross-origin isolated. Safe to include when already isolated (does nothing).
(function () {
  if (window.crossOriginIsolated) return;
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    console.warn('[coi] service workers unavailable; staying non-isolated');
    return;
  }
  const url = new URL('coi-serviceworker.js', location.href) // copy of shared/coi-serviceworker.js next to the game page (scope must cover it);
  const key = 'coi-reloaded';
  navigator.serviceWorker.register(url.href).then((reg) => {
    const reload = () => {
      if (sessionStorage.getItem(key)) return; // avoid reload loops
      sessionStorage.setItem(key, '1');
      location.reload();
    };
    if (reg.active && !navigator.serviceWorker.controller) reload();
    else if (!reg.active) {
      const w = reg.installing || reg.waiting;
      if (w) w.addEventListener('statechange', () => { if (w.state === 'activated') reload(); });
    }
  }).catch((e) => console.warn('[coi] registration failed', e));
})();
