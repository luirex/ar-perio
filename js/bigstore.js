/* AR PERIO — bigstore.js · Almacén para contenido pesado (fotos).
 * localStorage solo admite ~5 MB; el contenido del docente (con fotos) se guarda en
 * IndexedDB (cientos de MB). API síncrona (caché en memoria) con escritura en segundo plano.
 * Si IndexedDB no existe (modo privado, etc.) se usa localStorage como antes. */
const BigStore = (() => {
  const P = "arperio:";
  const BIG = ["content", "radiobank"];
  const mem = {};           // nombre completo → texto
  const dirty = {};         // pendientes de escribir en IndexedDB
  let db = null, ok = typeof indexedDB !== "undefined";

  const isBigName = (name) => BIG.some((k) => name === P + k) || name.startsWith("arperio_stash:");
  const isBig = (key) => BIG.includes(key);

  const idb = (mode, fn) => new Promise((res, rej) => {
    const tx = db.transaction("kv", mode), st = tx.objectStore("kv"), r = fn(st);
    tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
  });
  const flush = () => {
    if (!db) return;
    Object.keys(dirty).forEach((name) => {
      const v = dirty[name]; delete dirty[name];
      (v === null ? idb("readwrite", (s) => s.delete(name)) : idb("readwrite", (s) => s.put(v, name)))
        .then(() => { if (v !== null) { try { localStorage.removeItem(name); } catch (e) {} } })
        .catch(() => { dirty[name] = v; });
    });
  };

  const ready = (async () => {
    if (!ok) return;
    try {
      db = await new Promise((res, rej) => {
        const r = indexedDB.open("arperio-big", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      const names = await idb("readonly", (s) => s.getAllKeys());
      for (const name of names) {
        if (mem[name] !== undefined) continue;                       // lo escrito durante el arranque manda
        mem[name] = await idb("readonly", (s) => s.get(name));
      }
      // Migra lo que estaba en localStorage (libera su espacio)
      BIG.map((k) => P + k).forEach((name) => {
        let legacy = null; try { legacy = localStorage.getItem(name); } catch (e) {}
        if (legacy !== null && mem[name] === undefined) { mem[name] = legacy; dirty[name] = legacy; }
      });
      flush();
    } catch (e) {
      console.warn("AR PERIO: IndexedDB no disponible, se usa localStorage", e);
      ok = false; db = null;
      Object.keys(mem).forEach((name) => { try { localStorage.setItem(name, mem[name]); } catch (er) {} });
    }
  })();

  /** Lee por nombre completo (p. ej. "arperio:content"). */
  const getRaw = (name) => {
    if (mem[name] !== undefined) return mem[name];
    try { return localStorage.getItem(name); } catch (e) { return null; }
  };
  const setRaw = (name, val) => {
    if (!ok) { try { localStorage.setItem(name, val); return true; } catch (e) { return false; } }
    mem[name] = val; dirty[name] = val; flush();
    return true;
  };
  const delRaw = (name) => {
    delete mem[name];
    try { localStorage.removeItem(name); } catch (e) {}
    if (ok) { dirty[name] = null; flush(); }
  };
  const names = () => {
    const s = new Set(Object.keys(mem));
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && isBigName(k)) s.add(k); } } catch (e) {}
    return [...s].filter(isBigName);
  };

  return {
    ready, isBig, getRaw, setRaw, delRaw, names,
    get: (key) => getRaw(P + key), set: (key, v) => setRaw(P + key, v), del: (key) => delRaw(P + key),
  };
})();
