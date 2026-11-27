/* ============================================================
   Point d'entrée Vercel (web server).
   Vercel détecte ce fichier et route TOUTES les requêtes ici :
   · /api/...  → handleApi (réservations, avis, admin, Telegram…)
   · le reste  → fichiers statiques du projet (pages, CSS, vidéos)
   Le serveur local reste `npm start` (johan-server.js, inchangé).
   ============================================================ */
import { handleApi, ensureReady, serveStatic } from "./johan-server.js";

export default async function handler(req, res) {
  try {
    await ensureReady(); // charge les réglages (Supabase) au 1er appel de l'instance
  } catch (e) {
    console.error("[vercel:init]", e);
    res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "init" }));
    return;
  }
  const { pathname } = new URL(req.url, "http://x");
  if (await handleApi(req, res, pathname)) return;
  serveStatic(req, res);
}
