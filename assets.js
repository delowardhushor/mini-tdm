/* assets.js — keeps the big game files (models, textures, sky, sounds) on the device when the browser will not.
   On the https address (needed for voice chat) the certificate is one we made ourselves, and browsers keep NOTHING from such a page in their cache: every reload
   fetched every map again. So there we keep the files in the browser's own database (IndexedDB) and only ask the server "still the same?" (ETag -> 304).
   On http the browser cache already does that, and these two functions are plain fetch / loader.loadAsync. */
const Assets = (() => {
  const on = location.protocol === 'https:' && !!window.indexedDB;
  let db = null;
  const open = () => db || (db = new Promise(res => {
    try { const q = indexedDB.open('tdm_files', 1); q.onupgradeneeded = () => q.result.createObjectStore('f'); q.onsuccess = () => res(q.result); q.onerror = q.onblocked = () => res(null); } catch (e) { res(null); }
  }));
  const req = (mode, fn) => open().then(d => d && new Promise(res => { try { const q = fn(d.transaction('f', mode).objectStore('f')); q.onsuccess = () => res(q.result); q.onerror = () => res(null); } catch (e) { res(null); } }));
  /* like fetch(url) */
  async function get(url) {
    if (!on) return fetch(url);
    const old = await req('readonly', s => s.get(url));
    const r = await fetch(url, old ? { headers: { 'If-None-Match': old.etag }, cache: 'no-store' } : { cache: 'no-store' });
    if (old && r.status === 304) return new Response(old.blob);
    if (!r.ok) return r;
    const etag = r.headers.get('ETag'), blob = await r.blob();
    if (etag) req('readwrite', s => s.put({ etag, blob }, url));
    return new Response(blob);
  }
  /* like loader.loadAsync(url) for the three.js loaders */
  async function load(loader, url) {
    if (!on) return loader.loadAsync(url);
    const r = await get(url); if (!r.ok) throw new Error(r.status + ' ' + url);
    const u = URL.createObjectURL(await r.blob());
    try { return await loader.loadAsync(u); } finally { URL.revokeObjectURL(u); }
  }
  return { get, load };
})();
