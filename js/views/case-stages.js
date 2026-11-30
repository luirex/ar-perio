/* AR PERIO — views/case-stages.js · Casos clínicos POR ETAPAS.
 *
 * Un caso se cuenta como en la clínica: etapa a etapa (relato → imágenes →
 * preguntas). El docente lo configura entero desde el panel (etapas, textos,
 * imágenes subidas o del banco de radiografías, preguntas y retroalimentación);
 * el estudiante avanza al responder cada etapa. Los casos por etapas conviven
 * con los casos clásicos (periodontograma) en el mismo módulo «Casos clínicos». */

/* ============================== Editor (docente) ============================== */

function emptyStage(title) {
  return { id: `e-${rid()}`, title: title || "Nueva etapa", text: "", images: [], questions: [] };
}

function emptyStagedCase() {
  return {
    id: `caso-${Date.now().toString(36)}`,
    title: "Nuevo caso clínico",
    difficulty: "intermedio",
    summary: "",
    // Campos «clásicos» que usan la lista de casos, el progreso y la exportación
    patient: { age: 40, sex: "F", chiefComplaint: "", history: [], background: [], habits: [] },
    clinicalFindings: [], photos: [], radiographs: [],
    perio: { toothId: "incisivo-central-sup", sites: {}, mobility: 0 },
    conditionId: "sano", show3d: false,
    stages: [emptyStage("Presentación del caso")],
    questions: [],
    teachingPoints: [],
  };
}

function openStagedCaseEditor(body, initial, onDone) {
  const draft = initial ? structuredClone(initial) : emptyStagedCase();
  if (!draft.stages) draft.stages = [emptyStage("Presentación del caso")];
  draft.stages.forEach((s) => { s.images ??= []; s.questions ??= []; });
  const IMG_TYPES = [["foto", "Fotografía clínica"], ["radiografia", "Radiografía"], ["otra", "Otra imagen"]];

  const paint = () => {
    body.innerHTML = `
    <div class="card pad case-editor cs-editor">
      <div class="ce-head">
        <h2>${initial ? "Editar caso por etapas" : "Nuevo caso por etapas"}</h2>
        <span class="badge subtle">relato · imágenes · preguntas</span>
        <div class="ce-head-actions">
          <button class="btn small outline" data-act="cancel">${icon("x", 14)} Cancelar</button>
          <button class="btn small primary" data-act="save">${icon("save", 14)} Guardar caso</button>
        </div>
      </div>

      <section class="ce-section grid-ce-id">
        <label class="field"><span>Título</span><input class="input" data-f="title" value="${esc(draft.title)}"></label>
        <label class="field"><span>Edad</span><input class="input num" type="number" min="0" max="110" data-f="age" value="${draft.patient.age}"></label>
        <label class="field"><span>Sexo</span>
          <select class="select" data-f="sex">
            <option value="F" ${draft.patient.sex === "F" ? "selected" : ""}>Femenino</option>
            <option value="M" ${draft.patient.sex === "M" ? "selected" : ""}>Masculino</option>
          </select></label>
        <label class="field"><span>Dificultad</span>
          <select class="select" data-f="diff">
            ${[["basico", "Básico"], ["intermedio", "Intermedio"], ["avanzado", "Avanzado"]].map(([v, l]) =>
              `<option value="${v}" ${draft.difficulty === v ? "selected" : ""}>${l}</option>`).join("")}
          </select></label>
      </section>
      <section class="ce-section">
        <label class="field"><span>Presentación breve (se ve en la tarjeta del caso)</span>
          <textarea class="textarea" rows="2" data-f="summary" placeholder="«Paciente de 45 años que consulta por sangrado y movilidad dental…»">${esc(draft.summary || "")}</textarea></label>
        <div class="cs-3d-row">
          <label class="check-label"><input type="checkbox" data-f="show3d" ${draft.show3d ? "checked" : ""}> Ofrecer al estudiante el modelo 3D del caso</label>
          <select class="select small-sel" data-f="cond" ${draft.show3d ? "" : "disabled"}>
            ${PERIO_CONDITIONS.map((c) => `<option value="${c.id}" ${draft.conditionId === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}
          </select>
        </div>
      </section>

      <hr class="sep">
      <div class="row-between mb">
        <h4 class="ce-sub">${icon("stethoscope", 15)} Etapas del caso (${draft.stages.length})</h4>
        <button class="btn small outline" data-act="stage-add">${icon("plus", 13)} Añadir etapa</button>
      </div>
      <p class="hint mb">El estudiante recorre las etapas en orden. Cada etapa puede tener un relato,
      imágenes (fotos, radiografías…) y preguntas; para pasar a la siguiente debe responder las
      preguntas de la etapa actual.</p>
      <div id="cs-stages">
        ${draft.stages.map((s, si) => `
        <div class="cs-stage">
          <div class="cs-stage-head">
            <span class="badge">Etapa ${si + 1}</span>
            <input class="input" data-f="s-title" data-si="${si}" value="${esc(s.title)}" placeholder="Título de la etapa (p. ej. Anamnesis, Examen clínico, Radiografías…)">
            <button class="btn small ghost" data-act="stage-up" data-si="${si}" ${si === 0 ? "disabled" : ""} title="Subir">${icon("chevron-up", 14)}</button>
            <button class="btn small ghost" data-act="stage-down" data-si="${si}" ${si === draft.stages.length - 1 ? "disabled" : ""} title="Bajar">${icon("chevron-down", 14)}</button>
            <button class="btn small ghost danger-text" data-act="stage-del" data-si="${si}" title="Eliminar etapa">${icon("trash", 13)}</button>
          </div>
          <textarea class="textarea" rows="3" data-f="s-text" data-si="${si}" placeholder="Relato clínico de esta etapa. Un párrafo por línea; **negrita** permitida.">${esc(s.text || "")}</textarea>

          <p class="ce-mini">${icon("image", 13)} Imágenes de la etapa</p>
          <div class="cs-imgs">
            ${s.images.map((im, ii) => `
            <div class="cs-img-row">
              <img src="${im.src}" alt="" data-act="img-view" data-si="${si}" data-ii="${ii}">
              <input class="input" data-f="img-cap" data-si="${si}" data-ii="${ii}" value="${esc(im.caption || "")}" placeholder="Pie de imagen">
              <select class="select small-sel" data-f="img-type" data-si="${si}" data-ii="${ii}">
                ${IMG_TYPES.map(([v, l]) => `<option value="${v}" ${(im.type || "foto") === v ? "selected" : ""}>${l}</option>`).join("")}
              </select>
              <button class="btn small ghost danger-text" data-act="img-del" data-si="${si}" data-ii="${ii}">${icon("trash", 13)}</button>
            </div>`).join("") || '<p class="hint">Sin imágenes en esta etapa.</p>'}
          </div>
          <div class="btn-row mb">
            <button class="btn small outline" data-act="img-up" data-si="${si}">${icon("upload", 13)} Subir imágenes</button>
            <button class="btn small ghost" data-act="img-bank" data-si="${si}">${icon("image", 13)} Del banco de radiografías (${RadioBank.items.length})</button>
          </div>

          <p class="ce-mini">${icon("list-checks", 13)} Preguntas de la etapa (${s.questions.length})</p>
          ${s.questions.map((q, qi) => `
          <div class="ce-q">
            <div class="ce-q-head">
              <select class="select small-sel" data-f="q-kind" data-si="${si}" data-qi="${qi}">
                ${Object.entries(KIND_LABEL).map(([v, l]) => `<option value="${v}" ${q.kind === v ? "selected" : ""}>${l}</option>`).join("")}
              </select>
              <label class="check-label"><input type="checkbox" data-f="q-multi" data-si="${si}" data-qi="${qi}" ${q.multi ? "checked" : ""}> Respuesta múltiple</label>
              <button class="btn small ghost danger-text" data-act="q-del" data-si="${si}" data-qi="${qi}">${icon("trash", 13)}</button>
            </div>
            <input class="input" placeholder="Enunciado de la pregunta…" value="${esc(q.prompt)}" data-f="q-prompt" data-si="${si}" data-qi="${qi}">
            <div class="grid-2">
              ${q.options.map((opt, oi) => `
              <label class="qopt">
                <input type="${q.multi ? "checkbox" : "radio"}" name="csq-${si}-${qi}" data-f="q-correct" data-si="${si}" data-qi="${qi}" data-oi="${oi}" ${q.correct.includes(oi) ? "checked" : ""} title="Marcar como correcta">
                <input class="input" placeholder="Opción ${oi + 1}" value="${esc(opt)}" data-f="q-opt" data-si="${si}" data-qi="${qi}" data-oi="${oi}"></label>`).join("")}
            </div>
            <div class="btn-row">
              <button class="btn small ghost" data-act="opt-add" data-si="${si}" data-qi="${qi}" ${q.options.length >= 6 ? "disabled" : ""}>${icon("plus", 12)} Opción</button>
              <button class="btn small ghost" data-act="opt-del" data-si="${si}" data-qi="${qi}" ${q.options.length <= 2 ? "disabled" : ""}>Quitar última</button>
            </div>
            <textarea class="textarea" rows="2" placeholder="Retroalimentación: explica por qué es correcta la respuesta…" data-f="q-expl" data-si="${si}" data-qi="${qi}">${esc(q.explanation)}</textarea>
          </div>`).join("")}
          <button class="btn small outline" data-act="q-add" data-si="${si}">${icon("plus", 13)} Añadir pregunta</button>
        </div>`).join("")}
      </div>

      <hr class="sep">
      <section class="ce-section">
        <label class="field"><span>Puntos docentes (uno por línea) — se muestran al terminar el caso</span>
          <textarea class="textarea" rows="3" data-f="teach">${esc((draft.teachingPoints || []).join("\n"))}</textarea></label>
      </section>
    </div>`;
    wire($(".cs-editor", body));
  };

  const wire = (root) => {
    const S = (el) => draft.stages[+el.dataset.si];
    const Q = (el) => S(el).questions[+el.dataset.qi];

    root.addEventListener("input", (e) => {
      const el = e.target, f = el.dataset.f;
      if (!f) return;
      if (f === "title") draft.title = el.value;
      else if (f === "age") draft.patient.age = +el.value || 40;
      else if (f === "summary") draft.summary = el.value;
      else if (f === "teach") draft.teachingPoints = linesToArray(el.value);
      else if (f === "s-title") S(el).title = el.value;
      else if (f === "s-text") S(el).text = el.value;
      else if (f === "img-cap") S(el).images[+el.dataset.ii].caption = el.value;
      else if (f === "q-prompt") Q(el).prompt = el.value;
      else if (f === "q-expl") Q(el).explanation = el.value;
      else if (f === "q-opt") Q(el).options[+el.dataset.oi] = el.value;
    });

    root.addEventListener("change", (e) => {
      const el = e.target, f = el.dataset.f;
      if (!f) return;
      if (f === "sex") draft.patient.sex = el.value;
      else if (f === "diff") draft.difficulty = el.value;
      else if (f === "cond") draft.conditionId = el.value;
      else if (f === "show3d") { draft.show3d = el.checked; $('[data-f="cond"]', root).disabled = !el.checked; }
      else if (f === "img-type") S(el).images[+el.dataset.ii].type = el.value;
      else if (f === "q-kind") Q(el).kind = el.value;
      else if (f === "q-multi") {
        const q = Q(el);
        q.multi = el.checked;
        if (!q.multi) q.correct = [q.correct[0] ?? 0];
        paint();
      } else if (f === "q-correct") {
        const q = Q(el), oi = +el.dataset.oi;
        q.correct = q.multi ? (q.correct.includes(oi) ? q.correct.filter((x) => x !== oi) : [...q.correct, oi]) : [oi];
      }
    });

    root.addEventListener("click", async (e) => {
      const el = e.target.closest("[data-act]");
      if (!el) return;
      const act = el.dataset.act, si = +el.dataset.si, qi = +el.dataset.qi, ii = +el.dataset.ii;
      const stages = draft.stages;
      if (act === "cancel") { onDone && onDone(); return; }
      if (act === "save") { save(); return; }
      if (act === "stage-add") { stages.push(emptyStage()); paint(); return; }
      if (act === "stage-del") {
        if (stages.length <= 1) { toast({ title: "El caso necesita al menos una etapa" }); return; }
        if (confirm(`¿Eliminar la etapa «${stages[si].title}» con sus imágenes y preguntas?`)) { stages.splice(si, 1); paint(); }
        return;
      }
      if (act === "stage-up" && si > 0) { [stages[si - 1], stages[si]] = [stages[si], stages[si - 1]]; paint(); return; }
      if (act === "stage-down" && si < stages.length - 1) { [stages[si + 1], stages[si]] = [stages[si], stages[si + 1]]; paint(); return; }
      if (act === "img-up") {
        const srcs = await pickImages({ multiple: true, maxDim: 1400 });
        srcs.forEach((src) => stages[si].images.push({ src, caption: "", type: "foto" }));
        if (srcs.length) { paint(); toast({ title: `${srcs.length} imagen(es) añadidas` }); }
        return;
      }
      if (act === "img-bank") {
        if (!RadioBank.items.length) { toast({ title: "El banco está vacío", description: "Sube radiografías en la pestaña «Radiografías»." }); return; }
        const o = openModal(`<div class="pad-modal">
          <h3 class="card-title">Elegir del banco de radiografías</h3>
          <div class="bank-grid">
            ${RadioBank.items.map((r) => `<button class="bank-item" data-bank="${r.id}"><img src="${r.src}" alt=""><span>${esc(r.title)}</span></button>`).join("")}
          </div></div>`, { wide: true });
        $$(".bank-item", o).forEach((b) => b.addEventListener("click", () => {
          const r = RadioBank.items.find((x) => x.id === b.dataset.bank);
          stages[si].images.push({ src: r.src, caption: r.caption || r.title, type: "radiografia" });
          o.close();
          paint();
        }));
        return;
      }
      if (act === "img-view") { const im = stages[si].images[ii]; openLightbox(im.src, im.caption || "", { radio: im.type === "radiografia" }); return; }
      if (act === "img-del") { stages[si].images.splice(ii, 1); paint(); return; }
      if (act === "q-add") { stages[si].questions.push(emptyCaseQuestion()); paint(); return; }
      if (act === "q-del") { stages[si].questions.splice(qi, 1); paint(); return; }
      if (act === "opt-add") { const q = stages[si].questions[qi]; if (q.options.length < 6) { q.options.push(""); paint(); } return; }
      if (act === "opt-del") {
        const q = stages[si].questions[qi];
        if (q.options.length > 2) {
          q.options.pop();
          q.correct = q.correct.filter((x) => x < q.options.length);
          if (!q.correct.length) q.correct = [0];
          paint();
        }
      }
    });
  };

  const save = () => {
    const bad = [];
    if (!draft.title.trim()) bad.push("el título del caso");
    draft.stages.forEach((s, i) => {
      if (!s.title.trim()) bad.push(`el título de la etapa ${i + 1}`);
      if (!s.text.trim() && !s.images.length && !s.questions.length) bad.push(`la etapa ${i + 1} está vacía (añade relato, imágenes o preguntas)`);
      s.questions.forEach((q, j) => {
        if (!q.prompt.trim() || q.options.some((o) => !o.trim())) bad.push(`la pregunta ${j + 1} de la etapa ${i + 1} (enunciado y todas las opciones)`);
        if (!q.correct.length) bad.push(`la pregunta ${j + 1} de la etapa ${i + 1} no tiene respuesta correcta marcada`);
      });
    });
    if (!draft.stages.some((s) => s.questions.length)) bad.push("al menos una pregunta en alguna etapa");
    if (bad.length) { alert("Revisa antes de guardar:\n\n· " + bad.join("\n· ")); return; }
    draft.title = draft.title.trim();
    draft.patient.chiefComplaint = (draft.summary || "").trim() || draft.stages[0].text.split("\n")[0] || "";
    draft.questions = draft.stages.flatMap((s) => s.questions);   // compatibilidad (recuentos, exportación)
    draft.builtin = false;
    Content.upsertCase(draft);
    toast({ title: "Caso guardado", description: `«${draft.title}» está disponible en el módulo Casos clínicos.` });
    onDone && onDone();
  };

  paint();
}

/* ============================ Reproductor (estudiante) ============================ */

function paintStagedCase(root, c, onBack) {
  const stages = c.stages;
  const checked = {};    // qid → true una vez verificada
  const answers = {};    // qid → [índices elegidos]
  let idx = 0;
  const sameSet = (a, b) => a.length === b.length && a.slice().sort((x, y) => x - y).every((v, i) => v === b.slice().sort((x, y) => x - y)[i]);
  const isOk = (q) => sameSet(answers[q.id] ?? [], q.correct);
  const stageDone = (s) => s.questions.every((q) => checked[q.id]);

  const fig = (im) => `<figure class="case-photo cs-fig ${im.type === "radiografia" ? "radio" : ""}">
      <img src="${im.src}" alt="${esc(im.caption || "Imagen del caso")}" loading="lazy">
      ${im.caption ? `<figcaption>${esc(im.caption)}</figcaption>` : ""}
    </figure>`;

  const paintStage = () => {
    const s = stages[idx];
    const last = idx === stages.length - 1;
    root.innerHTML = `
    <div class="case-view cs-player">
      <div class="card pad">
        <div class="cs-top">
          <button class="btn small ghost" id="cs-exit">${icon("arrow-left", 14)} Casos</button>
          <div class="cs-steps">${stages.map((_, i) => `${i ? '<span class="cs-line"></span>' : ""}<span class="cs-dot ${i < idx ? "done" : i === idx ? "cur" : ""}">${i + 1}</span>`).join("")}</div>
        </div>
        <p class="hint">${esc(c.title)} · Etapa ${idx + 1} de ${stages.length}</p>
        <h3 class="sec-title">${esc(s.title)}</h3>
        ${s.text ? `<div class="cs-text">${s.text.split("\n").filter((l) => l.trim()).map((l) => `<p>${mdInline(l)}</p>`).join("")}</div>` : ""}
        ${s.images.length ? `<div class="cs-gallery" id="cs-gal">${s.images.map(fig).join("")}</div>` : ""}
      </div>
      ${s.questions.length ? `<div class="card pad"><h3 class="sec-title">Razonamiento clínico</h3>
        <p class="hint mb">Responde y verifica cada pregunta para continuar con el caso.</p><div id="cs-q"></div></div>` : ""}
      <div class="btn-row end cs-nav">
        ${c.show3d ? `<button class="btn small outline" id="cs-3d">${icon("box", 15)} Ver modelo 3D</button>` : ""}
        ${idx > 0 ? `<button class="btn outline" id="cs-prev">${icon("arrow-left", 15)} Etapa anterior</button>` : ""}
        <button class="btn primary" id="cs-next" ${stageDone(s) ? "" : "disabled"}>${last ? "Finalizar caso" : "Siguiente etapa"} ${icon("arrow-right", 15)}</button>
      </div>
    </div>`;

    $("#cs-exit", root).addEventListener("click", onBack);
    $("#cs-gal", root)?.addEventListener("click", (e) => {
      const f = e.target.closest("figure");
      if (!f) return;
      const im = s.images[[...f.parentNode.children].indexOf(f)];
      if (im) openLightbox(im.src, im.caption || "", { radio: im.type === "radiografia" });
    });
    $("#cs-3d", root)?.addEventListener("click", () => App.launchSim({
      conditionId: c.conditionId, returnTo: "casos",
      label: `Explorar el modelo 3D del caso: ${conditionById(c.conditionId).label}`,
    }));
    $("#cs-prev", root)?.addEventListener("click", () => { idx--; paintStage(); window.scrollTo({ top: 0 }); });
    $("#cs-next", root).addEventListener("click", () => {
      if (last) { finish(); return; }
      idx++; paintStage(); window.scrollTo({ top: 0 });
    });

    const nextBtn = $("#cs-next", root);
    const qHost = $("#cs-q", root);
    if (qHost) s.questions.forEach((q, qi) => qHost.appendChild(questionBlock(q, qi, () => { nextBtn.disabled = !stageDone(s); })));
  };

  const questionBlock = (q, qi, onChecked) => {
    const block = html(`<div class="case-q">
      <div class="cq-badges">
        <span class="badge subtle">${KIND_LABEL[q.kind] || q.kind}</span>
        ${q.multi ? '<span class="badge outline">Selecciona todas las correctas</span>' : ""}
      </div>
      <p class="cq-prompt"><span class="muted">${qi + 1}.</span> ${mdInline(q.prompt)}</p>
      <div class="cq-options">${q.options.map((opt, i) => `
        <label class="cq-opt"><input type="${q.multi ? "checkbox" : "radio"}" name="${esc(q.id)}" value="${i}" ${(answers[q.id] ?? []).includes(i) ? "checked" : ""}>
          <span>${esc(opt)}</span></label>`).join("")}</div>
      <div class="cq-foot"><span class="hint">${q.multi ? "Selecciona una o varias opciones" : "Selecciona una opción"}</span>
        <button class="btn small outline" disabled>Verificar</button></div>
    </div>`);
    const opts = $(".cq-options", block), btn = $(".cq-foot button", block), hint = $(".cq-foot .hint", block);
    const reveal = () => {
      const ok = isOk(q), correct = new Set(q.correct);
      $$("input", opts).forEach((x) => (x.disabled = true));
      $$(".cq-opt", opts).forEach((el, i) => {
        if (correct.has(i)) el.classList.add("correct");
        else if ($("input", el).checked) el.classList.add("wrong");
      });
      btn.remove();
      hint.innerHTML = `<span class="${ok ? "ok-text" : "bad-text"}"><b>${ok ? "Correcto." : "Revisa:"}</b> ${esc(q.explanation || "")}</span>`;
    };
    if (checked[q.id]) { reveal(); return block; }
    btn.disabled = !(answers[q.id] || []).length;
    opts.addEventListener("change", () => {
      answers[q.id] = $$("input:checked", opts).map((x) => +x.value);
      btn.disabled = answers[q.id].length === 0;
    });
    btn.addEventListener("click", () => { checked[q.id] = true; reveal(); onChecked(); });
    return block;
  };

  const finish = () => {
    const all = stages.flatMap((s) => s.questions.map((q) => ({ q, stage: s.title })));
    const score = all.filter(({ q }) => isOk(q)).length;
    Student.saveCaseResult({
      caseId: c.id, score, maxScore: all.length, at: Date.now(),
      answers: all.map(({ q, stage }) => ({ q: `${stage}: ${q.prompt}`.slice(0, 140), ok: isOk(q) })),
    });
    root.innerHTML = `
    <div class="case-view">
      <div class="card pad result-card">
        <h3 class="card-title primary">${icon("lightbulb", 17)} Caso completado</h3>
        <p class="score-big">${score} / ${all.length} <span class="muted">(${all.length ? Math.round((score / all.length) * 100) : 0} %)</span></p>
        <div class="cs-summary">${stages.filter((s) => s.questions.length).map((s) => {
          const ok = s.questions.filter(isOk).length;
          return `<div class="cs-sum-row"><span>${esc(s.title)}</span><span class="badge ${ok === s.questions.length ? "ok" : "subtle"}">${ok}/${s.questions.length}</span></div>`;
        }).join("")}</div>
        ${(c.teachingPoints || []).length ? `<hr class="sep"><h4 class="mini-title">Puntos clave</h4>
          <ul class="dot-list teal">${c.teachingPoints.map((t) => `<li>${mdInline(t)}</li>`).join("")}</ul>` : ""}
        <div class="btn-row mt">
          <button class="btn outline" id="cs-redo">${icon("refresh-cw", 14)} Repetir el caso</button>
          <button class="btn primary" id="cs-list">Volver a la lista de casos</button>
        </div>
      </div>
    </div>`;
    $("#cs-list", root).addEventListener("click", onBack);
    $("#cs-redo", root).addEventListener("click", () => paintStagedCase(root, c, onBack));
    window.scrollTo({ top: 0 });
  };

  paintStage();
}
