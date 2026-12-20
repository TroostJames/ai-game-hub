// Opt-in service worker: re-serves same-origin responses with COOP/COEP headers
// so pages become cross-origin isolated (SharedArrayBuffer, WASM threads)
// on hosts like GitHub Pages that cannot set headers.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  event.respondWith((async () => {
    let res;
    try { res = await fetch(req); } catch (err) { return Response.error(); }
    if (res.status === 0 || res.type === 'opaque') return res; // cannot modify opaque responses
    const headers = new Headers(res.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    // credentialless lets cross-origin no-cors subresources load without CORP (Chromium/Firefox);
    // Safari needs require-corp, which the page-side helper requests via ?coep=require-corp.
    const mode = new URL(self.location.href).searchParams.get('coep') || 'credentialless';
    headers.set('Cross-Origin-Embedder-Policy', mode);
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  })());
});
