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
        .catch((e) => { if (dirty[name] === undefined) dirty[name] = v; if (api.onFail) api.onFail(e); });
    });
  };

  /* ---- Copias de seguridad automáticas (solo IndexedDB): nunca se pierde lo anterior ---- */
  const lastBak = {};
  const isContent = (name) => BIG.some((k) => name === P + k);
  const backup = async (name, val, tag) => {
    if (!val || !isContent(name)) return;
    try {
      await ready0;
      if (!db) return;
      const id = `bak:${name}:${Date.now()}:${tag}`;
      await idb("readwrite", (s) => s.put(val, id));
      const all = (await idb("readonly", (s) => s.getAllKeys())).filter((k) => typeof k === "string" && k.startsWith(`bak:${name}:`)).sort();
      for (const old of all.slice(0, Math.max(0, all.length - 12))) await idb("readwrite", (s) => s.delete(old));
    } catch (e) { console.warn("AR PERIO: no se pudo crear copia de seguridad", e); }
  };
  const maybeBackup = (name, oldVal, newVal) => {
    if (!oldVal || oldVal === newVal || !isContent(name)) return;
    const shrink = newVal === null || newVal.length < oldVal.length * 0.7;
    if (shrink || Date.now() - (lastBak[name] || 0) > 10 * 60 * 1000) { lastBak[name] = Date.now(); backup(name, oldVal, shrink ? "antes-de-reducir" : "auto"); }
  };
  let ready0 = null;

  const ready = ready0 = (async () => {
    if (!ok) return;
    try {
      db = await new Promise((res, rej) => {
        const r = indexedDB.open("arperio-big", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      const names = await idb("readonly", (s) => s.getAllKeys());
      for (const name of names) {
        if (mem[name] !== undefined || (typeof name === "string" && name.startsWith("bak:"))) continue;                       // lo escrito durante el arranque manda
        mem[name] = await idb("readonly", (s) => s.get(name));
      }
      // Migra lo que estaba en localStorage (libera su espacio)
      BIG.map((k) => P + k).forEach((name) => {
        let legacy = null; try { legacy = localStorage.getItem(name); } catch (e) {}
        if (legacy !== null && mem[name] === undefined) { mem[name] = legacy; dirty[name] = legacy; backup(name, legacy, "original-navegador"); }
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
    maybeBackup(name, mem[name] !== undefined ? mem[name] : null, val);
    mem[name] = val; dirty[name] = val; flush();
    return true;
  };
  const delRaw = (name) => {
    maybeBackup(name, mem[name] !== undefined ? mem[name] : null, null);
    delete mem[name];
    try { localStorage.removeItem(name); } catch (e) {}
    if (ok) { dirty[name] = null; flush(); }
  };
  const names = () => {
    const s = new Set(Object.keys(mem));
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && isBigName(k)) s.add(k); } } catch (e) {}
    return [...s].filter(isBigName);
  };

  /** Todas las copias locales recuperables del contenido (actual, automáticas, de seguridad por perfil, originales). */
  const listCopies = async () => {
    await ready0;
    const out = [];
    const add = (id, label, ts, val) => { if (val) out.push({ id, label, ts, size: val.length }); };
    add("cur:content", "Contenido actual de este navegador", Date.now(), getRaw(P + "content"));
    if (db) {
      const keys = await idb("readonly", (s) => s.getAllKeys());
      for (const k of keys) {
        if (typeof k !== "string") continue;
        if (k.startsWith("bak:arperio:content:")) {
          const [, , , ts, tag] = k.split(":");
          const v = await idb("readonly", (s) => s.get(k));
          add(k, "Copia automática (" + ({ "original-navegador": "contenido original antes de actualizar", "antes-de-reducir": "antes de un cambio que reducía el contenido" }[tag] || "periódica") + ")", +ts, v);
        } else if (k.startsWith("arperio_stash:") && k.endsWith(":content")) {
          const v = await idb("readonly", (s) => s.get(k));
          add(k, "Copia de seguridad al cambiar de perfil", 0, v);
        }
      }
    }
    return out.sort((a, b) => b.ts - a.ts);
  };
  const readCopy = async (id) => {
    if (id === "cur:content") return getRaw(P + "content");
    await ready0;
    return db ? idb("readonly", (s) => s.get(id)) : null;
  };

  /** Espera a que el valor esté escrito de verdad en IndexedDB y lo comprueba leyéndolo de vuelta. */
  const commit = async (name) => {
    await ready0;
    if (!ok || !db) { try { return localStorage.getItem(name) !== null; } catch (e) { return false; } }
    for (let i = 0; i < 40 && dirty[name] !== undefined; i++) { flush(); await new Promise((r) => setTimeout(r, 150)); }
    if (dirty[name] !== undefined) return false;
    await new Promise((r) => setTimeout(r, 60));   // deja terminar la escritura en curso
    try {
      const stored = await idb("readonly", (s) => s.get(name));
      return mem[name] === undefined ? true : stored === mem[name];
    } catch (e) { return false; }
  };

  const api = {
    onFail: null, commit,
    listCopies, readCopy,
    ready, isBig, getRaw, setRaw, delRaw, names,
    get: (key) => getRaw(P + key), set: (key, v) => setRaw(P + key, v), del: (key) => delRaw(P + key),
  };
  return api;
})();
