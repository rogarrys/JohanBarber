# Site JOHAN · Barbier

Site vitrine + réservation en ligne pour le salon de Johan.
Coupe **15 €**, Coupe + Barbe **20 €**, horaires **11h – 20h**, sur rendez-vous.

Quand un client réserve :
1. la réservation est **enregistrée sur le serveur** (fichier `data/bookings.json`) ;
2. le créneau devient **indisponible pour tout le monde** (planning partagé) ;
3. **Johan reçoit la demande sur Telegram** (prestation, date, heure, prénom, téléphone) ;
4. le client a un **popup de confirmation** puis peut **gérer ses RDV** (annuler/modifier) — ses rendez-vous sont mémorisés sur son appareil et réaffichés à sa prochaine visite.

Optionnel : si l'**acompte PayPal** est activé (voir plus bas), le client règle un acompte en ligne pour bloquer le rendez-vous, et le solde est payé sur place.
Le client peut aussi recevoir une **confirmation sur Telegram** en 1 clic après sa réservation (voir plus bas).

---

## 🚀 Lancer le site

Il faut **Node.js** (déjà installé). Dans le dossier du projet :

```bash
npm start
```

Puis ouvre **http://localhost:3000** dans le navigateur.

> Sans rien configurer, tout marche déjà (réservations enregistrées + créneaux partagés).
> La notification Telegram, elle, demande la petite config ci-dessous.

---

## 🤖 Recevoir les réservations sur Telegram (recommandé)

Une seule fois, ~5 minutes :

1. **Crée ton bot.** Sur Telegram, écris à **@BotFather**, envoie `/newbot`, choisis un nom. Il te donne un **token** (du style `123456:ABC-...`).
2. **Crée le fichier de config.** Duplique `.env.example` en `.env` et colle ton token :
   ```
   TELEGRAM_BOT_TOKEN=123456:ABC-ton-token
   TELEGRAM_CHAT_ID=
   ```
3. **Récupère ton identifiant.** Envoie n'importe quel message à TON bot sur Telegram (« salut »), puis lance :
   ```bash
   npm run chat-id
   ```
   Copie le numéro affiché dans `.env` à la ligne `TELEGRAM_CHAT_ID=`.
4. **Relance** `npm start`. C'est prêt : chaque réservation t'arrive sur Telegram.

> ⚠️ Ne partage jamais le fichier `.env` (il contient ta clé secrète). Il est déjà exclu du partage.

---

## 🛠️ Espace barbier (panel admin)

Une page privée **`/admin`** (ex. http://localhost:3000/admin) protégée par mot de passe, où tu gères tout toi-même :

- **Tes horaires jour par jour** : pour chaque jour de la semaine, heure d'ouverture / fermeture, ou jour fermé ; plus la durée d'un créneau ;
- **Tes jours de congé** (vacances, jours fériés) ;
- **Bloquer un créneau** ponctuel (rendez-vous perso, pause) ;
- **Voir et annuler** les réservations.

Tout changement se répercute **immédiatement** sur le formulaire de réservation du site.

Le mot de passe se règle dans `.env` → `ADMIN_PASSWORD=` (mets le tien, pas celui par défaut !).

---

## 📧 Notifications par e-mail (optionnel)

En plus de Telegram, tu peux recevoir chaque réservation par **e-mail** :

1. Crée un compte gratuit sur **resend.com**, génère une **clé API**.
2. Dans `.env` :
   ```
   EMAIL_API_KEY=re_ta_cle
   EMAIL_TO=ton.email@exemple.com
   ```
3. Relance `npm start`.

> Avec la clé de test Resend (`onboarding@resend.dev`), tu peux recevoir les mails sur l'adresse de ton compte Resend. Pour envoyer depuis ta propre adresse, vérifie un domaine dans Resend et change `EMAIL_FROM`.

---

## 🗂️ Gestion des RDV côté client (local)

Chaque client gère ses propres rendez-vous **depuis son navigateur** (stockage `localStorage`) — pas besoin de compte ni de mot de passe.

- **À la réservation** : un **popup de confirmation** s'ouvre (récap + bouton « Gérer mes réservations » + bouton Telegram + ajout au calendrier).
- **Au retour sur le site** : un **bandeau « Tes prochains rendez-vous »** s'affiche en haut de page, avec un bouton **« Gérer »** par RDV.
- **Gérer** = **annuler** (en confirmant avec le n° de téléphone associé au RDV) ou **modifier** (annule l'ancien + redirige vers le formulaire pour reprendre un créneau).

> ⚠️ Les RDV sont stockés **localement sur l'appareil** du client. S'il change de téléphone ou vide son navigateur, il perd sa liste (mais le RDV reste côté serveur et Johan le voit dans l'admin). C'est le compromis d'un système sans compte.

### Sécurité de l'annulation
L'annulation publique (`POST /api/booking/cancel`) exige le **numéro de téléphone** du RDV : le serveur compare avant de supprimer. Un rate-limit (max 8 tentatives/IP/heure) protège contre le brute-force. Sans le bon numéro → `403 non_autorise`.

---

## 📱 Confirmation du RDV au CLIENT via Telegram

Pour que le client reçoive une confirmation de son rendez-vous sans avoir besoin d'un domaine mail (qui serait payant), on utilise le **bot Telegram** déjà en place.

### Comment ça marche
1. Le client réserve sur le site (prénom + téléphone).
2. Sur l'écran de confirmation, un bouton **« 📱 Confirmer sur Telegram »** apparaît.
3. Le client clique → Telegram s'ouvre sur le bot avec `/start <id_réservation>`.
4. Le bot lui **renvoie automatiquement** les détails (prestation, jour, heure, prix, adresse du salon).

⚠️ Le client doit avoir Telegram installé. Pour les autres, le bouton reste visible mais n'ouvre rien (rien ne casse).

### Mise en place
1. Récupère le **@username** de ton bot (celui créé via [@BotFather](https://t.me/BotFather)). Tu peux l'obtenir en m'envoyant `/getMe` ou en regardant dans BotFather → *My Bots*.
2. **Dans `.env` :**
   ```
   TELEGRAM_BOT_USERNAME=Johan_Barber_bot    # sans le @
   PUBLIC_URL=https://johanbarber.onrender.com  # URL publique du site (prod)
   TELEGRAM_WEBHOOK_SECRET=                    # optionnel : chaîne aléatoire pour sécuriser
   ```
3. **Relance** `npm start`. Au démarrage, la ligne `Confirmation client Telegram: @Johan_Barber_bot ✓` confirme, et le webhook s'enregistre auprès de Telegram.

### Test (en production uniquement)
> En local, Telegram ne peut pas appeler `localhost`, donc le webhook ne reçoit pas les messages. Le bouton s'affiche mais la réponse auto du bot ne se déclenche qu'en prod.

En prod : réserve sur le site → clique le bouton Telegram depuis un vrai Telegram → le bot répond avec les détails du RDV.

---

## 📩 E-mail de confirmation au CLIENT (Brevo, optionnel)

> ⚠️ **La confirmation Telegram (ci-dessus) est la méthode recommandée et gratuite.** L'e-mail via Brevo est gardé en option, mais il exige un **domaine vérifié** (DNS SPF/DKIM) pour livrer vers Gmail/Yahoo — sinon les e-mails sont jetés silencieusement par les filtres anti-spam.

Si tu veux aussi l'e-mail : crée un compte [Brevo](https://www.brevo.com) (300 e-mails/jour gratuits), authentifie un domaine que tu possèdes, puis renseigne `BREVO_API_KEY` + `CLIENT_FROM` dans `.env`. Sans domaine authentifié, l'envoi échoue silencieusement sans casser la réservation.

---

## ⭐ Avis clients (QR code du salon)

Le client scanne un QR code affiché dans le salon → il arrive sur la page **`/avis`** → il note (1 à 5 étoiles), laisse son prénom et un commentaire facultatif. Les avis s'affichent :

- en **haut du site** (badge moyenne dans le hero) ;
- dans la **section « Avis clients »** de la page d'accueil.

Côté barbier, dans le panel admin (`/admin`) :

- la carte **« Avis clients »** liste tous les avis (moyenne, nombre) avec un bouton **Supprimer** pour la modération ;
- le **QR code** pointant vers `/avis` est affiché avec un bouton **Imprimer** — imprime-le et colle-le dans le salon (miroir, caisse…). Il s'adapte automatiquement à l'URL du site (local ou production).

Mise en place : exécute le bloc `reviews` de [`supabase-setup.sql`](supabase-setup.sql) dans Supabase → SQL Editor (une seule fois). Sans Supabase (local), les avis sont stockés dans `data/reviews.json`.

Un seul avis par IP (stockée sous forme de hash salé, jamais en clair) : impossible de noter deux fois depuis le même réseau. La page /avis n'est volontairement pas reliée depuis le site public — les avis se déposent uniquement en salon, via le QR code.

---

## 🗄️ Base de données (Supabase)

Les réservations et les réglages sont enregistrés dans **Supabase** (base PostgreSQL), donc **rien n'est perdu** quand l'hébergeur redémarre (Render efface son disque, pas Supabase).

Mise en place (une seule fois) : exécute le contenu de [`supabase-setup.sql`](supabase-setup.sql) dans **Supabase → SQL Editor**. Puis renseigne dans `.env` (ou les variables de l'hébergeur) :
- `SUPABASE_URL` = `https://<ref>.supabase.co`
- `SUPABASE_KEY` = la clé **secrète** (service_role / `sb_secret_…`)

La contrainte `UNIQUE(date, time)` en base **interdit deux réservations sur le même créneau**, même avec plusieurs instances.

> Sans ces variables, le serveur retombe automatiquement sur des fichiers JSON locaux (`data/`) — pratique en local, mais non persistant sur Render.

---

## 💶 Acompte PayPal pour bloquer le rendez-vous (optionnel)

Tu peux exiger un **acompte en ligne** (par défaut la moitié du prix) au moment de la réservation : le client paie l'acompte via PayPal, ce qui bloque le créneau ; le solde est réglé sur place. Johan active/désactive l'acompte et choisit le pourcentage dans le panel admin.

### Mise en place

1. **Crée une app PayPal.** Va sur [developer.paypal.com](https://developer.paypal.com) → *My Apps & Credentials*. Sous **REST API apps**, crée une app.
2. **Récupère les clés.** Copie le **Client ID** et le **Secret**. Commence par l'onglet **Sandbox** (argent fictif pour tester), puis passe à **Live** pour de vrais paiements.
3. **Renseigne-les dans `.env` :**
   ```
   PAYPAL_CLIENT_ID=ton_client_id
   PAYPAL_CLIENT_SECRET=ton_secret
   PAYPAL_ENV=sandbox   # sandbox = test · live = paiements réels
   ```
4. **(Supabase)** Exécute une fois le bloc `ALTER TABLE ... add column if not exists deposit_paid / deposit_amount / paypal_order` de [`supabase-setup.sql`](supabase-setup.sql) dans le SQL Editor, pour stocker le statut d'acompte de chaque RDV.
5. **Relance** `npm start`. Dans le panel admin (`/admin`), une carte **« Acompte & paiement »** apparaît : coche « Exiger un acompte » et choisis le pourcentage.

### Tester en sandbox

- Crée un **compte buyer** sandbox (developer.paypal.com → *Testing* → *Sandbox Accounts*) avec de l'argent fictif.
- Réserve sur le site, paie avec ce compte buyer → la résa est enregistrée avec le badge « Acompte X€ ✓ » et tu reçois la notif Telegram/e-mail.

### Sécurité & robustesse

- Le **Secret** ne quitte jamais le serveur. Le *Client ID* est public par conception (envoyé au navigateur pour charger les boutons PayPal).
- **Anti-double-réservation** : le paiement est **capturé juste avant l'enregistrement** de la résa. Si le créneau a été pris entre-temps (par quelqu'un d'autre), le serveur **rembourse automatiquement** l'acompte et prévient le client.
- Désactiver l'acompte dans l'admin (ou retirer les clés PayPal du `.env`) ramène au flux gratuit d'origine : rien ne casse.

### Passer en paiements réels (live)

- Sur developer.paypal.com, récupère les clés de l'onglet **Live**.
- Dans `.env` : remplace les clés par celles de Live et mets `PAYPAL_ENV=live`. Relance.

---

## 🌐 Mettre le site en ligne (pour que les clients y accèdent)

### ▲ Sur Vercel (recommandé, gratuit)

Le site est prêt pour Vercel : les pages/vidéos sont servies en statique, et toute l'API (`/api/...`) tourne en fonction serverless via `api/[...path].js` (qui importe `johan-server.js`). Le démarrage local (`npm start`) reste inchangé.

1. **Envoie le projet sur GitHub** (les fichiers `.env` et `data/` sont déjà exclus par `.gitignore` — ils ne partent jamais en ligne). Depuis le dossier :
   ```bash
   git init && git add . && git commit -m "Site Johan"
   git remote add origin https://github.com/ton-compte/johan-barber.git
   git push -u origin main
   ```
2. Sur **vercel.com** → *Add New… → Project* → importe le dépôt. Framework détecté : *Other* — **aucune commande de build à régler**, Vercel fait tout seul.
3. **Variables d'environnement** (*Settings → Environment Variables*) — reprends les valeurs de ton `.env` :
   - `SUPABASE_URL` + `SUPABASE_KEY` → **obligatoires sur Vercel** (le disque y est en lecture seule : sans Supabase, les réservations ne seraient pas conservées)
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_BOT_USERNAME`
   - `ADMIN_PASSWORD` (le tien)
   - `PUBLIC_URL` = `https://ton-projet.vercel.app` (active le webhook Telegram)
   - au choix : `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_ENV`, `BREVO_API_KEY`, `CLIENT_FROM`, `TELEGRAM_WEBHOOK_SECRET`
4. **Deploy**. C'est en ligne sur `https://ton-projet.vercel.app` (l'admin reste sur `/admin`).

> ⚠️ Pense à refaire l'étape 3 à chaque nouvelle variable ajoutée ensuite, et à re-déployer pour qu'elle soit prise en compte.

### Autres options

Le site a besoin d'un serveur Node qui tourne en permanence. Options gratuites/simples :

- **Render.com** ou **Railway.app** : crée un service Node, connecte le dépôt GitHub, commande de démarrage `npm start`, et ajoute les variables d'environnement dans leurs réglages (pas le fichier `.env` là-bas) : `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_BOT_USERNAME`, `PUBLIC_URL` (l'URL Render https://…onrender.com), `ADMIN_PASSWORD`, `SUPABASE_URL`, `SUPABASE_KEY`, et (optionnel) `EMAIL_API_KEY` + `EMAIL_TO`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_ENV=live`, `BREVO_API_KEY` + `CLIENT_FROM`.
  > Grâce à Supabase, les réservations et réglages **sont conservés** même après un redéploiement.
- **Un petit VPS** : `npm start` derrière un reverse-proxy (nginx) ou avec `pm2`.

Mets ensuite l'adresse obtenue dans ta bio Instagram.

> Le port s'adapte tout seul à l'hébergeur (variable `PORT`).

---

## 🟣 Personnaliser

- **Ton @ Instagram** (bouton « M'écrire » + repli si le serveur est coupé) : ouvre `script.js`, tout en haut, remplace `"johan"` par ton vrai pseudo (sans le `@`).
- Nom, adresse, horaires : modifiables au même endroit (`CONFIG`) et dans `index.html`.

---

## 📁 Contenu du dossier

```
index.html      → la page
styles.css      → le design
script.js       → la réservation côté client  (← pseudo Insta à modifier ici)
johan-server.js       → le serveur (site + API + Telegram + acompte PayPal)
api/[...path].js → fonction serverless Vercel (API en prod Vercel)
vercel.json     → config Vercel (rewrite /admin, cache des médias)
telegram-setup.js → aide pour trouver ton chat id Telegram
package.json    → commandes (npm start, npm run chat-id)
.env.example    → modèle de config (Telegram, Supabase, PayPal…) à copier en .env
data/bookings.json → réservations enregistrées (créé automatiquement)
assets/         → vidéo + photos optimisées
```

## 💡 Bon à savoir

- Si le serveur est coupé, le site reste consultable et la réservation **bascule automatiquement** sur l'ancien mode (récap copié + ouverture d'Instagram).
- Les clients peuvent toujours **ajouter le rendez-vous à leur calendrier** (fichier `.ics`).
- Créneaux : toutes les 30 min, de 11h00 à 19h30 (dernier RDV).
"# JohanBarber" 
