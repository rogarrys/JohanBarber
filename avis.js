/* ============================================================
   Page /avis — dépôt d'un avis (cible du QR code du salon)
   ============================================================ */
const $ = (sel, ctx = document) => ctx.querySelector(sel);

const LABELS = {
  1: "1/5 — pas terrible",
  2: "2/5 — moyen",
  3: "3/5 — correct",
  4: "4/5 — très bien",
  5: "5/5 — parfait",
};

let rating = 0;

const starsWrap = $("#avis-stars");
const starBtns = [...starsWrap.querySelectorAll(".avis__star")];
const label = $("#avis-star-label");
const nameEl = $("#avis-name");
const commentEl = $("#avis-comment");
const submit = $("#avis-submit");
const errorEl = $("#avis-error");

function paint(n) {
  starBtns.forEach((b, i) => {
    b.classList.toggle("is-on", i < n);
    b.setAttribute("aria-checked", i === n - 1 ? "true" : "false");
  });
  label.textContent = n ? LABELS[n] : "";
}

starBtns.forEach((b) => {
  b.addEventListener("click", () => {
    rating = Number(b.dataset.v);
    paint(rating);
    updateReady();
  });
  // survol (souris uniquement) : aperçu de la note. Sur écran tactile, le
  // « survol » simulé laissait un aperçu collé après le tap.
  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    b.addEventListener("mouseenter", () => paint(Number(b.dataset.v)));
    b.addEventListener("mouseleave", () => paint(rating));
  }
});

function updateReady() {
  errorEl.textContent = "";
  submit.disabled = !(rating >= 1 && nameEl.value.trim().length >= 2);
  submit.textContent = rating >= 1 && nameEl.value.trim().length >= 2
    ? `Envoyer mon ${rating}/5`
    : "Envoyer mon avis";
}
nameEl.addEventListener("input", updateReady);

$("#avis-form-el").addEventListener("submit", async (e) => {
  e.preventDefault();
  errorEl.textContent = "";
  if (rating < 1) { errorEl.textContent = "Choisis d'abord ta note en étoiles."; return; }
  if (nameEl.value.trim().length < 2) { errorEl.textContent = "Indique ton prénom."; nameEl.focus(); return; }

  const prev = submit.textContent;
  submit.disabled = true;
  submit.textContent = "Envoi…";
  try {
    const res = await fetch("/api/reviews", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: nameEl.value.trim(), rating, comment: commentEl.value.trim() }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      if (res.status === 409 || (data && data.error === "avis_deja_envoye")) {
        errorEl.textContent = "Tu as déjà laissé un avis depuis ce réseau. Merci !";
      } else if (res.status === 429) {
        errorEl.textContent = "Trop d'envois. Réessaie dans une heure.";
      } else {
        errorEl.textContent = "L'envoi a échoué. Réessaie dans un instant.";
      }
      submit.disabled = false;
      submit.textContent = prev;
      return;
    }
    $("#avis-form").hidden = true;
    const done = $("#avis-done");
    done.hidden = false;
  } catch {
    errorEl.textContent = "Réseau indisponible. Réessaie.";
    submit.disabled = false;
    submit.textContent = prev;
  }
});
