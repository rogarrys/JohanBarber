/* ============================================================
   JOHAN · Barbier — Logique du site & réservation (v2 mobile)
   ⚠️ Les appels serveur (/api/config, /api/book, /api/reviews,
   /api/booking/cancel, /api/paypal/*) et leurs payloads sont
   inchangés : seul l'affichage a été retravaillé.
   ============================================================ */

/* -------------------------------------------------------------
   CONFIG
   ------------------------------------------------------------- */
const CONFIG = {
  name: "Johan",
  instagram: "johanduviv", // pseudo Instagram (sans @)
  address: "9 allée François Vayva",
  city: "",                // ⚠️ à compléter (ex. "75019 Paris") : améliore Google Maps + l'agenda
};

const SERVICES = {
  "coupe":       { label: "Coupe",          price: 15, minutes: 45 },
  "coupe-barbe": { label: "Coupe + Barbe",  price: 20, minutes: 45 },
};

const DAYS_SHOWN = 14;       // nb de jours d'ouverture proposés
const DAYS_SCAN = 30;        // on balaye jusqu'à 30 jours pour trouver les jours ouverts
const LEAD_MIN = 15;         // délai mini avant un créneau du jour (minutes)
const STORAGE_KEY = "johan_rdv_v1";

/* Réglages : valeurs par défaut, écrasées par /api/config (panel admin).
   schedule[0..6] (0=dimanche) = { open, ranges: [ {start, end}, ... ] } */
const defDay = () => ({ open: true, ranges: [{ start: "11:00", end: "21:00" }] });
let cfg = {
  step: 30,
  schedule: { 0: defDay(), 1: defDay(), 2: defDay(), 3: defDay(), 4: defDay(), 5: defDay(), 6: defDay() },
  closedDates: [],
  unavailable: {},
  deposit: { required: false, percent: 50 },
  paypalClientId: "",
  telegramBotUsername: "",
};
let cfgLoaded = false;

/* ---------- petits utilitaires ---------- */
const $  = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
const pad2 = (n) => String(n).padStart(2, "0");
const hhmmToMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const minutesToHHMM = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const dayCfg = (dow) => (cfg.schedule && (cfg.schedule[dow] || cfg.schedule[String(dow)])) || { open: false, ranges: [] };
const isInApp = document.documentElement.classList.contains("inapp");

// Durée à réserver : celle de la prestation choisie, sinon la plus longue.
const bookingMinutes = () => (state.service ? SERVICES[state.service].minutes : Math.max(...Object.values(SERVICES).map((s) => s.minutes)));

/* Créneaux d'un jour. Un créneau n'est proposé que si la prestation
   se TERMINE avant la fin de la plage (plus de RDV qui déborde sur la
   fermeture). Le serveur accepte toujours ces horaires (sous-ensemble). */
function slotsForDate(dateKey, dur = bookingMinutes()) {
  const dc = dayCfg(new Date(dateKey + "T00:00:00").getDay());
  if (!dc.open || !Array.isArray(dc.ranges)) return [];
  const out = new Set();
  for (const r of dc.ranges) {
    if (!r || !r.start || !r.end) continue;
    const start = hhmmToMin(r.start), end = hhmmToMin(r.end);
    for (let m = start; m <= end; m += cfg.step) if (m + dur <= end) out.add(minutesToHHMM(m));
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}
const dayIsOpen = (d) => { const c = dayCfg(d.getDay()); return !!(c.open && Array.isArray(c.ranges) && c.ranges.length) && !cfg.closedDates.includes(ymd(d)); };

const fmtDow   = new Intl.DateTimeFormat("fr-FR", { weekday: "short" });
const fmtMon   = new Intl.DateTimeFormat("fr-FR", { month: "short" });
const fmtFull  = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const fmtShort = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric" });
const fmtHeure = (t) => { const [h, m] = t.split(":"); return m === "00" ? `${parseInt(h, 10)}h` : `${parseInt(h, 10)}h${m}`; };

/* ---------- état de la réservation ---------- */
const state = { service: null, date: null, time: null };

/* ---------- verrouillage du scroll (menu, modals) ---------- */
let lockCount = 0;
function lockScroll() { if (lockCount++ === 0) document.documentElement.classList.add("is-locked"); }
function unlockScroll() { lockCount = Math.max(0, lockCount - 1); if (lockCount === 0) document.documentElement.classList.remove("is-locked"); }

/* ============================================================
   1. ANNÉE + LIENS INSTAGRAM / MAPS
   ============================================================ */
function initStatic() {
  const yearEl = $("#year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const profileURL = `https://instagram.com/${CONFIG.instagram}`;
  const dmURL = `https://ig.me/m/${CONFIG.instagram}`;
  const handle = `@${CONFIG.instagram}`;

  const contactIg = $("#contact-ig");
  if (contactIg) contactIg.href = dmURL;
  const contactHandle = $("#contact-ig-handle");
  if (contactHandle) contactHandle.textContent = handle;

  const mobileIg = $("#mobile-ig");
  if (mobileIg) { mobileIg.href = profileURL; mobileIg.textContent = `Instagram · ${handle}`; }

  const fullAddress = [CONFIG.address, CONFIG.city].filter(Boolean).join(", ");
  const maps = $("#maps-link");
  if (maps) maps.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`;
  const addr = $("#contact-address");
  if (addr && CONFIG.city) addr.innerHTML = `${CONFIG.address}<br><span style="color:var(--muted);font-weight:500">${CONFIG.city}</span>`;
}

/* ============================================================
   2. NAV — état au scroll + menu mobile
   ============================================================ */
function initNav() {
  const nav = $("#nav");
  const burger = $("#burger");
  const menu = $("#mobile-menu");

  const closeMenu = () => {
    if (!document.body.classList.contains("menu-open")) return;
    document.body.classList.remove("menu-open");
    burger.setAttribute("aria-expanded", "false");
    burger.setAttribute("aria-label", "Ouvrir le menu");
    menu.setAttribute("aria-hidden", "true");
    unlockScroll();
  };
  const openMenu = () => {
    document.body.classList.add("menu-open");
    burger.setAttribute("aria-expanded", "true");
    burger.setAttribute("aria-label", "Fermer le menu");
    menu.setAttribute("aria-hidden", "false");
    lockScroll();
  };

  burger.addEventListener("click", () => {
    document.body.classList.contains("menu-open") ? closeMenu() : openMenu();
  });
  $$(".mobile-menu a").forEach((a) => a.addEventListener("click", closeMenu));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

  /* progression + nav compacte (un seul listener scroll, via rAF) */
  const progress = $("#progress");
  let ticking = false;
  const update = () => {
    ticking = false;
    const y = window.scrollY;
    nav.classList.toggle("is-scrolled", y > 24);
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (progress) progress.style.transform = `scaleX(${max > 0 ? Math.min(y / max, 1) : 0})`;
  };
  window.addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  update();
}

/* ============================================================
   2bis. BARRE « RÉSERVER » MOBILE
   Visible après le hero, cachée quand la réservation, le CTA final
   ou le footer sont à l'écran, et pendant la saisie (clavier ouvert).
   ============================================================ */
function initMobileBar() {
  const bar = $("#mbar");
  if (!bar || !("IntersectionObserver" in window)) return;
  const watched = ["hero", "reserver", "finale", "footer"];
  const visible = new Set();
  const sync = () => {
    const show = !visible.size;
    bar.classList.toggle("is-visible", show);
    bar.setAttribute("aria-hidden", show ? "false" : "true");
    document.body.classList.toggle("mbar-on", show);
  };
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target)));
    sync();
  }, { rootMargin: "0px 0px -15% 0px" });
  watched.forEach((sel) => { const el = $(sel === "hero" ? ".hero" : sel === "reserver" ? "#reserver" : `.${sel}`); if (el) io.observe(el); });

  // Clavier ouvert : on masque la barre (sinon elle remonte au-dessus du clavier sur iOS/Instagram).
  document.addEventListener("focusin", (e) => { if (e.target.matches("input, textarea, select")) document.body.classList.add("kb-open"); });
  document.addEventListener("focusout", (e) => { if (e.target.matches("input, textarea, select")) document.body.classList.remove("kb-open"); });
}

/* ============================================================
   2ter. VIDÉOS — hero + stories (lecture seulement à l'écran)
   ============================================================ */
/* ---------- HERO : diaporama vidéo en fondu ----------
   Une vidéo à l'écran à la fois ; la suivante est chargée pendant que
   la courante joue, puis apparaît en fondu par-dessus avec un lent dézoom.
   Pause automatique quand le hero n'est plus visible ou l'onglet caché. */
const SLIDE_MS = 6000;
function initHeroSlides() {
  const hero = $(".hero");
  const slides = $$(".hero__slide");
  const dotsWrap = $("#hero-dots");
  if (!hero || !slides.length) return;

  // Vidéos verticales partout (les versions « paysage » d'origine sont étirées).
  // Chargement paresseux : data-src → src juste avant le passage de la vidéo.
  const ensureLoaded = (v) => {
    const src = v.getAttribute("src") || v.dataset.src;
    if (v.getAttribute("src") === src) return;
    v.preload = "auto";
    v.src = src;
    v.load();
  };

  // Barres de progression
  const dots = slides.map(() => {
    const d = document.createElement("span");
    d.className = "hero__dot";
    d.innerHTML = "<i></i>";
    if (dotsWrap) dotsWrap.appendChild(d);
    return d;
  });
  if (dotsWrap) { dotsWrap.style.setProperty("--slide-ms", `${SLIDE_MS}ms`); dotsWrap.hidden = slides.length < 2; }

  let current = 0, timer = null, running = false;
  const play = (v) => { const pr = v.play(); if (pr && pr.catch) pr.catch(() => armHeroGesture()); };
  let gestureArmed = false;
  const armHeroGesture = () => {
    if (gestureArmed) return;
    gestureArmed = true;
    const retry = () => { gestureArmed = false; if (running) play(slides[current]); };
    window.addEventListener("touchend", retry, { passive: true, once: true });
    window.addEventListener("click", retry, { passive: true, once: true });
  };

  const paintDots = () => dots.forEach((d, i) => {
    d.classList.toggle("is-done", i < current);
    d.classList.remove("is-active");
    if (i === current) { void d.offsetWidth; d.classList.add("is-active"); } // relance l'animation
  });

  const goTo = (next) => {
    if (next === current) return;
    const prev = slides[current], incoming = slides[next];
    ensureLoaded(incoming);
    try { incoming.currentTime = 0; } catch {}
    play(incoming);
    prev.classList.add("is-leaving");
    prev.classList.remove("is-active");
    incoming.classList.add("is-active");
    current = next;
    paintDots();
    setTimeout(() => { prev.classList.remove("is-leaving"); prev.pause(); }, 1500);
    // précharge la suivante pendant que celle-ci joue
    ensureLoaded(slides[(current + 1) % slides.length]);
    schedule();
  };
  const schedule = () => {
    clearTimeout(timer);
    if (running && slides.length > 1) timer = setTimeout(() => goTo((current + 1) % slides.length), SLIDE_MS);
  };
  const start = () => {
    if (running) return;
    running = true;
    hero.classList.remove("is-paused");
    ensureLoaded(slides[current]);
    play(slides[current]);
    paintDots();
    schedule();
  };
  const stop = () => {
    running = false;
    clearTimeout(timer);
    hero.classList.add("is-paused");
    slides.forEach((v) => v.pause());
  };

  ensureLoaded(slides[0]);
  if (slides[1]) ensureLoaded(slides[1]);

  // Mouvement réduit demandé : une seule vidéo, pas de défilement
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    if (dotsWrap) dotsWrap.hidden = true;
    play(slides[0]);
    return;
  }

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([e]) => (e.isIntersecting ? start() : stop()), { threshold: 0.2 }).observe(hero);
  } else start();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else if (hero.getBoundingClientRect().bottom > 0) start();
  });
}

function initMedia() {
  const stories = $$(".story");
  const all = stories.map((s) => s.querySelector("video")).filter(Boolean);

  // Repli : lecture auto refusée (mode économie d'énergie, Data Saver, certains
  // navigateurs intégrés) → le premier tap relance les vidéos visibles.
  let gestureArmed = false;
  const inView = (el) => { const r = el.getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0 && r.left < window.innerWidth && r.right > 0; };
  const armGesture = () => {
    if (gestureArmed) return;
    gestureArmed = true;
    const retry = () => all.filter(inView).forEach((v) => { if (!v.closest(".story.is-user-paused")) tryPlay(v); });
    window.addEventListener("touchend", retry, { passive: true, once: true });
    window.addEventListener("click", retry, { passive: true, once: true });
  };
  const tryPlay = (v) => {
    const story = v.closest(".story");
    const pr = v.play();
    if (pr && pr.then) {
      pr.then(() => story && story.classList.remove("is-paused"))
        .catch(() => { if (story) story.classList.add("is-paused"); armGesture(); });
    }
  };

  if (!("IntersectionObserver" in window)) { all.forEach(tryPlay); return; }

  // Stories : TOUTES les vidéos du carrousel tournent dès que le carrousel
  // est visible (même celles à moitié à l'écran), et s'arrêtent quand on le quitte.
  const playStories = (on) => stories.forEach((s) => {
    const v = s.querySelector("video");
    if (!v) return;
    if (on) { if (!s.classList.contains("is-user-paused")) tryPlay(v); }
    else v.pause();
  });
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => playStories(e.isIntersecting));
  }, { threshold: 0.15 });
  const storyRail = $(".stories");
  if (storyRail) io.observe(storyRail);

  // Tap sur une story = pause / lecture (ignoré si on vient de faire glisser le carrousel)
  stories.forEach((s) => s.addEventListener("click", () => {
    if (s.closest(".rail") && s.closest(".rail").dataset.dragged === "1") return;
    const v = s.querySelector("video");
    if (!v) return;
    if (v.paused) { s.classList.remove("is-user-paused"); tryPlay(v); }
    else { v.pause(); s.classList.add("is-paused", "is-user-paused"); }
  }));

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) all.forEach((v) => v.pause());
    else all.filter(inView).forEach((v) => { if (!v.closest(".story.is-user-paused")) tryPlay(v); });
  });
}

/* ============================================================
   2quater. CARROUSELS — défilement horizontal partout :
   · doigt (natif) sur téléphone / navigateurs intégrés
   · flèches ‹ › + barre de progression sous chaque carrousel
   · glisser à la souris + molette/trackpad sur ordinateur
   ============================================================ */
const railUpdaters = [];
const updateRails = () => railUpdaters.forEach((fn) => fn());

function initRails() {
  $$(".rail").forEach((rail) => {
    const ctrl = document.createElement("div");
    ctrl.className = "rail-ctrl container";
    ctrl.innerHTML =
      `<div class="rail-ctrl__bar" aria-hidden="true"><span></span></div>` +
      `<button type="button" class="rail-ctrl__btn" data-dir="-1" aria-label="Précédent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"/></svg></button>` +
      `<button type="button" class="rail-ctrl__btn" data-dir="1" aria-label="Suivant"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg></button>`;
    rail.after(ctrl);
    const bar = ctrl.querySelector(".rail-ctrl__bar span");
    const [prev, next] = ctrl.querySelectorAll(".rail-ctrl__btn");

    // pas = largeur d'une carte + écart
    const stepSize = () => {
      const card = rail.firstElementChild;
      const gap = parseFloat(getComputedStyle(rail).columnGap) || 12;
      return card ? card.getBoundingClientRect().width + gap : rail.clientWidth * 0.8;
    };
    const update = () => {
      const max = rail.scrollWidth - rail.clientWidth;
      const scrollable = max > 4;
      ctrl.hidden = !scrollable;
      if (!scrollable) return;
      const ratio = rail.clientWidth / rail.scrollWidth;
      const pos = rail.scrollLeft / max;
      bar.style.width = `${Math.max(ratio * 100, 12)}%`;
      bar.style.transform = `translateX(${pos * (1 / Math.max(ratio, 0.12) - 1) * 100}%)`;
      prev.disabled = rail.scrollLeft <= 4;
      next.disabled = rail.scrollLeft >= max - 4;
    };
    railUpdaters.push(update);
    ctrl.querySelectorAll(".rail-ctrl__btn").forEach((b) => b.addEventListener("click", () => {
      rail.scrollBy({ left: Number(b.dataset.dir) * stepSize(), behavior: "smooth" });
    }));
    rail.addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });
    window.addEventListener("resize", update, { passive: true });
    if ("ResizeObserver" in window) new ResizeObserver(update).observe(rail);
    update();

    // Glisser à la souris (le tactile reste natif)
    let down = false, startX = 0, startLeft = 0, moved = 0;
    rail.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      down = true; moved = 0; startX = e.clientX; startLeft = rail.scrollLeft;
      rail.dataset.dragged = "0";
    });
    window.addEventListener("pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - startX;
      moved = Math.max(moved, Math.abs(dx));
      if (moved > 4) {
        rail.classList.add("is-dragging");
        rail.scrollLeft = startLeft - dx;
      }
    });
    window.addEventListener("pointerup", () => {
      if (!down) return;
      down = false;
      if (moved > 4) {
        rail.dataset.dragged = "1";
        setTimeout(() => { rail.dataset.dragged = "0"; }, 50);
        // on relâche : on revient au magnétisme sur la carte la plus proche
        const target = Math.round(rail.scrollLeft / stepSize()) * stepSize();
        rail.classList.remove("is-dragging");
        rail.scrollTo({ left: target, behavior: "smooth" });
      }
    });
    rail.addEventListener("dragstart", (e) => e.preventDefault()); // images non « attrapables »
  });
}

/* ============================================================
   3. REVEAL au scroll
   ============================================================ */
function initReveal() {
  const els = $$(".reveal");
  if (!("IntersectionObserver" in window)) { els.forEach((el) => el.classList.add("is-in")); return; }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add("is-in"); io.unobserve(entry.target); }
    });
  }, { threshold: 0.1, rootMargin: "0px 0px -6% 0px" });
  els.forEach((el) => io.observe(el));
}

/* ============================================================
   3bis. AVIS CLIENTS — badge hero + carrousel
   ============================================================ */
const STAR_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg>';
function starsHTML(rating, max = 5) {
  const r = Math.round(Number(rating) || 0);
  let out = "";
  for (let i = 1; i <= max; i++) out += `<span class="${i <= r ? "star-on" : "star-off"}">${STAR_SVG}</span>`;
  return out;
}
const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtReviewDate = (iso) => {
  try { return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso)); }
  catch { return ""; }
};

async function initReviews() {
  let data = null;
  try {
    const res = await fetch("/api/reviews", { cache: "no-store" });
    if (res.ok) data = await res.json();
  } catch { /* serveur indisponible */ }

  const summary = $("#reviews-summary");
  const grid = $("#reviews-grid");
  const empty = $("#reviews-empty");
  if (!data || !data.ok) { if (empty) empty.hidden = false; return; }

  const { reviews = [], stats = { avg: 0, count: 0 } } = data;
  const avg = String(stats.avg).replace(".", ",");

  const badge = $("#hero-rating");
  if (badge && stats.count > 0) {
    badge.innerHTML = `<span class="stars" aria-hidden="true">${starsHTML(stats.avg)}</span><b>${avg}/5</b><span class="sc">· ${stats.count} avis</span>`;
    badge.hidden = false;
  }

  if (!grid) return;
  if (!reviews.length) { if (summary) summary.hidden = true; if (empty) empty.hidden = false; return; }

  if (summary) {
    $("#reviews-avg").textContent = avg;
    $("#reviews-stars").innerHTML = starsHTML(stats.avg);
    $("#reviews-count").textContent = stats.count > 1 ? `${stats.count} avis vérifiés · via le QR du salon` : "1 avis · via le QR du salon";
    summary.hidden = false;
  }
  // Pas d'effet « reveal » sur les cartes : elles sont toujours visibles (corrige les avis invisibles).
  grid.innerHTML = reviews.map((r) => `
    <article class="review-card">
      <div class="review-card__top">
        <span class="review-card__name">${esc(r.name)}</span>
        <span class="review-card__date">${esc(fmtReviewDate(r.createdAt))}</span>
      </div>
      <div class="stars" role="img" aria-label="${Number(r.rating) || 0} sur 5">${starsHTML(r.rating)}</div>
      <p class="review-card__txt">${esc(r.comment)}</p>
    </article>`).join("");
  updateRails(); // le carrousel d'avis vient d'être rempli : flèches + barre à jour
}

/* ============================================================
   4. CRÉNEAUX PRIS — serveur (partagé) + repli localStorage
   ============================================================ */
async function fetchConfig() {
  try {
    const res = await fetch("/api/config", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.ok) {
      if (data.config) {
        if (data.config.schedule) cfg.schedule = data.config.schedule;
        if (data.config.step) cfg.step = data.config.step;
        cfg.closedDates = Array.isArray(data.config.closedDates) ? data.config.closedDates : [];
        if (data.config.deposit) cfg.deposit = data.config.deposit;
        cfg.paypalClientId = data.config.paypalClientId || "";
        cfg.telegramBotUsername = data.config.telegramBotUsername || "";
      }
      cfg.unavailable = data.unavailable || {};
      cfgLoaded = true;
    }
  } catch { /* serveur indisponible : valeurs par défaut + repli localStorage */ }
}

const depositFor = (price) => Math.ceil((price * cfg.deposit.percent) / 100);
const paymentRequired = () => !!(cfg.deposit.required && cfg.paypalClientId);

function getLocalBookings() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; }
  catch { return {}; }
}
function isBooked(date, time) {
  if (Array.isArray(cfg.unavailable[date]) && cfg.unavailable[date].includes(time)) return true;
  const b = getLocalBookings();
  return Array.isArray(b[date]) && b[date].includes(time);
}
function addBooking(date, time) {
  (cfg.unavailable[date] ||= []).push(time);
  const b = getLocalBookings();
  if (!b[date]) b[date] = [];
  if (!b[date].includes(time)) b[date].push(time);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(b)); } catch {}
}
function slotIsPast(date, time, now = new Date()) {
  if (date !== ymd(now)) return date < ymd(now);
  return hhmmToMin(time) <= now.getHours() * 60 + now.getMinutes() + LEAD_MIN;
}
const slotAvailable = (date, time) => !slotIsPast(date, time) && !isBooked(date, time);

/* ============================================================
   4bis. "MES RENDEZ-VOUS" (stockage local côté client)
   ============================================================ */
const MY_BOOKINGS_KEY = "johan_mine_v1";
function getMyBookings() {
  try { const a = JSON.parse(localStorage.getItem(MY_BOOKINGS_KEY)); return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function saveMyBookings(list) { try { localStorage.setItem(MY_BOOKINGS_KEY, JSON.stringify(list)); } catch {} }
function addMyBooking(b) {
  const list = getMyBookings();
  if (!list.some((x) => x.id === b.id)) list.push(b);
  saveMyBookings(list);
}
function removeMyBooking(id) { saveMyBookings(getMyBookings().filter((x) => x.id !== id)); }
function upcomingMyBookings() {
  const now = new Date();
  const all = getMyBookings();
  const upcoming = all
    .filter((b) => {
      const [h, m] = b.time.split(":").map(Number);
      const dt = new Date(b.date + "T00:00:00"); dt.setHours(h, m, 0, 0);
      return dt >= now;
    })
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (upcoming.length !== all.length) saveMyBookings(upcoming);
  return upcoming;
}

function renderMyBookingsBar() {
  const bar = $("#my-bookings-bar");
  const list = $("#myb-list");
  if (!bar || !list) return;
  const upcoming = upcomingMyBookings();
  if (!upcoming.length || bar.dataset.collapsed === "1") { bar.hidden = true; return; }
  bar.hidden = false;
  list.innerHTML = "";
  upcoming.forEach((b) => {
    const card = document.createElement("div");
    card.className = "myb-card";
    card.innerHTML =
      `<div class="myb-card__when"><b>${esc(b.time)}</b><br>${esc(cap1(b.dateLabel || ""))}</div>` +
      `<div class="myb-card__svc">${esc(b.serviceLabel)} · ${esc(b.price)}€</div>`;
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "myb-card__btn"; btn.textContent = "Gérer";
    btn.addEventListener("click", () => openManageModal(b));
    card.appendChild(btn);
    list.appendChild(card);
  });
}

/* ---- modals ---- */
let lastBooking = null;

function openModal(id) {
  const m = $(id);
  if (!m || !m.hidden) return;
  m.hidden = false;
  lockScroll();
  // focus sur la boîte (lecteurs d'écran) sans anneau visible sur la croix
  const card = m.querySelector(".bmodal__card");
  if (card) { card.setAttribute("tabindex", "-1"); card.focus({ preventScroll: true }); }
}
function closeModal(id) {
  const m = $(id);
  if (!m || m.hidden) return;
  m.hidden = true;
  unlockScroll();
}

function showConfirmModal(booking, viaServer) {
  lastBooking = booking;
  const depositLine = booking.depositPaid
    ? `<br><span class="is-ok">Acompte ${booking.depositAmount}€ réglé · reste ${booking.price - booking.depositAmount}€ sur place</span>`
    : "";
  $("#bm-recap").innerHTML = `<b>${esc(booking.serviceLabel)}</b> · ${esc(booking.price)}€<br>${esc(cap1(booking.dateLabel || ""))} à <b>${esc(booking.time)}</b>${depositLine}`;

  const tgWrap = $("#bm-tg-wrap");
  const tg = $("#bm-tg");
  if (viaServer && cfg.telegramBotUsername) {
    tg.href = `https://t.me/${cfg.telegramBotUsername}?start=${encodeURIComponent(booking.id)}`;
    tgWrap.hidden = false;
  } else {
    tgWrap.hidden = true;
  }

  buildCalendar(booking);

  $("#bm-note").textContent = viaServer
    ? "Ta demande est partie chez Johan, il te confirme rapidement."
    : "Serveur indisponible : le récap est copié, envoie-le à Johan sur Instagram.";

  openModal("#booking-modal");
}

let manageTarget = null;
function openManageModal(b) {
  manageTarget = b;
  $("#mm-recap").innerHTML = `<b>${esc(b.serviceLabel)}</b> · ${esc(b.price)}€<br>${esc(cap1(b.dateLabel || ""))} à <b>${esc(b.time)}</b>`;
  $("#mm-cancel-form").hidden = true;
  $("#mm-cancel-error").textContent = "";
  $("#mm-phone").value = "";
  openModal("#manage-modal");
}

async function doCancelBooking(id, phone) {
  const errEl = $("#mm-cancel-error");
  errEl.textContent = "";
  try {
    const res = await fetch("/api/booking/cancel", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, phone }),
    });
    const data = await res.json().catch(() => null);
    if (res.status === 403) { errEl.textContent = "Ce numéro ne correspond pas au rendez-vous."; return false; }
    if (res.status === 404) { errEl.textContent = "Rendez-vous introuvable (déjà annulé ?)."; }
    if (res.status === 429) { errEl.textContent = "Trop de tentatives. Réessaie plus tard."; return false; }
    if (!res.ok || !data || !data.ok) { errEl.textContent = "Échec de l'annulation. Réessaie."; return false; }
    return true;
  } catch { errEl.textContent = "Réseau indisponible. Réessaie."; return false; }
}

/* ============================================================
   5. FORMULAIRE DE RÉSERVATION
   ============================================================ */
function buildServiceChips() {
  const wrap = $("#service-options");
  wrap.innerHTML = "";
  Object.entries(SERVICES).forEach(([id, s]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.dataset.service = id;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", "false");
    btn.innerHTML = `<span class="chip__name">${s.label}</span><span class="chip__meta"><b>${s.price}€</b> · ≈ ${s.minutes} min</span>`;
    btn.addEventListener("click", () => selectService(id));
    wrap.appendChild(btn);
  });
}

function openDays() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayKey = ymd(today);
  const out = [];
  for (let i = 0; i < DAYS_SCAN && out.length < DAYS_SHOWN; i++) {
    const d = new Date(today); d.setDate(today.getDate() + i);
    if (dayIsOpen(d)) out.push({ d, key: ymd(d), isToday: ymd(d) === todayKey });
  }
  return out;
}

// Premier créneau réellement disponible (tous jours confondus).
function nextAvailable() {
  for (const { key } of openDays()) {
    const t = slotsForDate(key).find((time) => slotAvailable(key, time));
    if (t) return { date: key, time: t };
  }
  return null;
}
function nextLabel(n) {
  const d = new Date(n.date + "T00:00:00");
  const today = new Date(); const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  const day = n.date === ymd(today) ? "aujourd'hui" : n.date === ymd(tomorrow) ? "demain" : fmtShort.format(d).replace(".", "");
  return `${day} à ${fmtHeure(n.time)}`;
}

function buildDateStrip() {
  const wrap = $("#date-strip");
  wrap.innerHTML = "";
  const days = openDays();
  if (days.length === 0) {
    wrap.innerHTML = `<p class="slot-grid__empty">Aucune date disponible pour le moment.</p>`;
    return;
  }
  for (const { d, key, isToday } of days) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "date-cell";
    cell.dataset.date = key;
    cell.setAttribute("role", "radio");
    cell.setAttribute("aria-checked", "false");
    if (isToday) cell.classList.add("is-today");
    const dow = isToday ? "Auj." : fmtDow.format(d).replace(".", "");
    cell.innerHTML = `<span class="date-cell__dow">${dow}</span><span class="date-cell__day">${d.getDate()}</span><span class="date-cell__mon">${fmtMon.format(d).replace(".", "")}</span>`;
    cell.addEventListener("click", () => selectDate(key, true));
    wrap.appendChild(cell);
  }
}

function markActiveDate() {
  let activeCell = null;
  $$("#date-strip .date-cell").forEach((c) => {
    const on = c.dataset.date === state.date;
    c.classList.toggle("is-active", on);
    c.setAttribute("aria-checked", on ? "true" : "false");
    if (on) activeCell = c;
  });
  // ramène le jour choisi dans le bandeau (sans faire bouger la page)
  if (activeCell) {
    const strip = $("#date-strip");
    const left = activeCell.offsetLeft - strip.offsetLeft - 16;
    if (left < strip.scrollLeft || left + activeCell.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = Math.max(0, left);
  }
}

function buildSlots() {
  const wrap = $("#slot-grid");
  wrap.innerHTML = "";
  if (!state.date) {
    wrap.innerHTML = `<p class="slot-grid__empty">Choisis d'abord un jour.</p>`;
    return;
  }
  let available = 0;
  for (const time of slotsForDate(state.date)) {
    const past = slotIsPast(state.date, time);
    const taken = isBooked(state.date, time);
    if (past) continue; // un créneau passé n'a pas d'intérêt à l'écran
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "slot";
    btn.textContent = time.replace(":", "h");
    btn.dataset.time = time;
    btn.setAttribute("role", "radio");
    if (taken) {
      btn.disabled = true;
      btn.setAttribute("aria-disabled", "true");
      btn.title = "Créneau déjà pris";
    } else {
      available++;
      btn.setAttribute("aria-checked", String(state.time === time));
      if (state.time === time) btn.classList.add("is-active");
      btn.addEventListener("click", () => selectTime(time));
    }
    wrap.appendChild(btn);
  }
  if (state.time && !slotsForDate(state.date).includes(state.time)) state.time = null;
  if (available === 0) {
    const note = document.createElement("p");
    note.className = "slot-grid__empty";
    note.textContent = "Plus de créneau ce jour-là. Essaie un autre jour.";
    wrap.appendChild(note);
  }
}

/* Guidage : après chaque choix, on fait apparaître l'étape suivante
   si elle est sous l'écran (on ne remonte jamais la page). */
function firstIncompleteStep() {
  if (!state.service) return $("#step-1");
  if (!state.date) return $("#step-2");
  if (!state.time) return $("#step-3");
  if (!readyDetails()) return $("#step-4");
  return $(".booking__foot");
}
function guide() {
  const el = firstIncompleteStep();
  if (!el) return;
  const r = el.getBoundingClientRect();
  const vh = window.innerHeight;
  const overflow = Math.min(r.bottom - vh + 24, r.top - 90);
  if (overflow > 0) window.scrollBy({ top: overflow, behavior: "smooth" });
}
function markSteps() {
  const done = [!!state.service, !!state.date, !!state.time, readyDetails()];
  done.forEach((ok, i) => { const s = $(`#step-${i + 1}`); if (s) s.classList.toggle("is-done", ok); });
}

function selectService(id, opts = {}) {
  state.service = id;
  $$("#service-options .chip").forEach((c) => {
    const on = c.dataset.service === id;
    c.classList.toggle("is-active", on);
    c.setAttribute("aria-checked", on ? "true" : "false");
  });
  buildSlots(); // la durée peut changer les créneaux possibles
  updateSummary();
  if (!opts.silent) guide();
}

function selectDate(key, fromUser) {
  if (state.date !== key) state.time = null;
  state.date = key;
  markActiveDate();
  buildSlots();
  updateSummary();
  if (fromUser) guide();
}

function selectTime(time, opts = {}) {
  state.time = time;
  $$("#slot-grid .slot").forEach((s) => {
    const on = s.dataset.time === time && !s.disabled;
    s.classList.toggle("is-active", on);
    if (!s.disabled) s.setAttribute("aria-checked", on ? "true" : "false");
  });
  updateSummary();
  if (!opts.silent) guide();
}

function readyDetails() {
  const name = $("#cust-name").value.trim();
  const phone = $("#cust-phone").value.trim();
  return name.length >= 2 && validPhone(phone);
}

function updateSummary() {
  const summary = $("#booking-summary");
  const submit = $("#booking-submit");
  markSteps();

  if (!state.service) {
    summary.innerHTML = state.date && state.time
      ? `${cap1(fmtFull.format(new Date(state.date + "T00:00:00")))} à <b>${fmtHeure(state.time)}</b> — choisis ta prestation.`
      : "Sélectionne une prestation pour commencer.";
    submit.disabled = true;
    submit.textContent = "Confirmer le rendez-vous";
    return;
  }
  const s = SERVICES[state.service];
  let txt = `<b>${s.label}</b> <span class="price">${s.price}€</span>`;
  if (state.date) txt += ` · ${fmtFull.format(new Date(state.date + "T00:00:00"))}`;
  if (state.time) txt += ` à <b>${fmtHeure(state.time)}</b>`;
  if (!state.date) txt += " — choisis un jour.";
  else if (!state.time) txt += " — choisis une heure.";
  else if (!readyDetails()) txt += " — plus que ton prénom et ton numéro.";
  summary.innerHTML = txt;

  const ready = !!(state.service && state.date && state.time && readyDetails());
  submit.disabled = !ready;
  submit.textContent = ready && paymentRequired()
    ? `Payer l'acompte de ${depositFor(s.price)}€ et réserver`
    : "Confirmer le rendez-vous";
}

function validPhone(v) {
  const digits = v.replace(/\D/g, "");
  return digits.length >= 9 && digits.length <= 15;
}

/* ---------- prochain créneau : hero, barre mobile, raccourci ---------- */
function renderNext() {
  const n = cfgLoaded ? nextAvailable() : null;
  const label = n ? nextLabel(n) : "";
  const hero = $("#hero-next");
  if (hero) { hero.hidden = !n; if (n) hero.textContent = `Dispo ${label}`; }
  const mb = $("#mbar-next");
  if (mb) mb.textContent = n ? `Dispo ${label}` : "Réserve en ligne";
  const q = $("#quick-slot");
  if (q) {
    const already = n && state.date === n.date && state.time === n.time;
    q.hidden = !n || already;
    if (n) { $("#quick-slot-label").textContent = cap1(label); q.dataset.date = n.date; q.dataset.time = n.time; }
  }
}

/* ============================================================
   6. CONFIRMATION (flux serveur inchangé)
   ============================================================ */
async function handleSubmit() {
  const errorEl = $("#booking-error");
  errorEl.textContent = "";

  const nameEl = $("#cust-name");
  const phoneEl = $("#cust-phone");
  const name = nameEl.value.trim();
  const phone = phoneEl.value.trim();

  nameEl.classList.toggle("is-error", name.length < 2);
  phoneEl.classList.toggle("is-error", !validPhone(phone));

  if (!state.service || !state.date || !state.time) {
    errorEl.textContent = "Choisis une prestation, un jour et une heure.";
    return;
  }
  if (name.length < 2) { errorEl.textContent = "Indique ton prénom."; nameEl.focus(); return; }
  if (!validPhone(phone)) { errorEl.textContent = "Indique un numéro de téléphone valide."; phoneEl.focus(); return; }

  if (isBooked(state.date, state.time)) {
    errorEl.textContent = "Ce créneau vient d'être pris, choisis-en un autre.";
    state.time = null; buildSlots(); updateSummary();
    return;
  }

  if (paymentRequired()) await showPaymentStep(name, phone);
  else await submitBooking(name, phone);
}

async function submitBooking(name, phone) {
  const errorEl = $("#booking-error");
  const submit = $("#booking-submit");
  const s = SERVICES[state.service];
  const d = new Date(state.date + "T00:00:00");
  const dateLabel = fmtFull.format(d);

  const submitLabel = submit.textContent;
  submit.disabled = true;
  submit.textContent = "Envoi…";

  let viaServer = false;
  let serverBooking = null;
  try {
    const res = await fetch("/api/book", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ service: state.service, date: state.date, time: state.time, name, phone }),
    });
    if (res.status === 409) {
      await fetchConfig();
      state.time = null; buildSlots(); updateSummary(); renderNext();
      errorEl.textContent = "Ce créneau vient d'être pris, choisis-en un autre.";
      submit.textContent = submitLabel;
      return;
    }
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.ok) {
      viaServer = true;
      serverBooking = data.booking || { id: data.id, service: state.service, serviceLabel: s.label, price: s.price, date: state.date, dateLabel, time: state.time, name, phone, depositPaid: false };
    } else if (res.status >= 400 && res.status < 500 && data && data.error) {
      // refus explicite du serveur (jour fermé, heure invalide…) : on n'enregistre rien en local
      await fetchConfig(); renderBooking();
      errorEl.textContent = "Ce créneau n'est plus disponible, choisis-en un autre.";
      submit.textContent = submitLabel;
      return;
    } else throw new Error("réponse serveur invalide");
  } catch {
    viaServer = false; // serveur indisponible → repli Instagram
  }

  addBooking(state.date, state.time);

  if (viaServer) {
    addMyBooking(serverBooking);
    showConfirmModal(serverBooking, true);
    showToast("Demande envoyée à Johan.");
  } else {
    const localB = { id: `${state.date}-${state.time}-local-${Date.now()}`, service: state.service, serviceLabel: s.label, price: s.price, date: state.date, dateLabel, time: state.time, name, phone, depositPaid: false };
    addMyBooking(localB);
    copyToClipboard(
      `Bonjour ${CONFIG.name},\nJe souhaite réserver :\n- ${s.label} (${s.price}€)\n- ${dateLabel} à ${state.time}\n- Prénom : ${name}\n- Tél : ${phone}\nMerci !`
    );
    showConfirmModal(localB, false);
    showToast("Récap copié, colle-le dans ton DM Instagram.");
  }
  renderMyBookingsBar();
  state.time = null;
  buildSlots(); updateSummary(); renderNext();
  submit.textContent = "Confirmer le rendez-vous";
}

/* ---------- flux acompte PayPal (inchangé) ---------- */
async function showPaymentStep(name, phone) {
  const s = SERVICES[state.service];
  const d = new Date(state.date + "T00:00:00");
  const dateLabel = fmtFull.format(d);
  const deposit = depositFor(s.price);

  $("#booking-form").hidden = true;
  const pay = $("#booking-pay");
  pay.hidden = false;
  $("#pay-recap").innerHTML = `<b>${s.label}</b> · ${s.price}€<br>${dateLabel} à <b>${state.time}</b>`;
  $("#pay-amount").innerHTML = `Acompte à régler : <b>${deposit}€</b> <span class="pay__remaining">(reste ${s.price - deposit}€ sur place)</span>`;
  $("#pay-error").textContent = "";
  pay.scrollIntoView({ behavior: "smooth", block: "start" });

  try { await loadPaypalSDK(); }
  catch { $("#pay-error").textContent = "Impossible de charger PayPal. Réessaie dans un instant."; return; }

  const container = $("#paypal-button-container");
  container.innerHTML = "";
  if (!window.paypal) { $("#pay-error").textContent = "Impossible de charger PayPal. Réessaie dans un instant."; return; }

  window.paypal.Buttons({
    style: { layout: "vertical", shape: "rect", label: "pay", color: "black" },
    createOrder: async () => {
      const res = await fetch("/api/paypal/order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ service: state.service, date: state.date, time: state.time, name, phone }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 409 || (data && data.error === "creneau_pris")) { handleSlotTaken(); throw new Error("creneau_pris"); }
      if (!res.ok || !data || !data.ok) { $("#pay-error").textContent = "Impossible de préparer le paiement. Réessaie."; throw new Error("order_failed"); }
      return data.orderID;
    },
    onApprove: async (approval) => {
      $("#pay-error").textContent = "";
      const res = await fetch("/api/paypal/capture", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderID: approval.orderID, service: state.service, date: state.date, time: state.time, name, phone }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 409 || (data && data.error === "creneau_pris")) { handleSlotTaken(); return; }
      if (!res.ok || !data || !data.ok) { $("#pay-error").textContent = "Le paiement n'a pas pu être validé. Réessaie ou contacte Johan."; return; }
      addBooking(state.date, state.time);
      const booking = data.booking || { id: data.id, service: state.service, serviceLabel: s.label, price: s.price, date: state.date, dateLabel, time: state.time, name, phone, depositPaid: true, depositAmount: deposit };
      addMyBooking(booking);
      renderMyBookingsBar();
      showConfirmModal(booking, true);
      showToast("Acompte réglé, rendez-vous confirmé ✓");
      backFromPayment(false);
      state.time = null; buildSlots(); updateSummary(); renderNext();
    },
    onCancel: () => { $("#pay-error").textContent = "Paiement annulé. Tu peux recommencer."; },
    onError: (err) => {
      if (err && /creneau_pris|order_failed/.test(String(err.message))) return;
      $("#pay-error").textContent = "Une erreur est survenue. Réessaie.";
    },
  }).render(container);
}

let paypalSdkLoading = null;
function loadPaypalSDK() {
  if (window.paypal) return Promise.resolve();
  if (paypalSdkLoading) return paypalSdkLoading;
  paypalSdkLoading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(cfg.paypalClientId)}&currency=EUR&intent=capture`;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { paypalSdkLoading = null; reject(new Error("sdk_load_failed")); };
    document.head.appendChild(s);
  });
  return paypalSdkLoading;
}

function handleSlotTaken() {
  $("#pay-error").textContent = "";
  backFromPayment();
  $("#booking-error").textContent = "Ce créneau vient d'être pris, choisis-en un autre.";
  fetchConfig().then(() => { state.time = null; buildSlots(); updateSummary(); renderNext(); });
}

function backFromPayment(scroll = true) {
  $("#booking-pay").hidden = true;
  $("#booking-form").hidden = false;
  $("#paypal-button-container").innerHTML = "";
  if (scroll) $("#reserver").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- Ajout à l'agenda : Google Agenda (partout) + .ics (navigateurs classiques) ---------- */
let icsURL = null;
function buildCalendar(b) {
  const svc = SERVICES[b.service] || { label: b.serviceLabel, minutes: 45, price: b.price };
  const [h, m] = String(b.time).split(":").map(Number);
  const start = new Date(b.date + "T00:00:00"); start.setHours(h, m, 0, 0);
  const end = new Date(start.getTime() + svc.minutes * 60000);
  const fmt = (dt) => `${dt.getFullYear()}${pad2(dt.getMonth() + 1)}${pad2(dt.getDate())}T${pad2(dt.getHours())}${pad2(dt.getMinutes())}00`;
  const title = `${b.serviceLabel || svc.label} chez ${CONFIG.name}`;
  const where = [CONFIG.address, CONFIG.city].filter(Boolean).join(", ");

  const gcal = $("#bm-gcal");
  if (gcal) {
    gcal.href = "https://calendar.google.com/calendar/render?action=TEMPLATE"
      + `&text=${encodeURIComponent(title)}`
      + `&dates=${fmt(start)}/${fmt(end)}`
      + "&ctz=Europe/Paris"
      + `&location=${encodeURIComponent(where)}`
      + `&details=${encodeURIComponent(`Rendez-vous ${b.serviceLabel || svc.label} (${b.price}€).`)}`;
  }

  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Johan Barbier//RDV//FR", "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${b.id || `${b.date}-${b.time}`}@johan-barbier`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${title}`,
    `LOCATION:${where}`,
    `DESCRIPTION:Rendez-vous ${b.serviceLabel || svc.label} (${b.price}€).`,
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  if (icsURL) URL.revokeObjectURL(icsURL);
  icsURL = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
}

function resetBooking() {
  state.service = null; state.time = null;
  $("#cust-name").value = ""; $("#cust-phone").value = "";
  $("#cust-name").classList.remove("is-error");
  $("#cust-phone").classList.remove("is-error");
  $("#booking-error").textContent = "";
  const pay = $("#booking-pay"); if (pay) { pay.hidden = true; $("#paypal-button-container").innerHTML = ""; }
  buildServiceChips();
  buildSlots();
  updateSummary();
  renderNext();
  $("#booking-form").hidden = false;
  $("#reserver").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ============================================================
   7. CLIPBOARD + TOAST
   ============================================================ */
function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  else fallbackCopy(text);
}
function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  ta.style.fontSize = "16px"; // évite le zoom iOS
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); } catch {}
  document.body.removeChild(ta);
}

let toastTimer = null;
function showToast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("is-visible"), 4200);
}

/* ============================================================
   8. DÉCLENCHEURS "Réserver" (cartes prestations)
   ============================================================ */
function initBookTriggers() {
  $$(".book-trigger").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.service;
      if (id && SERVICES[id]) selectService(id, { silent: true });
      $(state.date ? "#step-3" : "#step-2").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  const q = $("#quick-slot");
  if (q) q.addEventListener("click", () => {
    if (!q.dataset.date) return;
    selectDate(q.dataset.date, false);
    selectTime(q.dataset.time, { silent: true });
    renderNext();
    showToast(`Créneau ${nextLabel({ date: q.dataset.date, time: q.dataset.time })} sélectionné.`);
    guide();
  });
}

/* ============================================================
   HORAIRES (public) — aujourd'hui, ouvert/fermé, semaine
   ============================================================ */
const DAY_FULL = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const dayLabel = (c) => {
  if (!c || !c.open || !Array.isArray(c.ranges) || c.ranges.length === 0) return "Fermé";
  return c.ranges.map((r) => `${fmtHeure(r.start)} – ${fmtHeure(r.end)}`).join(", ");
};
const rangesOf = (d) => {
  const c = dayCfg(d.getDay());
  if (!c.open || !Array.isArray(c.ranges) || cfg.closedDates.includes(ymd(d))) return [];
  return c.ranges.filter((r) => r && r.start && r.end).slice().sort((a, b) => a.start.localeCompare(b.start));
};

function renderHours() {
  const now = new Date();
  const todayDow = now.getDay();
  const order = [1, 2, 3, 4, 5, 6, 0];
  const list = $("#hours-list");
  if (list) {
    const closedToday = cfg.closedDates.includes(ymd(now));
    list.innerHTML = order.map((d) => {
      const c = dayCfg(d);
      const isToday = d === todayDow;
      const open = !!(c.open && Array.isArray(c.ranges) && c.ranges.length) && !(isToday && closedToday);
      const label = isToday && closedToday ? "Fermé aujourd'hui" : dayLabel(c);
      return `<div class="hours-row${isToday ? " is-today" : ""}"><span>${DAY_FULL[d]}</span><span${open ? "" : ' class="is-closed"'}>${label}</span></div>`;
    }).join("");
  }

  // Aujourd'hui : plage + statut ouvert / fermé
  const ranges = rangesOf(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const fact = $("#fact-today");
  if (fact) fact.textContent = ranges.length ? `${fmtHeure(ranges[0].start)} – ${fmtHeure(ranges[ranges.length - 1].end)}` : "Fermé";

  const badge = $("#open-badge");
  if (badge) {
    const cur = ranges.find((r) => nowMin >= hhmmToMin(r.start) && nowMin < hhmmToMin(r.end));
    const later = ranges.find((r) => hhmmToMin(r.start) > nowMin);
    badge.classList.toggle("is-open", !!cur);
    badge.textContent = cur ? `Ouvert · jusqu'à ${fmtHeure(cur.end)}`
      : later ? `Fermé · ouvre à ${fmtHeure(later.start)}`
      : "Fermé pour aujourd'hui";
    badge.hidden = false;
  }
}

/* ============================================================
   RENDU de la partie réservation selon la config
   ============================================================ */
function renderBooking() {
  renderHours();
  buildDateStrip();
  const days = openDays();
  if (!state.date || !days.some((x) => x.key === state.date)) {
    const n = cfgLoaded ? nextAvailable() : null;
    state.date = n ? n.date : (days.length ? days[0].key : null);
  }
  markActiveDate();
  buildSlots();
  updateSummary();
  renderNext();
}

/* ============================================================
   INIT
   ============================================================ */
function init() {
  initStatic();
  initNav();
  initMobileBar();
  initReveal();
  initRails();
  initHeroSlides();
  initMedia();

  buildServiceChips();
  initBookTriggers();

  // Horaires : rien d'affiché tant que la config serveur n'est pas là (évite les fausses infos).
  fetchConfig().then(renderBooking);
  buildSlots(); updateSummary();
  initReviews();
  renderMyBookingsBar();

  $("#cust-name").addEventListener("input", updateSummary);
  $("#cust-phone").addEventListener("input", updateSummary);
  $("#cust-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#cust-phone").focus(); } });
  $("#cust-phone").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); guide(); } });
  $("#booking-submit").addEventListener("click", handleSubmit);
  const payBack = $("#pay-back"); if (payBack) payBack.addEventListener("click", () => backFromPayment());

  // ---- Modals : fermeture ----
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) closeModal("#booking-modal");
    if (e.target.closest("[data-mclose]")) closeModal("#manage-modal");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    closeModal("#booking-modal");
    closeModal("#manage-modal");
  });

  // ---- Boutons du modal de confirmation ----
  $("#bm-manage").addEventListener("click", () => {
    closeModal("#booking-modal");
    if (lastBooking) { renderMyBookingsBar(); openManageModal(lastBooking); }
  });
  $("#bm-ics").addEventListener("click", () => {
    if (!icsURL) return;
    const a = document.createElement("a");
    a.href = icsURL;
    a.download = "rdv-johan.ics";
    document.body.appendChild(a); a.click(); a.remove();
  });

  // ---- Modal de gestion (annuler / modifier) ----
  $("#mm-cancel").addEventListener("click", () => {
    $("#mm-cancel-form").hidden = false;
    $("#mm-phone").focus();
  });
  $("#mm-modify").addEventListener("click", async () => {
    if (!manageTarget) return;
    const ok = await doCancelBooking(manageTarget.id, manageTarget.phone);
    removeMyBooking(manageTarget.id);
    renderMyBookingsBar();
    closeModal("#manage-modal");
    showToast(ok ? "Ancien RDV annulé. Choisis un nouveau créneau." : "RDV local retiré. Choisis un nouveau créneau.");
    await fetchConfig();
    resetBooking();
  });
  $("#mm-cancel-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!manageTarget) return;
    const phone = $("#mm-phone").value.trim();
    if (!validPhone(phone)) { $("#mm-cancel-error").textContent = "Numéro invalide."; return; }
    const ok = await doCancelBooking(manageTarget.id, phone);
    if (ok) {
      removeMyBooking(manageTarget.id);
      renderMyBookingsBar();
      closeModal("#manage-modal");
      showToast("Rendez-vous annulé.");
      await fetchConfig(); renderBooking();
    }
  });

  const collapse = $("#myb-collapse");
  if (collapse) collapse.addEventListener("click", () => {
    $("#my-bookings-bar").dataset.collapsed = "1";
    renderMyBookingsBar();
  });

  // Horaires « ouvert / fermé » et créneaux passés : rafraîchis chaque minute.
  setInterval(() => { if (cfgLoaded) { renderHours(); buildSlots(); updateSummary(); renderNext(); } }, 60000);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
