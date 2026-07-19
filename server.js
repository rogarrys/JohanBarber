/* ============================================================
   JOHAN · Barbier — Serveur (sans dépendance externe)
   - Sert le site + le panel admin
   - API réservation (data/bookings.json)
   - Réglages horaires gérés par l'admin (data/settings.json)
   - Notifications : Telegram + e-mail
   Démarrage : npm start
   ============================================================ */

import http from "node:http";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, "data");
const BOOK_FILE = path.join(DATA_DIR, "bookings.json");
const SET_FILE = path.join(DATA_DIR, "settings.json");

/* ---------- charge .env si présent ---------- */
(function loadEnv() {
  const p = path.join(ROOT, ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
})();

const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_SECRET = process.env.ADMIN_SECRET || ("johan-" + ADMIN_PASSWORD);
const EMAIL_API_KEY = process.env.EMAIL_API_KEY || "";
const EMAIL_TO = process.env.EMAIL_TO || "";
const EMAIL_FROM = process.env.EMAIL_FROM || "JOHAN Barbier <onboarding@resend.dev>";
const PORT = process.env.PORT || process.argv[2] || 3000;

/* ---------- PayPal (acompte pour bloquer le RDV) ----------
   Le CLIENT_ID est public (envoyé au navigateur via /api/config) ;
   le SECRET, lui, ne quitte jamais le serveur. Aucune dépendance npm :
   on appelle l'API REST PayPal v2 directement en fetch natif. */
const PP_CID = process.env.PAYPAL_CLIENT_ID || "";
const PP_SECRET = process.env.PAYPAL_SECRET || process.env.PAYPAL_CLIENT_SECRET || "";
const PP_LIVE = (process.env.PAYPAL_ENV || "sandbox").toLowerCase() === "live";
const PP_BASE = PP_LIVE ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
const PP_READY = !!(PP_CID && PP_SECRET);
// token d'accès PayPal mis en cache (validité ~32400s)
let ppToken = null, ppTokenExp = 0;

/* ---------- prestations ---------- */
const SERVICES = {
  "coupe": { label: "Coupe", price: 15, minutes: 45 },
  "coupe-barbe": { label: "Coupe + Barbe", price: 20, minutes: 45 },
};

/* ---------- réglages (modifiables par l'admin) ----------
   Planning par jour : schedule[0..6] (0=dimanche ... 6=samedi),
   chaque jour = { open, ranges: [ {start:"10:00", end:"12:00"}, {start:"14:00", end:"19:00"} ] }
   (plusieurs plages pour gérer les pauses ; 1 plage = cas particulier). */
const newDay = (open = true, ranges = [{ start: "11:00", end: "21:00" }]) => ({ open, ranges });
const DEFAULT_SETTINGS = {
  step: 30,
  schedule: { 0: newDay(), 1: newDay(), 2: newDay(), 3: newDay(), 4: newDay(), 5: newDay(), 6: newDay() },
  closedDates: [],   // jours de congé ponctuels : ["2026-07-14", ...]
  blockedSlots: {},  // créneaux bloqués : { "2026-06-20": ["14:00"] }
  notifyEmail: "",   // adresse e-mail de réception (via .env de préférence)
  // Acompte PayPal pour bloquer le RDV. required: false → flux gratuit (comportement historique).
  deposit: { required: false, percent: 50 },
};

/* ---------- utils ---------- */
const pad2 = (n) => String(n).padStart(2, "0");
const hhmmToMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const minToHHMM = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
const ymdToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const fmtDateFR = (ymd) =>
  new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" })
    .format(new Date(ymd + "T00:00:00"));

const dowOf = (date) => new Date(date + "T00:00:00").getDay();
function genSlotsForDow(dow) {
  const dc = settings.schedule[dow];
  if (!dc || !dc.open || !Array.isArray(dc.ranges)) return [];
  const out = new Set();
  for (const r of dc.ranges) {
    if (!r || !r.start || !r.end) continue;
    const start = hhmmToMin(r.start), end = hhmmToMin(r.end);
    for (let m = start; m <= end; m += settings.step) out.add(minToHHMM(m)); // dernier créneau = heure de fermeture
  }
  // Tri chronologique des créneaux (Set ne garantit pas l'ordre).
  return [...out].sort((a, b) => a.localeCompare(b));
}

/* ---------- stockage : Supabase (persistant) ou fichiers JSON (repli local) ---------- */
function loadJSON(file, fallback) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fallback; }
}
function saveJSON(file, obj) {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(obj, null, 2));
}

const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SB_KEY = process.env.SUPABASE_KEY || "";
const USE_SB = !!(SB_URL && SB_KEY);

function sb(path, opts = {}) {
  return fetch(`${SB_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, "content-type": "application/json", ...(opts.headers || {}) },
  });
}
const rowToBooking = (r) => ({
  id: r.id, service: r.service, serviceLabel: r.service_label, price: r.price,
  date: r.date, dateLabel: r.date_label, time: r.time, name: r.name, phone: r.phone, createdAt: r.created_at,
  depositPaid: !!r.deposit_paid, depositAmount: r.deposit_amount ?? null, paypalOrder: r.paypal_order ?? null,
});

// --- réservations ---
async function getBookings() {
  if (USE_SB) {
    const res = await sb("bookings?select=*");
    if (!res.ok) throw new Error("Supabase get bookings " + res.status);
    return (await res.json()).map(rowToBooking);
  }
  return loadJSON(BOOK_FILE, { bookings: [] }).bookings;
}
// { ok:true } ou { conflict:true } si le créneau est déjà pris (contrainte UNIQUE en base)
async function addBooking(b) {
  if (USE_SB) {
    const row = {
      id: b.id, service: b.service, service_label: b.serviceLabel, price: b.price,
      date: b.date, date_label: b.dateLabel, time: b.time, name: b.name, phone: b.phone, created_at: b.createdAt,
      deposit_paid: !!b.depositPaid, deposit_amount: b.depositAmount ?? null, paypal_order: b.paypalOrder ?? null,
    };
    const res = await sb("bookings", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(row) });
    if (res.status === 409) return { conflict: true };
    if (!res.ok) throw new Error("Supabase insert " + res.status + " " + (await res.text()));
    return { ok: true };
  }
  const s = loadJSON(BOOK_FILE, { bookings: [] });
  if (s.bookings.some((x) => x.date === b.date && x.time === b.time)) return { conflict: true };
  s.bookings.push(b); saveJSON(BOOK_FILE, s); return { ok: true };
}
async function deleteBooking(id) {
  if (USE_SB) {
    const res = await sb(`bookings?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: { Prefer: "return=representation" } });
    if (!res.ok) return false;
    return (await res.json()).length > 0;
  }
  const s = loadJSON(BOOK_FILE, { bookings: [] });
  const before = s.bookings.length;
  s.bookings = s.bookings.filter((x) => x.id !== id);
  saveJSON(BOOK_FILE, s);
  return s.bookings.length < before;
}

// --- réglages ---
async function loadSettingsRaw() {
  if (USE_SB) {
    try {
      const res = await sb("settings?id=eq.1&select=data");
      if (res.ok) { const rows = await res.json(); if (rows[0] && rows[0].data) return rows[0].data; }
    } catch (e) { console.error("[supabase] loadSettings:", e.message); }
    return {};
  }
  return loadJSON(SET_FILE, {});
}
async function persistSettings(s) {
  if (USE_SB) {
    const res = await sb("settings?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id: 1, data: s }),
    });
    if (!res.ok) console.error("[supabase] persistSettings:", res.status, await res.text());
    return;
  }
  saveJSON(SET_FILE, s);
}

// Normalise une plage unique vers {start, end}. Accepte l'ancien format
// {openTime, closeTime} et le nouveau {start, end}.
const normRange = (r) => {
  if (!r) return null;
  const start = r.start || r.openTime;
  const end = r.end || r.closeTime;
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return null;
  return { start, end };
};

// Migre/normalise un jour : ancien format {open,openTime,closeTime} → {open, ranges:[...]}
function normalizeDay(src) {
  if (!src) return newDay();
  const open = !!src.open;
  let ranges = [];
  if (Array.isArray(src.ranges)) {
    ranges = src.ranges.map(normRange).filter(Boolean);
  } else if (src.openTime || src.closeTime) {
    const r = normRange({ start: src.openTime, end: src.closeTime });
    if (r) ranges.push(r);
  } else if (open) {
    ranges.push({ start: "11:00", end: "21:00" });
  }
  if (!open) ranges = [];
  // Tri + suppression des chevauchements/ordres incohérents.
  ranges = cleanRanges(ranges);
  return { open, ranges };
}

// Trie les plages par début, supprime celles invalides (end<=start) et les chevauchements.
function cleanRanges(ranges) {
  const valid = ranges
    .filter((r) => r && /^\d{2}:\d{2}$/.test(r.start) && /^\d{2}:\d{2}$/.test(r.end) && hhmmToMin(r.end) > hhmmToMin(r.start))
    .map((r) => ({ start: r.start, end: r.end }));
  valid.sort((a, b) => hhmmToMin(a.start) - hhmmToMin(b.start));
  // Supprime les chevauchements (garde la première plage, ignore celles qui commencent avant la fin de la précédente).
  const out = [];
  for (const r of valid) {
    if (out.length && hhmmToMin(r.start) <= hhmmToMin(out[out.length - 1].end)) continue;
    out.push(r);
  }
  return out;
}

// Normalise les réglages chargés (et migre l'ancien format global → planning par jour)
function normalizeSettings(loaded) {
  loaded = loaded || {};
  const s = {
    step: [15, 20, 30, 45, 60].includes(Number(loaded.step)) ? Number(loaded.step) : 30,
    closedDates: Array.isArray(loaded.closedDates) ? loaded.closedDates : [],
    blockedSlots: loaded.blockedSlots && typeof loaded.blockedSlots === "object" ? loaded.blockedSlots : {},
    notifyEmail: typeof loaded.notifyEmail === "string" ? loaded.notifyEmail : "",
    schedule: {},
    deposit: normalizeDeposit(loaded.deposit),
  };
  for (let d = 0; d < 7; d++) {
    const src = loaded.schedule && (loaded.schedule[d] || loaded.schedule[String(d)]);
    if (src) {
      s.schedule[d] = normalizeDay(src);
    } else if (loaded.openTime || loaded.closeTime || loaded.openDays) {
      // Très ancien format global {openTime, closeTime, openDays}
      const od = Array.isArray(loaded.openDays) ? loaded.openDays : [0, 1, 2, 3, 4, 5, 6];
      const open = od.includes(d);
      s.schedule[d] = open
        ? { open: true, ranges: [{ start: loaded.openTime || "11:00", end: loaded.closeTime || "21:00" }] }
        : { open: false, ranges: [] };
    } else {
      s.schedule[d] = newDay();
    }
  }
  return s;
}

// Normalise le réglage d'acompte. required + percent (par défaut moitié).
function normalizeDeposit(d) {
  const out = { required: false, percent: 50 };
  if (d && typeof d === "object") {
    out.required = !!d.required;
    const p = Number(d.percent);
    out.percent = [25, 50, 75, 100].includes(p) ? p : 50;
  }
  // L'acompte ne peut être exigé que si PayPal est configuré.
  if (!PP_READY) out.required = false;
  return out;
}

// Montant de l'acompte (en euros) pour une prestation donnée.
const depositFor = (price) => Math.ceil((price * settings.deposit.percent) / 100);
let settings = normalizeSettings({}); // défauts ; rechargé depuis la base au démarrage

const isBlocked = (date, time) => Array.isArray(settings.blockedSlots[date]) && settings.blockedSlots[date].includes(time);

// Un créneau est-il réellement libre ? (vérif. en base pour le flux paiement)
async function slotFree(date, time) {
  if (isBlocked(date, time)) return false;
  const bookings = await getBookings();
  return !bookings.some((b) => b.date === date && b.time === time);
}

function unavailableMap(bookings) {
  const today = ymdToday();
  const map = {};
  const add = (date, time) => { if (new Date(date + "T00:00:00") >= today) (map[date] ||= []).push(time); };
  for (const b of bookings) add(b.date, b.time);
  for (const [date, times] of Object.entries(settings.blockedSlots)) for (const t of times) add(date, t);
  return map;
}
function dateIsOpen(date) {
  const dc = settings.schedule[dowOf(date)];
  return !!(dc && dc.open && Array.isArray(dc.ranges) && dc.ranges.length > 0) && !settings.closedDates.includes(date);
}

/* ---------- PayPal : API REST v2 (fetch natif, sans dépendance) ---------- */
// Récupère (et cache) un access token OAuth2.
async function paypalToken() {
  const now = Date.now();
  if (ppToken && now < ppTokenExp - 60_000) return ppToken;
  const basic = Buffer.from(`${PP_CID}:${PP_SECRET}`).toString("base64");
  const res = await fetch(`${PP_BASE}/v1/oauth2/token`, {
    method: "POST",
    headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error("PayPal token " + res.status + " " + (await res.text()));
  const j = await res.json();
  ppToken = j.access_token;
  ppTokenExp = now + (j.expires_in || 32400) * 1000;
  return ppToken;
}
async function ppAuthHeaders() { return { authorization: `Bearer ${await paypalToken()}`, "content-type": "application/json" }; }

// Crée une commande PayPal (acompte seulement). Montant en euros.
async function paypalCreateOrder(euros, bookingRef) {
  const res = await fetch(`${PP_BASE}/v2/checkout/orders`, {
    method: "POST",
    headers: await ppAuthHeaders(),
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [{
        amount: { currency_code: "EUR", value: Number(euros).toFixed(2) },
        description: "Acompte RDV · " + bookingRef,
      }],
      application_context: {
        brand_name: "JOHAN Barbier",
        user_action: "PAY_NOW",
        shipping_preference: "NO_SHIPPING",
      },
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error("PayPal createOrder " + res.status + " " + JSON.stringify(j));
  return j.id; // orderID
}

// Capture une commande approuvée. Renvoie { id (capture), amount } ou jette.
async function paypalCapture(orderId) {
  const res = await fetch(`${PP_BASE}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
    method: "POST", headers: await ppAuthHeaders(),
  });
  const j = await res.json();
  if (!res.ok) throw new Error("PayPal capture " + res.status + " " + JSON.stringify(j));
  const cap = j.purchase_units?.[0]?.payments?.captures?.[0];
  return {
    captureId: cap?.id || null,
    amount: cap?.amount?.value || null,
    status: cap?.status || j.status,
  };
}

// Rembourse une capture (en cas de créneau pris entre la création et l'enregistrement).
async function paypalRefund(captureId) {
  if (!captureId) return false;
  try {
    const res = await fetch(`${PP_BASE}/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, {
      method: "POST", headers: await ppAuthHeaders(),
    });
    return res.ok;
  } catch (e) { console.error("[paypal] refund:", e.message); return false; }
}

/* ---------- notifications ---------- */
async function notifyTelegram(b) {
  if (!TG_TOKEN || !TG_CHAT) { console.warn("[telegram] non configuré"); return false; }
  const depositLine = b.depositPaid ? `\n💰 *Acompte ${b.depositAmount}€ réglé* (reste ${b.price - b.depositAmount}€ sur place)` : "";
  const text =
    `📅 *Nouvelle réservation*\n\n✂️ ${b.serviceLabel} — ${b.price}€\n` +
    `🗓️ ${b.dateLabel} à *${b.time}*\n👤 ${b.name}\n📞 ${b.phone}${depositLine}`;
  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: "Markdown" }),
    });
    const j = await r.json();
    if (!j.ok) console.error("[telegram] échec:", j.description || j);
    return !!j.ok;
  } catch (e) { console.error("[telegram]", e.message); return false; }
}

function buildEmailHTML(b) {
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const dateCap = cap(b.dateLabel);
  const tel = String(b.phone).replace(/[^\d+]/g, "");
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f0ed;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f0ed;padding:28px 12px;">
  <tr><td align="center">
    <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="width:480px;max-width:480px;background:#ffffff;border:1px solid #e7e6e2;border-radius:18px;overflow:hidden;font-family:Helvetica,Arial,sans-serif;">

      <tr><td style="background:#18181a;padding:24px 30px;">
        <span style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:4px;">JOHAN</span>
        <span style="color:#8a8a8c;font-size:11px;letter-spacing:3px;">&nbsp;&nbsp;BARBIER</span>
      </td></tr>

      <tr><td style="padding:30px 30px 8px;">
        <p style="margin:0 0 6px;font-size:11px;letter-spacing:2.5px;color:#d8341f;font-weight:bold;">NOUVELLE RÉSERVATION</p>
        <h1 style="margin:0;font-size:28px;line-height:1.15;color:#18181a;font-weight:800;">${esc(b.serviceLabel)}</h1>
      </td></tr>

      <tr><td style="padding:18px 30px 4px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f6f3;border:1px solid #ecebe7;border-radius:14px;">
          <tr><td style="padding:18px 20px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="font-size:13px;color:#7a7a7c;padding:6px 0;">Jour</td>
                <td align="right" style="font-size:16px;color:#18181a;font-weight:bold;padding:6px 0;">${esc(dateCap)}</td>
              </tr>
              <tr><td colspan="2" style="border-top:1px solid #ecebe7;font-size:0;line-height:0;">&nbsp;</td></tr>
              <tr>
                <td style="font-size:13px;color:#7a7a7c;padding:6px 0;">Heure</td>
                <td align="right" style="font-size:26px;color:#18181a;font-weight:800;padding:6px 0;">${esc(b.time)}</td>
              </tr>
              <tr><td colspan="2" style="border-top:1px solid #ecebe7;font-size:0;line-height:0;">&nbsp;</td></tr>
              <tr>
                <td style="font-size:13px;color:#7a7a7c;padding:6px 0;">Tarif</td>
                <td align="right" style="font-size:18px;color:#d8341f;font-weight:bold;padding:6px 0;">${b.price}&nbsp;€</td>
              </tr>
              ${b.depositPaid ? `<tr><td colspan="2" style="border-top:1px solid #ecebe7;font-size:0;line-height:0;">&nbsp;</td></tr>
              <tr>
                <td style="font-size:13px;color:#7a7a7c;padding:6px 0;">Acompte réglé</td>
                <td align="right" style="font-size:15px;color:#1c8a4b;font-weight:bold;padding:6px 0;">${b.depositAmount}&nbsp;€&nbsp;·&nbsp;reste ${b.price - b.depositAmount}&nbsp;€</td>
              </tr>` : ""}
            </table>
          </td></tr>
        </table>
      </td></tr>

      <tr><td style="padding:24px 30px 6px;">
        <p style="margin:0 0 8px;font-size:11px;letter-spacing:2.5px;color:#9a9a9b;font-weight:bold;">CLIENT</p>
        <p style="margin:0;font-size:20px;color:#18181a;font-weight:bold;">${esc(b.name)}</p>
        <p style="margin:4px 0 0;font-size:15px;color:#7a7a7c;">${esc(b.phone)}</p>
      </td></tr>

      <tr><td style="padding:18px 30px 30px;">
        <a href="tel:${tel}" style="display:inline-block;background:#18181a;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:13px 26px;border-radius:999px;">Appeler ${esc(b.name)}</a>
      </td></tr>

      <tr><td style="padding:18px 30px;border-top:1px solid #efeee9;background:#faf9f6;">
        <p style="margin:0;font-size:12px;color:#9a9a9b;line-height:1.5;">Réservation reçue via le site &middot; 9 allée François Vayva<br>11h&ndash;21h &middot; sur rendez-vous</p>
      </td></tr>

    </table>
    <p style="margin:16px 0 0;font-size:11px;color:#b7b6b1;font-family:Helvetica,Arial,sans-serif;">JOHAN Barbier &middot; notification automatique</p>
  </td></tr>
</table>
</body></html>`;
}

async function notifyEmail(b) {
  const to = (settings.notifyEmail || EMAIL_TO || "").trim();
  if (!EMAIL_API_KEY || !to) { console.warn("[email] non envoyé (clé API ou adresse manquante)"); return false; }
  const html = buildEmailHTML(b);
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${EMAIL_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject: `RDV ${b.dateLabel} ${b.time} — ${b.name}`, html }),
    });
    if (!r.ok) { console.error("[email] échec:", await r.text()); return false; }
    return true;
  } catch (e) { console.error("[email]", e.message); return false; }
}

/* ---------- auth admin (token signé, sans état) ---------- */
function makeToken() {
  const payload = String(Date.now() + 7 * 24 * 3600 * 1000); // expire dans 7 jours
  const sig = crypto.createHmac("sha256", ADMIN_SECRET).update(payload).digest("hex");
  return Buffer.from(payload).toString("base64url") + "." + sig;
}
function checkToken(tok) {
  if (!tok || !tok.includes(".")) return false;
  const [b64, sig] = tok.split(".");
  let payload;
  try { payload = Buffer.from(b64, "base64url").toString(); } catch { return false; }
  const exp = Number(payload);
  if (!exp || Date.now() > exp) return false;
  const good = crypto.createHmac("sha256", ADMIN_SECRET).update(payload).digest("hex");
  try { return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good)); } catch { return false; }
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || "").split(";").forEach((c) => {
    const i = c.indexOf("="); if (i < 0) return;
    out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}
const isAdmin = (req) => checkToken(parseCookies(req).admin_token);

/* ---------- HTTP utils ---------- */
function json(res, code, obj, headers = {}) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", ...headers });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = "";
    req.on("data", (c) => { d += c; if (d.length > 1e5) { reject(new Error("trop gros")); req.destroy(); } });
    req.on("end", () => resolve(d));
    req.on("error", reject);
  });
}
async function readJSON(req) { try { return JSON.parse(await readBody(req)); } catch { return null; } }

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2",
};
function serveStatic(req, res) {
  let pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (pathname === "/" || pathname === "") pathname = "/index.html";
  if (pathname === "/admin") pathname = "/admin.html";
  const filePath = path.normalize(path.join(ROOT, pathname));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end("Forbidden"); }
  const base = path.basename(filePath);
  if (base === ".env" || filePath.startsWith(DATA_DIR)) { res.writeHead(404); return res.end("Not found"); }
  const ext = path.extname(filePath).toLowerCase();
  const isCode = [".html", ".js", ".css"].includes(ext);
  // Anti-cache pour le code (HTML/JS/CSS) : on force le navigateur à toujours
  // revalider auprès du serveur. Évite de servir un vieux admin.js après une mise à jour.
  const headers = { "content-type": MIME[ext] || "application/octet-stream" };
  if (isCode) { headers["cache-control"] = "no-cache, no-store, must-revalidate"; headers.pragma = "no-cache"; headers.expires = "0"; }
  readFile(filePath)
    .then((buf) => { res.writeHead(200, headers); res.end(buf); })
    .catch(() => { res.writeHead(404); res.end("Not found"); });
}

/* ---------- réservation (public) ---------- */
// Valide le payload d'une réservation. Renvoie { ok, svc, ... } ou { ok:false, error }.
async function validateBookingPayload(p) {
  const service = String(p.service || "");
  const date = String(p.date || "");
  const time = String(p.time || "");
  const name = String(p.name || "").trim();
  const phone = String(p.phone || "").trim();

  if (!SERVICES[service]) return { ok: false, error: "prestation_invalide", status: 400 };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "date_invalide", status: 400 };
  if (name.length < 2) return { ok: false, error: "nom_invalide", status: 400 };
  if (phone.replace(/\D/g, "").length < 9) return { ok: false, error: "tel_invalide", status: 400 };
  if (new Date(date + "T00:00:00") < ymdToday()) return { ok: false, error: "date_passee", status: 400 };
  if (!dateIsOpen(date)) return { ok: false, error: "jour_ferme", status: 400 };
  if (!genSlotsForDow(dowOf(date)).includes(time)) return { ok: false, error: "heure_invalide", status: 400 };
  if (isBlocked(date, time)) return { ok: false, error: "creneau_pris", status: 409 };
  return { ok: true, service, date, time, name, phone, svc: SERVICES[service] };
}

async function handleBook(req, res) {
  const p = await readJSON(req);
  if (!p) return json(res, 400, { ok: false, error: "json_invalide" });

  const v = await validateBookingPayload(p);
  if (!v.ok) return json(res, v.status, { ok: false, error: v.error });

  const booking = {
    id: `${v.date}-${v.time}-${crypto.randomBytes(3).toString("hex")}`,
    service: v.service, serviceLabel: v.svc.label, price: v.svc.price,
    date: v.date, dateLabel: fmtDateFR(v.date), time: v.time, name: v.name, phone: v.phone,
    depositPaid: false, depositAmount: null, paypalOrder: null,
    createdAt: new Date().toISOString(),
  };
  // La contrainte UNIQUE (date, time) en base garantit qu'un créneau ne peut être pris
  // qu'une seule fois, même avec des réservations simultanées.
  const result = await addBooking(booking);
  if (result.conflict) return json(res, 409, { ok: false, error: "creneau_pris" });

  const [tg, mail] = await Promise.all([notifyTelegram(booking), notifyEmail(booking)]);
  console.log(`[résa] ${booking.dateLabel} ${v.time} — ${v.svc.label} — ${v.name} (${v.phone})  tg:${tg} mail:${mail}`);
  return json(res, 200, { ok: true, id: booking.id, notified: tg || mail });
}

/* ---------- acompte PayPal (public) ---------- */
// Étape 1 : crée la commande PayPal (acompte). Vérifie que le créneau est libre.
async function handlePaypalOrder(req, res) {
  if (!PP_READY) return json(res, 503, { ok: false, error: "paiement_indisponible" });
  if (!settings.deposit.required) return json(res, 400, { ok: false, error: "acompte_desactive" });

  const p = await readJSON(req);
  if (!p) return json(res, 400, { ok: false, error: "json_invalide" });

  const v = await validateBookingPayload(p);
  if (!v.ok) return json(res, v.status, { ok: false, error: v.error });
  if (!(await slotFree(v.date, v.time))) return json(res, 409, { ok: false, error: "creneau_pris" });

  const deposit = depositFor(v.svc.price);
  try {
    const orderId = await paypalCreateOrder(deposit, `${v.dateLabel} ${v.time}`);
    return json(res, 200, { ok: true, orderID: orderId, deposit, price: v.svc.price, percent: settings.deposit.percent });
  } catch (e) {
    console.error("[paypal] order:", e.message);
    return json(res, 502, { ok: false, error: "paiement_creation" });
  }
}

// Étape 2 : capture le paiement puis enregistre la résa. Si le créneau est pris
// entre-temps → on rembourse automatiquement et on renvoie creneau_pris.
async function handlePaypalCapture(req, res) {
  if (!PP_READY) return json(res, 503, { ok: false, error: "paiement_indisponible" });
  const p = await readJSON(req);
  if (!p || !p.orderID) return json(res, 400, { ok: false, error: "param" });

  const v = await validateBookingPayload(p);
  if (!v.ok) return json(res, v.status, { ok: false, error: v.error });
  if (!(await slotFree(v.date, v.time))) return json(res, 409, { ok: false, error: "creneau_pris" });

  // (a) capture le paiement
  let cap;
  try { cap = await paypalCapture(p.orderID); }
  catch (e) { console.error("[paypal] capture:", e.message); return json(res, 502, { ok: false, error: "paiement_capture" }); }

  if (cap.status !== "COMPLETED" && cap.status !== "PENDING") {
    return json(res, 402, { ok: false, error: "paiement_echoue", status: cap.status });
  }

  const deposit = depositFor(v.svc.price);
  // (b) enregistre la résa avec le statut d'acompte
  const booking = {
    id: `${v.date}-${v.time}-${crypto.randomBytes(3).toString("hex")}`,
    service: v.service, serviceLabel: v.svc.label, price: v.svc.price,
    date: v.date, dateLabel: fmtDateFR(v.date), time: v.time, name: v.name, phone: v.phone,
    depositPaid: true, depositAmount: deposit, paypalOrder: p.orderID,
    createdAt: new Date().toISOString(),
  };
  const result = await addBooking(booking);
  // (c) si le créneau a été pris entre la création et maintenant → remboursement auto
  if (result.conflict) {
    console.warn(`[paypal] créneau ${v.date} ${v.time} pris après capture → remboursement ${cap.captureId}`);
    await paypalRefund(cap.captureId);
    return json(res, 409, { ok: false, error: "creneau_pris", refunded: true });
  }

  // (d) notifications
  const [tg, mail] = await Promise.all([notifyTelegram(booking), notifyEmail(booking)]);
  console.log(`[résa+acompte] ${booking.dateLabel} ${v.time} — ${v.svc.label} — ${v.name} (${v.phone})  acompte:${deposit}€  tg:${tg} mail:${mail}`);
  return json(res, 200, { ok: true, id: booking.id, deposit, notified: tg || mail });
}

/* ---------- admin ---------- */
function validateSettings(s) {
  const out = { step: 30, schedule: {}, closedDates: [], blockedSlots: {}, notifyEmail: "", deposit: { required: false, percent: 50 } };
  if ([15, 20, 30, 45, 60].includes(Number(s.step))) out.step = Number(s.step);

  if (!s.schedule || typeof s.schedule !== "object") return null;
  for (let d = 0; d < 7; d++) {
    const src = s.schedule[d] || s.schedule[String(d)];
    if (!src) { out.schedule[d] = { open: false, ranges: [] }; continue; }
    out.schedule[d] = normalizeDay(src);
  }

  if (Array.isArray(s.closedDates)) out.closedDates = s.closedDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (s.blockedSlots && typeof s.blockedSlots === "object") {
    for (const [d, arr] of Object.entries(s.blockedSlots))
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Array.isArray(arr)) out.blockedSlots[d] = arr.filter((t) => /^\d{2}:\d{2}$/.test(t));
  }
  if (typeof s.notifyEmail === "string") {
    const e = s.notifyEmail.trim();
    if (e === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) out.notifyEmail = e;
    else return null; // adresse invalide
  }
  // acompte (active uniquement si PayPal est configuré côté serveur)
  out.deposit = normalizeDeposit(s.deposit);
  return out;
}

async function handleAdmin(req, res, pathname) {
  // login / logout n'exigent pas (encore) le cookie
  if (pathname === "/api/admin/login" && req.method === "POST") {
    const p = await readJSON(req);
    if (!ADMIN_PASSWORD) return json(res, 403, { ok: false, error: "admin_desactive" });
    if (!p || String(p.password).trim() !== ADMIN_PASSWORD.trim()) return json(res, 401, { ok: false, error: "mot_de_passe" });
    const cookie = `admin_token=${makeToken()}; HttpOnly; Path=/; Max-Age=${7 * 24 * 3600}; SameSite=Lax`;
    return json(res, 200, { ok: true }, { "set-cookie": cookie });
  }
  if (pathname === "/api/admin/logout" && req.method === "POST") {
    return json(res, 200, { ok: true }, { "set-cookie": "admin_token=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax" });
  }

  // tout le reste exige l'authentification
  if (!isAdmin(req)) return json(res, 401, { ok: false, error: "non_authentifie" });

  if (pathname === "/api/admin/state" && req.method === "GET") {
    const bookings = await getBookings();
    bookings.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    return json(res, 200, { ok: true, settings, bookings, services: SERVICES, emailReady: !!EMAIL_API_KEY, paypalReady: PP_READY, paypalLive: PP_LIVE });
  }
  if (pathname === "/api/admin/settings" && req.method === "POST") {
    const p = await readJSON(req);
    const valid = p && validateSettings(p);
    if (!valid) return json(res, 400, { ok: false, error: "reglages_invalides" });
    settings = valid; await persistSettings(settings);
    return json(res, 200, { ok: true, settings });
  }
  if (pathname === "/api/admin/cancel" && req.method === "POST") {
    const p = await readJSON(req);
    const removed = await deleteBooking(p && p.id);
    if (!removed) return json(res, 404, { ok: false, error: "introuvable" });
    return json(res, 200, { ok: true });
  }
  if (pathname === "/api/admin/block" && req.method === "POST") {
    const p = await readJSON(req);
    if (!p || !/^\d{4}-\d{2}-\d{2}$/.test(p.date) || !/^\d{2}:\d{2}$/.test(p.time))
      return json(res, 400, { ok: false, error: "param" });
    const list = (settings.blockedSlots[p.date] ||= []);
    const i = list.indexOf(p.time);
    if (p.blocked === false) { if (i >= 0) list.splice(i, 1); }
    else if (i < 0) list.push(p.time);
    if (list.length === 0) delete settings.blockedSlots[p.date];
    await persistSettings(settings);
    return json(res, 200, { ok: true, blockedSlots: settings.blockedSlots });
  }
  return json(res, 404, { ok: false, error: "route_inconnue" });
}

/* ---------- serveur ---------- */
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://x");

  if (pathname.startsWith("/api/")) {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,OPTIONS",
        "access-control-allow-headers": "content-type",
      });
      return res.end();
    }
    try {
      if (pathname === "/api/config" && req.method === "GET") {
        const bookings = await getBookings();
        return json(res, 200, {
          ok: true,
          config: {
            schedule: settings.schedule, step: settings.step, closedDates: settings.closedDates,
            deposit: settings.deposit,
            paypalClientId: PP_CID, // public par conception (le secret, lui, reste serveur)
            paypalLive: PP_LIVE,
          },
          unavailable: unavailableMap(bookings),
        });
      }
      if (pathname === "/api/book" && req.method === "POST") return await handleBook(req, res);
      if (pathname === "/api/paypal/order" && req.method === "POST") return await handlePaypalOrder(req, res);
      if (pathname === "/api/paypal/capture" && req.method === "POST") return await handlePaypalCapture(req, res);
      if (pathname.startsWith("/api/admin/")) return await handleAdmin(req, res, pathname);
      return json(res, 404, { ok: false, error: "route_inconnue" });
    } catch (e) {
      console.error("[serveur]", e);
      return json(res, 500, { ok: false, error: "serveur" });
    }
  }

  serveStatic(req, res);
});

// Charge les réglages depuis la base (ou les fichiers) AVANT d'accepter des requêtes
(async () => {
  settings = normalizeSettings(await loadSettingsRaw());
  server.listen(PORT, () => {
    console.log(`\n  JOHAN · serveur → http://localhost:${PORT}   (admin: /admin)`);
    console.log(`  Stockage : ${USE_SB ? "Supabase ✓" : "fichiers JSON locaux"} | Jours ouverts : ${Object.values(settings.schedule).filter((d) => d.open).length}/7 | Créneau : ${settings.step} min`);
    console.log(`  Telegram: ${TG_TOKEN && TG_CHAT ? "✓" : "✗"}  ·  E-mail: ${EMAIL_API_KEY && EMAIL_TO ? "✓" : "✗"}  ·  Admin: ${ADMIN_PASSWORD ? "✓" : "✗ (ADMIN_PASSWORD manquant)"}`);
    console.log(`  PayPal: ${PP_READY ? (PP_LIVE ? "live ✓" : "sandbox ✓") : "✗ (PAYPAL_CLIENT_ID/SECRET manquants → réservation sans acompte)"}  ·  Acompte: ${settings.deposit.required ? `exigé (${settings.deposit.percent}%)` : "désactivé"}\n`);
  });
})();
