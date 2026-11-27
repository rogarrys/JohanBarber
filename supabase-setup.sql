-- ============================================================
-- JOHAN · Barbier — Création des tables Supabase
-- À exécuter UNE FOIS dans : Supabase → SQL Editor → New query → Run
-- ============================================================

-- Réservations (1 ligne = 1 RDV). La contrainte UNIQUE(date, time)
-- empêche au niveau de la base qu'un créneau soit pris deux fois.
create table if not exists public.bookings (
  id           text primary key,
  service      text not null,
  service_label text,
  price        int,
  date         text not null,
  date_label   text,
  time         text not null,
  name         text,
  phone        text,
  client_email text,                       -- e-mail du client (confirmation par MailerSend)
  created_at   timestamptz default now(),
  -- Acompte PayPal (depuis l'acompte obligatoire)
  deposit_paid   boolean default false,  -- true si l'acompte a été réglé
  deposit_amount int,                    -- montant de l'acompte en centimes ou euros (voir server.js)
  paypal_order   text,                   -- identifiant de commande PayPal
  unique (date, time)
);

-- 🔄 Mises à jour : si la table existait déjà, ajoute les colonnes manquantes
-- (sans écraser les données). À exécuter une fois dans le SQL Editor.
alter table public.bookings
  add column if not exists client_email   text,
  add column if not exists deposit_paid   boolean default false,
  add column if not exists deposit_amount int,
  add column if not exists paypal_order   text;

-- Réglages (horaires par jour, congés, créneaux bloqués) : une seule ligne id=1.
create table if not exists public.settings (
  id   int primary key,
  data jsonb not null default '{}'::jsonb
);

insert into public.settings (id, data) values (1, '{}'::jsonb)
  on conflict (id) do nothing;

-- Sécurité : on active RLS. Le serveur utilise la clé SECRÈTE (service_role) qui
-- contourne RLS ; les clés publiques/anon n'ont donc aucun accès aux données.
alter table public.bookings enable row level security;
alter table public.settings enable row level security;

-- Avis clients (page /avis — QR code affiché dans le salon).
-- Un avis = prénom, note 1-5, commentaire facultatif. Modérable depuis /admin.
-- ip = HASH salé de l'IP du client (jamais l'IP en clair) : l'index unique
-- interdit DEUX avis depuis la même adresse (1 avis par personne/IP).
create table if not exists public.reviews (
  id         text primary key,
  name       text not null,
  rating     int not null check (rating between 1 and 5),
  comment    text,
  ip         text,
  created_at timestamptz default now()
);

-- 🔄 Mises à jour (si la table existait déjà) : ajoute la colonne ip + l'index unique.
alter table public.reviews
  add column if not exists ip text;

create unique index if not exists reviews_ip_key on public.reviews (ip);

create index if not exists reviews_created_idx on public.reviews (created_at desc);

alter table public.reviews enable row level security;
