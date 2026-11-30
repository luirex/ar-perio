/* AR PERIO — views/teacher-classes.js · «Clases y docentes» (solo ADMINISTRADOR, con Firebase).
 *
 * Cada docente tiene su propia clase: sus estudiantes ven solo el contenido de esa clase y
 * el docente solo ve a sus estudiantes y su contenido. El administrador ve y edita todo. */

function teacherClassesTab(body, goTab) {
  const nameOf = (c) => (c.teacher ? `${c.teacher} · ${c.name}` : c.name);

  body.addEventListener("click", async (e) => {
    const view = e.target.closest("[data-view]");
    if (view) {
      await FB.setContext(view.dataset.view);
      toast({ title: "Contenido de la clase", description: `Ahora editas el contenido de «${FB.className(view.dataset.view)}».` });
      goTab("casos");
      return;
    }
    const cp = e.target.closest("[data-copy]");
    if (cp) {
      const cid = cp.dataset.copy;
      if (!confirm(`¿Copiar el contenido GENERAL (casos, radiografías, temas propios…) a «${FB.className(cid)}»?\n\nSustituye el contenido que esa clase tenga ahora.`)) return;
      const r = await FB.copyContent("", cid);
      if (r.error) toast({ title: "No se pudo copiar", description: r.error, variant: "destructive" });
      else toast({ title: r.copied ? "Contenido copiado" : "No había contenido general que copiar" });
      return;
    }
    const rn = e.target.closest("[data-rename]");
    if (rn) {
      const c = FB.classes.find((x) => x.id === rn.dataset.rename);
      const name = prompt("Nuevo nombre de la clase:", c?.name || "");
      if (name && name.trim()) {
        const r = await FB.renameClass(c.id, name.trim());
        if (r.error) toast({ title: "No se pudo renombrar", description: r.error, variant: "destructive" });
      }
      return;
    }
    const del = e.target.closest("[data-delclass]");
    if (del) {
      const c = FB.classes.find((x) => x.id === del.dataset.delclass);
      const n = Accounts.all().filter((a) => a.classId === c.id).length;
      if (!confirm(`¿Eliminar la clase «${c.name}» y el acceso de su docente?\n\n${n} estudiante(s) quedarán «Sin clase» (puedes reasignarlos en Estudiantes). Su contenido se conserva en la nube. Esta acción no se puede deshacer.`)) return;
      const r = await FB.deleteClass(c.id);
      if (r.error) toast({ title: "No se pudo eliminar", description: r.error, variant: "destructive" });
      else toast({ title: "Clase eliminada" });
    }
  });

  body.addEventListener("submit", async (e) => {
    const f = e.target.closest("#ci-form");
    if (f) {
      e.preventDefault();
      const v = (id) => $(id, body).value.trim();
      const p = { name: v("#ci-name"), email: v("#ci-email"), password: $("#ci-pass", body).value, className: v("#ci-class") };
      const err = $("#ci-error", body);
      err.textContent = "";
      if (p.name.length < 3) { err.textContent = "Escribe el nombre del docente."; return; }
      if (!/^\S+@\S+\.\S+$/.test(p.email)) { err.textContent = "Escribe un correo válido."; return; }
      if (p.password.length < 6) { err.textContent = "La contraseña debe tener al menos 6 caracteres."; return; }
      if (p.className.length < 2) { err.textContent = "Ponle nombre a la clase (p. ej. Periodoncia 2026-A)."; return; }
      const r = await FB.createInstructor(p);
      if (r.error) { err.textContent = r.error; return; }
      toast({ title: "Docente creado", description: `${p.name} entra por «Acceso docente» con ${p.email}.` });
      f.reset();
      return;
    }
    const g = e.target.closest("#cc-form");
    if (g) {
      e.preventDefault();
      const name = $("#cc-name", body).value.trim();
      if (name.length < 2) return;
      const r = await FB.createClass(name);
      if (r.error) toast({ title: "No se pudo crear", description: r.error, variant: "destructive" });
      else { toast({ title: "Clase creada" }); g.reset(); }
    }
  });

  const paint = () => {
    const loose = Accounts.all().filter((a) => !FB.classes.some((c) => c.id === a.classId)).length;
    body.innerHTML = `
    <div class="two-col">
      <div>
        <div class="card pad mb">
          <h3 class="card-title">${icon("graduation-cap", 15)} Nuevo docente con su clase</h3>
          <p class="hint mb">Crea la cuenta del docente (correo + contraseña) y su clase. Los estudiantes
          lo elegirán al crear su usuario y solo verán el contenido de esa clase.</p>
          <form id="ci-form" autocomplete="off">
            <label class="field"><span>Nombre del docente</span><input class="input" id="ci-name" maxlength="60" placeholder="Dra. Ana Pérez"></label>
            <label class="field"><span>Correo</span><input class="input" id="ci-email" type="email" autocapitalize="none" placeholder="docente@correo.com"></label>
            <label class="field"><span>Contraseña inicial</span><input class="input" id="ci-pass" maxlength="40" placeholder="mínimo 6 caracteres"></label>
            <label class="field"><span>Nombre de la clase</span><input class="input" id="ci-class" maxlength="60" placeholder="Periodoncia 2026-A"></label>
            <p class="tl-error" id="ci-error"></p>
            <button class="btn primary block" type="submit">${icon("user-plus", 15)} Crear docente y clase</button>
          </form>
        </div>
        <div class="card pad">
          <h3 class="card-title">${icon("plus", 15)} Nueva clase (sin docente)</h3>
          <p class="hint mb">Útil para tus propios estudiantes como administrador.</p>
          <form id="cc-form" class="acc-pass-row">
            <input class="input" id="cc-name" maxlength="60" placeholder="Nombre de la clase">
            <button class="btn small outline" type="submit">Crear</button>
          </form>
        </div>
      </div>
      <div>
        <div class="card pad mb">
          <h3 class="card-title">${icon("users", 15)} Clases (${FB.classes.length})</h3>
          ${FB.classes.length === 0 ? '<p class="hint">Aún no hay clases. Crea el primer docente con el formulario.</p>' : `
          <div class="acc-list">
            ${FB.classes.map((c) => {
              const ins = FB.instructors.filter((i) => i.classId === c.id);
              const n = Accounts.all().filter((a) => a.classId === c.id).length;
              const req = FB.requests.filter((r) => r.classId === c.id).length;
              return `
              <div class="acc-card">
                <div class="acc-info">
                  <div class="acc-name-line"><b>${esc(c.name)}</b></div>
                  <p class="hint acc-meta">${ins.length ? ins.map((i) => `${esc(i.name)} · ${esc(i.email)}`).join("<br>") : "Sin docente asignado (la gestionas tú)"}</p>
                  <div class="badge-row">
                    <span class="badge subtle">${icon("users", 12)} ${n} estudiante(s)</span>
                    ${req ? `<span class="badge">${req} solicitud(es)</span>` : ""}
                  </div>
                </div>
                <div class="btn-row">
                  <button class="btn small outline" data-view="${esc(c.id)}">${icon("pencil", 13)} Ver / editar contenido</button>
                  <button class="btn small outline" data-copy="${esc(c.id)}">${icon("copy", 13)} Copiar contenido general</button>
                  <button class="btn small ghost" data-rename="${esc(c.id)}">Renombrar</button>
                  <button class="btn small ghost danger-text" data-delclass="${esc(c.id)}" title="Eliminar clase">${icon("trash", 13)}</button>
                </div>
              </div>`;
            }).join("")}
          </div>`}
        </div>
        <div class="card pad"><p class="hint">${icon("info", 13)}
          ${loose ? `<b>${loose} estudiante(s) sin clase</b>: asígnalos en la pestaña «Estudiantes». ` : ""}
          El <b>contenido general</b> (el que ya tenías) solo lo ve el administrador; para que una clase lo use,
          pulsa «Copiar contenido general». Como administrador ves todo y puedes cambiar de clase con el
          selector «Contenido de» sobre las pestañas.</p></div>
      </div>
    </div>`;
  };

  paint();
  const offs = ["classes", "instructors", "accounts", "requests"].map((ev) =>
    Bus.on(ev, () => { if (!body.isConnected) offs.forEach((o) => o()); else paint(); }));
}
