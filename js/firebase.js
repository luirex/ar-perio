/* ============================================================
   AR PERIO · Firebase seguro (Auth correo/contraseña + Firestore con reglas)

   Identidad
     · Docente    → cuenta de Auth + documento teachers/{uid} (creado a mano en la consola)
     · Estudiante → cuenta de Auth interna (sa-xxxx@arperio.app) que el docente crea;
                    el documento links/{uid} la une a su studentId. El estudiante escribe
                    su "usuario" y su contraseña; el correo interno nunca se le muestra.
     · Invitado   → sin sesión: solo puede leer el contenido compartido.
   La autorización la imponen las reglas de firestore.rules, no este archivo.

   Datos (localStorage sigue siendo lo que lee la app; esta capa lo espeja)
     shared/*    content · radiobank              (escribe solo el docente)
     progress/*  student:<id> · perio:<id>        (escribe solo su dueño; lee el docente)
     students/*  fichas de cuenta (docente)       usernames/* · links/* · public/config

   Si Firebase no está configurado o no carga, la app sigue en modo local.
   ============================================================ */
(function () {
  'use strict';

  var cfg = window.FIREBASE_CONFIG || {};
  var configured = !!cfg.apiKey && cfg.apiKey !== 'REEMPLAZAR' &&
                   !!cfg.projectId && cfg.projectId !== 'REEMPLAZAR';

  var FB = { enabled: false, synced: false, role: null, sid: null, user: null,
             admin: false, classId: '', ctx: '', classes: [], instructors: [], requests: [] };
  window.FB = FB;

  var noop = function () {};
  FB.push = noop;
  FB.start = noop;
  FB.pull = FB.logout = function () { return Promise.resolve(); };
  FB.flush = function () { return Promise.resolve(true); };

  if (!window.firebase || !configured) {
    console.info('[FB] Firebase no configurado: modo local (localStorage).');
    return;
  }

  firebase.initializeApp(cfg);
  FB.auth = firebase.auth();
  FB.db = firebase.firestore();
  // Evita los errores 400 del canal WebChannel (extensiones, antivirus, proxies o redes inestables):
  // Firestore detecta el problema y pasa solo a «long polling».
  try { FB.db.settings({ experimentalAutoDetectLongPolling: true, useFetchStreams: false, merge: true }); } catch (e) { console.warn('[FB] settings', e); }
  FB.enabled = true;

  // La persistencia offline de Firestore (caché propia en IndexedDB) provocaba el error
  // «INTERNAL ASSERTION FAILED: Unexpected state» al iniciar sesión (varias pestañas / caché dañada).
  // La app ya guarda su contenido localmente, así que se desactiva y se limpia la caché una sola vez.
  try {
    if (!localStorage.getItem('arperio_fs_clean1')) {
      FB.db.clearPersistence().then(function () { try { localStorage.setItem('arperio_fs_clean1', '1'); } catch (e) {} })
        .catch(function (e) { console.warn('[FB] No se pudo limpiar la caché de Firestore (¿otra pestaña abierta?):', e && e.code); });
    }
  } catch (e) {}

  var PREFIX = 'arperio:';
  var META = 'arperio_meta:';
  var ROLE_KEY = 'arperio_role';
  var CTX_KEY = 'arperio_ctx';
  var STAMP_KEY = 'arperio_ctxstamp';
  var CHUNK = 300000;
  var SHARED_KEYS = { content: 1, radiobank: 1 };
  var CRED_ERR = /invalid-credential|wrong-password|user-not-found|invalid-email|invalid-login/;

  var db = function (c) { return FB.db.collection(c); };
  var warn = function (what) { return function (e) { console.warn('[FB] ' + what, e && (e.code || e)); }; };

  function collectionOf(key) {
    if (SHARED_KEYS[key]) return 'shared';
    if (/^(student|perio):[^:]+$/.test(key)) return 'progress';
    return null;                                   // settings, session, student, perio… quedan locales
  }
  function canWrite(key) {
    var c = collectionOf(key);
    if (c === 'shared') return FB.role === 'teacher';
    if (c === 'progress') return FB.role === 'student' && !!FB.sid && key.split(':')[1] === FB.sid;
    return false;
  }
  /* Lectura/escritura local de una clave (el contenido pesado vive en IndexedDB vía BigStore) */
  function lget(key) { return BigStore.isBig(key) ? BigStore.get(key) : localStorage.getItem(PREFIX + key); }
  function lset(key, v) { if (BigStore.isBig(key)) BigStore.set(key, v); else localStorage.setItem(PREFIX + key, v); }
  function ldel(key) { if (BigStore.isBig(key)) BigStore.del(key); else localStorage.removeItem(PREFIX + key); }
  // La marca de tiempo se guarda también en memoria: con el navegador lleno setItem falla y la marca
  // quedaba vieja, y entonces la copia de la nube (más antigua) pisaba lo que el docente acababa de escribir.
  var metaMem = {};
  function getMeta(key) { return metaMem[key] !== undefined ? metaMem[key] : (+localStorage.getItem(META + key) || 0); }
  function setMeta(key, ts) { metaMem[key] = ts; try { localStorage.setItem(META + key, String(ts)); } catch (e) {} }
  function delMeta(key) { delete metaMem[key]; try { localStorage.removeItem(META + key); } catch (e) {} }
  function docId(key, i) { return key.replace(/:/g, '~') + '__' + i; }

  /* Contenido por clase: la clave local 'content' / 'radiobank' se guarda en la nube como
   * 'content@<claseId>'. Sin clase (contenido general original) conserva la clave 'content'. */
  function ctxKeyFor(key, cls) { return SHARED_KEYS[key] && cls ? key + '@' + cls : key; }
  function remoteKeyOf(key) { return ctxKeyFor(key, FB.ctx); }
  function parseRemote(rk) { var i = rk.indexOf('@'); return i < 0 ? { base: rk, cls: '' } : { base: rk.slice(0, i), cls: rk.slice(i + 1) }; }

  function chunks(s) {
    var out = [], pos = 0;
    if (!s.length) return [''];
    while (pos < s.length) {
      var end = Math.min(pos + CHUNK, s.length);
      var c = s.charCodeAt(end - 1);
      if (end < s.length && c >= 0xD800 && c <= 0xDBFF) end--;   // no partir pares sustitutos
      out.push(s.slice(pos, end));
      pos = end;
    }
    return out;
  }

  function authMsg(e) {
    var c = (e && e.code) || '';
    if (/weak-password/.test(c)) return 'La contraseña debe tener al menos 6 caracteres.';
    if (/email-already-in-use/.test(c)) return 'Ese usuario ya existe. Elige otro.';
    if (/too-many-requests/.test(c)) return 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.';
    if (/network/.test(c)) return 'Sin conexión con Firebase. Revisa tu internet.';
    if (CRED_ERR.test(c)) return 'Correo o contraseña incorrectos.';
    if (/permission-denied/.test(c)) return 'Sin permiso. Revisa que las reglas estén publicadas y que tu cuenta de docente esté registrada.';
    if (e && /INTERNAL ASSERTION FAILED/i.test(e.message || '')) return 'Error interno de conexión. Cierra las demás pestañas de AR PERIO, recarga la página (Ctrl+F5) e inténtalo de nuevo.';
    return (e && e.message) || 'Error inesperado.';
  }

  /* ============================ Rol de la sesión ============================ */

  function applyRole(role, sid, uid, extra) {
    extra = extra || {};
    FB.role = role; FB.sid = sid || null; FB._uid = uid || null;
    FB.admin = role === 'teacher' && !!extra.admin;
    FB.classId = extra.classId || '';
    var ctx = FB.classId;
    if (FB.admin) { try { ctx = localStorage.getItem(CTX_KEY) || ''; } catch (e) { ctx = ''; } }
    FB.ctx = role ? ctx : '';
    try {
      if (role) localStorage.setItem(ROLE_KEY, JSON.stringify({ uid: uid, role: role, sid: sid || null, admin: FB.admin, classId: FB.classId }));
      else localStorage.removeItem(ROLE_KEY);
    } catch (e) {}
  }
  function cachedRole(uid) {
    try { var r = JSON.parse(localStorage.getItem(ROLE_KEY) || 'null'); return r && r.uid === uid ? r : null; }
    catch (e) { return null; }
  }

  // Rol real = lo que dicen las reglas:
  //   teachers/{uid}    → ADMINISTRADOR (acceso completo)
  //   instructors/{uid} → DOCENTE de una clase (solo ve su clase)
  //   links/{uid}       → ESTUDIANTE de una clase
  // Si no hay red se usa el último rol conocido de este mismo uid.
  function resolveRole(user) {
    var c = cachedRole(user.uid);
    if (c) applyRole(c.role, c.sid, user.uid, { admin: c.admin, classId: c.classId });
    return Promise.all([db('teachers').doc(user.uid).get(), db('instructors').doc(user.uid).get(), db('links').doc(user.uid).get()])
      .then(function (r) {
        if (r[0].exists) applyRole('teacher', null, user.uid, { admin: true });
        else if (r[1].exists) applyRole('teacher', null, user.uid, { admin: false, classId: r[1].data().classId });
        else if (r[2].exists) applyRole('student', r[2].data().studentId, user.uid, { classId: r[2].data().classId || '' });
        else applyRole(null, null, user.uid);
      })
      .catch(warn('No se pudo comprobar el rol (se usa el último conocido)'));
  }

  /* ============================ Escritura (local → nube) ============================ */

  var timers = {}, pending = {}, remote = {}, remoteN = {};

  FB.push = function (key, json) {
    try {
      if (!canWrite(key)) return;
      var ts = Date.now();
      setMeta(key, ts);
      pending[key] = { json: json, ts: ts };
      clearTimeout(timers[key]);
      timers[key] = setTimeout(function () { flushKey(key); }, SHARED_KEYS[key] ? 8000 : 800);   // contenido pesado: menos escrituras
    } catch (e) { console.warn('[FB] push', e); }
  };

  function flushKey(key) {
    clearTimeout(timers[key]); delete timers[key];
    var p = pending[key];
    if (!p) return Promise.resolve();
    delete pending[key];
    return write(key, p.json, p.ts);
  }
  function flushAll() {
    var jobs = Object.keys(pending).map(flushKey);
    return Promise.race([Promise.all(jobs), new Promise(function (res) { setTimeout(res, 3000); })]);
  }

  /** Envía ya lo pendiente y confirma que la nube lo recibió (true) o no (false). */
  FB.flush = function () {
    var jobs = Object.keys(pending).map(flushKey);
    return withTimeout(Promise.all(jobs).then(function (r) { return r.every(function (x) { return x !== false; }); }), 40000);
  };

  function write(key, json, ts) {
    var c = collectionOf(key), col = db(c), rk = remoteKeyOf(key), parts = chunks(json), n = parts.length;
    var sid = c === 'progress' ? key.split(':')[1] : null, cls = FB.ctx;
    var sendPart = function (data, i) {
      var d = { key: rk, i: i, n: n, ts: ts, data: data };
      if (sid) { d.sid = sid; d.cls = FB.classId || ''; }
      else if (cls) d.cls = cls;
      return col.doc(docId(rk, i)).set(d);
    };
    // En grupos de 3 trozos: evita saturar el canal con decenas de MB a la vez
    var chain = Promise.resolve();
    for (var g = 0; g < parts.length; g += 3) {
      (function (from) {
        chain = chain.then(function () { return Promise.all(parts.slice(from, from + 3).map(function (data, j) { return sendPart(data, from + j); })); });
      })(g);
    }
    return chain.then(function () {
      var old = remoteN[rk] || 0, dels = [];
      for (var j = n; j < old; j++) dels.push(col.doc(docId(rk, j)).delete());
      remoteN[rk] = n;
      return Promise.all(dels);
    }).then(function () { return true; })
      .catch(function (e) { warn('No se pudo sincronizar ' + key)(e); return false; });
  }

  /* ---- Copia local de seguridad por contexto (clase) ----
   * Si al cambiar de perfil no se logra confirmar la subida del contenido actual, se guarda
   * aquí para NO perderlo; se recupera al volver a ese perfil. */
  var STASH = 'arperio_stash:';
  function stashName(ctx, k) { return STASH + (ctx || '_general') + ':' + k; }
  function stashPut(ctx, k, data) { return BigStore.setRaw(stashName(ctx, k), data); }
  function stashGet(ctx, k) { return BigStore.getRaw(stashName(ctx, k)); }
  function stashDrop(ctx, k) { BigStore.delRaw(stashName(ctx, k)); }
  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (res) { setTimeout(function () { res(false); }, ms); })]);
  }

  /* Antes de abandonar el contexto actual: confirma que su contenido está en la nube
   * (o, si no se puede, lo guarda en una copia local). ok:false = no hay forma de conservarlo. */
  function secureContext() {
    var ctx = FB.ctx || '', usedStash = false;
    var jobs = Object.keys(SHARED_KEYS).map(function (k) {
      var local = null;
      try { local = lget(k); } catch (e) {}
      if (!local) return Promise.resolve(true);
      var r = assemble(remoteKeyOf(k));
      if (r && (r.data === local || r.ts > getMeta(k))) { stashDrop(ctx, k); return Promise.resolve(true); }   // ya está en la nube (o allí es más nuevo)
      var ts = Date.now(); setMeta(k, ts);
      return withTimeout(write(k, local, ts), 10000).then(function (ok) {
        if (ok) { stashDrop(ctx, k); return true; }
        if (stashPut(ctx, k, local)) { usedStash = true; return true; }
        return false;
      });
    });
    return Promise.all(jobs).then(function (rs) {
      return { ok: rs.every(Boolean), local: usedStash };
    });
  }

  /* ============================ Lectura (nube → local) ============================ */

  function assemble(key) {
    var parts = remote[key];
    if (!parts) return null;
    var maxTs = -1, ref = null, i;
    for (i in parts) if (parts[i].ts > maxTs) { maxTs = parts[i].ts; ref = parts[i]; }
    if (!ref) return null;
    var out = [];
    for (var k = 0; k < ref.n; k++) {
      var p = parts[k];
      if (!p || p.ts !== ref.ts || p.n !== ref.n) return null;   // escritura incompleta: esperar
      out.push(p.data);
    }
    remoteN[key] = ref.n;
    return { ts: ref.ts, data: out.join('') };
  }

  var changedFirst = false;

  function applyRemote(rk) {
    var p = parseRemote(rk), key = p.base;
    if (SHARED_KEYS[key] && p.cls !== (FB.ctx || '')) return;   // contenido de otra clase (solo el administrador lo recibe)
    if (pending[key] || timers[key]) return;   // hay cambios locales sin enviar: lo local manda
    var r = assemble(rk);
    if (!r || r.ts <= getMeta(key)) return;
    try { JSON.parse(r.data); } catch (e) { return; }
    try {
      lset(key, r.data);
      setMeta(key, r.ts);
    } catch (e) { console.warn('[FB] Almacenamiento local lleno al recibir', key); return; }
    changedFirst = true;
    refreshModel(key);
  }

  function refreshModel(key) {
    try {
      if (key === 'content') { Content.reload(); Bus.emit('content'); }
      else if (key === 'radiobank') { RadioBank.reload(); Bus.emit('radiobank'); }
      else {
        var id = key.split(':')[1];
        if (Session.data && Session.data.studentId === id) StudentScope.apply();
        else Bus.emit('student');
      }
    } catch (e) { console.error('[FB] refresh', key, e); }
  }

  function onDocs(snap) {
    var touched = {};
    snap.docChanges().forEach(function (ch) {
      var d = ch.doc.data();
      remote[d.key] = remote[d.key] || {};
      if (ch.type === 'removed') delete remote[d.key][d.i]; else remote[d.key][d.i] = d;
      touched[d.key] = 1;
    });
    Object.keys(touched).forEach(applyRemote);
  }

  // Sube lo local que es más nuevo (o que aún no existe en la nube)
  function reconcile(colName) {
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) keys.push(k.slice(PREFIX.length));
    }
    Object.keys(SHARED_KEYS).forEach(function (k) { if (keys.indexOf(k) < 0 && lget(k) !== null) keys.push(k); });
    keys.forEach(function (key) {
      if (collectionOf(key) !== colName || !canWrite(key)) return;
      var r = assemble(remoteKeyOf(key));
      var cur = lget(key);
      if (cur !== null && (!r || getMeta(key) > r.ts)) FB.push(key, cur);
    });
  }

  /* ============================ Cuentas (vista del docente) ============================ */

  function applyStudents(snap) {
    var list = snap.docs.map(function (d) {
      var x = d.data();
      return { id: d.id, username: x.username, name: x.name, at: x.at || 0, lastLogin: x.lastLogin || null, classId: x.classId || '' };
    }).sort(function (a, b) { return a.at - b.at; });
    try {
      // Respaldo único de las cuentas locales anteriores a Firebase (llevan contraseña local)
      if (!localStorage.getItem('arperio_legacy_accounts') && Accounts.all().some(function (a) { return a.passHash; })) {
        localStorage.setItem('arperio_legacy_accounts', JSON.stringify(Accounts.all()));
      }
      if (JSON.stringify(Accounts.data.list) !== JSON.stringify(list)) {
        Accounts.data.list = list;
        Accounts.save();
      }
    } catch (e) { console.error('[FB] students', e); }
  }

  function applyConfig(c) {
    var h = !!c.hasAccounts, r = !!c.requireLogin, ar = c.allowRegistration !== false, changed = false;
    if (Accounts.data.allowRegistration !== ar) { Accounts.data.allowRegistration = ar; changed = true; }
    if (Accounts.data.hasAccounts !== h) { Accounts.data.hasAccounts = h; changed = true; }
    if (Accounts.data.requireLogin !== r) { Accounts.data.requireLogin = r; changed = true; }
    if (!changed) return;
    Accounts.save();
    if (FB.synced && typeof maybeShowLoginGate === 'function') maybeShowLoginGate();
  }

  /* ============================ Suscripciones ============================ */

  var subs = [], sig = '', firstPending = { config: 1, shared: 1 };

  function whenLoaded(fn) {
    if (document.readyState === 'complete') fn(); else window.addEventListener('load', fn);
  }
  function afterFirstSync() {
    whenLoaded(function () {
      try {
        if (changedFirst && typeof App !== 'undefined' && App.render) App.render();
        if (typeof maybeShowLoginGate === 'function') maybeShowLoginGate();
      } catch (e) { console.error(e); }
    });
  }
  function firstDone(name) {
    if (!firstPending[name]) return;
    delete firstPending[name];
    if (!Object.keys(firstPending).length) { FB.synced = true; afterFirstSync(); }
  }

  function listen(q, colName) {
    var reconciled = false;
    subs.push(q.onSnapshot({ includeMetadataChanges: true }, function (snap) {
      onDocs(snap);
      if (!snap.metadata.fromCache && !reconciled) { reconciled = true; reconcile(colName); }
      if (colName === 'shared') firstDone('shared');
    }, function (e) {
      console.warn('[FB] Escucha de ' + colName + ':', e && (e.code || e));
      if (colName === 'shared') firstDone('shared');
    }));
  }

  // La caché local de contenido pertenece a un contexto (clase). Si cambia, se descarta
  // (salvo el contenido general del administrador, que puede no haberse subido aún).
  function syncContextCache() {
    var want = FB.role ? 'c:' + (FB.ctx || '') : 'none', have = null;
    try { have = localStorage.getItem(STAMP_KEY); } catch (e) {}
    if (have === want) return;
    var keep = (want === 'c:' && (have === null || have === 'none')) || (want === 'none' && have !== null && have.indexOf('c:cl') !== 0);
    try {
      if (!keep) {
        var haveCtx = (have && have.indexOf('c:') === 0) ? have.slice(2) : null;
        var wantCtx = want.indexOf('c:') === 0 ? want.slice(2) : null;
        Object.keys(SHARED_KEYS).forEach(function (k) {
          // Antes de descartar la caché se conserva una copia del contexto al que pertenece
          var cur = lget(k);
          if (cur && haveCtx !== null && FB.admin) stashPut(haveCtx, k, cur);
          ldel(k); delMeta(k);
          var st = (wantCtx !== null && FB.admin) ? stashGet(wantCtx, k) : null;
          if (st) lset(k, st);   // recupera lo guardado antes para este perfil
        });
        try { Content.reload(); RadioBank.reload(); Bus.emit('content'); Bus.emit('radiobank'); } catch (e) {}
      }
      localStorage.setItem(STAMP_KEY, want);
    } catch (e) {}
  }

  function listenRequests(q) {
    subs.push(q.onSnapshot(function (snap) {
      FB.requests = snap.docs.map(function (d) { var x = d.data(); x.uid = d.id; return x; })
        .sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
      Bus.emit('requests');
    }, warn('Escucha de solicitudes')));
  }

  function subscribe() {
    var s = (FB.role || 'invitado') + '|' + (FB.sid || '') + '|' + (FB.admin ? 'A' : '') + '|' + (FB.classId || '');
    if (s === sig) return;
    sig = s;
    FB.requests = []; FB.instructors = [];
    subs.forEach(function (f) { try { f(); } catch (e) {} });
    subs = [];
    Object.keys(remote).forEach(function (k) { if (collectionOf(k) === 'progress') delete remote[k]; });
    syncContextCache();

    if (FB.role === 'teacher' && FB.admin) {
      // Administrador: ve todo (contenido de todas las clases, estudiantes, solicitudes, docentes)
      listen(db('shared'), 'shared');
      listen(db('progress'), 'progress');
      subs.push(db('students').onSnapshot(applyStudents, warn('Escucha de cuentas')));
      listenRequests(db('requests'));
      subs.push(db('instructors').onSnapshot(function (snap) {
        FB.instructors = snap.docs.map(function (d) { var x = d.data(); x.uid = d.id; return x; })
          .sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
        Bus.emit('instructors');
      }, warn('Escucha de docentes')));
    } else if (FB.role === 'teacher') {
      // Docente: solo su clase
      var cls = FB.classId;
      listen(db('shared').where('cls', '==', cls), 'shared');
      listen(db('progress').where('cls', '==', cls), 'progress');
      subs.push(db('students').where('classId', '==', cls).onSnapshot(applyStudents, warn('Escucha de cuentas')));
      listenRequests(db('requests').where('classId', '==', cls));
    } else if (FB.role === 'student' && FB.sid) {
      if (FB.classId) listen(db('shared').where('cls', '==', FB.classId), 'shared'); else firstDone('shared');
      listen(db('progress').where('sid', '==', FB.sid), 'progress');
    } else {
      firstDone('shared');   // invitado: solo ve el contenido integrado
    }
  }

  /* Coherencia entre la sesión guardada en localStorage (que cualquiera puede editar)
   * y la identidad real de Firebase. Solo al arrancar. */
  function bootCheckSession() {
    try {
      var changed = false;
      if (Session.isTeacher() && FB.role !== 'teacher') {
        Session.data = { role: 'student', since: null, studentId: null }; changed = true;
      } else if (Session.data.studentId && !(FB.role === 'student' && FB.sid === Session.data.studentId)) {
        Session.data = { role: 'student', since: null, studentId: null }; changed = true;
      } else if (FB.role === 'teacher' && !Session.isTeacher()) {
        Session.data = { role: 'teacher', since: Date.now(), studentId: null }; changed = true;
      }
      if (FB.role !== 'teacher') {
        // En un dispositivo de estudiante solo existe su propia cuenta (nunca la lista del curso)
        var own = FB.role === 'student' ? Accounts.all().filter(function (a) { return a.id === FB.sid; }) : [];
        if (own.length !== Accounts.all().length) { Accounts.data.list = own; Accounts.save(); changed = true; }
      }
      if (changed) {
        Session.save();
        if (FB.role !== 'student') purgeLocal();
        StudentScope.apply();
        whenLoaded(function () { if (typeof App !== 'undefined' && App.render) App.render(); });
      }
    } catch (e) { console.error('[FB] bootCheck', e); }
  }

  FB.start = function () {
    var booted = false;
    FB.auth.onAuthStateChanged(function (user) {
      FB.user = user || null;
      var done;
      if (!user) { applyRole(null); done = Promise.resolve(); }
      else if (FB._uid === user.uid && FB.role) done = Promise.resolve();   // inicio de sesión propio ya resuelto
      else done = resolveRole(user);
      done.then(function () {
        if (!booted) { booted = true; bootCheckSession(); }
        subscribe();
      });
    });
    db('classes').onSnapshot(function (s) {
      FB.classes = s.docs.map(function (d) { var x = d.data(); return { id: d.id, name: x.name || '', teacher: x.teacher || '', at: x.at || 0 }; })
        .sort(function (a, b) { return a.at - b.at; });
      Bus.emit('classes');
    }, warn('Escucha de clases'));
    db('public').doc('config').onSnapshot(function (s) {
      applyConfig(s.exists ? s.data() : {});
      firstDone('config');
    }, function (e) { console.warn('[FB] Configuración pública:', e && e.code); firstDone('config'); });
  };

  /* ============================ Acceso: docente y estudiante ============================ */

  FB.teacherSignIn = function (email, pass) {
    return FB.auth.signInWithEmailAndPassword(String(email || '').trim(), String(pass || ''))
      .then(function (cred) {
        var uid = cred.user.uid;
        return Promise.all([db('teachers').doc(uid).get(), db('instructors').doc(uid).get()]).then(function (r) {
          if (r[0].exists) {
            applyRole('teacher', null, uid, { admin: true });
            db('public').doc('config').get().then(function (c) {
              if (!c.exists) return db('public').doc('config').set({ hasAccounts: false, requireLogin: false });
            }).catch(noop);
            return { ok: true, admin: true };
          }
          if (r[1].exists) {
            applyRole('teacher', null, uid, { admin: false, classId: r[1].data().classId });
            return { ok: true, admin: false };
          }
          return FB.auth.signOut().then(function () { return { error: 'Esta cuenta no tiene permisos de docente.' }; });
        });
      })
      .catch(function (e) { return { error: authMsg(e) }; });
  };

  FB.sendReset = function (email) {
    return FB.auth.sendPasswordResetEmail(String(email || '').trim())
      .then(function () { return { ok: true }; })
      .catch(function (e) { return { error: authMsg(e) }; });
  };

  // Devuelve { id, username, name, at, lastLogin } o null si las credenciales no valen.
  // Lanza un Error si el problema es de red u otro (para distinguirlo de "contraseña incorrecta").
  FB.studentLogin = function (username, password) {
    var key = String(username || '').trim().toLowerCase();
    if (!key || !password) return Promise.resolve(null);
    return db('usernames').doc(key).get().then(function (u) {
      if (!u.exists) {
        // ¿Tiene una solicitud de cuenta pendiente de aprobación?
        return db('reservations').doc(key).get().catch(function () { return { exists: false }; }).then(function (r) {
          if (r.exists) throw new Error('Tu solicitud de cuenta está pendiente: espera a que el docente la apruebe.');
          return null;
        });
      }
      var sid = u.data().sid;
      return FB.auth.signInWithEmailAndPassword(u.data().email, String(password)).then(function (cred) {
        var uid = cred.user.uid;
        return Promise.all([db('links').doc(uid).get(), db('students').doc(sid).get()]).then(function (r) {
          if (!r[0].exists || r[0].data().studentId !== sid || !r[1].exists) {
            return FB.auth.signOut().then(function () { return null; });
          }
          applyRole('student', sid, uid, { classId: r[0].data().classId || '' });
          var d = r[1].data(), now = Date.now();
          db('students').doc(sid).update({ lastLogin: now }).catch(noop);
          return { id: sid, username: d.username, name: d.name, at: d.at || now, lastLogin: now, classId: d.classId || '' };
        });
      });
    }).catch(function (e) {
      if (CRED_ERR.test((e && e.code) || '')) return null;
      throw new Error(authMsg(e));
    });
  };

  // Trae el progreso de la cuenta ya autenticada (antes de entrar a la app) para no pisarlo con datos vacíos
  FB.pull = function () {
    if (FB.role !== 'student' || !FB.sid) return Promise.resolve();
    var job = db('progress').where('sid', '==', FB.sid).get().then(function (snap) {
      var touched = {};
      snap.docs.forEach(function (doc) {
        var d = doc.data();
        remote[d.key] = remote[d.key] || {};
        remote[d.key][d.i] = d;
        touched[d.key] = 1;
      });
      Object.keys(touched).forEach(applyRemote);
    }).catch(warn('pull'));
    return Promise.race([job, new Promise(function (res) { setTimeout(res, 4000); })]);
  };

  /* Cierra sesión: envía lo pendiente, borra de este dispositivo el progreso y las cuentas
   * (siguen en la nube) y cierra la sesión de Firebase. */
  function purgeLocal() {
    try {
      var rm = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && (/^arperio:(student|perio):/.test(k) || /^arperio_meta:(student|perio):/.test(k))) rm.push(k);
      }
      rm.forEach(function (k) { localStorage.removeItem(k); });
      localStorage.removeItem(ROLE_KEY);
      if (FB.ctx) {   // contenido de una clase: se quita del dispositivo (el general del administrador se conserva)
        Object.keys(SHARED_KEYS).forEach(function (k) { ldel(k); delMeta(k); });
        localStorage.setItem(STAMP_KEY, 'none');
        try { Content.reload(); RadioBank.reload(); } catch (e) {}
      }
      if (Accounts.all().length) { Accounts.data.list = []; Accounts.save(); }
    } catch (e) { console.warn('[FB] purge', e); }
  }
  FB.logout = function () {
    return flushAll().then(function () {
      purgeLocal();
      return FB.auth.signOut();
    }).catch(warn('logout'));
  };

  /* ============================ Gestión de cuentas (docente) ============================ */

  function auxAuth() {
    var app;
    try { app = firebase.app('aux'); } catch (e) { app = firebase.initializeApp(cfg, 'aux'); }
    return app.auth();
  }
  // Crea el usuario de Auth en una app secundaria para no cerrar la sesión del docente
  function createAuthUser(email, pass) {
    var a = auxAuth();
    return a.setPersistence(firebase.auth.Auth.Persistence.NONE)
      .then(function () { return a.createUserWithEmailAndPassword(email, pass); })
      .then(function (cred) { var uid = cred.user.uid; return a.signOut().then(function () { return uid; }); });
  }
  var needTeacher = function () { return Promise.resolve({ error: 'Solo el docente con sesión iniciada puede hacer esto.' }); };

  FB.createStudent = function (p) {
    if (FB.role !== 'teacher') return needTeacher();
    var cid = FB.admin ? (p.classId || '') : FB.classId;
    if (!cid) return Promise.resolve({ error: 'Elige la clase del estudiante.' });
    var key = p.username.toLowerCase();
    return db('usernames').doc(key).get().then(function (s) {
      if (s.exists) return { error: 'Ese usuario ya existe. Elige otro.' };
      var sid = 'sa-' + rid(), email = sid + '@arperio.app', now = Date.now();
      return createAuthUser(email, p.password).then(function (uid) {
        var b = FB.db.batch();
        b.set(db('students').doc(sid), { username: p.username, name: p.name, authEmail: email, at: now, lastLogin: null, classId: cid });
        b.set(db('usernames').doc(key), { email: email, sid: sid });
        b.set(db('links').doc(uid), { studentId: sid, classId: cid });
        if (FB.admin) b.set(db('public').doc('config'), { hasAccounts: true }, { merge: true });
        return b.commit().then(function () {
          return { acc: { id: sid, username: p.username, name: p.name, at: now, lastLogin: null, classId: cid } };
        });
      });
    }).catch(function (e) { return { error: authMsg(e) }; });
  };

  // Firebase no deja cambiar la contraseña de otro usuario desde el navegador:
  // se crea un acceso nuevo para la misma ficha y se revoca el anterior (el progreso se conserva).
  FB.resetStudentPassword = function (acc, password) {
    if (FB.role !== 'teacher') return needTeacher();
    var email = acc.id + '-' + rid() + '@arperio.app';
    return createAuthUser(email, password).then(function (uid) {
      var q = db('links').where('studentId', '==', acc.id);
      if (!FB.admin) q = q.where('classId', '==', FB.classId);
      return q.get().then(function (snap) {
        var b = FB.db.batch();
        snap.docs.forEach(function (d) { b['delete'](d.ref); });
        b.set(db('links').doc(uid), { studentId: acc.id, classId: acc.classId || '' });
        b.update(db('students').doc(acc.id), { authEmail: email });
        b.set(db('usernames').doc(acc.username.toLowerCase()), { email: email, sid: acc.id });
        return b.commit();
      });
    }).then(function () { return { ok: true }; })
      .catch(function (e) { return { error: authMsg(e) }; });
  };

  FB.updateStudent = function (id, patch) {
    if (FB.role !== 'teacher') return Promise.resolve();
    return db('students').doc(id).update(patch).catch(warn('updateStudent'));
  };

  /* ================= Solicitudes de cuenta (autoservicio del estudiante) ================= */

  FB.requests = [];
  function auxApp() {
    try { return firebase.app('aux'); } catch (e) { return firebase.initializeApp(cfg, 'aux'); }
  }

  // Estudiante: pide una cuenta. El usuario de Auth se crea en una app secundaria (no toca la
  // sesión actual), se reserva el nombre de usuario y queda una solicitud PENDIENTE: no puede
  // entrar hasta que el docente la apruebe (el vínculo links/{uid} solo lo crea el docente).
  FB.registerStudent = function (p) {
    var key = p.username.toLowerCase();
    if (!p.classId) return Promise.resolve({ error: 'Elige a tu docente.' });
    return Promise.all([db('usernames').doc(key).get(), db('reservations').doc(key).get()]).then(function (r) {
      if (r[0].exists || r[1].exists) return { error: 'Ese usuario ya existe. Elige otro.' };
      var email = 'rq-' + rid() + '@arperio.app', app = auxApp(), a = app.auth();
      return a.setPersistence(firebase.auth.Auth.Persistence.NONE)
        .then(function () { return a.createUserWithEmailAndPassword(email, p.password); })
        .then(function (cred) {
          var uid = cred.user.uid, adb = app.firestore(), b = adb.batch();
          b.set(adb.collection('reservations').doc(key), { uid: uid });
          b.set(adb.collection('requests').doc(uid), {
            firstName: p.firstName, lastName: p.lastName, name: p.firstName + ' ' + p.lastName,
            username: p.username, usernameKey: key, classId: p.classId, email: email, at: Date.now(), status: 'pending',
          });
          return b.commit()
            .then(function () { return a.signOut(); })
            .then(function () { return { ok: true }; })
            .catch(function (e) { return cred.user['delete']().catch(noop).then(function () { throw e; }); });
        });
    }).catch(function (e) { return { error: authMsg(e) }; });
  };

  // Docente: acepta la solicitud → ficha + usuario + vínculo (a partir de ahí el estudiante puede entrar)
  FB.approveRequest = function (rq) {
    if (FB.role !== 'teacher') return needTeacher();
    return db('usernames').doc(rq.usernameKey).get().then(function (u) {
      if (u.exists) return { error: 'Ese usuario ya existe entre las cuentas del curso.' };
      var sid = 'sa-' + rid(), now = Date.now(), b = FB.db.batch();
      var cid = rq.classId || '';
      b.set(db('students').doc(sid), { username: rq.username, name: rq.name, authEmail: rq.email, at: now, lastLogin: null, classId: cid });
      b.set(db('usernames').doc(rq.usernameKey), { email: rq.email, sid: sid });
      b.set(db('links').doc(rq.uid), { studentId: sid, classId: cid });
      if (FB.admin) b.set(db('public').doc('config'), { hasAccounts: true }, { merge: true });
      b['delete'](db('requests').doc(rq.uid));
      b['delete'](db('reservations').doc(rq.usernameKey));
      return b.commit().then(function () {
        return { acc: { id: sid, username: rq.username, name: rq.name, at: now, lastLogin: null, classId: cid } };
      });
    }).catch(function (e) { return { error: authMsg(e) }; });
  };

  FB.rejectRequest = function (rq) {
    if (FB.role !== 'teacher') return needTeacher();
    var b = FB.db.batch();
    b['delete'](db('requests').doc(rq.uid));
    b['delete'](db('reservations').doc(rq.usernameKey));
    return b.commit().then(function () { return { ok: true }; })
      .catch(function (e) { return { error: authMsg(e) }; });
  };

  /* ================= Administración: clases y docentes (solo administrador) ================= */

  var needAdmin = function () { return Promise.resolve({ error: 'Solo el administrador puede hacer esto.' }); };
  FB.className = function (cid) {
    if (!cid) return 'Sin clase';
    var c = FB.classes.filter(function (x) { return x.id === cid; })[0];
    return c ? c.name : 'Clase eliminada';
  };
  FB.loadClasses = function () {
    return db('classes').get().then(function (s) {
      FB.classes = s.docs.map(function (d) { var x = d.data(); return { id: d.id, name: x.name || '', teacher: x.teacher || '', at: x.at || 0 }; })
        .sort(function (a, b) { return a.at - b.at; });
      return FB.classes;
    }).catch(function () { return FB.classes; });
  };

  // Crea un docente: cuenta de Auth (correo + contraseña) + su clase. El docente entra por «Acceso docente».
  FB.createInstructor = function (p) {
    if (!FB.admin) return needAdmin();
    var cid = 'cl-' + rid(), now = Date.now();
    return createAuthUser(String(p.email).trim(), p.password).then(function (uid) {
      var b = FB.db.batch();
      b.set(db('classes').doc(cid), { name: p.className, teacher: p.name, at: now });
      b.set(db('instructors').doc(uid), { name: p.name, email: String(p.email).trim(), classId: cid, at: now });
      return b.commit().then(function () { return { ok: true, classId: cid }; });
    }).catch(function (e) { return { error: authMsg(e) }; });
  };
  FB.createClass = function (name) {
    if (!FB.admin) return needAdmin();
    return db('classes').doc('cl-' + rid()).set({ name: name, teacher: '', at: Date.now() })
      .then(function () { return { ok: true }; }).catch(function (e) { return { error: authMsg(e) }; });
  };
  FB.renameClass = function (cid, name) {
    if (!FB.admin) return needAdmin();
    return db('classes').doc(cid).update({ name: name }).then(function () { return { ok: true }; })
      .catch(function (e) { return { error: authMsg(e) }; });
  };
  FB.deleteClass = function (cid) {
    if (!FB.admin) return needAdmin();
    var b = FB.db.batch();
    b['delete'](db('classes').doc(cid));
    FB.instructors.filter(function (i) { return i.classId === cid; }).forEach(function (i) { b['delete'](db('instructors').doc(i.uid)); });
    return b.commit().then(function () { return { ok: true }; }).catch(function (e) { return { error: authMsg(e) }; });
  };

  // Contexto de contenido del administrador: qué clase está viendo/editando (''= contenido general original)
  FB.setContext = function (cid) {
    if (!FB.admin) return Promise.resolve({ ok: true });
    cid = cid || '';
    if (cid === (FB.ctx || '')) return Promise.resolve({ ok: true });
    return flushAll().then(secureContext).then(function (res) {
      if (!res.ok) {
        return { error: 'No se pudo guardar el contenido actual (sin conexión o sin espacio). Para no perderlo no se cambió de perfil; reinténtalo con conexión.' };
      }
      FB.ctx = cid;
      try { localStorage.setItem(CTX_KEY, FB.ctx); localStorage.setItem(STAMP_KEY, 'c:' + FB.ctx); } catch (e) {}
      Object.keys(SHARED_KEYS).forEach(function (k) {
        var r = assemble(remoteKeyOf(k)), st = r ? null : stashGet(FB.ctx, k);
        try {
          if (r) { lset(k, r.data); setMeta(k, r.ts); }
          else if (st) { lset(k, st); FB.push(k, st); }   // recupera la copia local y la sube
          else { ldel(k); delMeta(k); }
        } catch (e) {}
        refreshModel(k);
      });
      return { ok: true, local: res.local };
    });
  };

  // Copia el contenido (casos, radiografías…) de una clase a otra (p. ej. del general a la clase de un docente)
  FB.copyContent = function (fromCid, toCid) {
    if (!FB.admin) return needAdmin();
    var jobs = [];
    Object.keys(SHARED_KEYS).forEach(function (k) {
      var r = assemble(ctxKeyFor(k, fromCid));
      if (!r) return;
      var rk = ctxKeyFor(k, toCid), parts = chunks(r.data), ts = Date.now(), old = remoteN[rk] || 0;
      parts.forEach(function (data, i) {
        var d = { key: rk, i: i, n: parts.length, ts: ts, data: data };
        if (toCid) d.cls = toCid;
        jobs.push(db('shared').doc(docId(rk, i)).set(d));
      });
      for (var j = parts.length; j < old; j++) jobs.push(db('shared').doc(docId(rk, j))['delete']());
    });
    return Promise.all(jobs).then(function () { return { ok: true, copied: jobs.length > 0 }; })
      .catch(function (e) { return { error: authMsg(e) }; });
  };

  // Cambia de clase a un estudiante (ficha, vínculo y progreso)
  FB.assignStudentClass = function (acc, cid) {
    if (!FB.admin) return needAdmin();
    return Promise.all([db('links').where('studentId', '==', acc.id).get(), db('progress').where('sid', '==', acc.id).get()])
      .then(function (r) {
        var b = FB.db.batch();
        b.update(db('students').doc(acc.id), { classId: cid || '' });
        r[0].docs.forEach(function (d) { b.update(d.ref, { classId: cid || '' }); });
        r[1].docs.forEach(function (d) { b.update(d.ref, { cls: cid || '' }); });
        return b.commit();
      }).then(function () { return { ok: true }; }).catch(function (e) { return { error: authMsg(e) }; });
  };

  FB.setPublicConfig = function (patch) {
    if (!FB.admin) return Promise.resolve();
    return db('public').doc('config').set(patch, { merge: true }).catch(warn('setPublicConfig'));
  };

  FB.deleteStudent = function (acc) {
    if (FB.role !== 'teacher') return Promise.resolve();
    var sid = acc.id;
    var ql = db('links').where('studentId', '==', sid), qp = db('progress').where('sid', '==', sid);
    if (!FB.admin) { ql = ql.where('classId', '==', FB.classId); qp = qp.where('cls', '==', FB.classId); }
    return Promise.all([ql.get(), qp.get()]).then(function (r) {
      var refs = [];
      r[0].docs.forEach(function (d) { refs.push(d.ref); });
      r[1].docs.forEach(function (d) { refs.push(d.ref); });
      refs.push(db('students').doc(sid), db('usernames').doc(acc.username.toLowerCase()));
      var jobs = [];
      for (var i = 0; i < refs.length; i += 400) {
        var b = FB.db.batch();
        refs.slice(i, i + 400).forEach(function (ref) { b.delete(ref); });
        jobs.push(b.commit());
      }
      return Promise.all(jobs);
    }).then(function () {
      if (!FB.admin) return null;
      return db('students').limit(1).get().then(function (s) { return FB.setPublicConfig({ hasAccounts: !s.empty }); });
    }).catch(warn('deleteStudent'));
  };
})();
