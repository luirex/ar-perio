/* AR PERIO — views/curettage.js · Simulador de raspado y alisado radicular (RAR)
 * con cureta Gracey. Escena 3D propia: raíz con cálculo (mapa de densidad),
 * encía translúcida, cureta Gracey y evaluación final. */

const RAR_CASES = [
  { id: "gingivitis", label: "Gingivitis · cálculo supragingival y surco ≤ 3 mm", pd: 3, load: 0.55, sup: 1 },
  { id: "moderada", label: "Periodontitis moderada · bolsa de 5 mm", pd: 5.5, load: 0.8, sup: 0.7 },
  { id: "avanzada", label: "Periodontitis avanzada · bolsa de 8 mm", pd: 8, load: 1, sup: 0.5 },
];

/* Selección de cureta Gracey según la superficie (anterior = 1/2, 3/4, 5/6). */
const GRACEY = [
  { id: "5-6", label: "Gracey 5/6 · anteriores y premolares (todas las caras)", ok: true },
  { id: "7-8", label: "Gracey 7/8 · posteriores, caras vestibular y lingual", ok: false },
  { id: "11-12", label: "Gracey 11/12 · posteriores, cara mesial", ok: false },
  { id: "13-14", label: "Gracey 13/14 · posteriores, cara distal", ok: false },
];

const RAR_GW = 144, RAR_GH = 288;          // celdas del mapa (circunferencia × longitud)
const RAR_YMIN = -14, RAR_YMAX = 4;        // mm cubiertos por el mapa de cálculo
const RAR_R = 3.1;                         // radio de la raíz (mm)

function buildCurettageWorkspace(parent) {
  const T = window.THREE;
  const st = {
    caseId: "moderada", gracey: "5-6", angle: 70, pressure: 2, // 1 ligera · 2 moderada · 3 firme
    strokes: 0, trauma: 0, wrong: 0, burnished: 0, finished: false,
  };
  const root = html(`
  <div class="probe-layout">
    <div class="viewer-frame">
      <div class="viewer-host" id="rar-viewer"></div>
      <div class="viewer-overlay-instr">
        <span class="oi-title">${icon("hand", 14)} Raspa con la cureta</span>
        Arrastra <b>sobre la raíz</b> para raspar: el trazo de trabajo es <b>hacia la corona (arriba)</b>; hacia abajo solo insertas.<br>
        Arrastra fuera del diente para girar la cámara.
      </div>
    </div>
    <aside class="probe-side">
      <div class="card pad" id="rar-hud"></div>
      <div class="card pad" id="rar-ctl"></div>
    </aside>
  </div>`);
  parent.appendChild(root);
  bindViewerFullscreen($(".viewer-frame", root));
  const host = $("#rar-viewer", root);

  /* ------------------------------ Datos ------------------------------ */
  const dens = new Float32Array(RAR_GW * RAR_GH);  // cálculo 0..1
  const burn = new Uint8Array(RAR_GW * RAR_GH);    // 1 = pulido (bruñido), no removido
  const yOfRow = (r) => RAR_YMAX - (r / (RAR_GH - 1)) * (RAR_YMAX - RAR_YMIN);
  const rowOfY = (y) => Math.round(((RAR_YMAX - y) / (RAR_YMAX - RAR_YMIN)) * (RAR_GH - 1));
  let total0 = 1;

  const genDeposits = () => {
    const c = RAR_CASES.find((x) => x.id === st.caseId);
    dens.fill(0); burn.fill(0);
    let seed = 7 + c.pd * 13;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const blobs = Math.round(26 * c.load) + 6;
    for (let b = 0; b < blobs; b++) {
      const sub = rnd() > 0.15 * c.sup;
      const y = sub ? -rnd() * (c.pd - 0.4) : rnd() * 1.6;
      const cu = rnd() * RAR_GW;
      // más cálculo en las caras proximales (u≈0.25 y 0.75)
      const cx = rnd() < 0.55 ? (rnd() < 0.5 ? 0.25 : 0.75) * RAR_GW + (rnd() - 0.5) * 20 : cu;
      const rw = 5 + rnd() * 9 * c.load, rh = 6 + rnd() * 14 * c.load, amp = 0.55 + rnd() * 0.45;
      const r0 = rowOfY(y);
      for (let dr = -rh; dr <= rh; dr++) for (let dc = -rw; dc <= rw; dc++) {
        const d = Math.hypot(dc / rw, dr / rh);
        if (d > 1) continue;
        const r = r0 + Math.round(dr), cc = (((Math.round(cx + dc)) % RAR_GW) + RAR_GW) % RAR_GW;
        if (r < 0 || r >= RAR_GH) continue;
        const yy = yOfRow(r);
        if (yy < -c.pd) continue; // no hay cálculo bajo el epitelio de unión
        const i = r * RAR_GW + cc;
        dens[i] = Math.min(1, Math.max(dens[i], amp * (1 - d * d) * (0.75 + 0.25 * rnd())));
      }
    }
    total0 = dens.reduce((a, v) => a + v, 0) || 1;
  };

  /* ------------------------------ Escena ------------------------------ */
  let renderer, scene, camera, controls, rootMesh, gingiva, curette, raf = 0, ray, texCanvas, tex, bump;
  let dirty = true, disposed = false;
  const pd = () => RAR_CASES.find((x) => x.id === st.caseId).pd;

  const buildCurette = () => {
    const g = new T.Group();
    const steel = new T.MeshStandardMaterial({ color: 0xc9ced6, metalness: 0.85, roughness: 0.28 });
    const handleM = new T.MeshStandardMaterial({ color: 0x3a4250, metalness: 0.3, roughness: 0.5 });
    // Todo se modela con la punta en el origen y el mango hacia +Y (se orienta luego)
    const blade = new T.Mesh(new T.CylinderGeometry(0.42, 0.42, 3.4, 16, 1, false, 0, Math.PI), steel);
    blade.scale.set(1, 1, 0.55); blade.position.y = 1.7; g.add(blade);
    const tip = new T.Mesh(new T.SphereGeometry(0.42, 12, 8, 0, Math.PI, 0, Math.PI), steel);
    tip.scale.set(1, 1, 0.55); tip.rotation.x = Math.PI; tip.position.y = 0; g.add(tip);
    const shank = new T.Mesh(new T.CylinderGeometry(0.34, 0.4, 14, 10), steel);
    shank.position.set(0.2, 10.2, 0); shank.rotation.z = -0.045; g.add(shank);    // tallo terminal
    const shank2 = new T.Mesh(new T.CylinderGeometry(0.4, 0.4, 14, 10), steel);
    shank2.position.set(0.7, 23, 0); g.add(shank2);
    const handle = new T.Mesh(new T.CylinderGeometry(0.95, 0.95, 20, 6), handleM);
    handle.position.set(0.7, 40, 0); g.add(handle);
    for (let i = 0; i < 10; i++) {
      const rib = new T.Mesh(new T.TorusGeometry(0.97, 0.12, 6, 12), handleM);
      rib.rotation.x = Math.PI / 2; rib.position.set(0.7, 31.5 + i * 1.8, 0); g.add(rib);
    }
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    return g;
  };

  const paintTexture = () => {
    const ctx = texCanvas.getContext("2d");
    const img = ctx.createImageData(RAR_GW, RAR_GH);
    const d = img.data;
    for (let i = 0; i < dens.length; i++) {
      const v = dens[i], b = burn[i];
      const n = ((i * 2654435761) >>> 0) / 4294967296 * 0.04;
      // cemento/dentina: marfil; cálculo: ocre → marrón oscuro
      const k = Math.min(1, v * 1.25);
      const r = 232 * (1 - k) + (b ? 120 : 92) * k, gC = 218 * (1 - k) + (b ? 100 : 66) * k, bC = 188 * (1 - k) + (b ? 60 : 34) * k;
      d[i * 4] = r * (1 - n); d[i * 4 + 1] = gC * (1 - n); d[i * 4 + 2] = bC * (1 - n); d[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    tex.needsUpdate = true;
    // bump: el cálculo sobresale
    const bctx = bump.image.getContext("2d");
    const bi = bctx.createImageData(RAR_GW, RAR_GH);
    for (let i = 0; i < dens.length; i++) {
      const g2 = 40 + dens[i] * (burn[i] ? 90 : 215);
      bi.data[i * 4] = bi.data[i * 4 + 1] = bi.data[i * 4 + 2] = g2; bi.data[i * 4 + 3] = 255;
    }
    bctx.putImageData(bi, 0, 0); bump.needsUpdate = true;
  };
  const b2 = (i) => ((i * 40503) >>> 0) % 7 === 0;

  const initScene = () => {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputEncoding = T.sRGBEncoding;
    renderer.shadowMap.enabled = true;
    const cv = renderer.domElement;
    cv.style.cssText = "width:100%;height:100%;display:block;touch-action:none";
    const wrap = html('<div class="viewer3d" style="touch-action:none"></div>');
    wrap.appendChild(cv); host.appendChild(wrap);
    scene = new T.Scene();
    scene.background = new T.Color(0x14202b);
    camera = new T.PerspectiveCamera(32, 1, 1, 800);
    camera.position.set(0, -4, 46);
    controls = new T.OrbitControls(camera, cv);
    controls.target.set(0, -4, 0);
    controls.enableDamping = true; controls.minDistance = 16; controls.maxDistance = 120; controls.enablePan = false;
    scene.add(new T.HemisphereLight(0xffffff, 0x445566, 0.9));
    const dl = new T.DirectionalLight(0xffffff, 0.9); dl.position.set(30, 40, 50); scene.add(dl);
    const dl2 = new T.DirectionalLight(0x9fc4ff, 0.35); dl2.position.set(-40, 10, -30); scene.add(dl2);

    texCanvas = document.createElement("canvas"); texCanvas.width = RAR_GW; texCanvas.height = RAR_GH;
    tex = new T.CanvasTexture(texCanvas); tex.encoding = T.sRGBEncoding;
    tex.magFilter = T.LinearFilter; tex.minFilter = T.LinearFilter; tex.wrapS = T.RepeatWrapping;
    const bc = document.createElement("canvas"); bc.width = RAR_GW; bc.height = RAR_GH;
    bump = new T.CanvasTexture(bc); bump.minFilter = T.LinearFilter; bump.wrapS = T.RepeatWrapping;

    // Diente: raíz (mapa de cálculo) + corona
    const prof = [];
    for (let i = 0; i <= 28; i++) {
      const y = RAR_YMIN + (i / 28) * (RAR_YMAX - RAR_YMIN);
      const t = (y - RAR_YMIN) / (RAR_YMAX - RAR_YMIN);
      prof.push(new T.Vector2(Math.max(0.15, RAR_R * (0.22 + 0.78 * Math.pow(t, 0.55))), y));
    }
    const rg = new T.LatheGeometry(prof, 96);
    rootMesh = new T.Mesh(rg, new T.MeshStandardMaterial({ map: tex, bumpMap: bump, bumpScale: 2.2, roughness: 0.75 }));
    rootMesh.name = "raiz";
    scene.add(rootMesh);
    const crown = new T.Mesh(
      new T.CylinderGeometry(RAR_R * 0.92, RAR_R, 11, 48, 1, true).translate(0, RAR_YMAX + 5.5, 0),
      new T.MeshStandardMaterial({ color: 0xf6f1e6, roughness: 0.35 }));
    crown.material.side = T.DoubleSide;
    const cap = new T.Mesh(new T.SphereGeometry(RAR_R * 0.92, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, RAR_YMAX + 11, 0), crown.material);
    scene.add(crown, cap);

    rebuildTissue();
    curette = buildCurette(); curette.scale.setScalar(0.6); curette.visible = false; scene.add(curette);
    ray = new T.Raycaster();
    genDeposits(); paintTexture();
    bindPointer(cv);
    const resize = () => {
      const w = host.clientWidth || 600, h = host.clientHeight || 500;
      renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(host); resize();
    const loop = () => {
      if (disposed) return;
      raf = requestAnimationFrame(loop);
      if (dirty) { paintTexture(); dirty = false; }
      controls.update();
      renderer.render(scene, camera);
    };
    loop();
  };

  let boneMesh;
  const rebuildTissue = () => {
    [gingiva, boneMesh].forEach((m) => { if (m) { scene.remove(m); m.geometry.dispose(); } });
    const depth = pd();
    const top = 1.2, bot = -(depth + 1.5);
    gingiva = new T.Mesh(new T.CylinderGeometry(RAR_R + 1.7, RAR_R + 1.7, top - bot, 64, 1, true).translate(0, (top + bot) / 2, 0),
      new T.MeshStandardMaterial({ color: 0xe58a95, transparent: true, opacity: 0.3, roughness: 0.6, side: T.DoubleSide, depthWrite: false }));
    boneMesh = new T.Mesh(new T.CylinderGeometry(RAR_R + 1.7, RAR_R + 1.7, 5, 64, 1, false).translate(0, bot - 2.5, 0),
      new T.MeshStandardMaterial({ color: 0xd8b9a0, roughness: 0.9 }));
    scene.add(gingiva, boneMesh);
  };

  /* ------------------------- Interacción de raspado ------------------------- */
  let scraping = false, last = null, acc = 0, lastTrauma = 0, strokeUp = 0;
  const hit = (ev, cv) => {
    const r = cv.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
    const h = ray.intersectObject(rootMesh)[0];
    return h && h.point.y < RAR_YMAX - 0.2 ? h : null;
  };
  const placeCurette = (h) => {
    const p = h.point, n = h.face ? h.point.clone().setY(0).normalize() : new T.Vector3(0, 0, 1);
    curette.visible = true;
    curette.position.copy(p);
    // el mango se inclina hacia fuera y arriba según la angulación de la hoja (0° = pegada a la raíz, 90° = abierta)
    const up = new T.Vector3(0, 1, 0), tangent = new T.Vector3().crossVectors(up, n).normalize();
    const open = T.MathUtils.degToRad(Math.max(5, Math.min(95, st.angle)) * 0.45);
    const dir = up.clone().applyAxisAngle(tangent, -open).applyAxisAngle(n, -0.55).normalize();
    curette.quaternion.setFromUnitVectors(up, dir);
    curette.rotateY(Math.atan2(n.x, n.z));
  };
  const scrapeAt = (h, dyUp, dx) => {
    const c = RAR_CASES.find((x) => x.id === st.caseId);
    const y = h.point.y, a = Math.atan2(h.point.z, h.point.x);
    const col0 = ((a / (2 * Math.PI) + 1) % 1) * RAR_GW, row0 = rowOfY(y);
    const w = 1 + 0.4 * st.pressure;                 // ancho efectivo (mm → celdas)
    const rc = (w / (2 * Math.PI * RAR_R)) * RAR_GW * 2.2, rr = (w / (RAR_YMAX - RAR_YMIN)) * RAR_GH * 1.6;
    const okAngle = st.angle >= 60 && st.angle <= 80, loose = (st.angle >= 45 && st.angle < 60) || (st.angle > 80 && st.angle <= 85);
    const dir = Math.max(0, dyUp) + 0.3 * Math.abs(dx);
    const press = st.pressure === 1 ? 0.25 : st.pressure === 2 ? 1 : 1.5;
    let rate = (okAngle ? 1 : loose ? 0.4 : 0) * press * dir * 0.9;
    const bruñir = st.angle < 45 && dir > 0;
    const injure = st.angle > 85 || (y < -c.pd + 0.1 && dir > 0.01);
    if (injure && performance.now() - lastTrauma > 700) {
      lastTrauma = performance.now(); st.trauma++;
      Student.logError("curetaje-trauma-tisular");
      flash(y < -c.pd ? "Pasaste el fondo del surco: lesión del epitelio de unión" : "Hoja demasiado abierta (> 85°): riesgo de cortar el tejido");
    }
    if (st.gracey !== "5-6") rate *= 0.25;           // cureta inadecuada: mala adaptación
    let removed = 0;
    for (let dr = -Math.ceil(rr); dr <= Math.ceil(rr); dr++) for (let dc = -Math.ceil(rc); dc <= Math.ceil(rc); dc++) {
      if (Math.hypot(dc / rc, dr / rr) > 1) continue;
      const r = row0 + dr, cc = (((Math.round(col0 + dc)) % RAR_GW) + RAR_GW) % RAR_GW;
      if (r < 0 || r >= RAR_GH) continue;
      const i = r * RAR_GW + cc;
      if (dens[i] <= 0) continue;
      if (bruñir) { if (!burn[i]) { burn[i] = 1; st.burnished++; } dens[i] = Math.max(0.3, dens[i] * 0.97); dirty = true; continue; }
      const rem = Math.min(dens[i], rate * 0.35 * (burn[i] ? 0.45 : 1));
      if (rem > 0) { dens[i] -= rem; removed += rem; if (dens[i] < 0.02) { dens[i] = 0; burn[i] = 0; } dirty = true; }
    }
    if (bruñir && !st._burnMsg) { st._burnMsg = 1; flash("Ángulo < 45°: bruñes el cálculo en vez de removerlo. Abre la hoja a 60–80°."); setTimeout(() => (st._burnMsg = 0), 4000); }
    if (removed > 0.02 && navigator.vibrate) navigator.vibrate(8);
    return removed;
  };
  let flashT = 0;
  const flash = (msg) => {
    const el = $("#rar-msg", root); if (!el) return;
    el.textContent = msg; el.style.opacity = 1;
    clearTimeout(flashT); flashT = setTimeout(() => (el.style.opacity = 0), 2600);
  };
  const bindPointer = (cv) => {
    cv.addEventListener("pointerdown", (ev) => {
      if (st.finished || ev.button !== 0) return;
      const h = hit(ev, cv);
      if (!h) return;
      controls.enabled = false; scraping = true; last = h.point.clone(); strokeUp = 0;
      cv.setPointerCapture(ev.pointerId); placeCurette(h);
      if (st.gracey !== "5-6" && !st._wrong) { st._wrong = 1; st.wrong++; Student.logError("curetaje-cureta-incorrecta"); flash("Cureta inadecuada para esta superficie: la hoja no se adapta"); }
    });
    cv.addEventListener("pointermove", (ev) => {
      if (!scraping) { const h = hit(ev, cv); if (h) { placeCurette(h); cv.style.cursor = "crosshair"; } else { curette.visible = false; cv.style.cursor = ""; } return; }
      const h = hit(ev, cv);
      if (!h) return;
      const dy = h.point.y - last.y, dx = h.point.distanceTo(new T.Vector3(last.x, h.point.y, last.z));
      placeCurette(h);
      const steps = Math.max(1, Math.ceil(Math.hypot(dy, dx) / 0.4));
      for (let s = 1; s <= steps; s++) {
        const p = last.clone().lerp(h.point, s / steps);
        scrapeAt({ point: p }, dy / steps, dx / steps);
      }
      if (dy > 0) strokeUp += dy;
      last = h.point.clone();
      updateHud();
    });
    const end = () => {
      if (!scraping) return;
      scraping = false; controls.enabled = true;
      if (strokeUp > 0.8) { st.strokes++; updateHud(); }
    };
    cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
    cv.addEventListener("pointerleave", () => { if (!scraping) curette.visible = false; });
  };

  /* ------------------------------ HUD y controles ------------------------------ */
  const metrics = () => {
    let left = 0, smooth = 0, n = 0;
    for (let i = 0; i < dens.length; i++) { left += dens[i]; if (dens[i] > 0 || burn[i]) smooth++; n++; }
    const removed = Math.max(0, Math.min(100, Math.round((1 - left / total0) * 100)));
    return { removed, residual: Math.round(left * 10) / 10 };
  };
  const hud = $("#rar-hud", root);
  hud.innerHTML = `
    <div class="panel-title">${icon("crosshair", 15)} Raspado y alisado radicular</div>
    <p class="hud-depth">Cálculo removido: <span class="hud-value" id="rar-pct">0</span> %</p>
    <div class="rar-bar"><i id="rar-bar-i"></i></div>
    <div class="hud-chips" id="rar-chips"></div>
    <p class="hud-site" id="rar-rough">Superficie: <span class="hud-site-name">rugosa</span></p>
    <p class="hint" id="rar-msg" style="min-height:2.6em;opacity:0;transition:opacity .25s;color:var(--rose,#e11d48)"></p>
    <button class="btn primary block" id="rar-finish">${icon("check-circle", 16)} Finalizar y evaluar</button>
    <div id="rar-result"></div>`;
  const updateHud = () => {
    const m = metrics();
    $("#rar-pct", hud).textContent = m.removed;
    $("#rar-bar-i", hud).style.width = m.removed + "%";
    $(".hud-site-name", $("#rar-rough", hud)).textContent = m.removed >= 95 ? "lisa y dura (alisada)" : m.removed >= 60 ? "poco rugosa" : "rugosa (cálculo presente)";
    $("#rar-chips", hud).innerHTML = [
      [`${st.strokes} trazos`, "teal"],
      [`${st.trauma} lesiones tisulares`, st.trauma ? "rose-strong" : "slate"],
      [`${st.burnished} zonas bruñidas`, st.burnished ? "amber" : "slate"],
    ].map(([l, c]) => `<span class="chip ${c}">${l}</span>`).join("");
  };
  const ctl = $("#rar-ctl", root);
  const paintCtl = () => {
    ctl.innerHTML = `
      <div class="panel-title">${icon("waves", 15)} Caso clínico</div>
      <select class="select" id="rar-case">${RAR_CASES.map((c) => `<option value="${c.id}" ${c.id === st.caseId ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select>
      <hr class="sep">
      <div class="panel-title">${icon("target", 15)} Instrumento</div>
      <select class="select" id="rar-gracey">${GRACEY.map((g) => `<option value="${g.id}" ${g.id === st.gracey ? "selected" : ""}>${esc(g.label)}</option>`).join("")}</select>
      <p class="hint">El modelo es un incisivo (diente anterior): elige la cureta correcta para la superficie.</p>
      <label class="field"><span>Angulación de la hoja: <b id="rar-ang-v">${st.angle}°</b></span>
        <input type="range" min="0" max="95" step="1" value="${st.angle}" id="rar-ang"></label>
      <p class="hint">Inserción con la hoja casi cerrada (0–10°); trabajo a <b>60–80°</b>. &lt; 45° bruñe el cálculo; &gt; 85° lesiona el tejido.</p>
      <div class="ctl-row"><span class="ctl-label">Presión lateral</span>
        <span class="seg" id="rar-press">${[["1", "Ligera"], ["2", "Moderada"], ["3", "Firme"]].map(([v, l]) => `<button class="btn tiny ${+v === st.pressure ? "primary" : "outline"}" data-p="${v}">${l}</button>`).join("")}</span></div>
      <p class="hint">Ligera: solo exploras. Moderada/firme: remueves el cálculo.</p>
      <div class="ctl-row"><span class="ctl-label">Encía translúcida</span><span id="rar-tr-slot"></span></div>
      <hr class="sep">
      <div class="panel-title">${icon("camera", 15)} Vistas</div>
      <div class="view-btns" id="rar-views">
        ${[["Vestibular", 0], ["Mesial", 90], ["Lingual", 180], ["Distal", 270]].map(([l, a]) => `<button class="btn small outline" data-rot="${a}">${l}</button>`).join("")}
      </div>
      <button class="btn small outline block mt" id="rar-reset">${icon("rotate-ccw", 13)} Reiniciar caso</button>`;
    $("#rar-case", ctl).onchange = (e) => { st.caseId = e.target.value; reset(); };
    $("#rar-gracey", ctl).onchange = (e) => { st.gracey = e.target.value; st._wrong = 0; };
    $("#rar-ang", ctl).oninput = (e) => { st.angle = +e.target.value; $("#rar-ang-v", ctl).textContent = st.angle + "°"; };
    $("#rar-press", ctl).onclick = (e) => {
      const b = e.target.closest("[data-p]"); if (!b) return;
      st.pressure = +b.dataset.p;
      $$("#rar-press button", ctl).forEach((x) => { x.className = "btn tiny " + (+x.dataset.p === st.pressure ? "primary" : "outline"); });
    };
    $("#rar-tr-slot", ctl).appendChild(switchEl(true, (v) => { gingiva.material.opacity = v ? 0.3 : 0.88; }));
    $("#rar-views", ctl).onclick = (e) => {
      const b = e.target.closest("[data-rot]"); if (!b) return;
      const ang = T.MathUtils.degToRad(+b.dataset.rot), d = camera.position.distanceTo(controls.target);
      camera.position.set(Math.sin(ang) * d, controls.target.y, Math.cos(ang) * d);
    };
    $("#rar-reset", ctl).onclick = () => reset();
  };
  const reset = () => {
    Object.assign(st, { strokes: 0, trauma: 0, wrong: 0, burnished: 0, finished: false, _wrong: 0 });
    genDeposits(); rebuildTissue(); dirty = true; updateHud();
    $("#rar-result", hud).innerHTML = "";
  };
  $("#rar-finish", hud).onclick = () => {
    if (st.finished) return;
    st.finished = true;
    const m = metrics();
    let score = m.removed - st.trauma * 8 - st.wrong * 10 - Math.min(15, st.burnished / 30);
    score = Math.max(0, Math.min(100, Math.round(score)));
    const fb = [];
    fb.push(m.removed >= 95 ? "✔ Cálculo removido casi por completo: superficie lisa y dura." : `✘ Queda cálculo (${100 - m.removed} %): revisa las caras proximales y la zona cercana al fondo del surco.`);
    fb.push(st.trauma ? `✘ ${st.trauma} lesión(es) tisular(es): evita ángulos > 85° y no pases del fondo del surco.` : "✔ Sin trauma al epitelio de unión ni a la encía.");
    fb.push(st.wrong ? "✘ Cureta incorrecta para el diente: en anteriores usa Gracey 5/6." : "✔ Cureta Gracey correcta para un diente anterior.");
    if (st.burnished > 40) fb.push("✘ Hay zonas bruñidas: el cálculo quedó pulido y adherido; trabaja entre 60 y 80°.");
    (Student.data.curettageResults ??= []).push({ id: rid(), at: Date.now(), caseId: st.caseId, score, removed: m.removed, trauma: st.trauma, strokes: st.strokes });
    Student.data.curettageResults = Student.data.curettageResults.slice(-49);
    Student.save();
    $("#rar-result", hud).innerHTML = `<div class="card pad mt"><p class="panel-title">Evaluación: ${score}/100</p>${fb.map((f) => `<p class="hint">${esc(f)}</p>`).join("")}
      <button class="btn small outline block mt" id="rar-again">${icon("rotate-ccw", 13)} Intentar de nuevo</button></div>`;
    $("#rar-again", hud).onclick = () => reset();
  };

  paintCtl();
  try { initScene(); updateHud(); } catch (e) {
    console.error(e);
    host.innerHTML = '<div class="viewer-error">No se pudo iniciar el visor 3D (WebGL).</div>';
  }
  return {
    root,
    dispose() {
      disposed = true; cancelAnimationFrame(raf);
      try { renderer && renderer.dispose(); } catch (e) { /* noop */ }
      root.remove();
    },
  };
}
