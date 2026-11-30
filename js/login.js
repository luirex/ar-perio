/* AR PERIO — login.js · Puerta de acceso para estudiantes con cuenta.
 *
 * Si el docente ha creado cuentas de estudiante (usuario + contraseña), la
 * app muestra esta pantalla al abrirla y al cerrar sesión. Cada estudiante
 * entra con sus credenciales y su progreso queda separado del resto.
 * El modo invitado sigue disponible salvo que el docente lo desactive.
 */

/** ¿Hay que mostrar la puerta de login? (hay cuentas y nadie ha entrado) */
function loginGateNeeded() {
  if (Session.isTeacher()) return false;
  if (typeof App !== "undefined" && App.moduleFromHash() === "docente") return false;   // acceso docente por enlace #docente
  if (Session.data.studentId && Accounts.byId(Session.data.studentId)) return false;
  if (Accounts.count() > 0) return true;
  // Con Firebase, la pantalla de acceso también sirve para que un estudiante pida su cuenta
  return !!(window.FB && FB.enabled) && Accounts.allowRegistration();
}

function hideLoginGate() {
  const g = $("#login-gate");
  if (g) g.remove();
}

function maybeShowLoginGate() {
  if (!loginGateNeeded()) { hideLoginGate(); return false; }
  showLoginGate();
  return true;
}

function showLoginGate() {
  hideLoginGate();
  const list = Accounts.all();
  const requireLogin = !!Accounts.data.requireLogin;
  const gate = html(`<div class="login-gate" id="login-gate">
    <div class="lg-card">
      <div class="lg-brand">
        ${ARPerioLogoSVG()}
        <div><b>AR PERIO</b><span>Entrenamiento interactivo en Periodoncia</span></div>
      </div>
      <h2>Acceso del estudiante</h2>
      <p class="hint">Introduce el usuario y la contraseña que te dio tu docente.</p>
      ${list.length ? `
      <div class="lg-accounts" aria-label="Cuentas del curso">
        ${list.map((a) => `
        <button type="button" class="lg-acc" data-user="${esc(a.username)}" title="Elegir a ${esc(a.name)}">
          <span class="lg-acc-av">${esc((a.name || a.username).trim().charAt(0).toUpperCase())}</span>
          <span class="lg-acc-name">${esc(a.name)}</span>
          <span class="hint">@${esc(a.username)}</span>
        </button>`).join("")}
      </div>` : ""}
      <form id="lg-form" autocomplete="on">
        <label class="field"><span>${icon("user", 14)} Usuario</span>
          <input class="input" id="lg-user" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Tu usuario">
        </label>
        <label class="field"><span>${icon("lock", 14)} Contraseña</span>
          <input class="input" id="lg-pass" type="password" autocomplete="current-password" placeholder="Tu contraseña">
        </label>
        <p class="tl-error" id="lg-error"></p>
        <button class="btn primary block" type="submit">${icon("arrow-right", 15)} Entrar</button>
      </form>
      <div class="lg-foot">
        ${requireLogin
          ? `<p class="hint small">${icon("info", 13)} En este curso es obligatorio entrar con tu cuenta.</p>`
          : `<button type="button" class="lg-link" id="lg-guest">Continuar como invitado</button>`}
        ${Accounts.allowRegistration() ? `<button type="button" class="lg-link strong" id="lg-register">${icon("user-plus", 13)} Crear cuenta</button>` : ""}
        <button type="button" class="lg-link teacher-link" id="lg-teacher">${icon("graduation-cap", 13)} Acceso docente / administrador</button>
      </div>
    </div>
  </div>`);
  document.body.appendChild(gate);
  $("#lg-teacher", gate).addEventListener("click", () => {
    if (window.FB && FB.enabled) { showTeacherLogin(); return; }   // con Firebase: correo + contraseña
    hideLoginGate();
    App.setModule("docente");
  });
  const reg = $("#lg-register", gate);
  if (reg) reg.addEventListener("click", showRegisterGate);

  const user = $("#lg-user", gate);
  const pass = $("#lg-pass", gate);
  const err = $("#lg-error", gate);

  // Selección rápida de cuenta → rellena el usuario y va a la contraseña
  gate.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-user]");
    if (pick) {
      user.value = pick.dataset.user;
      $$(".lg-acc", gate).forEach((b) => b.classList.toggle("picked", b === pick));
      err.textContent = "";
      pass.focus();
    }
  });

  $("#lg-form", gate).addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    const submit = $("button[type=submit]", gate);
    submit.disabled = true;
    let acc = null;
    try {
      acc = await Accounts.verify(user.value, pass.value);
    } catch (ex) {
      // Fallo de red u otro problema que no es "contraseña incorrecta"
      err.textContent = (ex && ex.message) || "No se pudo conectar. Revisa tu internet e inténtalo de nuevo.";
      submit.disabled = false;
      return;
    }
    submit.disabled = false;
    if (!acc) {
      err.textContent = "Usuario o contraseña incorrectos. Inténtalo de nuevo.";
      pass.select();
      return;
    }
    // Trae de la nube el progreso de esta cuenta ANTES de entrar, para no
    // pisarlo con datos vacíos si es la primera vez en este dispositivo.
    if (window.FB) await FB.pull(["student:" + acc.id, "perio:" + acc.id]);
    // Cierra limpiamente la sesión de estudio del invitado (si la había)
    Student.endSession();
    Session.studentLogin(acc);
    hideLoginGate();
    App.render();
    toast({ title: `¡Hola, ${acc.name}!`, description: "Sesión iniciada. Tu progreso quedará guardado en tu cuenta." });
  });

  const guest = $("#lg-guest", gate);
  if (guest) guest.addEventListener("click", () => {
    hideLoginGate();
    App.render();
    toast({ title: "Modo invitado", description: "El progreso se guardará en este navegador sin cuenta." });
  });

  (list.length ? pass : user).focus();
}

/** Solicitud de cuenta: nombre, apellido, usuario y contraseña. El docente la aprueba después. */
function showRegisterGate() {
  hideLoginGate();
  const gate = html(`<div class="login-gate" id="login-gate">
    <div class="lg-card">
      <div class="lg-brand">
        ${ARPerioLogoSVG()}
        <div><b>AR PERIO</b><span>Entrenamiento interactivo en Periodoncia</span></div>
      </div>
      <h2>Crear cuenta de estudiante</h2>
      <p class="hint">Envía tu solicitud. Podrás entrar cuando el docente la apruebe.</p>
      <form id="rg-form" autocomplete="off">
        <div class="lg-row2">
          <label class="field"><span>Nombre</span>
            <input class="input" id="rg-first" autocomplete="given-name" maxlength="30" placeholder="Tu nombre"></label>
          <label class="field"><span>Apellido</span>
            <input class="input" id="rg-last" autocomplete="family-name" maxlength="30" placeholder="Tu apellido"></label>
        </div>
        ${window.FB && FB.enabled ? `<label class="field"><span>${icon("graduation-cap", 14)} Mi docente</span>
          <select class="select" id="rg-class"><option value="">Elige a tu docente…</option></select></label>` : ""}
        <label class="field"><span>${icon("user", 14)} Usuario</span>
          <input class="input" id="rg-user" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20" placeholder="letras, números, . _ -"></label>
        <label class="field"><span>${icon("lock", 14)} Contraseña</span>
          <input class="input" id="rg-pass" type="password" autocomplete="new-password" maxlength="40" placeholder="mínimo ${window.FB && FB.enabled ? 6 : 4} caracteres"></label>
        <p class="tl-error" id="rg-error"></p>
        <button class="btn primary block" type="submit">${icon("arrow-right", 15)} Enviar solicitud</button>
      </form>
      <div class="lg-foot">
        <button type="button" class="lg-link" id="rg-back">Ya tengo cuenta · Volver</button>
      </div>
    </div>
  </div>`);
  document.body.appendChild(gate);
  const err = $("#rg-error", gate);

  $("#rg-form", gate).addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    const submit = $("button[type=submit]", gate);
    submit.disabled = true;
    const r = await Accounts.register({
      firstName: $("#rg-first", gate).value, lastName: $("#rg-last", gate).value,
      username: $("#rg-user", gate).value, password: $("#rg-pass", gate).value,
      classId: $("#rg-class", gate)?.value || "",
    });
    submit.disabled = false;
    if (r.error) { err.textContent = r.error; return; }
    $(".lg-card", gate).innerHTML = `
      <div class="lg-brand">${ARPerioLogoSVG()}<div><b>AR PERIO</b><span>Entrenamiento interactivo en Periodoncia</span></div></div>
      <div class="lg-done">${icon("check-circle", 44)}</div>
      <h2>¡Solicitud enviada!</h2>
      <p class="hint">Tu docente debe aprobar tu acceso. Cuando lo haga, entra con tu usuario
      <b>@${esc($("#rg-user", gate)?.value || "")}</b> y la contraseña que elegiste.</p>
      <button class="btn primary block" id="rg-ok">${icon("arrow-left", 15)} Volver al inicio de sesión</button>`;
    $("#rg-ok", gate).addEventListener("click", showLoginGate);
  });
  $("#rg-back", gate).addEventListener("click", showLoginGate);
  const clsSel = $("#rg-class", gate);
  if (clsSel) {
    const fill = (list) => {
      clsSel.innerHTML = '<option value="">Elige a tu docente…</option>' + list.map((c) =>
        `<option value="${esc(c.id)}">${esc(c.teacher ? c.teacher + " · " + c.name : c.name)}</option>`).join("");
      if (!list.length) err.textContent = "Todavía no hay docentes disponibles. Pídele al administrador que cree tu clase.";
    };
    fill(FB.classes);
    FB.loadClasses().then(fill);
  }
  $("#rg-first", gate).focus();
}

/** Acceso del docente con Firebase: correo + contraseña de su cuenta (registrada como docente). */
function showTeacherLogin() {
  hideLoginGate();
  const gate = html(`<div class="login-gate" id="login-gate">
    <div class="lg-card">
      <div class="lg-brand">
        ${ARPerioLogoSVG()}
        <div><b>AR PERIO</b><span>Entrenamiento interactivo en Periodoncia</span></div>
      </div>
      <h2>Acceso del docente</h2>
      <p class="hint">Entra con el correo y la contraseña de tu cuenta de docente.</p>
      <form id="tg-form" autocomplete="on">
        <label class="field"><span>${icon("user", 14)} Correo</span>
          <input class="input" id="tg-email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="tu.correo@institucion.edu">
        </label>
        <label class="field"><span>${icon("lock", 14)} Contraseña</span>
          <input class="input" id="tg-pass" type="password" autocomplete="current-password" placeholder="Tu contraseña">
        </label>
        <p class="tl-error" id="tg-error"></p>
        <button class="btn primary block" type="submit">${icon("arrow-right", 15)} Entrar</button>
      </form>
      <div class="lg-foot">
        <button type="button" class="lg-link" id="tg-reset">¿Olvidaste tu contraseña?</button>
        <button type="button" class="lg-link" id="tg-back">Volver</button>
      </div>
    </div>
  </div>`);
  document.body.appendChild(gate);

  const email = $("#tg-email", gate);
  const pass = $("#tg-pass", gate);
  const err = $("#tg-error", gate);

  $("#tg-form", gate).addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    const submit = $("button[type=submit]", gate);
    submit.disabled = true;
    const r = await FB.teacherSignIn(email.value, pass.value);
    submit.disabled = false;
    if (r.error) {
      err.textContent = r.error;
      pass.select();
      return;
    }
    Student.endSession();
    Session.teacherLogin();
    hideLoginGate();
    App.setModule("docente");
    toast({ title: "Sesión de docente iniciada", description: "Tus cambios se guardan en la nube." });
  });

  $("#tg-reset", gate).addEventListener("click", async () => {
    err.textContent = "";
    if (!email.value.trim()) { err.textContent = "Escribe tu correo y vuelve a pulsar el enlace."; email.focus(); return; }
    const r = await FB.sendReset(email.value);
    if (r.error) { err.textContent = r.error; return; }
    toast({ title: "Correo enviado", description: "Revisa tu bandeja para restablecer la contraseña." });
  });

  $("#tg-back", gate).addEventListener("click", () => {
    hideLoginGate();
    if (!maybeShowLoginGate()) App.render();
  });

  email.focus();
}
