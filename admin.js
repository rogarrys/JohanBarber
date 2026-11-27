/* ============================================================
   JOHAN · Panel admin — logique
   ============================================================ */
const $ = (s, c = document) => c.querySelector(s);
const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));

const DAYS = [
  { n: 1, l: "Lundi" }, { n: 2, l: "Mardi" }, { n: 3, l: "Mercredi" }, { n: 4, l: "Jeudi" },
  { n: 5, l: "Vendredi" }, { n: 6, l: "Samedi" }, { n: 0, l: "Dimanche" },
];

let data = { settings: null, bookings: [], services: {}, paypalReady: false };

const fmtShort = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const labelDate = (d) => fmtShort.format(new Date(d + "T00:00:00")).replace(/\./g, "");

const hhmmToMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const minToHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const dayCfg = (dow) => (data.settings.schedule && (data.settings.schedule[dow] || data.settings.schedule[String(dow)])) || { open: false, ranges: [] };
function genSlotsForDow(dow) {
  const c = dayCfg(dow);
  if (!c.open || !Array.isArray(c.ranges)) return [];
  const out = new Set();
  for (const r of c.ranges) {
    if (!r || !r.start || !r.end) continue;
    const o = hhmmToMin(r.start), cl = hhmmToMin(r.end);
    for (let m = o; m <= cl; m += data.settings.step) out.add(minToHHMM(m)); // dernier créneau = heure de fermeture
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

async function api(path, method = "GET", body) {
  const opt = { method, headers: {} };
  if (body !== undefined) { opt.headers["content-type"] = "application/json"; opt.body = JSON.stringify(body); }
  const res = await fetch(path, opt);
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

function show(view) {
  $("#login").hidden = view !== "login";
  $("#panel").hidden = view !== "panel";
}

let toastTimer = null;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("is-visible");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("is-visible"), 3000);
}

/* ---------- chargement + rendu ---------- */
async function load() {
  const { status, json } = await api("/api/admin/state");
  if (status === 401) { show("login"); return; }
  if (json && json.ok) {
    data = { settings: json.settings, bookings: json.bookings, services: json.services, emailReady: json.emailReady, paypalReady: json.paypalReady, paypalLive: json.paypalLive };
    show("panel"); render();
    loadReviews();
  } else { show("login"); }
}

function render() {
  const s = data.settings;
  $("#step").value = String(s.step);

  // planning par jour (plusieurs plages possibles par jour)
  const sw = $("#schedule"); sw.innerHTML = "";
  DAYS.forEach((d) => {
    const c = s.schedule[d.n] || s.schedule[String(d.n)] || { open: false, ranges: [] };
    const ranges = Array.isArray(c.ranges) && c.ranges.length ? c.ranges : [{ start: "11:00", end: "21:00" }];
    const row = document.createElement("div");
    row.className = "sched-row" + (c.open ? "" : " is-closed");
    row.dataset.day = d.n;
    row.innerHTML =
      `<span class="sched-day">${d.l}</span>` +
      `<button type="button" class="sched-toggle${c.open ? " is-on" : ""}">${c.open ? "Ouvert" : "Fermé"}</button>` +
      `<div class="sched-ranges"></div>`;
    const rangesWrap = row.querySelector(".sched-ranges");

    const renderRanges = () => {
      rangesWrap.innerHTML = "";
      // (re)rendu depuis l'état `ranges` du JS ; les modifs se font via les handlers.
      ranges.forEach((r, i) => {
        const line = document.createElement("div");
        line.className = "sched-range";
        line.innerHTML =
          `<input type="time" class="sched-open" step="900" value="${r.start}"${c.open ? "" : " disabled"} />` +
          `<span class="sched-sep">→</span>` +
          `<input type="time" class="sched-close" step="900" value="${r.end}"${c.open ? "" : " disabled"} />` +
          (ranges.length > 1 ? `<button type="button" class="sched-range-del" aria-label="Retirer cette plage">×</button>` : "");
        line.querySelector(".sched-open").addEventListener("input", (e) => { ranges[i].start = e.target.value; });
        line.querySelector(".sched-close").addEventListener("input", (e) => { ranges[i].end = e.target.value; });
        const del = line.querySelector(".sched-range-del");
        if (del) del.addEventListener("click", () => { ranges.splice(i, 1); renderRanges(); });
        rangesWrap.appendChild(line);
      });
      // bouton « + plage » (max 5 plages par jour, sinon ça n'a plus de sens)
      if (ranges.length < 5) {
        const add = document.createElement("button");
        add.type = "button";
        add.className = "sched-range-add";
        add.textContent = "+ plage";
        add.disabled = !c.open;
        add.addEventListener("click", () => {
          // Nouvelle plage : juste après la dernière fermeture, 1h par défaut
          const lastEnd = ranges.length ? ranges[ranges.length - 1].end : "11:00";
          const startMin = Math.min(hhmmToMin(lastEnd) + 60, 23 * 60);
          const endMin = Math.min(startMin + 60, 24 * 60);
          ranges.push({ start: minToHHMM(startMin), end: minToHHMM(endMin) });
          renderRanges();
        });
        rangesWrap.appendChild(add);
      }
      if (!c.open) rangesWrap.querySelectorAll("input").forEach((i) => (i.disabled = true));
    };
    renderRanges();

    row.querySelector(".sched-toggle").onclick = (e) => {
      const btn = e.currentTarget;
      const on = !btn.classList.contains("is-on");
      c.open = on;
      btn.classList.toggle("is-on", on);
      btn.textContent = on ? "Ouvert" : "Fermé";
      row.classList.toggle("is-closed", !on);
      // range inputs + bouton « + plage » réactivés
      rangesWrap.querySelectorAll("input").forEach((i) => (i.disabled = !on));
      const addBtn = rangesWrap.querySelector(".sched-range-add");
      if (addBtn) addBtn.disabled = !on;
    };
    // sauvegarde les plages pour la lecture côté saveSettings
    row.__ranges = ranges;
    sw.appendChild(row);
  });

  // congés
  const cl = $("#closed-list"); cl.innerHTML = "";
  s.closedDates.slice().sort().forEach((date) => {
    cl.appendChild(chip(labelDate(date), () => removeClosed(date)));
  });

  // créneaux bloqués (liste à plat)
  const blocked = [];
  Object.entries(s.blockedSlots || {}).forEach(([d, arr]) => arr.forEach((t) => blocked.push({ date: d, time: t })));
  blocked.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const bl = $("#blocked-list"); bl.innerHTML = "";
  blocked.forEach(({ date, time }) => bl.appendChild(chip(`${labelDate(date)} · ${time}`, () => toggleBlock(date, time, false))));

  updateBlockTimes();
  renderDeposit();
  renderBookings();
}

/* ---------- acompte PayPal ---------- */
function renderDeposit() {
  const dep = data.settings.deposit || { required: false, percent: 50 };
  const cb = $("#deposit-required");
  const sel = $("#deposit-percent");
  const note = $("#deposit-note");
  cb.checked = !!dep.required;
  sel.value = String(dep.percent);
  sel.disabled = !cb.checked;
  // La case reste toujours cochable : le serveur décide en dernier ressort.
  if (data.paypalReady) {
    note.textContent = cb.checked
      ? `PayPal ${data.paypalLive ? "(live)" : "(sandbox/test)"} ✓ — le client règle ${dep.percent}% en ligne.`
      : `PayPal ${data.paypalLive ? "(live)" : "(sandbox/test)"} est configuré ✓ — coche pour activer l'acompte.`;
    note.className = "acard__note is-ok";
  } else {
    note.textContent = "⚠️ PayPal n'est pas configuré (PAYPAL_CLIENT_ID / SECRET dans .env). Coche quand même : l'acompte s'activera dès que les clés seront en place.";
    note.className = "acard__note";
  }
}

async function saveDeposit() {
  if (!data.paypalReady) { toast("Configure d'abord PayPal dans .env"); return; }
  data.settings.deposit = {
    required: $("#deposit-required").checked,
    percent: Number($("#deposit-percent").value),
  };
  const ok = await postSettings(false);
  if (ok) {
    const msg = $("#deposit-msg");
    msg.textContent = "Enregistré ✓"; msg.classList.add("is-ok");
    setTimeout(() => { msg.textContent = ""; msg.classList.remove("is-ok"); }, 2500);
    toast(data.settings.deposit.required ? "Acompte activé" : "Acompte désactivé");
  }
}

// remplit les heures à bloquer selon la date choisie (ou toutes si aucune)
function updateBlockTimes() {
  const date = $("#block-date").value;
  const bt = $("#block-time"); bt.innerHTML = "";
  let times;
  if (date) {
    times = genSlotsForDow(new Date(date + "T00:00:00").getDay());
  } else {
    const set = new Set();
    DAYS.forEach((d) => genSlotsForDow(d.n).forEach((t) => set.add(t)));
    times = [...set].sort();
  }
  if (times.length === 0) {
    const o = document.createElement("option"); o.value = ""; o.textContent = "Jour fermé"; bt.appendChild(o);
  } else {
    times.forEach((t) => { const o = document.createElement("option"); o.value = t; o.textContent = t; bt.appendChild(o); });
  }
}

function chip(label, onRemove) {
  const li = document.createElement("li");
  li.className = "achip";
  li.innerHTML = `<span>${label}</span>`;
  const x = document.createElement("button");
  x.type = "button"; x.textContent = "×"; x.setAttribute("aria-label", "Retirer");
  x.onclick = onRemove;
  li.appendChild(x);
  return li;
}

function isPastBooking(b) {
  const time = String(b.time || "").match(/(\d{1,2}):(\d{2})/);
  if (!b.date || !time) return false;
  const hh = String(time[1]).padStart(2, "0");
  const start = new Date(`${b.date}T${hh}:${time[2]}:00`);
  return Number.isFinite(start.getTime()) && start.getTime() <= Date.now();
}

function renderBookings() {
  const wrap = $("#bookings"); wrap.innerHTML = "";
  const list = (data.bookings || []).filter((b) => !isPastBooking(b));
  $("#count").textContent = list.length ? `(${list.length})` : "";
  list.forEach((b) => {
    const row = document.createElement("div");
    row.className = "brow";
    const paidBadge = b.depositPaid
      ? `<span class="brow__paid" title="Acompte réglé · reste ${b.price - b.depositAmount}€ sur place">Acompte ${b.depositAmount}€ ✓</span>`
      : "";
    const emailLine = b.email
      ? `<span class="meta"><a href="mailto:${esc(b.email)}">${esc(b.email)}</a></span>`
      : "";
    row.innerHTML =
      `<div class="brow__when"><b>${b.time}</b><br>${labelDate(b.date)}</div>` +
      `<div class="brow__who"><span class="name">${esc(b.name)}</span>` +
      `<span class="meta"><a href="tel:${esc(b.phone)}">${esc(b.phone)}</a></span>` +
      `${emailLine}` +
      `<span class="brow__svc">${esc(b.serviceLabel)} · ${b.price}€</span>${paidBadge}</div>`;
    const btn = document.createElement("button");
    btn.className = "brow__cancel"; btn.textContent = "Annuler";
    btn.onclick = () => cancelBooking(b.id);
    row.appendChild(btn);
    wrap.appendChild(row);
  });
}

/* ---------- actions ---------- */
async function postSettings(silent) {
  const { json } = await api("/api/admin/settings", "POST", data.settings);
  if (json && json.ok) { data.settings = json.settings; render(); return true; }
  if (!silent) {
    const msg = $("#settings-msg");
    msg.textContent = json && json.error === "reglages_invalides" ? "Vérifie l'ouverture / fermeture." : "Erreur d'enregistrement.";
    msg.classList.remove("is-ok");
  }
  return false;
}

async function saveSettings() {
  data.settings.step = Number($("#step").value);
  const schedule = {};
  $$("#schedule .sched-row").forEach((row) => {
    const d = row.dataset.day;
    const open = row.querySelector(".sched-toggle").classList.contains("is-on");
    // Lit les plages (déjà maintenues à jour par les handlers input)
    let ranges = (row.__ranges || []).map((r) => ({ start: r.start, end: r.end }))
      .filter((r) => /^\d{2}:\d{2}$/.test(r.start) && /^\d{2}:\d{2}$/.test(r.end));
    if (!open) ranges = [];
    schedule[d] = { open, ranges };
  });
  data.settings.schedule = schedule;
  const ok = await postSettings(false);
  if (ok) {
    const msg = $("#settings-msg");
    msg.textContent = "Enregistré ✓"; msg.classList.add("is-ok");
    setTimeout(() => { msg.textContent = ""; msg.classList.remove("is-ok"); }, 2500);
    toast("Horaires mis à jour");
  }
}

async function addClosed() {
  const v = $("#closed-date").value;
  if (!v) return;
  if (!data.settings.closedDates.includes(v)) data.settings.closedDates.push(v);
  if (await postSettings(false)) toast("Jour de congé ajouté");
}
async function removeClosed(date) {
  data.settings.closedDates = data.settings.closedDates.filter((d) => d !== date);
  if (await postSettings(false)) toast("Congé retiré");
}

async function toggleBlock(date, time, blocked) {
  const { json } = await api("/api/admin/block", "POST", { date, time, blocked });
  if (json && json.ok) { data.settings.blockedSlots = json.blockedSlots; render(); toast(blocked ? "Créneau bloqué" : "Créneau débloqué"); }
}
function addBlock() {
  const date = $("#block-date").value, time = $("#block-time").value;
  if (!date || !time) { toast("Choisis une date et une heure"); return; }
  toggleBlock(date, time, true);
}

async function cancelBooking(id) {
  if (!confirm("Annuler ce rendez-vous ?")) return;
  const { json } = await api("/api/admin/cancel", "POST", { id });
  if (json && json.ok) { await load(); toast("Rendez-vous annulé"); }
}

/* ---------- avis clients ---------- */
const STAR = (on) => `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" class="${on ? "rev-star-on" : "rev-star-off"}"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg>`;
const starsRow = (n) => Array.from({ length: 5 }, (_, i) => STAR(i < n)).join("");

async function loadReviews() {
  const { json } = await api("/api/admin/reviews");
  const wrap = $("#reviews");
  const countEl = $("#reviews-count");
  const emptyNote = $("#reviews-empty-note");
  if (!json || !json.ok) return;
  const { reviews = [], stats = { avg: 0, count: 0 } } = json;

  countEl.textContent = stats.count ? `${String(stats.avg).replace(".", ",")}/5 · ${stats.count} avis` : "";
  wrap.innerHTML = "";
  emptyNote.hidden = reviews.length > 0;

  reviews.forEach((r) => {
    const el = document.createElement("div");
    el.className = "rev-row";
    const left = document.createElement("div");
    left.className = "rev-row__main";
    const top = document.createElement("div");
    top.className = "rev-row__top";
    const name = document.createElement("b");
    name.textContent = r.name;
    const date = document.createElement("span");
    date.className = "rev-row__date";
    date.textContent = new Date(r.createdAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
    top.append(name, date);
    const stars = document.createElement("div");
    stars.className = "rev-row__stars";
    stars.innerHTML = starsRow(r.rating);
    left.append(top, stars);
    if (r.comment) {
      const txt = document.createElement("p");
      txt.className = "rev-row__txt";
      txt.textContent = r.comment;
      left.appendChild(txt);
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn btn--text rev-row__del";
    del.textContent = "Supprimer";
    del.addEventListener("click", async () => {
      if (!confirm(`Supprimer l'avis de ${r.name} ?`)) return;
      const { json: j } = await api("/api/admin/review/delete", "POST", { id: r.id });
      if (j && j.ok) { await loadReviews(); toast("Avis supprimé"); }
      else toast("Échec de la suppression");
    });
    el.append(left, del);
    wrap.appendChild(el);
  });
}

/* ---------- QR code vers la page d'avis ---------- */
function initQr() {
  const url = `${window.location.origin}/avis`;
  $("#avis-url").textContent = url;
  $("#qr-img").src = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=2&data=${encodeURIComponent(url)}`;
  $("#print-qr").addEventListener("click", () => {
    const w = window.open("", "_blank", "width=520,height=680");
    if (!w) { toast("Autorise les pop-ups pour imprimer"); return; }
    w.document.write(
      `<!doctype html><meta charset="utf-8"><title>QR — Avis Johan</title>` +
      `<style>body{margin:0;font-family:Georgia,serif;text-align:center;padding:32px;color:#111}` +
      `h1{font-size:20px;margin:0 0 4px}p{color:#555;font-size:13px;margin:4px 0 24px}` +
      `img{width:300px;height:300px;border:8px solid #111;border-radius:12px}</style>` +
      `<h1>JOHAN · Barbier</h1><p>Ton avis compte — scanne et note ta coupe.</p>` +
      `<img src="${$("#qr-img").src}" alt="QR avis" onload="window.print()">`
    );
    w.document.close();
  });
}


/* ---------- évènements ---------- */
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#login-error"); err.textContent = "";
  const { status, json } = await api("/api/admin/login", "POST", { password: $("#password").value.trim() });
  if (json && json.ok) { $("#password").value = ""; load(); }
  else if (status === 401) err.textContent = "Mot de passe incorrect.";
  else if (status === 403) err.textContent = "Espace admin non configuré : ajoute ADMIN_PASSWORD dans les variables d'environnement (puis Redeploy).";
  else if (status === 0 || status === 404 || status >= 500) err.textContent = "Serveur API injoignable (erreur " + status + ") : le déploiement Vercel des fonctions /api pose problème.";
  else err.textContent = "Mot de passe incorrect.";
});
$("#logout").addEventListener("click", async () => { await api("/api/admin/logout", "POST", {}); show("login"); });
$("#save-settings").addEventListener("click", saveSettings);
$("#save-deposit").addEventListener("click", saveDeposit);
$("#deposit-required").addEventListener("change", () => {
  const cb = $("#deposit-required");
  $("#deposit-percent").disabled = !cb.checked;
  // On n'appelle PAS renderDeposit() ici : il écraserait l'état de la case
  // (cb.checked = dep.required) et la décocherait immédiatement.
  if (data.paypalReady) {
    $("#deposit-note").textContent = cb.checked
      ? `PayPal ${data.paypalLive ? "(live)" : "(sandbox/test)"} ✓ — le client règlera ${$("#deposit-percent").value}% en ligne.`
      : `PayPal ${data.paypalLive ? "(live)" : "(sandbox/test)"} est configuré ✓ — coche pour activer l'acompte.`;
  }
});
$("#add-closed").addEventListener("click", addClosed);
$("#add-block").addEventListener("click", addBlock);
$("#block-date").addEventListener("change", updateBlockTimes);
initQr();

// Avertissement précoce : si l'API ne répond pas au chargement de la page,
// le problème vient du déploiement (fonctions /api), pas du mot de passe.
fetch("/api/config", { cache: "no-store" })
  .then((r) => { if (!r.ok) $("#login-error").textContent = "Serveur API injoignable (erreur " + r.status + ") — le mot de passe n'est pas en cause."; })
  .catch(() => { $("#login-error").textContent = "Serveur API injoignable — le mot de passe n'est pas en cause."; });

load();
setInterval(() => {
  if ($("#panel") && !$("#panel").hidden) {
    api("/api/admin/state").then(({ status, json }) => {
      if (status === 200 && json && json.ok) {
        data.bookings = json.bookings;
        renderBookings();
      }
    });
  }
}, 60_000);
