// Threads HQ : interface du CRM (VA + admin). Aucune dependance.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fmtDate = (iso) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const app = $("#app");

const S = {
  token: localStorage.getItem("hq_token") || "",
  data: null,
  tab: localStorage.getItem("hq_tab") || "today",
  filter: "vivants",
  search: "",
  wiz: null, // assistant de creation
  setup: null, // assistant de setup
  pin: "",
  firstRun: false,
  busy: false,
  brands: null,
  logFilter: "",
};
let timerInt = null;

// ------------------------------------------------------------ API
const ALL_SMS_COUNTRIES = [{ id: 78, name: "France" }, { id: 187, name: "USA" }, { id: 14, name: "Hong Kong" }, { id: 196, name: "Singapour" }, { id: 16, name: "Royaume-Uni" }];
async function api(path, body, method) {
  const r = await fetch("/api/" + path, {
    method: method || (body ? "POST" : "GET"),
    headers: { "content-type": "application/json", authorization: "Bearer " + S.token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "login") {
    logout();
    throw new Error(j.error || "Reconnecte-toi.");
  }
  if (!r.ok) throw new Error(j.error || "Erreur " + r.status);
  return j;
}
// Changer l'IP (28 nov., « Erreur 504 » de Volana) : le serveur répond vite, et si le proxy n'a pas
// encore donné la nouvelle IP il dit « pending ». On redemande alors toutes les 2 s (90 s max).
async function rotateOnce(b) {
  let r = await api("rotate", {});
  const t0 = Date.now();
  while (r.pending && Date.now() - t0 < 90000) {
    if (b) b.innerHTML = `<span class="spin"></span> Le proxy change l'IP... ${Math.round((Date.now() - t0) / 1000)} s`;
    await new Promise((ok) => setTimeout(ok, 2000));
    r = await api("rotate/check", {});
  }
  if (r.pending) throw new Error("L'IP n'a pas changé. Réessaie dans 30 secondes.");
  return r;
}
async function refresh() {
  S.data = await api("state");
  // page restee ouverte apres une mise a jour : elle rechargeait l'ancienne appli contre le nouveau serveur
  // (1er nov. : « Mets le nouveau pseudo d'abord » sans l'encadré pour le mettre). On recharge toute seule
  // des qu'aucune creation n'est en cours, sinon on previent.
  const b = S.data.build || "";
  if (b && !S.build) S.build = b;
  else if (b && S.build && b !== S.build) {
    const busy = creating() || !!document.querySelector("#modal:not(.hidden)") || ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if (!busy) return location.reload();
    if (!S.updateWarned) { S.updateWarned = true; setTimeout(() => toast("Nouvelle version du CRM : appuie sur Ctrl + F5 dès que tu as fini ce compte.", true), 300); }
  }
  render();
}
function toast(msg, bad) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast show" + (bad ? " err" : "");
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = "toast"), bad ? 4500 : 2200);
}
async function run(btn, fn) {
  if (S.busy) return toast("Patiente, une action est en cours...", true);
  S.busy = true;
  const old = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> ' + (btn.dataset.wait || "Patiente...");
  }
  try {
    await fn();
  } catch (e) {
    toast(e.message, true);
  } finally {
    S.busy = false;
    if (btn && document.body.contains(btn)) {
      btn.disabled = false;
      btn.innerHTML = old;
    }
  }
}
function copy(text) {
  navigator.clipboard.writeText(text).then(
    () => toast("Copié"),
    () => {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast("Copié");
    }
  );
}
function logout() {
  S.token = "";
  S.data = null;
  localStorage.removeItem("hq_token");
  render();
}
function modal(html) {
  $("#modal-body").innerHTML = html;
  $("#modal").classList.remove("hidden");
}
// un compte est en train d'etre cree (assistant entre l'etape 2 et 5, ou numero SMS en cours) :
// changer l'IP a ce moment fait voir a Meta une IP qui saute en pleine inscription => « demande de verification ».
// Bug reel du 29-30 oct. : la VA rechangeait l'IP en pleine creation (point gris pris pour une IP morte).
function creating() {
  const w = S.wiz;
  return !!((w && w.step >= 2 && w.step <= 5) || (S.data && S.data.sms && S.data.sms.status === "attente") || (S.data && S.data.emailAct && S.data.emailAct.status === "attente"));
}
function closeModal() {
  $("#modal").classList.add("hidden");
}

// ------------------------------------------------------------ helpers d'affichage
const isAdmin = () => S.data?.me?.role === "admin";
const acc = (id) => S.data.accounts.find((a) => a.id === id);
const group = (id) => S.data.settings.groups.find((g) => g.id === id) || { name: id || "?", color: "#eee" };
const statusColor = { warmup: "c-yellow", attente_setup: "c-blue", setup_ok: "c-violet", actif: "c-green", shadowban: "c-pink", restreint: "c-pink", saute: "c-red" };
const statusEmoji = {};
const pill = (st) => `<span class="status st-${esc(st)}"><i></i>${esc(S.data.statusLabels[st] || st)}</span>`;
// compte vivant mais sans place Metricool : la VA le fait tourner a la main
const apill = (a) => (a.offMc && a.status === "actif" ? `<span class="status st-offmc"><i></i>Hors Metricool</span>` : pill(a.status));
const spill = (k) => k ? `<span class="pill">${esc((S.data.strategyLabels || {})[k] || k)}</span>` : "";
const gpill = (g) => `<span class="grp"><i style="background:${esc(group(g).color)}"></i>${esc(group(g).name)}</span>`;
function ago(iso) {
  if (!iso) return "jamais";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 0) {
    const m = -s / 60;
    return m < 60 ? `dans ${Math.ceil(m)} min` : `dans ${Math.ceil(m / 60)} h`;
  }
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return `il y a ${Math.floor(s / 86400)} j`;
}
const fmt = (iso) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const copyLine = (k, v, secret) =>
  `<div class="copyline"><span class="k">${esc(k)}</span><span class="v">${v ? esc(secret ? "••••••••" : v) : '<span class="muted">vide</span>'}</span>${v ? `<button class="btn sm light" data-act="copy" data-v="${esc(v)}">Copier</button>` : ""}</div>`;
// --- 2FA (TOTP, RFC 6238) calcule dans le navigateur : 6 chiffres, nouveau code toutes les 30 s
const TOTP_CACHE = {};
function b32decode(str) {
  const al = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, val = 0;
  const out = [];
  for (const ch of String(str).toUpperCase().replace(/[^A-Z2-7]/g, "")) {
    val = (val << 5) | al.indexOf(ch);
    bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}
async function totpCode(secret, t = Date.now()) {
  const step = Math.floor(t / 1000 / 30);
  const ck = secret + ":" + step;
  if (TOTP_CACHE[ck]) return TOTP_CACHE[ck];
  const msg = new Uint8Array(8);
  let c = step;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 255; c = Math.floor(c / 256); }
  const key = await crypto.subtle.importKey("raw", b32decode(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[h.length - 1] & 15;
  const n = (((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6;
  return (TOTP_CACHE[ck] = String(n).padStart(6, "0"));
}
// meme regle que cleanTotp cote serveur : espaces, tirets ou lien otpauth:// acceptes
function cleanTotpC(v) {
  let x = String(v ?? "").trim();
  const m = x.match(/[?&]secret=([^&]+)/i);
  if (m) x = decodeURIComponent(m[1]);
  x = x.replace(/[\s-]/g, "").toUpperCase().replace(/=+$/, "");
  return /^[A-Z2-7]{8,128}$/.test(x) ? x : "";
}
// compte du stock -> champs de l'assistant
const stockFill = (it) => ({ stockId: it.id, stockOrder: it.order || "", pseudo: it.user, password: it.pass, totp: it.totp });
// "__wiz" = la cle tapee dans « J'ai déjà un compte », lue en direct dans le champ
const totpSecret = (id) => {
  if (id === "__wiz") {
    const el = document.querySelector('[data-f="totp"]');
    return cleanTotpC(el ? el.value : S.wiz?.f?.totp);
  }
  const a = S.data?.accounts.find((x) => x.id === id);
  return a && a.totp ? a.totp : "";
};
const totpLine = (a) => (a && a.totp ? `<div class="copyline"><span class="k">Code 2FA</span><span class="v"><b data-totp="${esc(a.id)}" style="letter-spacing:2px;font-size:16px">······</b> <small class="muted" data-totpleft></small></span><button class="btn sm light" data-act="copyTotp" data-id="${esc(a.id)}">Copier</button></div>` : "");
async function tickTotp() {
  const els = document.querySelectorAll("[data-totp]");
  if (!els.length || !S.data) return;
  const left = 30 - (Math.floor(Date.now() / 1000) % 30);
  for (const el of els) {
    const sec = totpSecret(el.dataset.totp);
    if (!sec) {
      if (el.dataset.totp === "__wiz") el.textContent = "colle la clé";
      continue;
    }
    try { el.textContent = await totpCode(sec); } catch { el.textContent = "clé invalide"; }
    const l = el.parentElement.querySelector("[data-totpleft]");
    if (l) l.textContent = `(${left} s)`;
  }
}
setInterval(tickTotp, 1000);
window.totpCodeForTest = (k) => totpCode(k);
// traduction FR sous chaque texte chinois montre a la VA (remplie par afterRender via /api/tr, cache dans S.tr)
const HAN = /[\u3400-\u9fff]/;
const frSlot = (t) => (HAN.test(t || "") ? `<div class="frtr" data-fr="${esc(t)}"><span class="frk">FR</span><span class="frv">${esc(S.tr?.[t] || "traduction...")}</span></div>` : "");
function videoEmbed(url) {
  if (!url) return '<div class="novid">Vidéo bientôt ici</div>';
  // tutos .mp4 : avec le son (voix FR), image de titre affichee avant lecture (#t=1)
  if (/\.mp4$/i.test(url)) return `<div class="video"><video src="${esc(url)}#t=1" controls playsinline preload="metadata"></video></div>`;
  if (/\.webm$/i.test(url)) return `<div class="video"><video src="${esc(url)}" controls muted playsinline preload="metadata"></video></div>`;
  let src = null;
  let m;
  if ((m = url.match(/(?:youtu\.be\/|v=|shorts\/)([\w-]{6,})/))) src = `https://www.youtube.com/embed/${m[1]}`;
  else if ((m = url.match(/loom\.com\/share\/([\w]+)/))) src = `https://www.loom.com/embed/${m[1]}`;
  else if ((m = url.match(/drive\.google\.com\/file\/d\/([\w-]+)/))) src = `https://drive.google.com/file/d/${m[1]}/preview`;
  if (!src) return `<p><a class="btn light" href="${esc(url)}" target="_blank" rel="noopener">▶️ Ouvrir la vidéo</a></p>`;
  return `<div class="video"><iframe src="${esc(src)}" allowfullscreen allow="autoplay; encrypted-media"></iframe></div>`;
}
const prof = () => (S.data && S.data.settings && S.data.settings.ipProfile) || "fr";
const ukReady = () => !!(S.data && S.data.configured && S.data.configured.proxyUk && S.data.configured.rotationUk);
const freshIp = () => {
  const ip = S.data.lastIp;
  const prof = (S.data.settings && S.data.settings.ipProfile) || "fr";
  return ip && (ip.profile || "fr") === prof && Date.now() - new Date(ip.at).getTime() < 15 * 60e3 ? ip : null;
};
const threadsUrl = (p) => `https://www.threads.com/@${encodeURIComponent(p)}`;

// ------------------------------------------------------------ SOP (textes par defaut)
const SOP = {
  complet: {
    t: "Tuto complet : un compte acheté de A à Z",
    steps: ["Les 6 tutos ci-dessous, à la suite.", "Regarde-le une fois en entier.", "Ensuite, utilise les tutos courts (ou le bouton ? de chaque étape) quand tu bloques."],
  },
  zero: {
    t: "Créer un compte de zéro (sans compte acheté)",
    steps: ["« Créer un compte », puis « Créer un nouveau compte ».", "Laisse France, « Changer l'IP », attends le vert, « Étape suivante ».", "Nouveau téléphone GeeLark, comme au tuto 1. Écris son nom dans le CRM.", "Étape 3 : onglet « Avec un e-mail (conseillé) ». Le CRM te donne une adresse e-mail.", "Dans le téléphone, ouvre l'appli Instagram (pas Threads), puis « Créer un compte » avec cet e-mail.", "Le code à 6 chiffres arrive tout seul dans le CRM : copie-le dans Instagram.", "Pseudo : « Utiliser » le pseudo proposé par le CRM. Mot de passe : « Générer », puis copie-le dans Instagram.", "Instagram demande aussi un numéro ? Encadré « Instagram demande aussi un numéro ? » à l'étape 4.", "Ouvre l'appli Threads : « Se connecter avec Instagram », crée le profil Threads jusqu'au bout.", "Le fil Threads s'affiche : « Étape suivante », puis « Oui, il marche ». Ensuite warm-up, setup et Metricool comme d'habitude (tutos 3 à 5).", "« Try again later » ou blocage : « Ça n'a pas marché ». Supprime ce téléphone dans GeeLark, crée-en un neuf, et passe sur l'autre proxy (France / UK)."],
  },
  rotation: {
    t: "1. Changer l'IP + nouveau téléphone GeeLark",
    steps: ["« Créer un compte », puis « J'ai déjà un compte » (compte acheté) ou « Créer un nouveau compte » (de zéro).", "Laisse France, clique « Changer l'IP ».", "Attends la nouvelle IP en vert, puis « Étape suivante ».", "GeeLark : nouveau profil (1 profil = 1 compte), nommé « Threads » + le nom Chloé.", "Proxy : Custom, type Socks5. Copie hôte, port, utilisateur, mot de passe depuis le CRM.", "Advanced settings : Location et Cloud phone language sur « Based on IP ».", "Clique « Create ».", "Écris le nom du téléphone dans le CRM, puis « Étape suivante »."],
  },
  numero: {
    t: "Prendre un numéro (création de compte, plus utilisé)",
    steps: ["Clique le gros bouton « Numéro France ».", "Ouvre l'appli Threads, touche « Utiliser un numéro de mobile ».", "Copie le numéro complet dans le CRM.", "Colle-le AVEC le +33 : Threads ne le rajoute pas tout seul.", "Le code SMS arrive tout seul dans le CRM. Copie-le dans Threads.", "Pas de code après 3 min : bouton rouge « Pas de code : rembourser », puis reprends un numéro (USA si la France bloque).", "Jamais 2 comptes sur le même numéro."],
  },
  creation: {
    t: "2. Se connecter au compte acheté",
    steps: ["Clique « Prendre un compte acheté » : identifiant, mot de passe et clé 2FA se remplissent tout seuls.", "Dans GeeLark, « Start » sur ton profil. Le téléphone s'allume : ouvre l'appli Threads.", "Colle l'identifiant, puis le mot de passe (boutons Copier). « Se connecter ».", "Threads demande un code à 6 chiffres : copie le Code 2FA du CRM et colle-le tout de suite (il change toutes les 30 s).", "Le fil Threads s'affiche : « Étape suivante », puis « Oui, je suis connectée ».", "Compte banni, mot de passe ou 2FA refusés : « Ce compte ne marche pas ». Le CRM te dit si tu gardes le téléphone."],
  },
  warmup: {
    t: "3. Warm-up (10 min)",
    steps: ["Juste après la connexion, dans le même téléphone.", "Clique « Lancer le chrono 10 min » dès le début.", "Abonne-toi aux 5 comptes du CRM : copie le pseudo, cherche-le dans Threads, abonne-toi, like 2 posts.", "Scrolle Threads, like 5 à 10 posts de la niche.", "Un commentaire ? Écris-le dans Google Traduction en chinois traditionnel.", "Pendant ces 10 min : zéro post, zéro lien.", "Chrono fini : coche les cases, « Warm-up fini »."],
  },
  strategies: {
    t: "Les 3 stratégies de setup",
    steps: ["Chaque compte a une stratégie, écrite sur sa carte. Suis celle-là, pas une autre.", "Post épinglé : pas de lien dans la bio. Le lien est dans la réponse au post épinglé.", "Lien dans la bio : le lien va dans le champ Lien du profil.", "Relais : aucun lien. Tu cites le post épinglé du compte pivot et tu épingles ta citation.", "Pourquoi : si un compte saute, on ne perd jamais le lien. Et Threads voit 3 profils différents, pas 15 clones."],
  },
  setup: {
    t: "4. Setup du profil",
    steps: ["Même téléphone, même IP : ne change pas l'IP.", "Pseudo : dans l'appli Instagram (pas Threads), Profil, Modifier le profil, Nom d'utilisateur. Colle le nouveau pseudo du CRM, valide. Vérifie qu'il s'affiche en haut du profil. Déjà pris ? « Un autre ».", "Photo : « Télécharger » dans le CRM, puis « Upload » dans GeeLark, puis Modifier le profil.", "Bio : « Copier la bio », colle-la, Terminé.", "Post épinglé : publie la partie 1, puis réponds à ton post avec la partie 2 (le lien). Trois points, « Épingler ».", "Coche les cases, « Setup fini »."],
  },
  metricool: {
    t: "5. Connecter Metricool",
    steps: ["Dans « Comptes en cours », copie le lien Metricool du compte.", "Ouvre-le dans Chrome du téléphone GeeLark du compte. Jamais sur ton PC.", "Touche « Connect a Threads account », autorise les cookies.", "Connecte-toi avec le pseudo et le mot de passe du CRM, puis le code 2FA (boutons Copier).", "Accepte tout. Reviens dans le CRM : « J'ai connecté Threads ». Le CRM programme 3 jours de posts tout seul."],
  },
  planning: {
    t: "6. Le planning",
    steps: ["Onglet Planning : un point = un post. Bleu prévu, vert publié, rouge erreur, orange en retard.", "Case rose = jour vide : clique « Remplir 14 jours pour tous ».", "« +3 jours » / « +7 jours » : ajoutent des posts après le dernier jour prévu.", "Clique un jour pour voir ses textes et leur traduction.", "Colonne Textes en rouge : il manque des textes, préviens ton manager."],
  },
  engage: {
    t: "Pseudos violets : warm-up tous les jours",
    steps: ["5 comptes ont leur pseudo en violet dans le CRM. Seulement ceux-là.", "Tous les jours, sur le téléphone GeeLark du compte (le sien, jamais un autre) : 10 minutes sur Threads.", "Like 3 à 4 posts d'autres modèles. Maximum 4.", "Commente 3 à 4 posts d'autres modèles, en chinois traditionnel (Google Traduction), court et gentil. Maximum 4.", "Suis 2 personnes maximum.", "Ne publie rien : Metricool publie tout seul. Pas de spam.", "Éteins le téléphone. Rien à cliquer dans le CRM."],
  },
  check: {
    t: "Check du matin",
    steps: ["Pour chaque compte : ouvre son profil.", "Le compte marche et ses posts sortent : OK.", "Les posts ne se voient plus depuis un autre compte : Shadowban.", "Message « action limitée » : Restreint.", "Compte suspendu / supprimé / demande de vérification impossible : Sauté."],
  },
  remplacement: {
    t: "Remplacer un compte sauté",
    steps: ["Quand tu cliques Sauté, le CRM libère sa marque Metricool tout seul.", "Clique Créer : le nouveau compte prend la place du mort (même groupe, même stratégie, même lien).", "À l'étape Metricool, il reprend la marque libérée : tu connectes juste Threads."],
  },
};
// ------------------------------------------------------------ aide en direct (indice + bouton ?)
// hint : une phrase toujours visible. more : le pas a pas du bouton ?. trap : l'erreur a eviter.
// La video vient de Reglages (lien), sinon du tuto filme (HELP_TUTOS, .mp4), sinon de la mini video /help/<cle>.webm (HELP_VIDEOS).
const HELP = {
  today: {
    t: "Ta journée",
    hint: "Fais la tâche n° 1, puis la suivante. Rien à retenir.",
    more: ["Les tâches sont triées toutes seules, avec une règle simple.", "D'abord : un compte qui ne poste plus (sauté, remplaçant pas fini, Metricool déconnecté, posts bientôt finis).", "Ensuite : finir les comptes commencés, le plus proche de poster d'abord (Metricool, puis setup, puis warm-up).", "Enfin : préparer la suite (comptes de réserve).", "Clique le bouton de la tâche n° 1, fais-la, reviens ici."],
  },
  rotation: {
    t: "Changer l'IP",
    hint: "Clique « Changer l'IP » et attends l'IP en vert.",
    more: ["1 compte = 1 IP. Toujours une nouvelle IP avant de créer un compte.", "Clique « Changer l'IP » en haut de l'écran.", "Vert : IP neuve, tu peux continuer.", "Rouge : cette IP a déjà servi, reclique.", "Change l'IP juste avant de commencer : elle doit dater de moins de 15 min pour passer à l'étape 2. Ensuite tu as 4 h pour finir le compte."],
    trap: "Rechanger l'IP au milieu de la création. Le compte change d'IP en plein milieu : change-la une seule fois, à l'étape 1.",
  },
  geelark: {
    t: "Nouveau téléphone GeeLark",
    hint: "Nouveau profil GeeLark, colle le proxy du CRM, allume le téléphone.",
    more: ["Ouvre l'appli GeeLark sur le PC.", "Crée un nouveau profil (jamais un ancien).", "Onglet Proxy : le type indiqué par le CRM (Socks5), puis le port du CRM. Mauvais port = test rouge.", "Colle hôte, port, utilisateur, mot de passe avec les boutons Copier du CRM.", "Teste le proxy (« Check proxy »).", "Advanced settings : Location et Cloud phone language sur « Based on IP ».", "Create, puis Start pour allumer le téléphone.", "Note le nom du profil dans le CRM."],
    trap: "Réutiliser un ancien profil. 1 profil = 1 compte, toujours.",
  },
  email: {
    t: "Prendre un e-mail",
    hint: "Prends un e-mail, inscris-toi avec dans Threads. Le code arrive ici tout seul.",
    more: ["Clique « Prendre un e-mail ».", "Dans le téléphone GeeLark, ouvre l'appli INSTAGRAM (pas Threads) et crée un compte normal avec cet e-mail.", "Copie l'e-mail du CRM et colle-le.", "Le code arrive ici tout seul (en général en moins de 2 min). Copie-le dans Threads.", "Pas de code après 5 min : bouton rouge « Pas de code : annuler l'e-mail », puis reprends-en un.", "Si Threads refuse l'e-mail, passe sur « Avec un numéro »."],
    trap: "Utiliser 2 fois le même e-mail.",
  },
  numero: {
    t: "Prendre un numéro",
    hint: "Clique le gros bouton (France). Le code SMS arrive ici tout seul.",
    more: ["Clique le gros bouton (France, même pays que le proxy).", "Pas de code en 3 min : rembourse, puis prends USA.", "Dans Threads, touche « Utiliser un numéro de mobile ».", "Colle le numéro complet, AVEC l'indicatif (+33 pour la France) : Threads ne le rajoute pas tout seul.", "Le code s'affiche dans le CRM en 5 à 60 s. Copie-le dans Threads.", "Rien après 3 min : « Pas de code : rembourser », puis reprends un numéro."],
    trap: "Utiliser 2 fois le même numéro.",
  },
  compte: {
    t: "Créer le compte",
    hint: "Crée d'abord un compte Instagram normal, puis connecte Threads avec. Note pseudo et mot de passe ici.",
    more: ["Dans le téléphone GeeLark : ouvre l'appli INSTAGRAM (pas Threads) et crée un compte normal (e-mail du CRM de préférence).", "Colle l'e-mail (ou le numéro), puis le code qui arrive dans le CRM.", "Une fois le compte Instagram créé : ouvre Threads et connecte-toi avec ce compte Instagram.", "Mot de passe : clique « Générer » dans le CRM et copie-le (ou note ici celui que tu as tapé).", "Date de naissance : plus de 21 ans.", "Profil public, accepte les conditions, autorise les notifications.", "Note le pseudo et le mot de passe dans le CRM."],
    trap: "Taper un autre mot de passe que celui du CRM. On perd le compte.",
  },
  connexion: {
    t: "Se connecter à un compte acheté",
    hint: "Instagram d'abord : identifiant, mot de passe, puis le code 2FA du CRM.",
    more: ["Étapes 1 et 2 comme d'habitude : nouvelle IP, nouveau téléphone GeeLark avec le proxy.", "Colle dans le CRM l'identifiant, le mot de passe et la clé 2FA reçus avec le compte.", "Dans GeeLark, ouvre Instagram et touche « Se connecter ».", "Colle l'identifiant, puis le mot de passe (boutons Copier du CRM).", "Instagram demande un code à 6 chiffres : copie le « Code 2FA » du CRM et colle-le tout de suite (il change toutes les 30 s).", "Une fois connectée à Instagram, ouvre Threads et connecte-toi avec ce compte.", "Ne change ni le mot de passe ni la 2FA du compte."],
    trap: "Coller un code 2FA qui a expiré. S'il reste moins de 5 s, attends le code suivant.",
  },
  marche: {
    t: "Le compte marche ?",
    hint: "Fil Threads sans blocage ? Clique « Oui, il marche ».",
    more: ["Oui : tu vois le fil Threads, aucune demande de vérification.", "Non : demande de selfie, compte suspendu, code refusé.", "Si non : clique « Non ». Nouvelle IP, nouveau profil, on recommence."],
  },
  warmup: {
    t: "Warm-up",
    hint: "Scrolle et like dans la niche jusqu'à ce que le fil montre la niche.",
    more: ["Même téléphone, même IP, juste après la création.", "Ouvre les comptes de la niche, abonne-toi à 3 à 5, like leurs posts.", "Scrolle le fil « Pour toi » comme une vraie personne.", "Fini quand le fil montre surtout des posts de la niche.", "Pendant le warm-up : zéro post, zéro lien, zéro changement de profil."],
  },
  setup: {
    t: "Setup du profil",
    hint: "Photo, bio, puis fais ce que dit la stratégie du compte.",
    more: ["Même téléphone, même IP que le warm-up.", "Photo de profil : télécharge celle du CRM.", "Bio : bouton « Copier la bio », colle-la telle quelle.", "Lien, post épinglé ou relais : suis la carte de la stratégie, pas une autre.", "Coche les cases, clique « Setup fini »."],
  },
  metricool: {
    t: "Connecter à Metricool",
    hint: "Ouvre le lien dans le téléphone GeeLark, connecte Threads, reviens cliquer.",
    more: ["Clique « Connecter à Metricool » : le CRM donne un lien.", "Copie le lien, ouvre-le dans le navigateur du téléphone GeeLark du compte. Jamais sur le PC.", "Touche « Connect a Threads account », accepte les cookies.", "Connecte-toi avec le pseudo et le mot de passe du CRM (boutons Copier), accepte tout.", "Reviens, clique « J'ai connecté Threads » : le CRM programme 3 jours de posts tout seul."],
    trap: "Ouvrir le lien sur le PC : mauvaise IP, le compte peut sauter.",
  },
  reconnect: {
    t: "Reconnecter à Metricool",
    hint: "Threads s'est déconnecté : regarde si le compte vit encore, puis reconnecte.",
    more: ["Ouvre le profil Threads du compte.", "Le compte a sauté (suspendu, introuvable) : clique « Il a sauté ». Le CRM le remplacera.", "Le compte marche : clique « Reconnecter », puis fais comme une connexion Metricool normale, dans le téléphone GeeLark du compte.", "À la fin, « J'ai connecté Threads » : les posts repartent tout seuls."],
  },
  check: {
    t: "Check du matin",
    hint: "Ouvre chaque profil, clique le bouton qui correspond.",
    more: ["OK : le compte marche, ses posts sortent.", "Shadowban : ses posts ne se voient plus depuis un autre compte.", "Restreint : message « action limitée ».", "Sauté : suspendu, supprimé, ou vérification impossible.", "Note les followers si tu peux."],
  },
  planning: {
    t: "Le planning",
    hint: "Un point = un post. Une case rose = un jour vide : remplis-le.",
    more: ["Bleu : prévu. Vert : publié. Rouge : erreur. Orange : en retard.", "Clique un jour pour voir ses textes, avec la traduction.", "« Remplir 14 jours pour tous » : deux semaines prévues pour chaque compte en un clic.", "Sur la page Metricool, « +3 jours » et « +7 jours » ajoutent des posts après le dernier jour déjà prévu.", "Colonne Textes en rouge : il manque des textes, préviens ton manager."],
  },
  remplacement: {
    t: "Remplacer un compte sauté",
    hint: "Crée le nouveau compte jusqu'au bout : il reprend la place du mort.",
    more: ["Le CRM a déjà annulé les posts du compte mort et libéré sa marque Metricool.", "Crée le nouveau compte comme d'habitude : IP, téléphone, numéro, compte, warm-up, setup.", "À l'étape Metricool, il reprend la marque du mort : tu connectes juste Threads.", "Il garde le même groupe, la même stratégie, le même lien. Les posts repartent dès la connexion."],
  },
};
// ------------------------------------------------------------ AdsPower (depuis le 14 nov. : profils navigateur au lieu des téléphones GeeLark)
// Les comptes créés avant gardent tool vide = GeeLark (ils vivent encore dans leurs téléphones).
const toolNow = () => (S.data?.settings?.tool === "geelark" ? "geelark" : "adspower");
const isAds = (a) => (a ? a.tool === "adspower" : toolNow() === "adspower");
const devW = (a) => (isAds(a) ? "profil AdsPower" : "téléphone GeeLark");
const igW = (a) => (isAds(a) ? "instagram.com" : "l'appli Instagram");
const thW = (a) => (isAds(a) ? "threads.com" : "l'appli Threads");
const SOP_ADS = {
  complet: {
    t: "Tuto complet AdsPower : un compte de A à Z",
    steps: [
      "Le CRM reste dans ton Chrome normal. Le compte, lui, vit dans sa fenêtre AdsPower. Tu copies dans l'un, tu colles dans l'autre.",
      "1 compte = 1 profil AdsPower = 1 IP. Jamais 2 comptes dans le même profil.",
      "Une seule fenêtre AdsPower ouverte à la fois. Ferme-la avant de changer l'IP.",
      "CRM : « Créer un compte ». Laisse France, « Changer l'IP », attends le vert, « Étape suivante ».",
      "AdsPower : « Nouveau profil ». Nom : celui que tu écris dans le CRM. Groupe : Chloé.",
      "Procuration : onglet « Proxys enregistrés », « Sélectionner mandataire » : celui du CRM (il finit par le port écrit dans le CRM). « D'ACCORD ».",
      "Sur la ligne du profil : « Ouvrir ». Une fenêtre de navigateur s'ouvre : c'est le téléphone du compte.",
      "Compte acheté : dans cette fenêtre, va sur instagram.com, connecte-toi (identifiant, mot de passe, code 2FA du CRM). Puis threads.com, « Continuer avec Instagram ».",
      "Compte de zéro : dans cette fenêtre, va sur instagram.com, « S'inscrire » avec l'e-mail du CRM. Puis threads.com, « Continuer avec Instagram ».",
      "Tu vois le fil Threads : « Oui, il marche » dans le CRM.",
      "Warm-up 10 min dans la même fenêtre (tuto 3), puis setup (tuto 4), puis Metricool (tuto 5).",
      "Fini : ferme la fenêtre AdsPower. Rien d'autre dans ce profil : pas de Gmail, pas d'autre site.",
    ],
  },
  rotation: {
    t: "1. Changer l'IP + nouveau profil AdsPower",
    steps: [
      "Ferme toutes les fenêtres AdsPower ouvertes.",
      "CRM : « Créer un compte », puis « J'ai déjà un compte » (compte acheté) ou « Créer un nouveau compte » (de zéro).",
      "Laisse France, clique « Changer l'IP ». Attends la nouvelle IP en vert, puis « Étape suivante ».",
      "AdsPower : bouton bleu « Nouveau profil » en haut à gauche.",
      "Nom : un nom neuf (ex : chloe 23). Écris le même dans le CRM.",
      "Groupe : Chloé. Sinon le profil est rangé ailleurs.",
      "Procuration : onglet « Proxys enregistrés », puis « Sélectionner mandataire » : prends celui du CRM.",
      "Ne touche pas au reste (navigateur, OS, empreinte) : AdsPower règle tout tout seul.",
      "« D'ACCORD ». Le profil apparaît dans la liste.",
      "Sur sa ligne : « Ouvrir ». Puis « Étape suivante » dans le CRM.",
    ],
  },
  creation: {
    t: "2. Se connecter au compte acheté",
    steps: [
      "Clique « Prendre un compte acheté » : identifiant, mot de passe et clé 2FA se remplissent tout seuls.",
      "Dans la fenêtre AdsPower du compte, tape instagram.com dans la barre d'adresse.",
      "Colle l'identifiant, puis le mot de passe (boutons Copier du CRM). « Se connecter ».",
      "Instagram demande un code à 6 chiffres : copie le Code 2FA du CRM et colle-le tout de suite (il change toutes les 30 s).",
      "Ensuite va sur threads.com : « Continuer avec Instagram ». Threads te demande de créer ton profil ? Va jusqu'au bout.",
      "Tu vois le fil Threads et ton profil s'ouvre : « Étape suivante », puis « Oui, je suis connectée ».",
      "Compte banni, mot de passe ou 2FA refusés : « Ce compte ne marche pas ». Le CRM te dit si tu gardes le profil.",
    ],
  },
  zero: {
    t: "Créer un compte de zéro (sans compte acheté)",
    steps: [
      "« Créer un compte », puis « Créer un nouveau compte ».",
      "Laisse France, « Changer l'IP », attends le vert, « Étape suivante ».",
      "Nouveau profil AdsPower, comme au tuto 1. Écris son nom dans le CRM, puis « Ouvrir ».",
      "Étape 3 : onglet « Avec un e-mail (conseillé) ». Le CRM te donne une adresse e-mail.",
      "Dans la fenêtre AdsPower : instagram.com, « S'inscrire » avec cet e-mail.",
      "Le code à 6 chiffres arrive tout seul dans le CRM : copie-le dans Instagram.",
      "Pseudo : « Utiliser » le pseudo proposé par le CRM. Mot de passe : « Générer », puis copie-le dans Instagram.",
      "Instagram demande aussi un numéro ? Encadré « Instagram demande aussi un numéro ? » à l'étape 4.",
      "Va sur threads.com : « Continuer avec Instagram », crée le profil Threads jusqu'au bout.",
      "Le fil Threads s'affiche : « Étape suivante », puis « Oui, il marche ». Ensuite warm-up, setup et Metricool (tutos 3 à 5).",
      "« Try again later » ou blocage : « Ça n'a pas marché ». Supprime ce profil dans AdsPower, crée-en un neuf (autre nom), et passe sur l'autre proxy (France / UK).",
    ],
  },
  warmup: {
    t: "3. Warm-up (10 min)",
    steps: [
      "Juste après la connexion, dans la même fenêtre AdsPower.",
      "Clique « Lancer le chrono 10 min » dès le début.",
      "Abonne-toi aux 5 comptes du CRM : copie le pseudo, cherche-le sur threads.com, abonne-toi, like 2 posts.",
      "Scrolle le fil, like 5 à 10 posts de la niche.",
      "Un commentaire ? Écris-le dans Google Traduction en chinois traditionnel.",
      "Pendant ces 10 min : zéro post, zéro lien.",
      "Chrono fini : coche les cases, « Warm-up fini ».",
    ],
  },
  setup: {
    t: "4. Setup du profil",
    steps: [
      "Même fenêtre AdsPower, même IP : ne change pas l'IP.",
      "Pseudo (compte acheté) : instagram.com, ta photo en haut à droite, « Modifier le profil », « Voir plus dans l'Espace Comptes », ton profil, « Nom d'utilisateur ». Colle le nouveau pseudo du CRM, « Terminé ». Déjà pris ? « Un autre » dans le CRM.",
      "Photo : « Télécharger » dans le CRM (elle va dans Téléchargements). Sur threads.com : Profil, « Modifier le profil », clique la photo, choisis le fichier.",
      "Bio : « Copier la bio » dans le CRM, colle-la dans « Bio », « Terminé ».",
      "Lien (stratégie lien) : dans « Modifier le profil », champ « Liens ».",
      "Post épinglé : publie la partie 1, puis réponds à ton post avec la partie 2 (le lien). Les 3 points du post, « Épingler au profil ».",
      "Coche les cases, « Setup fini ».",
    ],
  },
  metricool: {
    t: "5. Connecter Metricool",
    steps: [
      "Dans « Comptes en cours », copie le lien Metricool du compte.",
      "Ouvre la fenêtre AdsPower de CE compte (« Ouvrir » sur sa ligne). Colle le lien dans sa barre d'adresse. Jamais dans ton Chrome normal.",
      "Clique « Connect a Threads account », autorise les cookies.",
      "Le compte est déjà connecté dans cette fenêtre : accepte. Sinon, pseudo, mot de passe et code 2FA du CRM (boutons Copier).",
      "La page dit « Continuer en tant que » un autre pseudo ? « Annuler » : mauvaise fenêtre.",
      "Accepte tout. Reviens dans le CRM : « J'ai connecté Threads ». Le CRM programme 3 jours de posts tout seul.",
    ],
  },
  engage: {
    t: "Pseudos violets : warm-up tous les jours",
    steps: [
      "5 comptes ont leur pseudo en violet dans le CRM. Seulement ceux-là.",
      "Tous les jours, ouvre le compte là où il vit : son profil AdsPower, ou son téléphone GeeLark pour les anciens comptes. Le CRM l'écrit sur la carte.",
      "10 minutes sur Threads.",
      "Like 3 à 4 posts d'autres modèles. Maximum 4.",
      "Commente 3 à 4 posts d'autres modèles, en chinois traditionnel (Google Traduction), court et gentil. Maximum 4.",
      "Suis 2 personnes maximum.",
      "Ne publie rien : Metricool publie tout seul. Pas de spam.",
      "Ferme la fenêtre (ou éteins le téléphone). Rien à cliquer dans le CRM.",
    ],
  },
};
// Ordre de la page SOP en mode AdsPower : le tuto complet AdsPower d'abord.
const SOP_ORDER_ADS = ["complet", "rotation", "creation", "zero", "warmup", "strategies", "setup", "metricool", "planning", "engage", "check", "remplacement"];
const HELP_ADS = {
  rotation: {
    t: "Changer l'IP",
    hint: "Ferme les fenêtres AdsPower, clique « Changer l'IP » et attends l'IP en vert.",
    more: ["1 compte = 1 IP. Toujours une nouvelle IP avant de créer un compte.", "Ferme d'abord toutes les fenêtres AdsPower : tous les profils passent par le même proxy.", "Clique « Changer l'IP » en haut de l'écran.", "Vert : IP neuve, tu peux continuer.", "Rouge : cette IP a déjà servi, reclique.", "L'IP doit dater de moins de 15 min pour passer à l'étape 2. Ensuite tu as 4 h pour finir le compte."],
    trap: "Changer l'IP avec une fenêtre AdsPower ouverte, ou au milieu d'une création. Une seule fois, à l'étape 1, fenêtres fermées.",
  },
  geelark: {
    t: "Nouveau profil AdsPower",
    hint: "« Nouveau profil », groupe Chloé, proxy enregistré du CRM, puis « Ouvrir ».",
    more: ["Ouvre AdsPower sur le PC.", "Bouton bleu « Nouveau profil » en haut à gauche (jamais un ancien profil).", "Nom : un nom neuf, le même que dans le CRM.", "Groupe : Chloé.", "Procuration : onglet « Proxys enregistrés », « Sélectionner mandataire » : celui du CRM (même port).", "Ne touche pas au reste : navigateur, OS et empreinte se règlent tout seuls.", "« D'ACCORD », puis « Ouvrir » sur la ligne du profil."],
    trap: "Réutiliser un ancien profil, ou oublier le proxy. 1 profil = 1 compte, toujours avec le proxy du CRM.",
  },
  email: {
    t: "Prendre un e-mail",
    hint: "Prends un e-mail, inscris-toi avec sur instagram.com. Le code arrive ici tout seul.",
    more: ["Clique « Prendre un e-mail ».", "Dans la fenêtre AdsPower du compte : instagram.com, « S'inscrire ».", "Copie l'e-mail du CRM et colle-le.", "Le code arrive ici tout seul (en général en moins de 2 min). Copie-le dans Instagram.", "Pas de code après 5 min : bouton rouge « Pas de code : annuler l'e-mail », puis reprends-en un.", "Si Instagram refuse l'e-mail, passe sur « Avec un numéro »."],
    trap: "Utiliser 2 fois le même e-mail.",
  },
  compte: {
    t: "Créer le compte",
    hint: "Crée d'abord le compte sur instagram.com, puis threads.com avec. Note pseudo et mot de passe ici.",
    more: ["Dans la fenêtre AdsPower : instagram.com, « S'inscrire » (e-mail du CRM de préférence).", "Colle l'e-mail (ou le numéro), puis le code qui arrive dans le CRM.", "Mot de passe : clique « Générer » dans le CRM et copie-le.", "Date de naissance : plus de 21 ans.", "Compte Instagram créé : va sur threads.com, « Continuer avec Instagram », crée le profil Threads.", "Note le pseudo et le mot de passe dans le CRM."],
    trap: "Taper un autre mot de passe que celui du CRM. On perd le compte.",
  },
  connexion: {
    t: "Se connecter à un compte acheté",
    hint: "instagram.com d'abord : identifiant, mot de passe, puis le code 2FA du CRM.",
    more: ["Étapes 1 et 2 comme d'habitude : nouvelle IP, nouveau profil AdsPower avec le proxy.", "Dans la fenêtre AdsPower : instagram.com, « Se connecter ».", "Colle l'identifiant, puis le mot de passe (boutons Copier du CRM).", "Instagram demande un code à 6 chiffres : copie le « Code 2FA » du CRM et colle-le tout de suite (il change toutes les 30 s).", "Puis threads.com : « Continuer avec Instagram », crée le profil Threads s'il le demande.", "Ne change ni le mot de passe ni la 2FA du compte."],
    trap: "Coller un code 2FA qui a expiré. S'il reste moins de 5 s, attends le code suivant.",
  },
  warmup: {
    t: "Warm-up",
    hint: "Scrolle et like dans la niche jusqu'à ce que le fil montre la niche.",
    more: ["Même fenêtre AdsPower, même IP, juste après la création.", "Sur threads.com, abonne-toi à 3 à 5 comptes de la niche, like leurs posts.", "Scrolle le fil « Pour toi » comme une vraie personne.", "Fini quand le fil montre surtout des posts de la niche.", "Pendant le warm-up : zéro post, zéro lien, zéro changement de profil."],
  },
  setup: {
    t: "Setup du profil",
    hint: "Photo, bio, puis fais ce que dit la stratégie du compte.",
    more: ["Même fenêtre AdsPower, même IP que le warm-up.", "threads.com : Profil, « Modifier le profil ».", "Photo : télécharge celle du CRM, puis choisis-la dans Téléchargements.", "Bio : bouton « Copier la bio », colle-la telle quelle.", "Lien, post épinglé ou relais : suis la carte de la stratégie, pas une autre.", "Coche les cases, clique « Setup fini »."],
  },
  metricool: {
    t: "Connecter à Metricool",
    hint: "Ouvre le lien dans la fenêtre AdsPower du compte, connecte Threads, reviens cliquer.",
    more: ["Clique « Connecter à Metricool » : le CRM donne un lien.", "Ouvre la fenêtre AdsPower de ce compte (« Ouvrir »), colle le lien dans sa barre d'adresse. Jamais dans ton Chrome normal.", "Clique « Connect a Threads account », accepte les cookies.", "Le compte est déjà connecté dans la fenêtre : accepte. Sinon pseudo, mot de passe, code 2FA du CRM.", "Reviens, clique « J'ai connecté Threads » : le CRM programme 3 jours de posts tout seul."],
    trap: "Ouvrir le lien dans ton Chrome normal : mauvaise IP, mauvais compte, le compte peut sauter.",
  },
  reconnect: {
    t: "Reconnecter à Metricool",
    hint: "Threads s'est déconnecté : regarde si le compte vit encore, puis reconnecte.",
    more: ["Ouvre le profil Threads du compte.", "Le compte a sauté (suspendu, introuvable) : clique « Il a sauté ». Le CRM le remplacera.", "Le compte marche : clique « Reconnecter », puis fais comme une connexion Metricool normale, là où vit le compte (sa fenêtre AdsPower, ou son téléphone GeeLark pour un ancien compte).", "À la fin, « J'ai connecté Threads » : les posts repartent tout seuls."],
  },
};
// Tutos filmés sur GeeLark : en mode AdsPower, seuls ceux qui ne montrent pas le téléphone restent (planning).
const ADS_VIDEO_OK = ["planning"];
const sopData = () => (toolNow() === "adspower" ? { ...SOP, ...SOP_ADS } : SOP);
const helpData = () => (toolNow() === "adspower" ? { ...HELP, ...HELP_ADS } : HELP);
// Tutos filmes (vraie creation d'un compte, voix FR) : /help/<fichier>.mp4. Les autres cles gardent leur mini video .webm.
const HELP_TUTOS = { complet: "creation", rotation: "geelark", geelark: "geelark", numero: "numero", creation: "compte", compte: "compte", marche: "compte", warmup: "warmup", setup: "setup", metricool: "metricool", planning: "planning" };
const HELP_VIDEOS = ["today", "reconnect", "check", "remplacement"];
const tutoVideo = (k) => S.data.settings.videos?.[k] || (HELP_TUTOS[k] && (toolNow() !== "adspower" || ADS_VIDEO_OK.includes(k)) ? `/help/${HELP_TUTOS[k]}.mp4` : "");
const hint = (k) => (helpData()[k] ? `<div class="hint"><span class="hint-k">Indice</span><span class="hint-t">${esc(helpData()[k].hint)}</span><button class="qbtn" data-act="help" data-k="${k}" aria-label="Plus d'aide">?</button></div>` : "");
const helpVideo = (k) => tutoVideo(k) || (HELP_VIDEOS.includes(k) ? `/help/${k}.webm` : "");

const sopBlock = (key, open) => {
  const s = sopData()[key];
  if (!s) return "";
  const v = helpVideo(key);
  const isOpen = S.sopOpen ? S.sopOpen.has(key) : open;
  return `<details class="card sop" data-sop="${key}" ${isOpen ? "open" : ""}><summary><b>${s.t}</b> ${v ? "" : ""}</summary>${v ? videoEmbed(v) : ""}<ol>${s.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></details>`;
};

// ------------------------------------------------------------ rendu principal
const ICONS = {
  today: '<path d="M3 10.5 12 4l9 6.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  create: '<path d="M12 5v14M5 12h14"/>',
  numero: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
  warmup: '<path d="M12 3c2 3 5 5 5 9a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-8z"/>',
  setup: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  metricool: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  engage: '<path d="M4 5h16v11H8l-4 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  accounts: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  sop: '<path d="M5 4h10l4 4v12H5z"/><path d="M14 4v5h5"/>',
  dash: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  stats: '<path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/>',
  planning: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  content: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z"/>',
  compta: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>',
  vault: '<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 14.5v2"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>',
};
const icon = (k) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] || ""}</svg>`;

function render() {
  clearInterval(timerInt);
  if (!S.token || !S.data) return renderLogin();
  if (S.data.me.mustChange) return renderMustChange();
  const t = S.data.tasks;
  const n = (a) => (a || []).length;
  // Chaque entrée du menu : [id, libellé, membres [[tab, libellé, badge]]]
  const groups = [
    ["Travail du jour", [
      ["today", "Aujourd'hui", [["today", "Aujourd'hui", 0]]],
      ["create", "Créer un compte", [["create", "Créer un compte", n(t.toReplace) + t.reserveMissing]]],
      // 15 nov. (Awen) : numéros Hero / SMSPool et e-mails dans leur propre entrée, plus cachés sous « Créer un compte »
      ["numero", "Numéro", [["numero", "Numéro et e-mail", (S.data.sms && S.data.sms.status === "attente" ? 1 : 0) + (S.data.emailAct && S.data.emailAct.status === "attente" ? 1 : 0)]]],
      ["warmup", "Comptes en cours", [["warmup", "1. Warm-up", n(t.warmup)], ["setup", "2. Setup", n(t.setupReady)], ["metricool", "3. Metricool", n(t.toConnect) + n(t.toPlan)], ["manuel", "4. À la main", n(t.toManual)]]],
      ["check", "Check du matin", [["check", "Check du matin", n(t.toCheck)]]],
    ]],
    ["Suivi", [
      ["accounts", "Comptes", [["accounts", "Liste", 0], ["stats", "Stats", 0]]],
      ["planning", "Planning", [["planning", "Planning", n(t.postErrors) + n(t.postLate)]]],
      ["sop", "Guides", [["sop", "Guides", 0]]],
    ]],
  ];
  if (isAdmin())
    groups.push(["Admin", [
      ["compta", "Compta", [["compta", "Compta", 0]]],
      ["vault", "Coffre-fort", [["vault", "Coffre-fort", 0]]],
      ["settings", "Réglages", [["settings", "Réglages", S.data.configured.rotation && S.data.configured.metricool && S.data.configured.proxy ? 0 : 1], ["dash", "Alertes et journal", n(S.data.alerts)], ["content", "Contenu", 0]]],
    ]]);
  const all = groups.flatMap((g) => g[1]);
  if (!all.some((x) => x[2].some((m) => m[0] === S.tab))) S.tab = "today";
  const cur = all.find((x) => x[2].some((m) => m[0] === S.tab));
  const ip = S.data.lastIp;
  const fresh = freshIp();
  const navBtn = (x) => {
    const [id, l, mem] = x;
    const c = mem.reduce((a, m) => a + m[2], 0);
    const go = x === cur ? S.tab : (mem.find((m) => m[2]) || mem[0])[0];
    return `<button class="nav ${x === cur ? "on" : ""}" data-tab="${go}" data-members="${mem.map((m) => m[0]).join(" ")}">${icon(id)}<span>${l}</span>${c ? `<em>${c}</em>` : ""}</button>`;
  };
  const sub = cur[2].length > 1 ? `<div class="subnav">${cur[2].map(([id, l, c]) => `<button class="${S.tab === id ? "on" : ""}" data-tab="${id}">${l}${c ? `<em>${c}</em>` : ""}</button>`).join("")}</div>` : "";
  app.innerHTML = `
  <div class="shell">
    <aside class="side">
      <div class="logo"><span class="mark">TH</span><div><b>Threads HQ</b></div></div>
      ${groups.map(([title, items]) => `<div class="navgroup"><div class="navtitle">${title}</div>${items.map(navBtn).join("")}</div>`).join("")}
      <div class="me"><span>${esc(S.data.me.name)}</span><button class="link" data-act="myPassword">Mot de passe</button><button class="link" data-act="logout">Se déconnecter</button></div>
    </aside>
    <div class="body">
      <header class="bar">
        <div class="ipnow ${creating() ? "lock" : fresh ? "fresh" : ""}" title="Le point vert = IP changée il y a moins de 15 min. Gris = IP plus ancienne, elle marche toujours. Bleu = compte en création : garde cette IP."><i></i><div><b>${ip ? esc(ip.ip) : "Aucune IP"}</b><small>${!ip ? "Change l'IP avant chaque compte" : creating() ? "Création en cours : garde cette IP" : `${esc(ip.country || "")}, changée ${ago(ip.at)}${fresh ? "" : " · à changer avant le prochain compte"}`}</small></div></div>
        <button class="btn accent" data-act="rotateGuard" data-wait="Changement de l'IP...">${icon("rotate")}Changer l'IP</button>
      </header>
      <nav class="mnav">${all.map(navBtn).join("")}</nav>
      <main>${sub}${VIEWS[S.tab]()}<div class="mme"><span>${esc(S.data.me.name)}</span><button class="link" data-act="myPassword">Mot de passe</button><button class="link" data-act="logout">Se déconnecter</button></div></main>
    </div>
  </div>`;
  afterRender();
}

function renderLogin() {
  app.innerHTML = `<div class="login"><form class="login-card" id="loginform" autocomplete="on">
    <span class="mark big">TH</span><h1>Threads HQ</h1>
    <p class="muted">${S.firstRun ? "Premier accès : crée ton compte. Tu seras admin." : "Connecte-toi avec ton identifiant et ton mot de passe"}</p>
    <label class="f" for="lg-name">Identifiant</label>
    <input id="lg-name" name="username" autocomplete="username" autocapitalize="off" placeholder="ton prénom" value="${esc(localStorage.getItem("hq_last") || "")}" required />
    <label class="f" for="lg-pass">Mot de passe</label>
    <input id="lg-pass" name="password" type="password" autocomplete="${S.firstRun ? "new-password" : "current-password"}" required />
    ${S.firstRun ? '<p class="muted" style="margin:6px 0 0">8 caractères minimum, pas seulement des chiffres.</p>' : ""}
    <button class="btn accent big" type="submit" style="width:100%;margin-top:18px">Se connecter</button>
    ${S.firstRun ? "" : '<p class="muted" style="margin-top:14px">Première connexion depuis le changement ? Identifiant = ton prénom, mot de passe = ton ancien code. On te demandera d\'en choisir un nouveau.</p>'}
  </form></div>`;
  const n = $("#lg-name");
  (n.value ? $("#lg-pass") : n).focus();
}
// mot de passe donne par l'admin ou ancien code : on en choisit un vrai avant d'entrer
function renderMustChange() {
  app.innerHTML = `<div class="login"><form class="login-card" id="mustform">
    <span class="mark big">TH</span><h1>Choisis ton mot de passe</h1>
    <p class="muted">Bonjour ${esc(S.data.me.name)}. Ton mot de passe actuel est provisoire : choisis le tien pour continuer.</p>
    <input type="text" name="username" autocomplete="username" value="${esc(S.data.me.name)}" hidden />
    <label class="f" for="mc-cur">Mot de passe actuel (ou ancien code)</label><input id="mc-cur" type="password" autocomplete="current-password" required />
    <label class="f" for="mc-new">Nouveau mot de passe</label><input id="mc-new" type="password" autocomplete="new-password" required />
    <label class="f" for="mc-new2">Encore une fois</label><input id="mc-new2" type="password" autocomplete="new-password" required />
    <p class="muted" style="margin:6px 0 0">8 caractères minimum, pas seulement des chiffres, pas ton prénom.</p>
    <button class="btn accent big" type="submit" style="width:100%;margin-top:18px">Enregistrer et entrer</button>
    <button class="link" type="button" data-act="logout" style="margin-top:14px;color:var(--graphite)">Se déconnecter</button>
  </form></div>`;
  $("#mc-cur").focus();
}
async function changePassword(cur, n1, n2) {
  if (n1 !== n2) throw new Error("Les deux nouveaux mots de passe ne sont pas pareils.");
  await api("me/password", { current: cur, next: n1 });
}

// ------------------------------------------------------------ vues
const VIEWS = {
  today() {
    const t = S.data.tasks;
    const cards = [];
    const conf = S.data.configured;
    const stt = S.data.settings;
    const miss = [!conf.proxy && "Proxy", !conf.rotation && "Lien de rotation", !conf.metricool && "Metricool", !conf.sms && "Numéros SMS", !conf.tiny && "TinyURL", !(stt.model && stt.model.link) && `Lien de ${stt.model?.name || "la modèle"}`, !(stt.hub && stt.hub.pseudo) && "Compte pivot (Contenu)", !(stt.warmupTargets || []).length && "Comptes à suivre au warm-up (Contenu)"].filter(Boolean);
    const lowBios = Object.entries(stt.bioBank || {}).filter(([, v]) => (v || []).length < 20).map(([k, v]) => `${(S.data.strategyLabels || {})[k] || k} : ${(v || []).length}`);
    if (isAdmin() && (stt.pseudoBank || []).length < 20) cards.push(task("", "c-red", "Pseudos bientôt épuisés", `${(stt.pseudoBank || []).length} restant(s) dans la banque (chaque pseudo ne sert qu'une fois)`, "content", "Ajouter"));
    if (isAdmin() && lowBios.length) cards.push(task("", "c-red", "Bios bientôt épuisées", lowBios.join(" · ") + " (chaque bio ne sert qu'une fois)", "content", "Ajouter"));
    // textes : un compte ne reprend jamais un texte, donc chaque groupe s'epuise ; on previent 7 jours avant
    const perDayT = stt.postsPerDay || 3;
    const lowTexts = (stt.groups || []).map((g) => {
      const live = S.data.accounts.filter((a) => a.group === g.id && ["warmup", "attente_setup", "setup_ok", "actif", "shadowban", "restreint"].includes(a.status));
      if (!live.length) return null;
      const pool = S.data.texts.filter((x) => x.group === g.id && !x.off);
      const days = Math.min(...live.map((a) => Math.floor(pool.filter((x) => !S.data.posts.some((p) => p.accountId === a.id && p.textId === x.id && p.status !== "annule")).length / perDayT)));
      return days < 7 ? `${g.name} : ${days} j` : null;
    }).filter(Boolean);
    if (isAdmin() && lowTexts.length) cards.push(task("", "c-red", "Textes bientôt épuisés", lowTexts.join(" · ") + " de posts possibles (un compte ne reprend jamais un texte)", "content", "Ajouter"));
    if (isAdmin() && miss.length) cards.push(task("", "c-red", "Réglages à finir", miss.join(" · "), "settings", "Ouvrir"));
    // ordre de priorite : d'abord que chaque compte poste (remplacer, reconnecter), puis le reste
    // regle : 1) ce qui empeche un compte de poster, 2) finir ce qui est commence (le plus proche de poster d'abord), 3) preparer la suite
    const pri = [];
    const inPipe = (ids) => ids.map(acc).filter(Boolean);
    const stepOf = { setup_ok: ["metricool", "Connecter à Metricool"], actif: ["metricool", "Connecter à Metricool"], attente_setup: ["setup", "Faire le setup"], warmup: ["warmup", "Finir le warm-up"] };
    const subs = [...inPipe(t.toConnect), ...inPipe(t.setupReady), ...inPipe(t.warmup)].filter((a) => a.replaces);
    const notSub = (ids) => inPipe(ids).filter((a) => !a.replaces).length;
    if (subs.length) {
      const [tab, btn] = stepOf[subs[0].status];
      pri.push(["c-red", `Finir le remplaçant @${subs[0].pseudo}${subs.length > 1 ? ` (+${subs.length - 1})` : ""}`, "Il remplace un compte sauté : va jusqu'à Metricool, les posts repartent dès la connexion.", tab, btn]);
    }
    if (t.toReplace.length) pri.push(["c-red", `Remplacer ${t.toReplace.length} compte(s) sauté(s)`, "Un compte sauté ne poste plus. Crée le remplaçant tout de suite : il reprend sa place et sa marque Metricool.", "create", "Remplacer"]);
    const notOut = (t.postErrors || []).length + (t.postLate || []).length;
    if (notOut) pri.push(["c-red", `${notOut} post(s) pas sorti(s)`, "Erreur Metricool ou post en retard. Regarde le planning : souvent un compte à reconnecter.", "planning", "Voir"]);
    if ((t.toReconnect || []).length) pri.push(["c-red", `Reconnecter ${t.toReconnect.length} compte(s) à Metricool`, "Threads s'est déconnecté : ses posts ne sortent plus. 2 min pour le reconnecter.", "metricool", "Reconnecter"]);
    if (t.toPlan.length) pri.push(["c-green", `Planifier ${t.toPlan.length} compte(s)`, "Moins de 2 jours de posts devant lui. 1 clic.", "metricool", "Planifier"]);
    if ((t.toManual || []).length) pri.push(["c-blue", `À la main : ${t.toManual.length} compte(s) hors Metricool`, "Pas de place sur Metricool : warm-up + 1 post par jour, à la main.", "manuel", "Ouvrir"]);
    if (t.toCheck.length) pri.push(["c-yellow", `Check du matin : ${t.toCheck.length} compte(s)`, "Repère vite les comptes qui ont sauté.", "check", "Commencer"]);
    if (notSub(t.toConnect)) pri.push(["c-violet", `Connecter ${notSub(t.toConnect)} compte(s) à Metricool`, "Setup fini mais pas encore branché : il ne poste pas encore.", "metricool", "Connecter"]);
    if (notSub(t.setupReady)) pri.push(["c-blue", `Setup de ${notSub(t.setupReady)} compte(s)`, "Photo, bio, puis lien ou post épinglé selon la stratégie.", "setup", "Faire le setup"]);
    if (notSub(t.warmup)) pri.push(["c-yellow", `Warm-up de ${notSub(t.warmup)} compte(s)`, "Finis le warm-up, puis le setup dans la foulée.", "warmup", "Ouvrir"]);
    if (t.reserveMissing) pri.push(["c-pink", `Créer ${t.reserveMissing} compte(s) de réserve`, `Objectif : ${S.data.settings.reserveTarget} comptes d'avance si un compte saute.`, "create", "Créer"]);
    pri.forEach(([c, title, desc, tab, btn], i) => cards.push(task(i + 1, c, title, desc, tab, btn, i === 0)));
    const waiting = "";
    return `<h2>Aujourd'hui</h2><p class="lead">${esc(new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }).replace(/^./, (c) => c.toUpperCase()))} · Fais les tâches dans l'ordre, de haut en bas.</p>${hint("today")}
      <div class="stats">${stat("c-green", t.active, "comptes actifs")}${stat("c-violet", t.reserve, "en réserve")}${stat("c-yellow", t.toCheck.length, "à checker")}${stat("c-red", t.toReplace.length, "à remplacer")}</div>
      ${cards.length ? `<div class="card list">${cards.join("")}</div>` : '<div class="card done-all"><b>Tout est à jour.</b><span>Si tu as le temps, crée un compte de réserve.</span></div>'}${waiting}
      ${warmList().length ? `<div class="card warmcard"><b>Pseudos violets = warm-up 10 min tous les jours</b><div class="row" style="margin-top:8px">${warmList().map((a) => psTag(a)).join("")}</div><span class="muted">${esc(WARM_TIP)}</span></div>` : ""}`;
  },

  numero() {
    const cur = S.data.sms && S.data.sms.status === "attente" ? S.data.sms : null;
    const ecur = S.data.emailAct && S.data.emailAct.status === "attente" ? S.data.emailAct : null;
    const lab = { attente: ["c-yellow", "En cours"], fini: ["c-green", "Utilisé"], annule: ["c-blue", "Remboursé"], expire: ["c-red", "Expiré"] };
    const hist = (S.data.smsHistory || []).filter((h) => !cur || h.id !== cur.id);
    const provs = (S.data.configured.smsProvs || []).map((p) => p.name).join(", ");
    return `<h2>Numéro et e-mail</h2><p class="lead">Un numéro ou une adresse e-mail quand tu veux : inscription, Instagram qui demande un numéro, vérification. Le code arrive ici tout seul. S'il y a un compte en cours dans « Créer un compte », il s'y ajoute tout seul.</p>
      <div class="grid2">
        <div><h3>Numéro${provs ? ` <small class="muted">(${esc(provs)})</small>` : ""}</h3>${hint("numero")}
          ${S.data.configured.sms ? `<div class="card">${cur ? smsCard(cur) : smsBuyBlock()}</div>${cur ? `<p class="muted">Quand le compte est créé dans « Créer un compte », ce numéro se ferme tout seul.</p>` : ""}` : '<div class="alert c-red">Site de numéros pas encore branché (Réglages, admin).</div>'}</div>
        <div><h3>E-mail</h3>${hint("email")}
          ${S.data.configured.smsHero ? `<div class="card">${ecur ? emailCard(ecur) : emailBuyBlock()}</div>` : '<div class="alert c-red">E-mails pas encore branchés : il faut la clé Hero SMS (Réglages, admin).</div>'}</div>
      </div>
      ${hist.length ? `<h3>Derniers numéros</h3><div class="card list">${hist.map((h) => `<div class="row" style="justify-content:space-between;padding:6px 0"><span><b>${esc(h.phone)}</b> <span class="muted">${esc(h.countryName)} · ${ago(h.createdAt)}${h.code ? " · code " + esc(h.code) : ""}</span></span><span class="pill ${(lab[h.status] || ["", ""])[0]}">${(lab[h.status] || ["", h.status])[1]}</span></div>`).join("")}</div>` : ""}
`;
  },
  create() {
    const w = S.wiz || (S.wiz = { step: 1, f: {} });
    const t = S.data.tasks;
    const replacing = t.toReplace.length ? acc(t.toReplace[0]) : null;
    const ip = freshIp();
    const ipUsed = ip && S.data.accounts.some((a) => a.ip === ip.ip);
    // l'IP doit etre dans le pays choisi (proxy UK => GB, proxy France => FR), sinon le numero et l'IP ne collent pas
    const wantCc = prof() === "uk" ? "GB" : "FR";
    const ipWrongCc = !!(ip && ip.country && ip.country !== wantCc);
    // IP de datacenter : Threads la repère, le serveur refuse le compte ; proxy/VPN : on prévient
    const ipDc = !!(ip && ip.q && ip.q.v === "grillee");
    const ipSus = !!(ip && ip.q && ip.q.v === "suspecte");
    const stk = S.data.stock || {};
    // comptes achetes en stock : « J'ai déjà un compte » par defaut
    if (!w.kind) w.kind = stk.dispo || stk.mine ? "have" : "new";
    const have = w.kind === "have";
    const N = have ? 4 : 5;
    const bar = `<div class="steps">${(have ? [1, 2, 3, 4] : [1, 2, 3, 4, 5]).map((i) => `<span class="${i <= w.step ? "on" : ""}"></span>`).join("")}</div>`;
    const kindPick = w.step === 1 ? `<div class="row" style="margin:4px 0 12px">${[["new", "Créer un nouveau compte"], ["have", "J'ai déjà un compte"]].map(([k, l]) => `<button class="btn ${(w.kind || "new") === k ? "" : "light"}" data-act="wizKind" data-v="${k}">${(w.kind || "new") === k ? "✓ " : ""}${l}</button>`).join("")}</div>${have ? `<p class="muted">Compte acheté : même proxy, ${isAds() ? "un profil AdsPower neuf" : "un GeeLark neuf"}, puis tu te connectes avec l'identifiant, le mot de passe et le code 2FA du CRM.</p>` : ""}` : "";
    const head = `<h2>${have ? "Connecter un compte existant" : "Créer un compte"}</h2>${kindPick}${replacing ? `<div class="alert c-red">Ce compte remplace <b>@${esc(replacing.pseudo)}</b> (groupe ${esc(group(replacing.group).name)}). Va jusqu'à Metricool sans pause : les posts repartent dès que Threads est connecté.</div>${w.step === 1 ? hint("remplacement") : ""}` : ""}${bar}`;
    const nav = (canNext, label = "Étape suivante") =>
      `<div class="row" style="margin-top:16px">${w.step > 1 ? '<button class="btn ghost" data-act="wizBack">Retour</button>' : ""}<div class="spacer"></div><button class="btn" data-act="wizNext" ${canNext ? "" : "disabled"}>${label}</button></div>`;
    const proxy = parseProxy(S.data.settings.proxy);
    if (w.step === 1)
      return `${head}<div class="card"><div class="stepnum">Étape 1 sur ${N}</div><h3>${ukReady() ? "Choisis le pays, puis change l'IP" : "Change l'IP"}</h3>${hint("rotation")}
        ${ukReady() ? `<div class="row" style="margin:6px 0 4px">${[["fr", "France"], ["uk", "Royaume-Uni"]].map(([k, l]) => `<button class="btn ${prof() === k ? "" : "light"}" data-act="pickProfile" data-v="${k}" data-wait="...">${prof() === k ? "✓ " : ""}${l}</button>`).join("")}</div>
        <p class="muted">${prof() === "uk" ? "Proxy UK + numéro UK. L'IP UK ne peut changer que toutes les 5 min." : "Proxy France + numéro français."} Le numéro suit tout seul le pays choisi.</p>` : ""}
        <p>Clique sur le bouton, puis attends que la nouvelle IP s'affiche.</p>
        <button class="btn big rot" data-act="rotate" data-wait="Changement de l'IP...">Changer l'IP</button>
        ${ip ? `<div class="alert ${ipUsed || ipWrongCc || ipDc ? "c-red" : ipSus ? "c-yellow" : "c-green"}">${ipUsed ? "Cette IP a déjà servi. Rechange-la." : ipWrongCc ? `Cette IP est en ${esc(ip.country)}, pas en ${wantCc === "GB" ? "Royaume-Uni" : "France"}. Rechange-la (ou préviens Awen si ça recommence).` : ipDc ? "IP de datacenter : Threads la repère. Rechange-la." : `Nouvelle IP : <b>${esc(ip.ip)}</b> ${esc(ip.country)} (${ago(ip.at)})${ip.q ? ` · ${esc(ip.q.why.toLowerCase())}${ip.q.isp ? ", " + esc(ip.q.isp) : ""}` : ""}${ipSus ? "<br>Marquée proxy / VPN : ça peut passer, mais rechange-la si tu peux." : ""}`}</div>` : '<div class="alert c-yellow">Pas encore d\'IP fraîche.</div>'}
        ${nav(ip && !ipUsed && !ipWrongCc && !ipDc)}</div>${sopBlock("rotation")}`;
    if (w.step === 2 && isAds()) {
      const pport = proxy ? proxy.port : "";
      return `${head}<div class="card"><div class="stepnum">Étape 2 sur ${N}</div><h3>Nouveau profil AdsPower</h3>${hint("geelark")}
        <ol><li>Ferme les autres fenêtres AdsPower.</li><li>AdsPower : bouton bleu <b>Nouveau profil</b> (jamais un ancien : 1 profil = 1 compte).</li><li><b>Nom</b> : le même nom que dans la case en bas.</li><li><b>Groupe</b> : Chloé.</li><li>Procuration : onglet <b>Proxys enregistrés</b>, puis <b>Sélectionner mandataire</b> : celui qui finit par <b class="mono">:${esc(pport)}</b>.</li><li>Ne touche pas au reste. <b>D'ACCORD</b>.</li><li>Sur la ligne du profil : <b>Ouvrir</b>. Une fenêtre de navigateur s'ouvre : c'est le téléphone du compte.</li></ol>
        ${proxy ? `<details style="margin:8px 0"><summary class="muted">Le proxy n'est pas dans la liste ?</summary><p class="muted">Onglet « Coutume », type HTTP, puis colle :</p>${copyLine("Hôte", proxy.host) + copyLine("Port", proxy.port) + copyLine("Utilisateur", proxy.user) + copyLine("Mot de passe", proxy.pass)}</details>` : '<div class="alert c-red">Proxy pas encore réglé (demande à Awen).</div>'}
        <label class="f">Nom du NOUVEAU profil AdsPower <small>(obligatoire : 1 profil neuf par essai)</small></label><input data-f="geelarkProfile" value="${esc(w.f.geelarkProfile || "")}" placeholder="ex : chloe 23" />
        ${nav(true)}</div>`;
    }
    if (w.step === 2)
      return `${head}<div class="card"><div class="stepnum">Étape 2 sur ${N}</div><h3>Nouveau profil GeeLark</h3>${hint("geelark")}
        <ol><li>Ouvre GeeLark.</li><li>Crée un <b>nouveau profil</b> (1 profil = 1 compte).</li><li>Mets le proxy avec les infos ci-dessous : type <b>${S.data.settings.socksPort ? "Socks5" : "HTTP"}</b>, puis « Check proxy ».</li><li>Advanced settings : <b>Location</b> et <b>Cloud phone language</b> sur <b>Based on IP</b>.</li><li>Create, puis Start pour allumer le téléphone.</li></ol>
        <a class="btn light" href="${esc(S.data.settings.geelarkUrl)}" target="_blank" rel="noopener">Ouvrir GeeLark</a>
        ${proxy ? copyLine("Hôte", proxy.host) + copyLine("Port", S.data.settings.socksPort || proxy.port) + copyLine("Utilisateur", proxy.user) + copyLine("Mot de passe", proxy.pass) : '<div class="alert c-red">Proxy pas encore réglé (demande à Awen).</div>'}
        <label class="f">Nom du NOUVEAU téléphone GeeLark <small>(obligatoire : 1 téléphone neuf par essai)</small></label><input data-f="geelarkProfile" value="${esc(w.f.geelarkProfile || "")}" placeholder="ex : chloe 23" />
        ${nav(true)}</div>`;
    if (have && w.step === 3 && !w.f.stockId && stk.mine) Object.assign(w.f, stockFill(stk.mine));
    const stockBox = !have ? "" : w.f.stockId
      ? `<div class="alert c-green">Compte acheté pris dans le stock${w.f.stockOrder ? ` (commande ${esc(w.f.stockOrder)})` : ""} : identifiant, mot de passe et 2FA déjà remplis. <button class="btn sm ghost" data-act="stockRelease" data-wait="...">Rendre au stock</button></div>
        <div class="card" style="margin:10px 0"><b>Ce compte ne marche pas ?</b> <span class="muted">(banni, mot de passe faux, 2FA refusée, autre souci)</span><div class="row" style="margin-top:8px"><button class="btn bad" data-act="boughtFail">Passer au compte suivant</button></div></div>`
      : stk.dispo ? `<button class="btn big" data-act="stockTake" data-wait="...">Prendre un compte acheté (${stk.dispo} en stock)</button><p class="muted">Tout se remplit tout seul (identifiant, mot de passe, 2FA).</p>`
      : `<div class="alert c-yellow">Plus de compte acheté en stock : colle les infos du compte à la main, ou préviens Awen.</div>`;
    if (have && w.step === 3)
      return `${head}<div class="card"><div class="stepnum">Étape 3 sur 4</div><h3>Connecte-toi au compte</h3>${hint("connexion")}${stockBox}
        <ol>${isAds() ? "<li>Dans la fenêtre AdsPower du compte, va sur <b>instagram.com</b>.</li>" : "<li>Dans le téléphone GeeLark, ouvre l'appli <b>Instagram</b>.</li>"}<li>« Se connecter » : colle l'identifiant, puis le mot de passe.</li><li>Instagram demande un code (« authentification », « code à 6 chiffres ») : copie le <b>Code 2FA</b> ci-dessous et colle-le tout de suite.</li>${isAds() ? "<li>Va sur <b>threads.com</b> : « Continuer avec Instagram », puis crée le profil Threads jusqu'au bout s'il le demande.</li>" : "<li>Ouvre l'appli <b>Threads</b> : « Se connecter avec Instagram », puis crée le profil Threads jusqu'au bout (« Rejoindre Threads »).</li>"}<li>Tu dois voir le fil Threads. « Nous avons suspendu votre compte » : bouton « Ce compte ne marche pas », puis « Compte suspendu / banni ».</li></ol>
        <label class="f">Identifiant (pseudo) <button class="btn sm light" data-act="copyField" data-v="pseudo">Copier</button></label><input data-f="pseudo" value="${esc(w.f.pseudo || "")}" placeholder="pseudo sans @" autocapitalize="off" />
        <label class="f">Mot de passe <button class="btn sm light" data-act="copyField" data-v="password">Copier</button></label><input data-f="password" value="${esc(w.f.password || "")}" autocapitalize="off" />
        <label class="f">Clé 2FA <small>(donnée avec le compte : lettres et chiffres, ou lien otpauth://)</small></label><input data-f="totp" value="${esc(w.f.totp || "")}" placeholder="ex : JBSW Y3DP EHPK 3PXP" autocapitalize="off" autocomplete="off" />
        <div class="copyline"><span class="k">Code 2FA</span><span class="v"><b data-totp="__wiz" style="letter-spacing:2px;font-size:16px">······</b> <small class="muted" data-totpleft></small></span><button class="btn sm light" data-act="copyTotp" data-id="__wiz">Copier</button></div>
        <p class="muted">Le code change toutes les 30 s. S'il reste moins de 5 s, attends le suivant.</p>
        <details style="margin-top:10px"><summary class="muted">E-mail du compte (facultatif)</summary><label class="f">E-mail</label><input data-f="email" value="${esc(w.f.email || "")}" autocapitalize="off" /><label class="f">Mot de passe e-mail</label><input data-f="emailPassword" value="${esc(w.f.emailPassword || "")}" autocapitalize="off" /></details>
        <label class="f">Lien du compte <small>(créé tout seul avec le pseudo)</small></label>
        <div class="chips"><button class="chip ${(w.f.linkDomain || "brand") === "brand" ? "on" : ""}" data-act="wizDomain" data-v="brand">${esc(S.data.settings.tinyDomain || "domaine perso")}/${esc(aliasOf(w.f.pseudo))}</button><button class="chip ${w.f.linkDomain === "tinyurl" ? "on" : ""}" data-act="wizDomain" data-v="tinyurl">tinyurl.com/${esc(aliasOf(w.f.pseudo))}</button></div>
        ${w.f.pseudo ? `<div class="row" style="margin-top:14px"><button class="btn bad wrap" data-act="boughtFail">Ce compte ne marche pas (banni, mot de passe, 2FA)</button></div>` : ""}
        ${nav(true)}</div>`;
    if (have && w.step === 4)
      return `${head}<div class="card"><div class="stepnum">Étape 4 sur 4</div><h3>Tu es connectée ?</h3>${hint("marche")}
        <p>${isAds() ? "Sur <b>threads.com</b>" : "Dans l'appli <b>Threads</b>"} (pas seulement Instagram), tu vois le fil, et ton profil Threads s'ouvre, sans blocage ni demande de vérif ? Alors c'est bon.</p>
        ${copyLine("Identifiant", w.f.pseudo)}${copyLine("Mot de passe", w.f.password)}
        ${w.f.totp ? `<div class="copyline"><span class="k">Code 2FA</span><span class="v"><b data-totp="__wiz" style="letter-spacing:2px;font-size:16px">······</b> <small class="muted" data-totpleft></small></span><button class="btn sm light" data-act="copyTotp" data-id="__wiz">Copier</button></div><input type="hidden" data-f="totp" value="${esc(w.f.totp)}" />` : ""}
        <div class="row" style="margin-top:14px"><button class="btn big ok" data-act="wizCreate" data-wait="Enregistrement...">Oui, je suis connectée</button></div>
        <div class="row" style="margin-top:10px"><button class="btn big bad" data-act="wizFail">Non, ça n'a pas marché</button></div>
        <div class="row" style="margin-top:10px"><button class="btn ghost" data-act="wizBack">Retour</button></div></div>`;
    if (w.step === 3) {
      if (!S.data.configured.sms)
        return `${head}<div class="card"><div class="stepnum">Étape 3 sur 5</div><h3>Prends un numéro</h3>${hint("numero")}
          ${S.data.settings.smsSiteUrl ? `<a class="btn light" href="${esc(S.data.settings.smsSiteUrl)}" target="_blank" rel="noopener">Ouvrir le site SMS</a>` : '<div class="alert c-yellow">Hero SMS pas encore branché (Réglages, admin).</div>'}
          <label class="f">Numéro utilisé</label><input data-f="phone" inputmode="tel" value="${esc(w.f.phone || "")}" placeholder="+33 ..." />
          ${nav(true)}</div>`;
      const cur = S.data.sms && S.data.sms.status === "attente" ? S.data.sms : null;
      if (cur) {
        w.f.phone = cur.phone;
        w.f.smsId = cur.id;
      }
      const ecur = S.data.emailAct && S.data.emailAct.status === "attente" ? S.data.emailAct : null;
      if (ecur) {
        w.f.email = ecur.email;
        w.f.emailId = ecur.id;
      }
      // e-mail par defaut : les numeros virtuels recoivent rarement le code (1 sur 13 en France le 30 oct.)
      const mode = cur ? "phone" : ecur ? "email" : w.mode || "email";
      const tabs = `<div class="row" style="margin:6px 0 10px">${[["email", "Avec un e-mail (conseillé)"], ["phone", "Avec un numéro"]].map(([k, l]) => `<button class="btn ${mode === k ? "" : "light"}" data-act="wizMode" data-v="${k}" ${(cur && k === "email") || (ecur && k === "phone") ? "disabled" : ""}>${mode === k ? "✓ " : ""}${l}</button>`).join("")}</div>`;
      const body = mode === "email"
        ? (ecur ? emailCard(ecur) : emailBuyBlock()) + `<details style="margin-top:10px"><summary class="muted">J'ai déjà un e-mail (à la main)</summary><label class="f">E-mail utilisé</label><input data-f="email" value="${esc(w.f.email || "")}" placeholder="ex : prenom@gmail.com" autocapitalize="off" /></details>`
        : cur ? smsCard(cur) : smsBuyBlock() + `<details style="margin-top:10px"><summary class="muted">J'ai déjà un numéro (à la main)</summary><label class="f">Numéro utilisé</label><input data-f="phone" inputmode="tel" value="${esc(w.f.phone || "")}" placeholder="+33 ..." /></details>`;
      return `${head}<div class="card"><div class="stepnum">Étape 3 sur 5</div><h3>${mode === "email" ? "Prends un e-mail" : "Prends un numéro"}</h3>${hint(mode === "email" ? "email" : "numero")}
        ${tabs}${body}
        ${nav(!!(w.f.phone || w.f.email))}</div>`;
    }
    if (w.step === 4 && S.data.sms && S.data.sms.status === "attente" && w.f.smsId !== S.data.sms.id) {
      w.f.smsId = S.data.sms.id;
      w.f.phone = S.data.sms.phone;
    }
    if (w.step === 4 && !w.f.password) w.f.password = genPass();
    if (w.step === 4)
      return `${head}${S.data.sms && S.data.sms.status === "attente" ? `<div class="card">${smsCard(S.data.sms)}</div>` : ""}${S.data.emailAct && S.data.emailAct.status === "attente" && S.data.emailAct.id === w.f.emailId ? `<div class="card">${emailCard(S.data.emailAct)}</div>` : ""}${w.f.email && S.data.configured.sms && !(S.data.sms && S.data.sms.status === "attente") ? `<details class="card" ${w.needPhone ? "open" : ""}><summary><b>📱 Instagram demande aussi un numéro ?</b> <span class="muted">Prends-en un ici, le code arrive ici aussi.</span></summary><div style="margin-top:10px">${smsBuyBlock()}</div></details>` : ""}<div class="card"><div class="stepnum">Étape 4 sur 5</div><h3>Crée le compte (Instagram d'abord, puis Threads)</h3>${hint("compte")}
        <label class="f">Pseudo <button class="btn sm light" data-act="copyField" data-v="pseudo">Copier</button></label>${pseudoSuggest(w)}<input data-f="pseudo" value="${esc(w.f.pseudo || "")}" placeholder="pseudo sans @" autocapitalize="off" />
        <label class="f">Lien du compte <small>(créé tout seul avec le pseudo)</small></label>
        <div class="chips"><button class="chip ${(w.f.linkDomain || "brand") === "brand" ? "on" : ""}" data-act="wizDomain" data-v="brand">${esc(S.data.settings.tinyDomain || "domaine perso")}/${esc(aliasOf(w.f.pseudo))}</button><button class="chip ${w.f.linkDomain === "tinyurl" ? "on" : ""}" data-act="wizDomain" data-v="tinyurl">tinyurl.com/${esc(aliasOf(w.f.pseudo))}</button></div>
        <label class="f">Mot de passe <button class="btn sm light" data-act="copyField" data-v="password">Copier</button> <button class="btn sm ghost" data-act="genPass">Un autre</button></label><input data-f="password" value="${esc(w.f.password || "")}" autocapitalize="off" />
        <div class="alert c-yellow" style="margin-top:6px">Dans Instagram, colle CE mot de passe (bouton Copier). Le navigateur propose un « mot de passe suggéré » : ne le prends jamais, sinon le compte est perdu.</div>
        <label class="f">Email <small>(facultatif)</small></label><input data-f="email" value="${esc(w.f.email || "")}" autocapitalize="off" />
        <label class="f">Mot de passe email <small>(facultatif)</small></label><input data-f="emailPassword" value="${esc(w.f.emailPassword || "")}" autocapitalize="off" />
        ${nav(true)}</div>`;
    if (w.step === 5)
      return `${head}<div class="card"><div class="stepnum">Étape 5 sur 5</div><h3>Le compte marche ?</h3>${hint("marche")}
        <p>Tu arrives sur le fil Threads, sans blocage, sans demande de vérif ? Alors il marche.</p>
        ${copyLine("Pseudo", w.f.pseudo)}${copyLine("Mot de passe", w.f.password)}${w.f.phone ? copyLine("Numéro", w.f.phone) : ""}${w.f.email ? copyLine("E-mail", w.f.email) : ""}
        <div class="checklist" style="margin-top:10px"><label><input type="checkbox" data-passok /> Dans Instagram, j'ai collé exactement ce mot de passe (pas celui proposé par le navigateur)</label></div>
        <div class="row" style="margin-top:14px"><button class="btn big ok" data-act="wizCreate" data-wait="Enregistrement...">Oui, il marche</button></div>
        <div class="row" style="margin-top:10px"><button class="btn big bad" data-act="wizFail">Non, ça n'a pas marché</button></div>
        <div class="row" style="margin-top:10px"><button class="btn ghost" data-act="wizBack">Retour</button></div></div>`;
    if (w.step === 6) {
      const a = acc(w.createdId);
      return `<h2>Warm-up de @${esc(a?.pseudo || "")}</h2>${warmupCard(a, true)}`;
    }
    return "";
  },

  warmup() {
    const list = S.data.tasks.warmup.map(acc).filter(Boolean);
    return `<h2>Warm-up (10 min)</h2><p class="lead">Les comptes qui viennent d'être créés. 10 min de scroll, puis le setup direct.</p>
      ${list.length ? list.map((a) => warmupCard(a, false)).join("") : '<div class="card done-all"><b>Aucun warm-up en cours.</b></div>'}${sopBlock("warmup")}`;
  },

  setup() {
    const ready = S.data.tasks.setupReady.map(acc).filter(Boolean);
    if (S.setup && acc(S.setup.id)?.status === "attente_setup") return setupWizard(acc(S.setup.id));
    S.setup = null;
    return `<h2>Setup</h2><p class="lead">Juste après le warm-up : photo, bio, puis lien ou post épinglé selon la stratégie.</p>
      ${ready.length ? `<div class="grid">${ready.map((a) => `<div class="card acc"><div class="head"><span class="num">#${a.num}</span>${psTag(a)}</div><div class="row">${gpill(a.group)}${spill(a.strategy)}</div><button class="btn" data-act="startSetup" data-id="${a.id}">Faire le setup</button></div>`).join("")}</div>` : '<div class="card done-all"><b>Aucun setup à faire.</b></div>'}
      ${sopBlock("setup")}`;
  },

  metricool() {
    const toConnect = S.data.tasks.toConnect.map(acc).filter(Boolean);
    const active = S.data.accounts.filter((a) => ["actif", "shadowban", "restreint"].includes(a.status) && !a.offMc);
    const pl = S.data.tasks.mcPlaces || { used: 0, slots: 0 };
    const now = Date.now();
    const upcoming = (id) => S.data.posts.filter((p) => p.accountId === id && p.status === "programme" && new Date(p.at).getTime() > now);
    const brandOpts = (S.brands || []).filter((b) => !b.linkedTo);
    const broken = (S.data.tasks.toReconnect || []).map(acc).filter(Boolean);
    const why = (id) => (S.data.mcAlerts || []).find((x) => x.accountId === id)?.msg || "Threads déconnecté";
    return `<h2>Metricool</h2><p class="lead">Après le setup, le CRM crée la marque et te donne le lien. Tu connectes Threads, le CRM planifie tout seul.</p>
      ${broken.length ? `<h3>À reconnecter en urgence (${broken.length})</h3>${hint("reconnect")}<div class="grid">${broken.map((a) => a.mcLink ? mcConnectCard(a) : `<div class="card acc urgent"><div class="head"><span class="num">#${a.num}</span>${psTag(a)}</div><div class="alert c-red">${esc(why(a.id))}. Ses posts ne sortent plus.</div>
        <div class="row"><a class="btn light" href="${threadsUrl(a.pseudo)}" target="_blank" rel="noopener">Ouvrir le profil</a></div>
        <div class="row"><button class="btn big" data-act="mcConnect" data-id="${a.id}" data-wait="...">Reconnecter</button><button class="btn bad" data-act="dead" data-id="${a.id}">Il a sauté</button></div></div>`).join("")}</div>` : ""}
      ${hint("metricool")}
      ${!S.data.configured.metricool ? '<div class="alert c-red">Metricool pas encore branché (Réglages, admin).</div>' : ""}
      <div class="card"><b>Places Metricool : ${pl.used} / ${pl.slots}</b><span class="muted"> · ${(S.data.tasks.offMc || []).length} compte(s) hors Metricool en attente d'une place (onglet « À la main »).</span></div>
      <h3>À connecter (${toConnect.length})</h3>
      ${toConnect.length ? `<div class="grid">${toConnect.map((a) => mcConnectCard(a)).join("")}</div>
        ${isAdmin() ? `<details class="card" style="margin-top:12px"><summary class="muted">Relier à une marque Metricool existante (admin)</summary>
          <div class="row" style="margin-top:10px"><a class="btn light" href="${esc(S.data.settings.metricoolUrl)}" target="_blank" rel="noopener">Ouvrir Metricool</a><button class="btn" data-act="loadBrands" data-wait="Chargement...">Charger mes marques</button></div>
          ${S.brands ? toConnect.map((a) => `<div class="row" style="margin-top:8px"><b>@${esc(a.pseudo)}</b><select data-brand="${a.id}"><option value="">Choisis la marque...</option>${brandOpts.map((b) => `<option value="${esc(b.blogId)}">${esc(b.label || "sans nom")} ${b.threads ? "(Threads : " + esc(b.threads) + ")" : "(Threads non connecté)"}</option>`).join("")}</select><button class="btn sm" data-act="link" data-id="${a.id}" data-wait="Liaison...">Relier</button></div>`).join("") : ""}</details>` : ""}` : '<div class="card muted">Rien à connecter.</div>'}
      <h3>Comptes actifs (${active.length})</h3>
      ${active.length ? `<div class="card"><button class="btn big ok" data-act="planAll" data-wait="Planification de tous les comptes...">Planifier TOUS les comptes (3 jours)</button></div>` : ""}
      <div class="grid">${active.map((a) => {
        const up = upcoming(a.id);
        return `<div class="card acc"><div class="head"><span class="num">#${a.num}</span>${psTag(a)}</div><div class="row">${gpill(a.group)}${apill(a)}</div>
          <span class="muted">${up.length} post(s) programmé(s)${a.plannedUntil ? ` · jusqu'au ${esc(a.plannedUntil)}` : ""}</span>
          ${up.slice(0, 3).map((p) => `<span class="muted">${esc(p.local.replace("T", " ").slice(0, 16))}</span>`).join("")}
          <div class="row"><button class="btn sm" data-act="plan" data-id="${a.id}" data-days="3" data-mode="add" data-wait="...">+3 jours</button><button class="btn sm light" data-act="plan" data-id="${a.id}" data-days="7" data-mode="add" data-wait="...">+7 jours</button><button class="btn sm light" data-act="plan" data-id="${a.id}" data-days="14" data-wait="...">14 jours</button><button class="btn sm ghost" data-act="manual" data-id="${a.id}">Post à la main</button></div></div>`;
      }).join("")}</div>${sopBlock("metricool")}`;
  },

  manuel() {
    const t = S.data.tasks;
    const all = (t.offMc || []).map(acc).filter(Boolean);
    const todo = new Set(t.toManual || []);
    const pl = t.mcPlaces || { used: 0, slots: 0 };
    const posts = S.data.posts.filter((p) => p.status !== "annule");
    const textFor = (a) => {
      const pool = S.data.texts.filter((x) => x.group === a.group && !x.off && !posts.some((p) => p.accountId === a.id && p.textId === x.id));
      if (!pool.length) return null;
      let h = 0;
      for (const ch of a.id + S.data.today) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      return pool[h % pool.length];
    };
    const weekOld = (a) => Date.now() - new Date(a.offMc).getTime() >= 7 * 864e5;
    const photoFor = (a) => {
      if (!group(a.group).withPhoto || !weekOld(a)) return null;
      const ph = S.data.media.filter((m) => m.group === a.group && m.kind !== "pfp" && usable(m));
      return ph.length ? ph[(a.num || 0) % ph.length] : null;
    };
    const card = (a) => {
      const done = !todo.has(a.id);
      const tx = done ? null : textFor(a);
      const ph = done ? null : photoFor(a);
      return `<div class="card acc ${done ? "" : "urgent"}"><div class="head"><span class="num">#${a.num}</span>${psTag(a)}<div class="spacer"></div>${apill(a)}</div>
        ${done ? '<div class="alert c-green">Fait aujourd\'hui.</div>' : `<ol>
          <li>Ouvre le ${devW(a)} du compte${a.geelarkProfile ? ` (« ${esc(a.geelarkProfile)} »)` : ""}.</li>
          <li>Scrolle environ 5 minutes.</li>
          <li>Like quelques posts de la niche chinoise.</li>
          <li>Écris 2 à 3 commentaires en chinois.</li>
          <li>Poste ce texte${ph ? " avec cette photo" : ""} (bouton +) :</li>
        </ol>
        ${tx ? `<div class="copyline"><span class="v" style="white-space:pre-wrap">${esc(tx.text)}</span><button class="btn sm light" data-act="copy" data-v="${esc(tx.text)}">Copier</button></div>${frSlot(tx.text)}` : '<div class="alert c-red">Plus de texte libre pour ce compte. Préviens Awen.</div>'}
        ${ph ? `<div class="thumbs" style="max-width:160px"><figure><img src="/api/media/${ph.id}" /></figure></div><a class="btn sm light" href="/api/media/${ph.id}" download>Télécharger la photo</a>` : ""}
        <div class="row"><button class="btn ok" data-act="manualDone" data-id="${a.id}" data-text="${tx ? tx.id : ""}" data-media="${ph ? ph.id : ""}" data-wait="...">Fait aujourd'hui</button><a class="btn light" href="${threadsUrl(a.pseudo)}" target="_blank" rel="noopener">Profil</a><button class="btn bad" data-act="dead" data-id="${a.id}">Il a sauté</button></div>`}
        <div class="row">${a.totp ? `<button class="btn sm light" data-act="copyTotp" data-id="${a.id}">Code 2FA</button>` : ""}<button class="btn sm light" data-act="copy" data-v="${esc(a.password)}">Mot de passe</button>${a.email ? `<button class="btn sm light" data-act="copy" data-v="${esc(a.email)}">E-mail</button>` : ""}${a.phone ? `<button class="btn sm light" data-act="copy" data-v="${esc(a.phone)}">Numéro</button>` : ""}</div></div>`;
    };
    return `<h2>À la main</h2><p class="lead">Metricool est plein (${pl.used} / ${pl.slots} places). Ces comptes ne postent pas tout seuls : chaque jour, warm-up + 1 post, à la main. Quand un compte Metricool saute, le plus ancien d'ici passe sur Metricool (il apparaît dans « 3. Metricool »).</p>
      ${all.length ? `<div class="grid">${[...all.filter((a) => todo.has(a.id)), ...all.filter((a) => !todo.has(a.id))].map(card).join("")}</div>` : '<div class="card done-all"><b>Aucun compte hors Metricool.</b><span>Tous les comptes finis sont sur Metricool.</span></div>'}`;
  },

  check() {
    const list = S.data.tasks.toCheck.map(acc).filter(Boolean);
    return `<h2>Check du matin</h2><p class="lead">Ouvre chaque profil. Choisis le bon bouton.</p>${hint("check")}
      ${list.length ? list.map((a) => `<div class="card acc"><div class="head"><span class="num">#${a.num}</span>${psTag(a)}<div class="spacer"></div>${apill(a)}</div>
        <div class="row"><a class="btn light" href="${threadsUrl(a.pseudo)}" target="_blank" rel="noopener">Ouvrir le profil</a><input type="number" min="0" placeholder="Followers (facultatif)" data-followers="${a.id}" style="max-width:220px" /></div>
        <div class="row"><button class="btn ok" data-act="check" data-st="actif" data-id="${a.id}">OK</button><button class="btn warn" data-act="check" data-st="shadowban" data-id="${a.id}">Shadowban</button><button class="btn warn" data-act="check" data-st="restreint" data-id="${a.id}">Restreint</button><button class="btn bad" data-act="dead" data-id="${a.id}">Sauté</button></div></div>`).join("") : '<div class="card done-all"><b>Check du jour terminé. Bravo.</b></div>'}
      ${sopBlock("check")}${sopBlock("remplacement")}`;
  },

  accounts() {
    const f = S.filter;
    const q = S.search.toLowerCase();
    let list = S.data.accounts;
    if (f === "vivants") list = list.filter((a) => a.status !== "saute");
    else if (f !== "tous") list = list.filter((a) => a.status === f);
    if (q) list = list.filter((a) => [a.pseudo, a.displayName, a.geelarkProfile, a.phone, a.email, a.ip, String(a.num)].some((x) => String(x || "").toLowerCase().includes(q)));
    const chips = [["vivants", "Vivants"], ["tous", "Tous"], ...Object.entries(S.data.statusLabels)];
    const warmN = S.data.accounts.filter((a) => a.engage && a.status !== "saute").length;
    return `<h2>Comptes</h2>${isAdmin() ? `<div class="row" style="margin-bottom:12px"><span class="muted">Pseudos violets (warm-up tous les jours) : ${warmN}/5</span>${warmN < 5 ? `<button class="btn sm" data-act="engagePick" data-wait="Tirage...">Mettre ${5 - warmN} compte(s) en violet au hasard</button>` : ""}</div>` : ""}
      <div class="chips">${chips.map(([k, l]) => `<button class="chip ${f === k ? "on" : ""}" data-filter="${k}">${esc(l)} <b>${k === "vivants" ? S.data.accounts.filter((a) => a.status !== "saute").length : k === "tous" ? S.data.accounts.length : S.data.accounts.filter((a) => a.status === k).length}</b></button>`).join("")}</div>
      <input placeholder="Chercher (nom, pseudo, numéro, IP...)" data-search value="${esc(S.search)}" style="margin-bottom:14px" />
      <div class="grid">${list.map((a) => `<div class="card acc"><div class="head"><span class="num">#${a.num}</span>${psTag(a)}</div>
        <div class="row">${apill(a)}${gpill(a.group)}${spill(a.strategy)}${a.engage && a.status !== "saute" ? '<span class="pill warmpill">Warm-up tous les jours</span>' : ""}</div>
        <span class="muted">Créé ${ago(a.createdAt)} par ${esc(a.createdBy)} · IP ${esc(a.ip || "?")}</span>
        <div class="muted" style="font-size:12px">${isAds(a) ? "AdsPower" : "GeeLark"}${a.geelarkProfile ? ` : ${esc(a.geelarkProfile)}` : ""}</div>
        ${a.notes ? `<div class="accnote">${esc(a.notes)}</div>` : ""}
        ${a.replaces ? `<span class="muted">Remplace @${esc(acc(a.replaces)?.pseudo || "?")}</span>` : ""}${a.replacedBy ? `<span class="muted">Remplacé par @${esc(acc(a.replacedBy)?.pseudo || "?")}</span>` : ""}
        <div class="row"><button class="btn sm light" data-act="copy" data-v="${esc(a.pseudo)}">Pseudo</button><button class="btn sm light" data-act="copy" data-v="${esc(a.password)}">Mot de passe</button>${a.totp ? `<button class="btn sm light" data-act="copyTotp" data-id="${a.id}">Code 2FA</button>` : ""}${a.phone ? `<button class="btn sm light" data-act="copy" data-v="${esc(a.phone)}">Numéro</button>` : ""}${a.email ? `<button class="btn sm light" data-act="copy" data-v="${esc(a.email)}">E-mail</button>` : ""}<a class="btn sm light" href="${threadsUrl(a.pseudo)}" target="_blank" rel="noopener">Profil</a></div><div class="row foot"><button class="btn sm ghost" data-act="edit" data-id="${a.id}">Modifier / notes</button>${a.status !== "saute" ? `<button class="btn sm ghost" data-act="dead" data-id="${a.id}">Sauter</button>` : ""}${isAdmin() && a.status !== "saute" && a.blogId && !a.offMc ? `<button class="btn sm ghost" data-act="offMc" data-id="${a.id}" data-wait="...">Sortir de Metricool</button>` : ""}${isAdmin() && a.status !== "saute" ? `<button class="btn sm ghost" data-act="engageToggle" data-id="${a.id}" data-v="${a.engage ? "0" : "1"}" data-wait="...">${a.engage ? "Enlever le violet" : "Mettre en violet"}</button>` : ""}</div></div>`).join("") || '<div class="card muted">Aucun compte ici.</div>'}</div>`;
  },

  planning() {
    const st = S.data.settings;
    const today = S.data.today;
    const days = Array.from({ length: 16 }, (_, i) => addDaysLocal(today, i - 2));
    const live = S.data.accounts.filter((a) => a.blogId && ["actif", "shadowban", "restreint", "setup_ok"].includes(a.status));
    const now = Date.now();
    const state = (p) => (p.status === "programme" && new Date(p.at).getTime() < now - 2 * 3600e3 ? "retard" : p.status);
    const posts = S.data.posts.filter((p) => p.status !== "annule");
    const last24 = posts.filter((p) => new Date(p.at).getTime() <= now && new Date(p.at).getTime() > now - 864e5);
    const pub24 = last24.filter((p) => p.status === "publie").length;
    const bad = posts.filter((p) => ["erreur", "retard"].includes(state(p)) && new Date(p.at).getTime() > now - 3 * 864e5).length;
    const full = live.filter((a) => a.plannedUntil && a.plannedUntil >= addDaysLocal(today, 13)).length;
    const perDay = Number(st.postsPerDay) || 3;
    const textDays = (a) => Math.floor(S.data.texts.filter((x) => x.group === a.group && !x.off && !posts.some((p) => p.accountId === a.id && p.textId === x.id)).length / perDay);
    const cell = (a, d) => {
      const ps = posts.filter((p) => p.accountId === a.id && p.day === d).sort((x, y) => (x.at < y.at ? -1 : 1));
      const future = d >= today;
      if (!ps.length) return `<td class="pc ${future ? "hole" : ""}" title="${future ? "Rien de prévu" : ""}"></td>`;
      return `<td class="pc" data-act="dayPosts" data-id="${a.id}" data-v="${d}">${ps.map((p) => `<i class="pd s-${state(p)}"></i>`).join("")}</td>`;
    };
    const fmt = (d) => { const x = new Date(d + "T12:00:00Z"); return `<b>${["D", "L", "M", "M", "J", "V", "S"][x.getUTCDay()]}</b>${x.getUTCDate()}`; };
    return `<h2>Planning</h2><p class="lead">Chaque point = un post. Vert : publié. Bleu : prévu. Rouge : erreur. Orange : en retard. Case rose : rien de prévu.</p>${hint("planning")}
      <div class="stats">${stat("c-green", `${pub24}/${last24.length}`, "publiés (24 h)")}${stat("c-red", bad, "pas sortis (3 j)")}${stat("c-blue", `${full}/${live.length}`, "comptes prévus 14 j")}</div>
      <div class="row" style="margin-bottom:12px"><button class="btn" data-act="planAll" data-days="14" data-wait="Planification...">Remplir 14 jours pour tous</button><button class="btn light" data-act="postsSync" data-wait="Vérification...">Vérifier sur Metricool</button><span class="muted">${S.data.postsSyncAt ? "Vérifié " + ago(S.data.postsSyncAt) + " (tout seul toutes les 20 min)" : "Jamais vérifié"}</span></div>
      ${live.length ? `<div class="card" style="padding:0;overflow-x:auto"><table class="plan"><thead><tr><th class="pa">Compte</th>${days.map((d) => `<th class="${d === today ? "td" : d < today ? "past" : ""}">${fmt(d)}</th>`).join("")}<th>Textes</th></tr></thead>
        <tbody>${live.map((a) => { const td = textDays(a); return `<tr><td class="pa">${psTag(a, "b")}<span>${apill(a)}</span></td>${days.map((d) => cell(a, d)).join("")}<td class="tx ${td < 3 ? "low" : ""}">${td} j</td></tr>`; }).join("")}</tbody></table></div>
        <p class="muted">« Textes » : jours de posts encore possibles sans répéter un texte sur ce compte. Sous 3 jours, ajoute des textes (Contenu).</p>`
      : '<div class="card done-all"><b>Aucun compte branché à Metricool pour l\'instant.</b></div>'}`;
  },
  stats() {
    const ls = S.data.linkStats;
    const now = Date.now();
    const rows = S.data.accounts.filter((a) => a.status !== "saute").map((a) => {
      const l = ls?.links?.[a.link];
      const up = S.data.posts.filter((p) => p.accountId === a.id && p.status === "programme" && new Date(p.at).getTime() > now).length;
      const done = S.data.posts.filter((p) => p.accountId === a.id && p.status === "publie").length;
      return { a, l, up, done };
    });
    const sum = (k) => rows.reduce((n, r) => n + (r.l?.[k] || 0), 0);
    const totalFollowers = rows.reduce((n, r) => n + (Number(r.a.followers) || 0), 0);
    return `<h2>Stats</h2><p class="lead">Clics des liens, followers et posts, compte par compte.</p>
      <div class="row" style="margin-bottom:10px"><button class="btn" data-act="followersSync" data-wait="Lecture Metricool...">Mettre à jour les followers (Metricool)</button></div>
      ${!S.data.configured.tiny ? '<div class="alert c-yellow">TinyURL pas encore branché : les clics restent vides. Colle le token TinyURL dans Réglages, puis clique « Mettre à jour les clics ».</div>' : ""}
      <div class="stats">${stat("c-blue", sum("clicks7"), "clics (7 j)")}${stat("c-blue", sum("clicks30"), "clics (30 j)")}${stat("c-green", totalFollowers, "followers")}${stat("c-violet", rows.reduce((n, r) => n + r.up, 0), "posts à venir")}</div>
      <div class="row" style="margin-bottom:12px"><span class="muted">${ls ? "Clics relevés " + ago(ls.at) : "Clics jamais relevés"}</span><div class="spacer"></div>${isAdmin() ? '<button class="btn sm" data-act="linkStats" data-wait="Relevé...">Mettre à jour les clics</button>' : ""}</div>
      ${ls?.errors?.length ? `<div class="alert c-red">${esc(ls.errors[0])}${ls.errors.length > 1 ? ` (+${ls.errors.length - 1})` : ""}</div>` : ""}
      <div class="card" style="overflow:auto"><table class="tbl"><tr><th>Compte</th><th>Groupe</th><th>Stratégie</th><th>Statut</th><th>Lien</th><th>Clics 7 j</th><th>Clics 30 j</th><th>Followers</th><th>Posts publiés</th><th>À venir</th></tr>
      ${rows.map(({ a, l, up, done }) => `<tr><td>${psTag(a, "span")}</td><td>${gpill(a.group)}</td><td class="muted">${esc((S.data.strategyLabels || {})[a.strategy] || "")}</td><td>${apill(a)}</td><td class="muted">${esc(a.link || "")}</td><td>${l ? l.clicks7 : ""}</td><td>${l ? l.clicks30 : ""}</td><td>${a.followers ?? ""}</td><td>${done}</td><td>${up}</td></tr>`).join("") || '<tr><td colspan="10" class="muted">Aucun compte.</td></tr>'}</table></div>`;
  },

  sop() {
    return `<h2>SOP</h2><p class="lead">Tout ce qu'il faut savoir. Regarde la vidéo, suis les étapes.</p>${(toolNow() === "adspower" ? SOP_ORDER_ADS : Object.keys(SOP).filter((k) => k !== "numero")).map((k, i) => sopBlock(k, i === 0)).join("")}
      ${S.data.settings.sopExtra ? `<div class="card sop"><b>Règles en plus</b><div style="white-space:pre-wrap;margin-top:8px">${esc(S.data.settings.sopExtra)}</div></div>` : ""}`;
  },

  dash() {
    const A = S.data.accounts;
    const since = Date.now() - 7 * 864e5;
    const created7 = A.filter((a) => new Date(a.createdAt).getTime() > since).length;
    const dead7 = A.filter((a) => a.deadAt && new Date(a.deadAt).getTime() > since).length;
    const total = A.length;
    const dead = A.filter((a) => a.status === "saute").length;
    const survival = total ? Math.round(((total - dead) / total) * 100) : 0;
    const fails7 = (S.data.logs || []).filter((l) => l.action === "creation_ratee" && new Date(l.at).getTime() > since).length;
    const upcoming = S.data.posts.filter((p) => p.status === "programme" && new Date(p.at).getTime() > Date.now()).length;
    const logs = (S.data.logs || []).filter((l) => !S.logFilter || l.action === S.logFilter || l.who === S.logFilter);
    const actions = [...new Set((S.data.logs || []).map((l) => l.action))];
    const alerts = S.data.alerts || [];
    return `<h2>Dashboard</h2>
      <div class="stats">${stat("c-green", S.data.tasks.active, "actifs")}${stat("c-violet", S.data.tasks.reserve, "en réserve")}${stat("c-blue", created7, "créés (7j)")}${stat("c-red", dead7, "sautés (7j)")}${stat("c-yellow", survival + "%", "taux de survie")}${stat("c-pink", fails7, "créations ratées (7j)")}${stat("c-blue", upcoming, "posts programmés")}</div>
      <div class="card"><div class="row"><b>Santé Metricool</b><div class="spacer"></div><button class="btn sm" data-act="health" data-wait="Vérification...">Vérifier maintenant</button></div>
        ${alerts.length ? alerts.map((x) => `<div class="alert c-red">@${esc(x.pseudo)} : ${esc(x.msg)}</div>`).join("") : '<p class="muted">Aucune alerte.</p>'}</div>
      <div class="card"><div class="row"><b>Logs</b><div class="spacer"></div><select data-logfilter style="max-width:240px"><option value="">Tout</option>${actions.map((a) => `<option value="${esc(a)}" ${S.logFilter === a ? "selected" : ""}>${esc(LOGS[a] || a)}</option>`).join("")}</select></div>
        <div style="overflow:auto"><table class="tbl"><tr><th>Quand</th><th>Qui</th><th>Action</th><th>Détails</th></tr>${logs.slice(0, 200).map((l) => `<tr><td>${fmt(l.at)}</td><td>${esc(l.who)}</td><td>${esc(LOGS[l.action] || l.action)}</td><td class="muted">${esc(logDetails(l))}</td></tr>`).join("")}</table></div></div>`;
  },

  vault() {
    const V = S.data.vault || { entries: [] };
    const q = (S.vSearch || "").toLowerCase();
    const list = V.entries.filter((e) => !q || [e.title, e.login, e.url, e.cat].some((x) => String(x || "").toLowerCase().includes(q)));
    const f = S.vForm;
    const shown = S.vShown || {};
    const secretLine = (e, field, label) => {
      const k = e.id + ":" + field;
      const v = shown[k];
      return `<div class="vline"><span class="k">${label}</span><span class="v mono">${v != null ? esc(v) : "••••••••••"}</span><button class="btn sm ghost" data-act="vShow" data-id="${esc(e.id)}" data-f="${field}" data-wait="...">${v != null ? "Masquer" : "Afficher"}</button><button class="btn sm light" data-act="vCopy" data-id="${esc(e.id)}" data-f="${field}" data-wait="...">Copier</button></div>`;
    };
    const form = f ? `<div class="card"><div class="row"><b>${f.id ? "Modifier " + esc(f.title || "") : "Nouvelle entrée"}</b><div class="spacer"></div><button class="btn sm ghost" data-act="vCancel">Annuler</button></div>
        <div class="grid" style="margin-top:12px;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
          <label>Nom<input data-v="title" placeholder="ex : GeeLark" value="${esc(f.title || "")}" /></label>
          <label>Identifiant<input data-v="login" autocomplete="off" placeholder="e-mail ou pseudo" value="${esc(f.login || "")}" /></label>
          <label>Mot de passe<input data-v="password" type="password" autocomplete="new-password" placeholder="${f.id && f.hasPassword ? "vide = on garde l'actuel" : ""}" /></label>
          <label>Clé 2FA<input data-v="twofa" autocomplete="off" placeholder="${f.id && f.hasTwofa ? "vide = on garde l'actuelle" : "facultatif"}" /></label>
          <label>Lien<input data-v="url" placeholder="https://..." value="${esc(f.url || "")}" /></label>
          <label>Catégorie<input data-v="cat" placeholder="ex : outils, numéros, Chloé" value="${esc(f.cat || "")}" /></label>
          <label style="grid-column:1/-1">Note<textarea data-v="note" placeholder="${f.id && f.hasNote ? "vide = on garde l'actuelle" : "facultatif (codes de secours, question secrète...)"}"></textarea></label>
          <label class="row" style="gap:8px"><input type="checkbox" data-v="private" ${f.private ? "checked" : ""} style="width:auto" />Privé (visible par moi seul)</label>
        </div>
        <div class="row" style="margin-top:12px"><button class="btn accent" data-act="vSave" data-wait="Chiffrement...">Enregistrer</button></div></div>` : "";
    return `<h2>Coffre-fort</h2><p class="lead">Les accès d'Awen et Bilot, chiffrés. Un mot de passe ne s'affiche que quand tu cliques, et chaque affichage est noté au journal. La VA n'y a pas accès.</p>
      <div class="row" style="margin-bottom:14px"><input data-vsearch placeholder="Chercher" value="${esc(S.vSearch || "")}" style="max-width:320px" /><div class="spacer"></div>${f ? "" : '<button class="btn" data-act="vNew">Ajouter un accès</button>'}</div>
      ${form}
      <div class="grid">${list.map((e) => `<div class="card acc"><div class="head"><span class="ps">${esc(e.title)}</span><div class="spacer"></div>${e.private ? '<span class="pill">privé</span>' : ""}${e.cat ? `<span class="pill">${esc(e.cat)}</span>` : ""}</div>
        ${e.login ? `<div class="vline"><span class="k">Identifiant</span><span class="v mono">${esc(e.login)}</span><button class="btn sm light" data-act="copy" data-v="${esc(e.login)}">Copier</button></div>` : ""}
        ${e.hasPassword ? secretLine(e, "password", "Mot de passe") : ""}
        ${e.hasTwofa ? `<div class="vline"><span class="k">Code 2FA</span><span class="v mono">${shown[e.id + ":code"] ? esc(shown[e.id + ":code"]) : "······"}</span><button class="btn sm light" data-act="vCode" data-id="${esc(e.id)}" data-wait="...">Copier le code</button></div>` : ""}
        ${e.hasNote ? secretLine(e, "note", "Note") : ""}
        ${e.url ? `<div class="vline"><span class="k">Lien</span><span class="v"><a href="${esc(/^https?:\/\//.test(e.url) ? e.url : "https://" + e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.url.replace(/^https?:\/\//, "").slice(0, 40))}</a></span></div>` : ""}
        <div class="row foot nowrap"><span class="muted meta">${esc(e.updatedBy || e.by)}, ${e.updatedAt ? ago(e.updatedAt) : ""}</span><button class="btn sm ghost" data-act="vEdit" data-id="${esc(e.id)}">Modifier</button><button class="btn sm ghost" data-act="vDel" data-id="${esc(e.id)}">Supprimer</button></div></div>`).join("") || `<div class="card muted">${q ? "Rien trouvé." : "Le coffre est vide. Ajoute le premier accès."}</div>`}</div>`;
  },

  compta() {
    const C = S.data.compta || { entries: [], usdRate: 0.92, people: ["Awen", "Bilot"], cats: { depense: [], gain: [] } };
    const [P1, P2] = C.people;
    const eur = (e) => (e.currency === "USD" ? e.amountCents * C.usdRate : e.amountCents) / 100;
    const E = C.entries;
    const dep = E.filter((e) => e.kind === "depense");
    const gai = E.filter((e) => e.kind === "gain");
    const sum = (l) => l.reduce((t, e) => t + eur(e), 0);
    const totDep = sum(dep), totGain = sum(gai), net = totGain - totDep;
    // date de Paris/Bruxelles (navigateur), pas le fuseau de Taipei du planning
    const todayHere = new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
    const nowM = todayHere.slice(0, 7);
    const months = [];
    const firstM = E.length ? E.map((e) => e.date.slice(0, 7)).sort()[0] : nowM;
    for (let m = firstM; m <= nowM; ) {
      months.push(m);
      const [y, mo] = m.split("-").map(Number);
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
    }
    const nbM = Math.max(1, months.length);
    const vaAll = dep.filter((e) => e.cat === "Paie VA");
    const vaMonth = sum(vaAll.filter((e) => e.date.startsWith(nowM)));
    // charges fixes : la derniere valeur de chaque depense marquee « tous les mois »
    const fixed = new Map();
    for (const e of [...dep].reverse()) if (e.monthly) fixed.set(e.label.toLowerCase(), e);
    const fixedTot = sum([...fixed.values()]);
    const vaAvg = sum(vaAll) / nbM;
    const fixedNoVa = sum([...fixed.values()].filter((e) => e.cat !== "Paie VA"));
    const prevoir = fixedNoVa + (vaAll.some((e) => e.monthly) ? sum([...fixed.values()].filter((e) => e.cat === "Paie VA")) : vaAvg);
    // equilibre 50/50 : ce que chacun a avance moins sa part, moins les gains qu'il garde pour l'autre
    const part = (e, p) => (e.forWho === "50/50" ? eur(e) / 2 : e.forWho === p ? eur(e) : 0);
    const bal = (p) => {
      let b = 0;
      for (const e of dep) if (e.paidBy !== "Caisse") b += (e.paidBy === p ? eur(e) : 0) - part(e, p);
      for (const e of gai) if (e.paidBy !== "Caisse") b -= (e.paidBy === p ? eur(e) : 0) - eur(e) / 2;
      return b;
    };
    const b1 = bal(P1);
    const paidBy = (p) => sum(dep.filter((e) => e.paidBy === p));
    const recvBy = (p) => sum(gai.filter((e) => e.paidBy === p));
    const eu = (n) => (Math.round(n * 100) / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
    const roi = totDep ? Math.round((net / totDep) * 100) + " %" : "–";
    const byCat = new Map();
    for (const e of dep) byCat.set(e.cat, (byCat.get(e.cat) || 0) + eur(e));
    const cats = [...byCat].sort((a, b) => b[1] - a[1]);
    const maxCat = cats.length ? cats[0][1] : 1;
    let cumul = 0;
    const rows = months.map((m) => {
      const d = sum(dep.filter((e) => e.date.startsWith(m))), g = sum(gai.filter((e) => e.date.startsWith(m)));
      cumul += g - d;
      return { m, d, g, n: g - d, c: cumul };
    });
    const mLabel = (m) => new Date(m + "-01T12:00:00Z").toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
    const f = S.cForm || (S.cForm = { kind: "depense", date: todayHere, currency: "EUR", paidBy: S.data.me.name === P2 ? P2 : P1, forWho: "50/50" });
    const catsK = C.cats[f.kind] || [];
    const filt = S.cMonth || "";
    const list = E.filter((e) => !filt || e.date.startsWith(filt));
    const opt = (v, cur, l) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(l ?? v)}</option>`;
    const balTxt = Math.abs(b1) < 0.01 ? "Vous êtes à égalité." : b1 > 0 ? `${esc(P2)} doit ${eu(b1)} à ${esc(P1)}.` : `${esc(P1)} doit ${eu(-b1)} à ${esc(P2)}.`;
    return `<h2>Compta</h2><p class="lead">Dépenses et gains de ${esc(P1)} et ${esc(P2)}, partagés 50/50. Montants en euros (1 $ = ${String(C.usdRate).replace(".", ",")} €${C.rateAuto ? `, taux du jour${C.rateDate ? " du " + esc(C.rateDate.split("-").reverse().join("/")) : ""}` : C.rateDown ? ", taux par défaut : sources en panne" : ", fixé à la main"}).</p>
      <div class="stats">${stat("c-red", eu(totDep), "investi")}${stat("c-green", eu(totGain), "gagné")}${stat(net >= 0 ? "c-green" : "c-red", eu(net), "résultat")}${stat("c-blue", roi, "rentabilité")}</div>
      <div class="stats">${stat("c-yellow", eu(totDep / nbM), "coût moyen par mois")}${stat("c-violet", eu(prevoir), "à prévoir par mois")}${stat("c-pink", eu(vaMonth), "paies VA ce mois")}${stat("c-pink", eu(sum(vaAll)), "paies VA en tout")}</div>
      <div class="card"><b>Partage 50/50</b><p style="margin:8px 0 8px;font:600 20px/1.3 var(--font)">${balTxt}</p>
        <p class="muted" style="margin:0">${esc(P1)} a payé ${eu(paidBy(P1))} et reçu ${eu(recvBy(P1))}. ${esc(P2)} a payé ${eu(paidBy(P2))} et reçu ${eu(recvBy(P2))}. Caisse commune : ${eu(paidBy("Caisse"))} payés, ${eu(recvBy("Caisse"))} reçus.</p></div>
      <div class="card"><div class="row"><button class="btn sm ${f.kind === "depense" ? "" : "light"}" data-act="cKind" data-k="depense">Dépense</button><button class="btn sm ${f.kind === "gain" ? "" : "light"}" data-act="cKind" data-k="gain">Gain</button><div class="spacer"></div>${f.id ? '<span class="pill c-blue">Modification</span><button class="btn sm ghost" data-act="cCancel">Annuler</button>' : ""}</div>
        <div class="grid" style="margin-top:12px;grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
          <label>Date<input type="date" data-c="date" value="${esc(f.date)}" /></label>
          <label>Montant<input data-c="amount" inputmode="decimal" placeholder="0,00" value="${esc(f.amount || "")}" /></label>
          <label>Devise<select data-c="currency">${opt("EUR", f.currency, "Euro €")}${opt("USD", f.currency, "Dollar $")}</select></label>
          <label>Catégorie<select data-c="cat">${catsK.map((c) => opt(c, f.cat)).join("")}</select></label>
          <label style="grid-column:1/-1">Libellé<input data-c="label" placeholder="${f.kind === "gain" ? "ex : OnlyChat semaine 44" : "ex : paie Sandra semaine 44"}" value="${esc(f.label || "")}" /></label>
          <label>${f.kind === "gain" ? "Reçu par" : "Payé par"}<select data-c="paidBy">${opt(P1, f.paidBy)}${opt(P2, f.paidBy)}${opt("Caisse", f.paidBy, "Caisse commune")}</select></label>
          ${f.kind === "depense" ? `<label>À la charge de<select data-c="forWho">${opt("50/50", f.forWho, "50/50")}${opt(P1, f.forWho, P1 + " seul")}${opt(P2, f.forWho, P2 + " seul")}</select></label>
          <label class="row" style="gap:8px;align-self:end"><input type="checkbox" data-c="monthly" ${f.monthly ? "checked" : ""} style="width:auto" />Revient tous les mois</label>` : ""}
        </div>
        <div class="row" style="margin-top:12px"><button class="btn accent" data-act="cSave" data-wait="Enregistrement...">${f.id ? "Enregistrer" : f.kind === "gain" ? "Ajouter le gain" : "Ajouter la dépense"}</button></div></div>
      <div class="card"><b>Mois par mois</b><div style="overflow:auto"><table class="tbl"><tr><th>Mois</th><th>Dépenses</th><th>Gains</th><th>Résultat</th><th>Cumul</th></tr>${rows.slice().reverse().map((r) => `<tr><td>${esc(mLabel(r.m))}</td><td>${eu(r.d)}</td><td>${eu(r.g)}</td><td style="color:var(${r.n >= 0 ? "--green" : "--red"})">${eu(r.n)}</td><td style="color:var(${r.c >= 0 ? "--green" : "--red"})">${eu(r.c)}</td></tr>`).join("")}</table></div></div>
      <div class="card"><b>Où part l'argent</b>${cats.length ? cats.map(([c, v]) => `<div style="margin-top:10px"><div class="row"><span>${esc(c)}</span><div class="spacer"></div><b>${eu(v)}</b><span class="muted">${Math.round((v / (totDep || 1)) * 100)} %</span></div><div style="height:6px;background:var(--wash);border-radius:3px;margin-top:4px"><div style="height:6px;width:${Math.max(2, (v / maxCat) * 100)}%;background:var(--blue);border-radius:3px"></div></div></div>`).join("") : '<p class="muted">Aucune dépense pour l\'instant.</p>'}
        ${fixed.size ? `<p class="muted" style="margin-top:14px">Charges qui reviennent tous les mois : ${[...fixed.values()].map((e) => `${esc(e.label)} ${eu(eur(e))}`).join(", ")} (${eu(fixedTot)}).</p>` : ""}</div>
      <div class="card"><div class="row"><b>Toutes les lignes</b><div class="spacer"></div><select data-cmonth style="max-width:220px"><option value="">Tous les mois</option>${months.slice().reverse().map((m) => opt(m, filt, mLabel(m))).join("")}</select></div>
        <div style="overflow:auto"><table class="tbl"><tr><th>Date</th><th>Libellé</th><th>Catégorie</th><th>Montant</th><th>Qui</th><th></th></tr>${list.map((e) => `<tr><td>${esc(e.date.split("-").reverse().join("/"))}</td><td>${esc(e.label)}${e.monthly ? ' <span class="pill">mensuel</span>' : ""}</td><td class="muted">${esc(e.cat)}</td><td style="white-space:nowrap;color:var(${e.kind === "gain" ? "--green" : "--ink"})">${e.kind === "gain" ? "+" : "−"}${(e.amountCents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} ${e.currency === "USD" ? "$" : "€"}</td><td class="muted">${esc(e.paidBy === "Caisse" ? "Caisse" : e.paidBy)}${e.kind === "depense" && e.forWho !== "50/50" ? ` (pour ${esc(e.forWho)})` : ""}</td><td style="white-space:nowrap"><button class="btn sm ghost" data-act="cEdit" data-id="${esc(e.id)}">Modifier</button> <button class="btn sm ghost" data-act="cDel" data-id="${esc(e.id)}">Supprimer</button></td></tr>`).join("") || '<tr><td colspan="6" class="muted">Rien encore.</td></tr>'}</table></div></div>
      <div class="card"><div class="row"><span>1 $ =</span><input data-cusd style="max-width:100px" value="${esc(String(C.usdRate).replace(".", ","))}" /><span>€</span><button class="btn sm light" data-act="cRate" data-wait="...">Fixer à la main</button>${C.rateAuto ? `<span class="muted">Taux du jour, mis à jour tout seul${C.rateSrc ? " (" + esc(C.rateSrc) + ")" : ""}.</span>` : `<button class="btn sm ghost" data-act="cRateAuto" data-wait="...">Revenir au taux du jour</button>`}</div></div>`;
  },

  content() {
    const st = S.data.settings;
    const usedLinks = new Map(S.data.accounts.filter((a) => a.status !== "saute" && a.link).map((a) => [a.link, a.pseudo]));
    const pfps = S.data.media.filter((m) => m.kind === "pfp");
    const allMedia = S.data.media;
    const ns = { todo: allMedia.filter((m) => !m.nsfwV).length, bad: allMedia.filter((m) => m.nsfwV === "bloquee" && !m.nsfwOk).length, osee: allMedia.filter((m) => m.nsfwV === "osee").length };
    return `<h2>Contenu</h2><p class="lead">Textes, photos, bios, liens. Le CRM pioche dedans tout seul.</p>
      <div class="card nscard"><h3 style="margin-top:0">Scan anti-nudité</h3><p class="muted">Chaque photo est scannée à l'envoi. Nudité = bloquée : jamais postée, jamais donnée à la VA. Osée = postée, mais à surveiller.</p>
        <div class="row"><span><b>${allMedia.length - ns.todo}</b> scannée(s)</span><span class="dot c-red"></span><span><b>${ns.bad}</b> bloquée(s)</span><span class="dot c-yellow"></span><span><b>${ns.osee}</b> osée(s)</span>${ns.todo ? `<div class="spacer"></div><button class="btn sm" data-act="nsfwScanAll" data-wait="Scan...">Scanner ${ns.todo} photo(s)</button>` : ""}</div></div>
      <div class="card"><b>Les 42 textes de Bilot</b> <span class="muted">(déjà postés et validés)</span><div class="row" style="margin-top:10px"><select data-seedgroup style="max-width:220px">${st.groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select><button class="btn" data-act="seed" data-wait="Import...">Importer dans ce groupe</button></div></div>
      ${st.groups.map((g) => {
        const texts = S.data.texts.filter((t) => t.group === g.id);
        const photos = S.data.media.filter((m) => m.group === g.id && m.kind !== "pfp");
        return `<div class="card"><h3 style="margin-top:0"><span class="pill" style="background:${esc(g.color)}">${esc(g.name)}</span> ${texts.filter((t) => !t.off).length} textes${g.withPhoto ? ` · ${photos.length} photos` : ""}</h3>
          <details><summary>Ajouter des textes</summary><p class="muted">Un texte par ligne. Option : <code>texte || traduction</code></p><textarea data-bulk="${g.id}"></textarea><button class="btn" data-act="bulk" data-g="${g.id}">Ajouter</button></details>
          ${g.withPhoto ? `<details><summary>Photos (${photos.length})</summary><input type="file" accept="image/*" multiple data-upload="${g.id}" /><div class="thumbs" style="margin-top:10px">${photos.map(thumb).join("")}</div></details>` : ""}
          <details><summary>Voir les textes</summary>${texts.map((t) => `<div class="textline ${t.off ? "off" : ""}"><div class="x">${esc(t.text)}${t.fr ? `<div class="muted">${esc(t.fr)}</div>` : ""}</div><button class="btn sm light" data-act="toggleText" data-id="${t.id}">${t.off ? "Activer" : "Pause"}</button><button class="btn sm ghost" data-act="delText" data-id="${t.id}"></button></div>`).join("") || '<p class="muted">Aucun texte.</p>'}</details></div>`;
      }).join("")}
      <div class="card"><h3 style="margin-top:0">Importer depuis Google Drive</h3><p class="muted">Colle le lien d'un dossier partagé (« Tous ceux qui ont le lien »). Les photos déjà importées sont sautées.</p>
        <input data-drivelink placeholder="https://drive.google.com/drive/folders/..." />
        <div class="row" style="margin-top:8px"><select data-drivedest style="max-width:240px"><option value="__pfp">Photos de profil</option>${st.groups.filter((g) => g.withPhoto).map((g) => `<option value="${g.id}">Photos du groupe ${esc(g.name)}</option>`).join("")}</select><button class="btn" data-act="driveImport" data-wait="Import...">Importer</button></div></div>
      <div class="card"><h3 style="margin-top:0">Photos de profil (${pfps.length})</h3><input type="file" accept="image/*" multiple data-upload="__pfp" /><div class="thumbs" style="margin-top:10px">${pfps.map(thumb).join("")}</div></div>
      <div class="card"><h3 style="margin-top:0">Les 3 stratégies de setup</h3>
        <p class="muted">Chaque nouveau compte reçoit une stratégie, en équilibrant selon les cibles ci-dessous. Un compte qui remplace un compte sauté garde sa stratégie.</p>
        <table class="tbl"><tr><th>Stratégie</th><th>Comment ça marche</th><th>Cible</th></tr>
          <tr><td><b>Post épinglé</b></td><td>Pas de lien dans la bio. La bio dit « regarde mon post épinglé ». Le post épinglé a 2 parties : le post, puis une réponse avec le lien.</td><td><input type="number" min="0" data-strat="epingle" value="${esc(st.strategies?.epingle ?? 5)}" style="max-width:80px" /></td></tr>
          <tr><td><b>Lien dans la bio</b></td><td>Le lien est dans le champ lien du profil. La bio invite à cliquer dessus. Post épinglé facultatif.</td><td><input type="number" min="0" data-strat="lien" value="${esc(st.strategies?.lien ?? 5)}" style="max-width:80px" /></td></tr>
          <tr><td><b>Relais</b></td><td>Aucun lien sur le compte. Il cite le post épinglé du compte pivot et épingle cette citation. Le lien n'est que sur le pivot.</td><td><input type="number" min="0" data-strat="relais" value="${esc(st.strategies?.relais ?? 5)}" style="max-width:80px" /></td></tr></table>
        <label class="f">Compte pivot <small>(pseudo Threads sans @ : le seul compte avec un post épinglé qui contient le lien)</small></label><input data-hub="pseudo" value="${esc(st.hub?.pseudo || "")}" />
        <label class="f">Lien du post épinglé du pivot <small>(facultatif, pour que la VA le retrouve vite)</small></label><input data-hub="postUrl" value="${esc(st.hub?.postUrl || "")}" />
        <label class="f">Texte de la citation (comptes relais) <small>({pivot} = pseudo du pivot)</small></label><textarea data-set="relayText" style="min-height:70px">${esc(st.relayText || "")}</textarea>
        <label class="f">Comptes à suivre pendant le warm-up <small>(${(st.warmupTargets || []).length} · un pseudo ou un lien Threads par ligne · chaque compte créé en reçoit 5 au hasard)</small></label><textarea data-set="warmupTargets" style="min-height:120px" placeholder="pseudo1&#10;https://www.threads.com/@pseudo2">${esc((st.warmupTargets || []).join("\n"))}</textarea></div>
      <div class="card"><h3 style="margin-top:0">Banque de bios</h3><p class="muted">Une bio par bloc, séparées par une ligne vide. Le CRM en tire une au hasard selon la stratégie du compte.</p>
        <p class="muted">Chaque bio ne sert qu'une fois : dès qu'un setup est fini, elle sort de la banque. ${(st.biosUsed || []).length} déjà utilisée(s).</p><label class="f">Bios « Post épinglé » <small>(${(st.bioBank?.epingle || []).length} restantes)</small></label><textarea data-bank="epingle" style="min-height:200px">${esc((st.bioBank?.epingle || []).join("\n\n"))}</textarea>
        <label class="f">Bios « Lien dans la bio » <small>(${(st.bioBank?.lien || []).length} restantes)</small></label><textarea data-bank="lien" style="min-height:200px">${esc((st.bioBank?.lien || []).join("\n\n"))}</textarea>
        <label class="f">Bios « Relais » <small>(${(st.bioBank?.relais || []).length} restantes)</small></label><textarea data-bank="relais" style="min-height:200px">${esc((st.bioBank?.relais || []).join("\n\n"))}</textarea>

        <h3>Banque de pseudos</h3><p class="muted">Un pseudo par ligne (minuscules, chiffres, point, tiret bas). Le CRM en propose un à la création ; dès qu'un compte le prend, il sort de la banque. ${(st.pseudosUsed || []).length} déjà utilisé(s).</p><label class="f">Pseudos <small>(${(st.pseudoBank || []).length} restants)</small></label><textarea data-set="pseudoBank" style="min-height:160px">${esc((st.pseudoBank || []).join("\n"))}</textarea>
        <h3>Post épinglé</h3><p class="muted">Partie 1 = le post. Partie 2 = la réponse avec le lien. Mots remplacés tout seuls : <code>{pseudo}</code> et <code>{lien}</code>.</p><label class="f">Partie 1</label><textarea data-set="pinnedPost">${esc(st.pinnedPost || "")}</textarea><label class="f">Partie 2</label><textarea data-set="pinnedReply">${esc(st.pinnedReply || "")}</textarea>
        <h3>Liens (un par compte)</h3><p class="muted">Un lien TinyURL par ligne. Chaque nouveau compte prend le prochain lien libre.</p><textarea data-set="links">${esc((st.links || []).join("\n"))}</textarea>
        <p class="muted">${(st.links || []).map((l) => (usedLinks.has(l) ? `${esc(l)} @${esc(usedLinks.get(l))}` : `${esc(l)} libre`)).join("<br>")}</p>
        <button class="btn" data-act="saveContent" data-wait="...">Enregistrer</button></div>`;
  },

  settings() {
    const st = S.data.settings;
    const c = S.data.configured;
    const vids = Object.keys(SOP);
    const sk = S.data.stock || {};
    const skLab = { dispo: ["c-green", "En stock"], pris: ["c-yellow", "En cours"], utilise: ["c-blue", "Utilisé"], rate: ["c-red", "Raté"], scam: ["c-red", "Scam"] };
    const scams = (sk.list || []).filter((x) => x.status === "scam");
    const scamTxt = scams.map((x) => [x.order ? "#" + x.order : "", x.user, x.reason].filter(Boolean).join(" · ")).join("\n");
    return `<h2>Réglages</h2>
      <div class="card"><h3 style="margin-top:0">Comptes achetés (stock)</h3>
        <p class="muted">Glisse le fichier .txt de la commande (ou colle la liste) : identifiant, mot de passe, clé 2FA par ligne. Les lignes de pub sont ignorées, les doublons aussi. Sandra clique « Prendre un compte acheté » et tout se remplit.</p>
        <div class="row" style="gap:6px;flex-wrap:wrap"><span class="tag ok">${sk.dispo || 0} en stock</span><span class="tag">${sk.pris || 0} en cours</span><span class="tag">${sk.utilise || 0} utilisés</span><span class="tag ${sk.rate ? "miss" : ""}">${sk.rate || 0} ratés</span><span class="tag ${sk.scam ? "miss" : ""}">${sk.scam || 0} scam</span></div>
        ${scams.length ? `<div style="margin-top:10px"><b>Comptes scam (à réclamer au vendeur)</b><pre class="scamlist" style="white-space:pre-wrap;font-size:12px;background:var(--wash);padding:8px;border-radius:8px">${esc(scamTxt)}</pre><button class="btn sm light" data-act="copy" data-v="${esc(scamTxt)}">Copier la liste pour le vendeur</button></div>` : ""}
        <label class="f">Fichiers de commande <small>(.txt, plusieurs d'un coup)</small></label><input type="file" id="stockFiles" accept=".txt,text/plain" multiple />
        <label class="f">ou colle la liste</label><textarea data-set="stockText" placeholder="identifiant&#9;motdepasse&#9;CLE 2FA" style="min-height:90px"></textarea>
        <details class="lotform" open style="margin-top:8px"><summary><b>Le lot</b> <span class="muted">(pour savoir quel fournisseur est bon)</span></summary>
          <div class="grid2">
            <div><label class="f">Fournisseur</label><input data-lot="supplier" placeholder="StoneBarracuda" /></div>
            <div><label class="f">Lien du fournisseur</label><input data-lot="supplierUrl" placeholder="https://..." /></div>
            <div><label class="f">Lien de l'annonce</label><input data-lot="productUrl" placeholder="https://..." /></div>
            <div><label class="f">Annonce</label><input data-lot="product" placeholder="Threads 1-2 mois, 2FA" /></div>
            <div><label class="f">Prix par compte</label><input data-lot="unitPrice" inputmode="decimal" placeholder="80,33" /></div>
            <div><label class="f">Devise</label><select data-lot="currency"><option value="RUB">Roubles</option><option value="EUR">Euros</option><option value="USD">Dollars</option></select></div>
          </div>
          <label class="f">Note</label><input data-lot="note" placeholder="Garantie 30 min, payé avec le solde" />
        </details>
        <button class="btn" data-act="stockImport" data-wait="Import...">Ajouter au stock</button>
        ${(sk.list || []).length ? `<details style="margin-top:10px"><summary class="muted">Voir les ${sk.list.length} comptes</summary>${sk.list.map((x) => { const [c, l] = skLab[x.status] || ["", x.status]; return `<div class="row" style="justify-content:space-between;padding:4px 0"><span><b>${esc(x.user)}</b> <span class="muted">${x.order ? "cmd " + esc(x.order) : ""}${x.takenBy ? " · " + esc(x.takenBy) : ""}${x.reason ? " · " + esc(x.reason) : ""}</span></span><span class="pill ${c}">${l}</span></div>`; }).join("")}</details>` : ""}</div>
${lotsCard()}
      <div class="card"><h3 style="margin-top:0">Transférer vers Threads Emmy</h3>
        <p class="muted">Copie le proxy, le lien de rotation et les clés SMS dans le CRM d'Emmy, de serveur à serveur. Personne ne voit les clés. Le code marche une seule fois, pendant 15 min.</p>
        ${S.transferCode ? `<div class="copyline"><span class="k">Code</span><span class="v">${esc(S.transferCode)}</span><button class="btn sm light" data-act="copy" data-v="${esc(S.transferCode)}">Copier</button></div><p class="muted">Colle-le dans Threads Emmy, Réglages, « Récupérer de Threads HQ ».</p>` : ""}
        <button class="btn" data-act="transferCreate" data-wait="...">Créer un code de transfert</button>
      </div>
      <div class="card"><h3 style="margin-top:0">Connexions <small class="muted">(cachées après enregistrement, c'est normal)</small></h3>
        <div class="health">${[["Rotation IP", c.rotation], ["Metricool", c.metricool], ["Proxy", c.proxy], ...(c.smsProvs && c.smsProvs.length ? c.smsProvs.map((p) => [p.name, true]) : [["Numéros SMS", false]])].map(([l, ok]) => `<span class="tag ${ok ? "ok" : "miss"}">${l}</span>`).join("")}</div>
        <label class="f">1. Lien de rotation IP (proxy France) ${c.rotationFr ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'}</label><input type="password" data-sec="rotationUrl" placeholder="${c.rotationFr ? "enregistré (colle un autre lien pour le remplacer)" : "colle le ROTATION LINK du proxy"}" autocomplete="off" />
        <label class="f">2. Token API Metricool ${c.mcToken ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'} <small>(dans Metricool : Paramètres du compte, onglet API, Copier)</small></label><input type="password" data-sec="mcToken" placeholder="${c.mcToken ? "enregistré (colle un autre token pour le remplacer)" : "colle le token"}" autocomplete="off" />
        <label class="f">3. userId Metricool ${c.mcUserId ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'} <small>(le nombre, ou colle simplement l'adresse de Metricool)</small></label><input data-sec="mcUserId" placeholder="${c.mcUserId ? "enregistré" : "ex : 5978155 ou https://app.metricool.com/...userId=..."}" autocomplete="off" />
        <label class="f">4. Proxy France ${st.proxyFr ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'} <small>(ip:port:user:pass ou la ligne HTTP copiée)</small></label><input type="password" data-sec="proxy" placeholder="${st.proxyFr ? "enregistré (colle un autre proxy pour le remplacer)" : "hote:port:user:pass"}" autocomplete="off" />
        <label class="f">Port SOCKS5 pour GeeLark <small>(bouton SOCKS5 du proxy ; vide = la VA met le proxy en HTTP)</small></label><input data-st="socksPort" inputmode="numeric" value="${esc(st.socksPortFr || "")}" placeholder="ex : 17157" />
        <label class="f">5. Token TinyURL ${c.tiny ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'} <small>(TinyURL : Account, API tokens)</small></label><input type="password" data-sec="tinyToken" placeholder="${c.tiny ? "enregistré (colle un autre token pour le remplacer)" : "facultatif, pour les clics dans Stats"}" autocomplete="off" />
        <label class="f">6. Clé API Hero SMS ${c.smsHero ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'} <small>(hero-sms.com : Obtenir la clé API)</small></label><input type="password" data-sec="heroToken" placeholder="${c.smsHero ? "enregistré (colle une autre clé pour la remplacer)" : "colle la clé API"}" autocomplete="off" />
        <label class="f">7. SMSOnline : User ID ${c.smsOnline ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'} <small>(premium.smsonline.cloud, page API ou compte. Rempli = les numéros viennent de SMSOnline, plus de Hero)</small></label><input data-sec="soUserId" placeholder="${c.smsOnline ? "enregistré" : "ton User ID SMSOnline"}" autocomplete="off" />
        <label class="f">8. SMSOnline : clé API ${c.smsOnline ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'}</label><input type="password" data-sec="soKey" placeholder="${c.smsOnline ? "enregistré (colle une autre clé pour la remplacer)" : "colle la clé API SMSOnline"}" autocomplete="off" />
        ${c.smsOnline ? '<button class="btn light" style="margin-top:8px" data-act="clearSo" data-wait="...">Revenir sur Hero SMS (efface SMSOnline)</button>' : ""}
        <label class="f">9. Clé API SMSPool ${c.smsPool ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'} <small>(smspool.net : Settings, API key. Rempli = SMSPool proposé en premier)</small></label><input type="password" data-sec="spKey" placeholder="${c.smsPool ? "enregistré (colle une autre clé pour la remplacer)" : "colle la clé API SMSPool"}" autocomplete="off" />
        ${c.smsPool ? '<button class="btn light" style="margin-top:8px" data-act="clearSp" data-wait="...">Débrancher SMSPool</button>' : ""}
        <div class="row" style="margin-top:12px"><button class="btn" data-act="saveSecrets" data-wait="...">Enregistrer les connexions</button><button class="btn light" data-act="testMc" data-wait="Test...">Tester Metricool</button><button class="btn light" data-act="testIp" data-wait="Test...">Tester le proxy</button></div></div>
      <div class="card"><h3 style="margin-top:0">Proxy actif <small class="muted">(celui que la VA voit et fait tourner)</small></h3>
        <div class="row">${Object.entries(st.ipProfiles || { fr: { name: "France" }, uk: { name: "Royaume-Uni" } }).map(([k, p]) => `<button class="btn ${st.ipProfile === k ? "" : "light"}" data-act="setIpProfile" data-v="${k}" data-wait="...">${st.ipProfile === k ? "✓ " : ""}${esc(p.name)}</button>`).join("")}</div>
        <p class="muted">Royaume-Uni : numéros UK seulement, IP changeable toutes les 5 min. France : réglages habituels.</p>
        <label class="f">Proxy UK ${c.proxyUk ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'} <small>(copie chaque info depuis le site du proxy, case par case)</small></label>
        <div class="row" style="gap:8px;flex-wrap:wrap"><input data-pxuk="host" placeholder="Hôte (ex : gb.proxy.com ou 1.2.3.4)" style="flex:2;min-width:180px" autocomplete="off" /><input data-pxuk="port" placeholder="Port" inputmode="numeric" style="flex:1;min-width:80px" autocomplete="off" /><input data-pxuk="user" placeholder="Utilisateur" style="flex:1;min-width:120px" autocomplete="off" /><input type="password" data-pxuk="pass" placeholder="Mot de passe" style="flex:1;min-width:120px" autocomplete="off" /></div>
        <details style="margin-top:6px"><summary class="muted">ou colle la ligne entière</summary><input type="password" data-sec="proxyUk" placeholder="hote:port:user:pass, user:pass@hote:port ou http://..." autocomplete="off" /></details>
        <label class="f">Port SOCKS5 UK pour GeeLark <small>(vide = HTTP)</small></label><input data-st="socksPortUk" inputmode="numeric" value="${esc(st.socksPortUk || "")}" placeholder="ex : 17157" />
        <label class="f">Lien de rotation IP UK ${c.rotationUk ? '<span class="tag ok">Enregistré</span>' : '<span class="tag miss">Manquant</span>'}</label><input type="password" data-sec="rotationUrlUk" placeholder="${c.rotationUk ? "enregistré (colle un autre lien pour le remplacer)" : "colle le ROTATION LINK du proxy UK"}" autocomplete="off" />
        <div class="row" style="margin-top:12px"><button class="btn" data-act="saveSecrets" data-wait="...">Enregistrer le proxy UK</button></div></div>
      ${c.tiny ? `<div class="card"><h3 style="margin-top:0">Ménage TinyURL</h3><p class="muted">Supprime les vieux liens du domaine ${esc(st.tinyDomain || "")}. Les liens des comptes du CRM ne sont jamais touchés.</p>
        <div class="row"><button class="btn light" data-act="tinyScan" data-wait="Comptage...">Compter les vieux liens</button>${S.tinyScan ? `<span class="muted">${S.tinyScan.count} lien(s) à supprimer · ${S.tinyScan.kept} gardé(s) (comptes du CRM)</span>` : ""}</div>
        ${S.tinyScan && S.tinyScan.count ? `<p class="muted">Ex : ${S.tinyScan.sample.map(esc).join(", ")}</p><button class="btn bad" data-act="tinyClean" data-wait="Suppression...">Supprimer ces ${S.tinyScan.count} liens (définitif)</button>` : ""}</div>` : ""}
      <div class="card"><h3 style="margin-top:0">Liens</h3>
        <label class="f">Pays des numéros, proxy France <small>(décochés = la VA ne peut pas les prendre ; en proxy UK c'est toujours UK seulement)</small></label><div class="row">${ALL_SMS_COUNTRIES.map((x) => `<label style="margin-right:14px"><input type="checkbox" data-smsc="${x.id}" ${(st.smsCountries && st.smsCountries.length ? st.smsCountries.map(Number) : ALL_SMS_COUNTRIES.filter((y) => y.id !== 16).map((y) => y.id)).includes(x.id) ? "checked" : ""}/> ${esc(x.name)}</label>`).join("")}</div>
        <label class="f">Site SMS <small>(secours, si Hero SMS n'est pas branché)</small></label><input data-st="smsSiteUrl" value="${esc(st.smsSiteUrl)}" />
        <label class="f">Où la VA crée les nouveaux comptes <small>(les comptes déjà créés gardent leur outil, modifiable sur chaque compte)</small></label><select data-st="tool"><option value="adspower" ${st.tool !== "geelark" ? "selected" : ""}>AdsPower (profil navigateur)</option><option value="geelark" ${st.tool === "geelark" ? "selected" : ""}>GeeLark (téléphone cloud)</option></select>
        <label class="f">Lien GeeLark</label><input data-st="geelarkUrl" value="${esc(st.geelarkUrl)}" />
        <label class="f">Lien Metricool</label><input data-st="metricoolUrl" value="${esc(st.metricoolUrl)}" />
        <h3>Modèle en cours</h3>
        <label class="f">Prénom de la modèle</label><input data-model="name" value="${esc(st.model?.name || "")}" />
        <label class="f">Lien de la modèle <small>(la destination : chaque compte reçoit son propre lien court qui pointe dessus)</small></label><input data-model="link" value="${esc(st.model?.link || "")}" />
        <label class="f">Domaine TinyURL <small>(le lien de chaque compte sera domaine/pseudo)</small></label><input data-st="tinyDomain" value="${esc(st.tinyDomain || "")}" />
        ${c.tiny && st.model?.link ? `<div class="row" style="margin-top:10px"><button class="btn light" data-act="tinyModel" data-wait="Création...">Créer ${esc(st.tinyDomain || "")}/${esc((st.model?.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase())} vers sa page</button></div>` : ""}
        ${(S.data.extraLinks || []).map((x) => copyLine("Lien perso", x.link)).join("")}</div>
      <div class="card"><h3 style="margin-top:0">Planification</h3>
        <label class="f">Fuseau horaire de la cible <small>(Asia/Taipei = Taïwan, Singapour, Hong Kong)</small></label><input data-st="timezone" value="${esc(st.timezone)}" />
        <label class="f">Posts par jour et par compte</label><input type="number" min="1" max="10" data-st="postsPerDay" value="${esc(st.postsPerDay)}" />
        <label class="f">Créneaux <small>(HH:MM séparés par des virgules)</small></label><input data-st="slots" value="${esc((st.slots || []).join(", "))}" />
        <label class="f">Décalage aléatoire (± minutes)</label><input type="number" min="0" max="120" data-st="jitterMin" value="${esc(st.jitterMin)}" />
        <label class="f">Places Metricool pour le CRM <small>(marques de ton plan ; au-delà, les comptes passent « À la main »)</small></label><input type="number" min="0" max="500" data-st="mcSlots" value="${esc(st.mcSlots ?? 15)}" />
        <label class="f">Comptes de réserve visés</label><input type="number" min="0" max="50" data-st="reserveTarget" value="${esc(st.reserveTarget)}" />
        <label class="f">Minutes de warm-up avant le setup</label><input type="number" min="0" max="120" data-st="warmupMinutes" value="${esc(st.warmupMinutes ?? 10)}" /></div>
      <div class="card"><h3 style="margin-top:0">Groupes</h3><p class="muted">Un groupe par ligne : <code>id | Nom | photo(oui/non) | couleur</code></p>
        <textarea data-st="groups">${esc(st.groups.map((g) => `${g.id} | ${g.name} | ${g.withPhoto ? "oui" : "non"} | ${g.color}`).join("\n"))}</textarea></div>
      <div class="card"><h3 style="margin-top:0">Vidéos des SOP</h3><p class="muted">Lien YouTube, Loom ou Google Drive.</p>
        ${vids.map((k) => `<label class="f">${esc((sopData()[k] || SOP[k]).t)}</label><input data-vid="${k}" value="${esc(st.videos?.[k] || "")}" />`).join("")}
        <label class="f">Règles en plus (affichées dans SOP)</label><textarea data-st="sopExtra">${esc(st.sopExtra || "")}</textarea>
        <div class="row" style="margin-top:12px"><button class="btn" data-act="saveSettings" data-wait="...">Enregistrer les réglages</button></div></div>
      <div class="card"><h3 style="margin-top:0">Accès</h3>
        ${(S.data.users || []).map((u) => `<div class="row" style="margin:6px 0"><b>${esc(u.name)}</b><span class="pill ${u.role === "admin" ? "c-violet" : "c-blue"}">${u.role === "admin" ? "Admin" : "VA"}</span>${u.name !== S.data.me.name ? `<button class="btn sm ghost" data-act="delUser" data-name="${esc(u.name)}">Retirer</button>` : ""}</div>`).join("")}
        <div class="row" style="margin-top:10px"><input data-u="name" placeholder="Prénom" style="max-width:180px" /><input data-u="password" type="password" autocomplete="new-password" placeholder="Mot de passe provisoire" style="max-width:220px" /><select data-u="role" style="max-width:140px"><option value="va">VA</option><option value="admin">Admin</option></select><button class="btn" data-act="saveUser">Ajouter / changer le mot de passe</button></div><p class="muted" style="margin-top:8px">Identifiant = le prénom. La personne choisit son propre mot de passe à sa première connexion. Laisse le mot de passe vide pour changer seulement le rôle.</p></div>`;
  },
};

// ------------------------------------------------------------ journal lisible
const LOGS = {
  premier_acces: "Premier accès", aide_ouverte: "Aide ouverte", connexion: "Connexion", code_faux: "Connexion ratée", mdp_change: "Mot de passe changé", ip_changee: "IP changée", ip_pas_changee: "IP pas changée",
  compte_cree: "Compte créé", creation_ratee: "Création ratée", warmup_fait: "Warm-up fait", setup_fait: "Setup fait", metricool_relie: "Relié à Metricool",
  metricool_delie: "Délié de Metricool", marque_creee: "Marque Metricool créée", numero_achete: "Numéro SMS pris", tiny_menage: "Ménage TinyURL", code_recu: "Code SMS reçu", numero_annule: "Numéro SMS annulé", lien_metricool: "Lien de connexion Metricool", planif: "Posts planifiés", check: "Check", compte_saute: "Compte sauté", stock_scam: "Compte acheté scam (suivant donné)", stock_saute_file: "Compte acheté remis en fin de stock (suivant donné)", compte_modifie: "Compte modifié", lot_modifie: "Lot acheté modifié",
  compte_supprime: "Compte supprimé", textes_ajoutes: "Textes ajoutés", photo_ajoutee: "Photo ajoutée", photo_autorisee: "Photo : autorisation anti-nudité", reglages_modifies: "Réglages modifiés",
  transfert_code: "Code de transfert créé", transfert_envoye: "Connexions envoyées vers Threads Emmy", transfert_refuse: "Code de transfert refusé", secrets_modifies: "Connexions modifiées", lien_cree: "Lien créé", lien_non_cree: "Lien non créé", stats_liens: "Clics relevés", utilisateur_modifie: "Accès modifié", utilisateur_supprime: "Accès retiré", compta_ajout: "Compta : ligne ajoutée", compta_modif: "Compta : ligne modifiée", compta_suppr: "Compta : ligne supprimée", compta_taux: "Compta : taux du dollar", coffre_ajout: "Coffre : accès ajouté", coffre_modif: "Coffre : accès modifié", coffre_suppr: "Coffre : accès supprimé", coffre_vu: "Coffre : secret affiché",
};
function logDetails(l) {
  const out = [];
  if (l.pseudo) out.push("@" + l.pseudo);
  if (l.ip) out.push((l.before ? `${l.before} > ` : "IP ") + l.ip + (l.country ? ` (${l.country})` : ""));
  if (l.ipq) out.push(l.ipq);
  if (l.ok != null) out.push(l.ok ? "autorisée" : "bloquée");
  if (l.status) out.push(S.data.statusLabels[l.status] || l.status);
  if (l.followers != null) out.push(`${l.followers} followers`);
  if (l.posts != null) out.push(`${l.posts} post(s)` + (l.jusquau ? ` jusqu'au ${l.jusquau}` : ""));
  if (l.problemes?.length) out.push("Souci : " + l.problemes[0]);
  if (l.postsAnnules != null) out.push(`${l.postsAnnules} post(s) annulé(s)`);
  if (l.group) out.push("Groupe " + group(l.group).name);
  if (l.replaces) out.push("remplace @" + l.replaces);
  if (l.phone) out.push(l.phone);
  if (l.reason) out.push(l.reason);
  if (l.raison) out.push(l.raison);
  if (l.compta) out.push(l.compta);
  if (l.coffre) out.push(l.coffre + (l.champ ? " (" + l.champ + ")" : ""));
  if (l.lien) out.push(l.lien);
  if (l.strategy) out.push((S.data.strategyLabels || {})[l.strategy] || l.strategy);
  if (l.added != null) out.push(`${l.added} ajouté(s)`);
  if (l.blogId) out.push("marque " + l.blogId);
  if (l.name) out.push(l.name);
  if (l.aide) out.push(helpData()[l.aide]?.t || l.aide);
  return out.join(", ");
}

// ------------------------------------------------------------ petits blocs
function task(n, color, title, desc, tab, btn, first) {
  const num = n === "" ? `<span class="dot ${color}"></span>` : `<span class="prio ${color}">${esc(n)}</span>`;
  return `<div class="task ${first ? "first" : ""}">${num}<div class="task-text"><b>${esc(title)}</b><span>${esc(desc)}</span></div><button class="btn sm ${first ? "accent" : "light"}" data-tab="${tab}">${esc(btn)}</button></div>`;
}
// planifie un compte en plusieurs appels si besoin (le serveur rend la main avant 10 s)
async function planFull(accountId, days, btn, label, mode) {
  let created = 0;
  let problems = [];
  let until;
  for (let i = 0; i < 30; i++) {
    const r = await api("metricool/plan", { accountId, days, mode, until });
    until = r.until;
    created += r.created.length;
    problems = r.problems;
    if (btn) btn.innerHTML = `<span class="spin"></span> ${label ? label + " · " : ""}${created} post(s)...`;
    if (!r.partial || r.problems.length) break;
  }
  return { created, problems };
}
const POSTING = ["actif", "shadowban", "restreint"];
// pseudo violet = compte a warm-up 10 min tous les jours (5 comptes choisis par l'admin). Clic dessus : petit rappel 2 s.
const WARM_TIP = "À warm-up tous les jours, là où vit le compte (son profil AdsPower, ou son GeeLark pour les anciens) : 10 min, 3-4 likes, 3-4 commentaires en chinois, 2 abonnements max, rien à publier.";
// Suivi des lots achetés (admin) : chaque lot = un fournisseur, un prix, et ce que deviennent ses comptes
const CUR_SYM = { RUB: "₽", EUR: "€", USD: "$" };
const money = (v, c) => (v || v === 0 ? `${String(Math.round(v * 100) / 100).replace(".", ",")} ${CUR_SYM[c] || c}` : "");
function lotsCard() {
  const lots = S.data.lots || [];
  if (!lots.length) return "";
  const vLab = { bon: ["c-green", "Bon fournisseur"], moyen: ["c-yellow", "Moyen"], mauvais: ["c-red", "Mauvais"], "trop tot": ["", "Trop tôt pour juger"] };
  const accLab = { vivant: "vivant", saute: "sauté", "": "pas encore monté" };
  return `<div class="card"><h3 style="margin-top:0">Lots achetés : qui est un bon fournisseur ?</h3>
    <p class="muted">Un lot = un achat. On compte ce que deviennent ses comptes une fois montés. Verdict après 7 jours et au moins 5 comptes montés : 70 % de vivants ou plus = bon, moins de 40 % = mauvais.</p>
    ${lots.map((l) => { const [vc, vl] = vLab[l.verdict] || ["", l.verdict]; return `<div class="lot" style="border-top:1px solid var(--line);padding:10px 0">
      <div class="row" style="justify-content:space-between;align-items:flex-start"><div><b>${esc(l.name)}</b> <span class="muted">${l.boughtAt ? fmtDate(l.boughtAt) : ""}${l.order ? " · cmd " + esc(l.order) : ""}</span><br>
        <span class="muted">${l.supplier ? (l.supplierUrl ? `<a href="${esc(l.supplierUrl)}" target="_blank" rel="noopener">${esc(l.supplier)}</a>` : esc(l.supplier)) : "Fournisseur non noté"}${l.product ? " · " + (l.productUrl ? `<a href="${esc(l.productUrl)}" target="_blank" rel="noopener">${esc(l.product)}</a>` : esc(l.product)) : l.productUrl ? ` · <a href="${esc(l.productUrl)}" target="_blank" rel="noopener">annonce</a>` : ""}</span></div>
        <span class="pill ${vc}">${vl}</span></div>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">
        <span class="tag">${l.qty} achetés</span>${l.unitPrice ? `<span class="tag">${money(l.unitPrice, l.currency)} / compte</span>` : ""}${l.total ? `<span class="tag">${money(l.total, l.currency)} payés</span>` : ""}
        <span class="tag">${l.used} montés</span><span class="tag ok">${l.alive} vivants</span><span class="tag ${l.dead ? "miss" : ""}">${l.dead} sautés</span><span class="tag ${l.scam ? "miss" : ""}">${l.scam} scam</span>${l.rate ? `<span class="tag miss">${l.rate} ratés</span>` : ""}${l.dispo ? `<span class="tag">${l.dispo} en stock</span>` : ""}
        ${l.survie !== null ? `<span class="tag"><b>${l.survie} %</b> en vie</span>` : ""}${l.medianDeadDays !== null ? `<span class="tag">mort en ${l.medianDeadDays} j en moyenne</span>` : ""}${l.costPerAlive ? `<span class="tag">${money(l.costPerAlive, l.currency)} par compte vivant</span>` : ""}
      </div>
      ${l.note ? `<p class="muted" style="margin:6px 0 0">${esc(l.note)}</p>` : ""}
      <div class="row" style="gap:6px;margin-top:6px"><button class="btn sm light" data-act="lotEdit" data-k="${esc(l.key)}">Modifier le lot</button>
      <details style="flex:1"><summary class="muted">Voir les ${l.qty} comptes</summary>${l.accounts.map((a) => `<div class="row" style="justify-content:space-between;padding:2px 0"><span>${esc(a.user)}${a.pseudo && a.pseudo !== a.user ? ` <span class="muted">@${esc(a.pseudo)}</span>` : ""}</span><span class="muted">${a.status === "utilise" ? `${accLab[a.acc] ?? a.acc}${a.days !== null ? ", " + a.days + " j" : ""}` : a.status === "dispo" ? "en stock" : a.status === "pris" ? "en cours" : a.status + (a.reason ? " · " + esc(a.reason) : "")}</span></div>`).join("")}</details></div>
    </div>`; }).join("")}</div>`;
}
// Nom Chloé du compte (ce que la VA voit dans GeeLark / sur le profil). Comptes achetés : le pseudo de connexion
// reste celui du vendeur, donc on affiche le nom donné (displayName), sinon le nom du téléphone GeeLark.
function nameOf(a) {
  const n = String(a.displayName || a.newPseudo || (a.bought ? a.geelarkProfile : "") || "").replace(/^threads\s*\d+\s*:\s*/i, "").trim();
  return n && n.toLowerCase() !== String(a.pseudo || "").toLowerCase() ? n : "";
}
function psTag(a, tag = "span") {
  const cls = tag === "span" ? "ps" : "";
  const n = nameOf(a);
  const inner = n ? `${esc(n)} <small class="psat">@${esc(a.pseudo)}</small>` : `@${esc(a.pseudo)}`;
  if (!a.engage || a.status === "saute") return `<${tag} class="${cls}">${inner}</${tag}>`;
  return `<${tag} class="${cls} ps-warm" data-act="warmTip" data-id="${a.id}" title="${esc(WARM_TIP)}">${inner}</${tag}>`;
}
const warmList = () => (S.data?.accounts || []).filter((a) => a.engage && POSTING.includes(a.status));
function warmPop(html) {
  let el = $("#warmpop");
  if (!el) {
    el = document.createElement("div");
    el.id = "warmpop";
    document.body.appendChild(el);
  }
  el.innerHTML = html;
  el.className = "warmpop show";
  clearTimeout(el._h);
  el._h = setTimeout(() => (el.className = "warmpop"), 2000);
}
function addDaysLocal(day, n) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function stat(color, n, label) {
  const meaning = ["c-green", "c-red", "c-yellow"].includes(color);
  return `<div class="stat"><b>${esc(n)}</b><span>${meaning ? `<i class="dot ${color}"></i>` : ""}${esc(label)}</span></div>`;
}
function parseProxy(p) {
  if (!p) return null;
  const s = p.trim().replace(/^https?:\/\//, "");
  if (s.includes("@")) {
    const [cred, hp] = s.split("@");
    const [user, pass] = cred.split(":");
    const [host, port] = hp.split(":");
    return { host, port, user, pass };
  }
  const [host, port, user, pass] = s.split(":");
  return host && port ? { host, port, user: user || "", pass: pass || "" } : null;
}
// 5 comptes de la niche a suivre, toujours les memes pour un compte donne, differents d'un compte a l'autre
function warmupTargets(a) {
  const all = S.data.settings.warmupTargets || [];
  if (!all.length) return '<p class="muted">Pas encore de liste de comptes à suivre : choisis des filles qui postent en chinois (Taïwan, Hong Kong).</p>';
  let h = 0;
  for (const ch of a.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const pick = [...all].map((p, i) => [p, (h ^ (i * 2654435761)) >>> 0]).sort((x, y) => x[1] - y[1]).slice(0, 5).map((x) => x[0]);
  return `<div class="card" style="margin:10px 0"><b>Suis ces ${pick.length} comptes</b> <span class="muted">(dans le téléphone : Recherche, colle le pseudo, S'abonner, like 2 posts)</span>${pick.map((p) => copyLine("@", p)).join("")}</div>`;
}
// compte acheté : nouveau pseudo Chloé choisi pendant le warm-up (obligatoire), mis sur le compte au setup
function npPick(a) {
  S.np = S.np || {};
  const bank = S.data.settings.pseudoBank || [];
  if (!S.np[a.id] || (!bank.includes(S.np[a.id]) && !S.np[a.id + "_own"])) S.np[a.id] = bank.length ? bank[Math.floor(Math.random() * bank.length)] : "";
  return S.np[a.id];
}
function newPseudoBox(a) {
  if (!a.bought || a.newPseudo) return "";
  const v = npPick(a);
  return `<div class="card np" style="margin:10px 0"><b>Nouveau pseudo du compte</b> <span class="muted">(obligatoire pour finir le warm-up)</span>
    <p class="muted">Le pseudo actuel vient du vendeur. Tu mettras celui-ci sur le compte au setup.</p>
    <input data-newpseudo="${a.id}" value="${esc(v)}" placeholder="ex : chloe.xiaomei88" />
    <div class="row" style="margin-top:8px"><button class="btn sm ghost" data-act="npOther" data-id="${a.id}">Un autre</button><button class="btn sm light" data-act="npCopy" data-id="${a.id}">Copier</button></div></div>`;
}
function warmupCard(a, withTimer) {
  if (!a) return "";
  return `<div class="card"><div class="head row"><span class="num">#${a.num}</span>${psTag(a, "b")}${gpill(a.group)}</div>${hint("warmup")}
    <p class="muted">Même ${devW(a)}${a.geelarkProfile ? ` (« ${esc(a.geelarkProfile)} »)` : ""}, même IP. 10 min de scroll, puis le setup direct.</p><div class="timer" data-timer="${a.id}">10:00</div><div class="row"><button class="btn light" data-act="startTimer" data-id="${a.id}">Lancer le chrono 10 min</button></div>
    ${warmupTargets(a)}
    ${newPseudoBox(a)}
    <div class="checklist" data-wcheck="${a.id}">${SOP.warmup.steps.map((s) => `<label><input type="checkbox" /> ${esc(s)}</label>`).join("")}</div>
    <button class="btn big ok" data-act="warmupDone" data-id="${a.id}" data-wait="...">Warm-up fini, passer au setup</button>
    ${withTimer ? '<div class="row" style="margin-top:10px"><button class="btn ghost" data-act="wizReset">Créer un autre compte</button></div>' : ""}</div>`;
}
async function loadBalances() {
  const provs = S.data.configured.smsProvs || [];
  const out = {};
  await Promise.all(provs.map((p) => api("sms/balance?prov=" + p.k).then((b) => (out[p.k] = b.balance)).catch(() => {})));
  S.smsBalances = out;
}
function smsBuyBlock() {
  const prices = S.smsPrices || null;
  const list = S.data.smsCountries || [];
  const provs = S.data.configured.smsProvs || [{ k: "hero", name: "Hero SMS" }];
  // une offre = un pays chez un site ; avant le chargement des prix, une offre par pays et par site
  const offers = prices && prices.length ? prices : provs.flatMap((p) => list.map((c) => ({ ...c, prov: p.k, provName: p.name })));
  const empty = (o) => !!o.error || (o.stock === 0 && o.price == null) || o.stock === 0;
  const info = (o) => (o.error ? "site en panne" : o.price == null && o.stock === 0 ? "plus de numéro" : [o.price != null ? `${o.price.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")} $` : o.maxPrice ? `max ${o.maxPrice} $` : "", o.stock ? `${o.stock} dispo` : ""].filter(Boolean).join(" · "));
  const first = offers.find((o) => !empty(o)) || offers[0];
  const label = (o) => `Numéro ${esc(o.name)}${provs.length > 1 ? ` · ${esc(o.provName || "")}` : ""}`;
  const btn = (o, big) => `<button class="btn ${big ? "big" : "light"}" data-act="smsBuy" data-v="${o.id}" data-prov="${esc(o.prov || "")}" data-wait="Achat du numéro..." ${empty(o) ? "disabled" : ""}>${label(o)} ${prices ? `<small style="opacity:.7;font-weight:500">· ${esc(info(o))}</small>` : ""}</button>`;
  const bal = S.smsBalances ? Object.entries(S.smsBalances).map(([k, v]) => `${esc((provs.find((p) => p.k === k) || {}).name || k)} ${v.toFixed(2)} $`).join(" · ") : "";
  return `<p>Clique sur <b>${first ? label(first) : ""}</b>. Le numéro et le code SMS arrivent ici, tu n'as rien d'autre à ouvrir.</p>
    ${first ? btn(first, true) : ""}
    <div class="row" style="margin-top:10px">${offers.filter((o) => o !== first).map((o) => btn(o, false)).join("")}</div>
    <p class="muted">Pas de code au bout de 8 min ? Rembourse, puis essaie le site suivant.${bal ? ` · Solde : ${bal}` : ""} · <a href="#" data-act="smsPrices">actualiser</a></p>`;
}
function emailBuyBlock() {
  const doms = S.emailDomains || null;
  const best = doms && doms.filter((d) => d.count > 0).sort((a, b) => a.cost - b.cost)[0];
  return `<p>Clique le bouton : tu reçois une adresse e-mail. Le code d'Instagram / Threads arrive <b>ici</b>, tu n'as rien d'autre à ouvrir.</p>
    <button class="btn big" data-act="emailBuy" data-wait="Achat de l'e-mail...">Prendre un e-mail</button>
    <p class="muted">${doms ? (best ? `Moins cher : ${esc(best.name)} · ${best.cost.toFixed(3).replace(/0+$/, "")} $ · ${best.count} dispo` : "Plus d'e-mail disponible pour l'instant : prends un numéro.") : `<a href="#" data-act="emailDomains">voir les prix</a>`}</p>`;
}
function emailCard(cur) {
  return `<div class="alert c-blue"><b>E-mail</b> · ${cur.price ? cur.price.toFixed(3).replace(/0+$/, "") + " $" : ""}</div>
    ${copyLine("E-mail", cur.email)}
    <p>${isAds() ? "Dans la fenêtre AdsPower du compte, va sur <b>instagram.com</b> et « S'inscrire » avec cet e-mail. Le code arrive ici tout seul (en général en moins de 2 min). Une fois le compte Instagram créé, va sur <b>threads.com</b>, « Continuer avec Instagram »." : "Ouvre l'appli <b>Instagram</b> (pas Threads) dans le téléphone GeeLark et crée un compte normal avec cet e-mail. Le code arrive ici tout seul (en général en moins de 2 min). Une fois le compte Instagram créé, ouvre Threads et connecte-toi avec."}</p>
    ${cur.code ? `<div class="alert c-green" style="font-size:22px;font-weight:700;letter-spacing:2px">${esc(cur.code)} <button class="btn sm light" data-act="copy" data-v="${esc(cur.code)}" style="letter-spacing:0;font-size:13px">Copier</button></div>` : `<div class="alert c-yellow" data-emailwait>En attente du code…</div>`}
    <div class="row" style="margin-top:10px">${cur.code ? (S.tab === "numero" ? `<button class="btn sm light" data-act="emailDone" data-wait="...">E-mail utilisé, j'en veux un autre</button>` : "") : `<button class="btn sm light" data-act="emailCode" data-wait="...">Vérifier maintenant</button><button class="btn sm bad" data-act="emailCancel" data-wait="...">Pas de code : annuler l'e-mail</button>`}</div>`;
}
function smsCard(cur) {
  const left = Math.max(0, Math.round((new Date(cur.expiredAt).getTime() - Date.now()) / 1000));
  const mm = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
  return `<div class="alert c-blue"><b>Numéro ${esc(cur.countryName)}</b> · ${cur.price ? cur.price.toFixed(3).replace(/0+$/, "") + " $" : ""} · expire dans <span data-smsleft>${mm}</span></div>
    ${copyLine("Numéro complet", cur.phone)}
    <p>Dans Threads (« Utiliser un numéro de mobile »), colle le numéro complet, <b>avec ${esc(cur.dial || "l'indicatif")}</b> : Threads ne le rajoute pas tout seul. Le code arrive ici tout seul, sans rien ouvrir.</p>
    ${cur.code ? `<div class="alert c-green" style="font-size:22px;font-weight:700;letter-spacing:2px">${esc(cur.code)} <button class="btn sm light" data-act="copy" data-v="${esc(cur.code)}" style="letter-spacing:0;font-size:13px">Copier</button></div>${cur.smsText ? `<p class="muted">${esc(cur.smsText)}</p>` : ""}` : `<div class="alert c-yellow" data-smswait>En attente du SMS... <span class="muted">(vérifié toutes les 5 secondes)</span></div>`}
    <div class="row" style="margin-top:10px">${cur.code ? (S.tab === "numero" ? `<button class="btn sm light" data-act="smsDone" data-wait="...">Numéro utilisé, j'en veux un autre</button>` : "") : `<button class="btn sm light" data-act="smsCode" data-wait="...">Vérifier maintenant</button><button class="btn sm bad" data-act="smsCancel" data-wait="Remboursement...">Pas de code : rembourser</button>`}</div>`;
}
function mcConnectCard(a) {
  if (!a.mcLink) {
    return `<div class="card acc"><div class="head"><span class="num">#${a.num}</span>${psTag(a)}</div><div class="row">${gpill(a.group)}${spill(a.strategy)}</div>
      ${a.offMc ? '<div class="alert c-green">Une place Metricool s\'est libérée : ce compte hors Metricool passe sur Metricool. Ensuite il poste tout seul.</div>' : ""}
      <p class="muted">1 clic : le CRM crée la marque Metricool et te donne le lien de connexion.</p>
      <button class="btn big" data-act="mcConnect" data-id="${a.id}" data-wait="Création de la marque...">Connecter à Metricool</button></div>`;
  }
  return `<div class="card acc"><div class="head"><span class="num">#${a.num}</span>${psTag(a)}</div><div class="row">${gpill(a.group)}${spill(a.strategy)}</div>
    <ol>
      <li>Copie ce lien : ${copyLine("Lien", a.mcLink)}</li>
      ${isAds(a) ? `<li>AdsPower : « Ouvrir » sur le profil ${a.geelarkProfile ? `<b>« ${esc(a.geelarkProfile)} »</b>` : "<b>de ce compte</b>"}, et aucun autre. Colle le lien dans la barre d'adresse de cette fenêtre. Jamais dans ton Chrome normal.</li>` : `<li>Ouvre-le dans le navigateur du téléphone GeeLark ${a.geelarkProfile ? `<b>« ${esc(a.geelarkProfile)} »</b>` : "<b>de ce compte</b>"}, et aucun autre. Jamais sur ton PC.</li>`}
      <li>${isAds(a) ? "Clique" : "Touche"} <b>Connect a Threads account</b>, accepte les cookies.</li>
      <li>Connecte-toi avec ce compte : ${copyLine("Pseudo", a.pseudo)}${copyLine("Mot de passe", a.password)}${totpLine(a)}${a.email && !a.bought ? `${copyLine("E-mail", a.email)}<p class="muted">Instagram refuse le pseudo ? Mets l'e-mail à la place, même mot de passe.</p>` : ""}${a.oldPseudo ? `<div class="alert c-yellow" style="margin-top:6px"><b>« Mot de passe incorrect » ?</b> Le pseudo n'a pas été changé dans Instagram. ${isAds(a) ? "Sur instagram.com (fenêtre AdsPower du compte) : Modifier le profil, « Voir plus dans l'Espace Comptes », ton profil, <b>Nom d'utilisateur</b>" : "Dans l'appli Instagram : Profil, Modifier le profil, <b>Nom d'utilisateur</b>"}, colle @${esc(a.pseudo)}, valide. Puis réessaie ici. (Ancien pseudo : @${esc(a.oldPseudo)})</div>` : ""}</li>
      <li>La page dit « Continuer en tant que @… » avec un autre pseudo que @${esc(a.pseudo)} ? <b>Annuler</b> : tu es sur le mauvais ${isAds(a) ? "profil AdsPower" : "téléphone"}.</li><li>Accepte <b>toutes</b> les permissions. Si ça te renvoie sur Threads, ferme et refais l'étape 3.</li>
      <li>Reviens ici et clique le bouton vert.</li>
    </ol>
    <div class="row"><button class="btn big ok" data-act="mcVerify" data-id="${a.id}" data-wait="Vérification...">J'ai connecté Threads</button><button class="btn ghost" data-act="mcConnect" data-id="${a.id}" data-wait="...">Nouveau lien</button></div></div>`;
}
function noLink(a) {
  return `<div class="alert c-red">Pas de lien pour ce compte.${a.linkNote ? " " + esc(a.linkNote) : ""}</div><div class="row"><button class="btn sm" data-act="makeLink" data-id="${a.id}" data-v="brand" data-wait="Création...">Créer ${esc(S.data.settings.tinyDomain || "domaine perso")}/${esc(a.pseudo)}</button><button class="btn sm light" data-act="makeLink" data-id="${a.id}" data-v="tinyurl" data-wait="Création...">Créer tinyurl.com/${esc(a.pseudo)}</button></div>`;
}
function setupWizard(a) {
  const st = S.data.settings;
  const s = S.setup;
  const strat = a.strategy || "epingle";
  const bank = (st.bioBank && st.bioBank[strat]) || [];
  if (!s.bio && bank.length) s.bio = s.bioPick = bank[Math.floor(Math.random() * bank.length)];
  const pfps = S.data.media.filter((m) => m.kind === "pfp" && usable(m));
  if (!s.pfp && pfps.length) s.pfp = pfps[Math.floor(Math.random() * pfps.length)].id;
  const fill = (t) => String(t || "").replaceAll("{pseudo}", a.newPseudo || a.pseudo).replaceAll("{lien}", a.link || "LIEN MANQUANT").replaceAll("{pivot}", st.hub?.pseudo || "PIVOT MANQUANT");
  const box = (t) => `<div class="copyline"><span class="v" style="white-space:pre-wrap">${esc(t)}</span><button class="btn sm light" data-act="copy" data-v="${esc(t)}">Copier</button></div>${frSlot(t)}`;
  const explain = {
    epingle: "Ce compte garde le lien dans son post épinglé, pas dans la bio. La bio dit juste d'aller voir le post épinglé.",
    lien: "Ce compte met le lien directement dans le champ lien de la bio. La bio invite à cliquer dessus.",
    relais: `Ce compte n'a aucun lien. Il republie (citation) le post épinglé du compte pivot @${esc(st.hub?.pseudo || "?")} et épingle cette citation. Si ce compte saute, le lien n'est pas touché.`,
  }[strat];
  let linkStep = "";
  let pinStep = "";
  let checks = ["Photo de profil mise", "Bio mise"];
  if (strat === "lien") {
    linkStep = `<div class="card"><div class="stepnum">4. Lien dans la bio</div><p>Dans Modifier le profil, champ Lien, colle ce lien.</p>${a.link ? copyLine("Lien", a.link) : '<div class="alert c-red">Pas de lien libre pour ce compte. Demande à Awen / Bilot d\'ajouter des liens (onglet Contenu).</div>'}</div>`;
    pinStep = `<div class="card"><div class="stepnum">5. Post épinglé (facultatif)</div><p class="muted">Pas obligatoire pour ce compte. Si tu veux, publie la partie 1 et épingle-la, sans la partie 2.</p>${st.pinnedPost ? box(fill(st.pinnedPost)) : ""}</div>`;
    checks.push("Lien mis dans la bio");
  } else if (strat === "relais") {
    linkStep = `<div class="card"><div class="stepnum">4. Lien</div><p>Aucun lien sur ce compte. Ne mets rien dans le champ Lien.</p></div>`;
    pinStep = `<div class="card"><div class="stepnum">5. Relais du post pivot</div>${st.hub?.pseudo ? `<ol><li>Ouvre le profil du pivot : ${copyLine("Pivot", "@" + st.hub.pseudo)}${st.hub.postUrl ? copyLine("Post", st.hub.postUrl) : ""}</li><li>Sur son post épinglé, touche Republier, puis Citer.</li><li>Écris ce texte en citation, puis publie.</li>${box(fill(st.relayText || "看這篇 👇 {pivot} 的置頂貼文，答案都在裡面 🙈"))}<li>Sur ta citation, touche les 3 points, puis Épingler.</li></ol>` : '<div class="alert c-red">Compte pivot pas encore choisi (Réglages, Modèle en cours).</div>'}</div>`;
    checks.push("Citation du post pivot publiée et épinglée");
  } else {
    linkStep = `<div class="card"><div class="stepnum">4. Lien</div><p>Pas de lien dans la bio pour ce compte : il va dans le post épinglé.</p>${a.link ? copyLine("Lien (pour le post)", a.link) : '<div class="alert c-red">Pas de lien libre pour ce compte. Demande à Awen / Bilot d\'ajouter des liens (onglet Contenu).</div>'}</div>`;
    pinStep = `<div class="card"><div class="stepnum">5. Post épinglé (2 parties)</div>${st.pinnedPost ? `<ol><li>Publie la partie 1 (ton propre profil s'affiche en carte en dessous).</li>${box(fill(st.pinnedPost))}${st.pinnedReply ? `<li>Réponds à ton propre post avec la partie 2 (le lien).</li>${box(fill(st.pinnedReply))}` : ""}<li>Sur le post, touche les 3 points, puis Épingler.</li></ol>` : '<p class="muted">Modèle de post épinglé pas encore fourni.</p>'}</div>`;
    checks.push("Post épinglé publié et épinglé");
  }
  if (a.newPseudo && !checks.includes(`Pseudo changé en @${a.newPseudo}`)) checks.unshift(`Pseudo changé en @${a.newPseudo}`);
  return `<h2>Setup de ${psTag(a, "span")}</h2>${hint("setup")}
    <div class="alert">${spill(strat)}<div style="margin-top:6px">${explain}</div></div>
    <div class="card"><div class="stepnum">1. Même profil, même IP</div>
      <p>Tu restes dans le ${devW(a)} <b>${esc(a.geelarkProfile || "du compte")}</b>, juste après le warm-up. Ne change pas l'IP.</p>${copyLine(a.newPseudo ? "Identifiant actuel" : "Pseudo", a.pseudo)}${copyLine("Mot de passe", a.password)}${totpLine(a)}</div>
    ${a.newPseudo ? `<div class="card"><div class="stepnum">1 bis. Change le pseudo</div><p class="muted" style="margin:0 0 6px">Le pseudo se change <b>dans Instagram</b>, pas dans Threads (Threads ne change que le « Nom »).</p>${isAds(a) ? `<ol><li>Dans la fenêtre AdsPower du compte, va sur <b>instagram.com</b>.</li><li>Ta photo (Profil), puis <b>Modifier le profil</b>.</li><li><b>Voir plus dans l'Espace Comptes</b>, puis clique ton profil Instagram.</li><li><b>Nom d'utilisateur</b> (pas « Nom »).</li><li>Colle le nouveau pseudo, puis <b>Terminé</b>.</li><li>Vérifie : en haut du profil Instagram, tu lis bien @${esc(a.newPseudo)}.</li><li>Va sur threads.com : ton profil affiche aussi @${esc(a.newPseudo)}.</li></ol>` : `<ol><li>Ouvre l'appli <b>Instagram</b> du téléphone GeeLark.</li><li>Profil, puis Modifier le profil.</li><li>Touche <b>Nom d'utilisateur</b> (pas « Nom »).</li><li>Colle le nouveau pseudo, puis valide en haut à droite.</li><li>Vérifie : en haut du profil Instagram, tu lis bien @${esc(a.newPseudo)}.</li><li>Ouvre Threads : ton profil affiche aussi @${esc(a.newPseudo)}.</li></ol>`}${copyLine("Nouveau pseudo", a.newPseudo)}<div class="row" style="margin-top:8px"><button class="btn sm ghost" data-act="npTaken" data-id="${a.id}" data-wait="...">Déjà pris ? Un autre</button></div></div>` : ""}
    <div class="card"><div class="stepnum">2. Photo de profil</div>
      ${s.pfp ? `<div class="thumbs" style="max-width:220px"><figure><img src="/api/media/${s.pfp}" /></figure></div><div class="row" style="margin-top:8px"><a class="btn light" href="/api/media/${s.pfp}" download>Télécharger</a><button class="btn ghost" data-act="otherPfp">Une autre</button></div>` : '<p class="muted">Pas de photo de profil dans le CRM : utilise celle donnée par Awen / Bilot.</p>'}</div>
    <div class="card"><div class="stepnum">3. Bio</div>${bank.length ? `<p class="muted">Bio tirée de la banque « ${esc((S.data.strategyLabels || {})[strat] || strat)} » (${bank.length} restantes). Copie-la telle quelle : une fois le setup fini, elle sort de la banque.</p>` : '<div class="alert c-red">Plus aucune bio dans cette banque. Préviens Awen ou Bilot (Contenu, Bios).</div>'}<textarea data-setupbio>${esc(s.bio)}</textarea>${frSlot(s.bio)}<div class="row"><button class="btn light" data-act="copyBio">Copier la bio</button>${bank.length > 1 ? '<button class="btn ghost" data-act="otherBio">Une autre</button>' : ""}</div></div>
    ${linkStep}${pinStep}
    <div class="card"><div class="checklist" data-scheck>${checks.map((x) => `<label><input type="checkbox" /> ${x}</label>`).join("")}</div>
      <button class="btn big ok" data-act="setupDone" data-id="${a.id}" data-wait="...">Setup fini</button><div class="row" style="margin-top:10px"><button class="btn ghost" data-act="setupCancel">Retour à la liste</button></div></div>`;
}
// pseudo propose depuis la banque (chloe + un mot), chaque pseudo ne sert qu'une fois
// meme regle que le serveur (tinyCreate) : le lien garde lettres, chiffres, - et _ (les points sautent)
const aliasOf = (p) => String(p || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "").slice(0, 28) || "pseudo";
function pseudoSuggest(w) {
  const bank = S.data.settings.pseudoBank || [];
  if (!bank.length) return isAdmin() ? '<div class="alert c-yellow">Banque de pseudos vide (Contenu).</div>' : "";
  if (!w.pseudoPick || !bank.includes(w.pseudoPick)) w.pseudoPick = bank[Math.floor(Math.random() * bank.length)];
  return `<div class="pseudosug"><span class="muted">Pseudo proposé</span><b>${esc(w.pseudoPick)}</b><button class="btn sm" data-act="usePseudo">Utiliser</button><button class="btn sm light" data-act="copy" data-v="${esc(w.pseudoPick)}">Copier</button><button class="btn sm ghost" data-act="otherPseudo">Un autre</button><span class="muted">${bank.length} dispo · déjà pris sur Threads ? « Un autre »</span></div>`;
}
function genPass() {
  const a = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const n = new Uint8Array(12);
  crypto.getRandomValues(n);
  return Array.from(n, (x) => a[x % a.length]).join("") + "!" + (10 + (n[0] % 89));
}
async function compress(file) {
  const img = await createImageBitmap(file);
  const max = 1600;
  const r = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * r);
  c.height = Math.round(img.height * r);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.88);
}

// ------------------------------------------------------------ scan anti-nudite (8 nov.)
// NSFWJS (MobileNetV2) tourne dans le navigateur de l'admin : aucune cle, aucune photo envoyee ailleurs.
// Fichiers dans /vendor/nsfw (paquet npm nsfwjs 4.4.0, licence MIT), charges seulement au premier scan.
let nsfwP = null;
const loadScript = (src) => new Promise((ok, ko) => { const el = document.createElement("script"); el.src = src; el.onload = ok; el.onerror = () => ko(new Error("chargement " + src)); document.head.appendChild(el); });
function nsfwModel() {
  if (!nsfwP) nsfwP = (async () => {
    for (const f of ["model.min.js", "group1-shard1of1.min.js", "nsfwjs.min.js"]) await loadScript("/vendor/nsfw/" + f);
    return window.nsfwjs.load("MobileNetV2");
  })().catch((e) => { nsfwP = null; throw e; });
  return nsfwP;
}
// scores 0..1 (porn, hentai, sexy) ; null si le scan rate (la photo part quand même, marquée « pas scannée »)
async function nsfwScan(src) {
  try {
    if (window.__nsfwFake) return window.__nsfwFake(src);
    const model = await nsfwModel();
    const img = new Image();
    img.src = src;
    await img.decode();
    const p = await model.classify(img, 5);
    const g = (k) => (p.find((x) => x.className === k) || {}).probability || 0;
    return { porn: g("Porn"), hentai: g("Hentai"), sexy: g("Sexy") };
  } catch {
    return null;
  }
}
// une photo « bloquée » (nudité) n'est jamais donnée à la VA ni postée, sauf si un admin l'autorise
const usable = (m) => m.nsfwV !== "bloquee" || !!m.nsfwOk;
function thumb(m) {
  const blocked = m.nsfwV === "bloquee" && !m.nsfwOk;
  const badge = m.nsfwV === "bloquee" ? `<span class="nsb ${m.nsfwOk ? "osee" : "bloquee"}">${m.nsfwOk ? "autorisée" : "nudité : bloquée"}</span>` : m.nsfwV === "osee" ? '<span class="nsb osee">osée</span>' : "";
  const allow = m.nsfwV === "bloquee" ? `<button class="btn sm light nsallow" data-act="nsfwAllow" data-id="${m.id}" data-v="${m.nsfwOk ? 0 : 1}" data-wait="...">${m.nsfwOk ? "Bloquer" : "Autoriser"}</button>` : "";
  return `<figure class="${blocked ? "blocked" : ""}"><img loading="lazy" src="/api/media/${m.id}" />${badge}<button class="btn sm bad" data-act="delMedia" data-id="${m.id}"></button>${allow}</figure>`;
}

// ------------------------------------------------------------ apres rendu
let smsPoll = null;
let emailPoll = null;
function afterRender() {
  const mn = document.querySelector(".mnav"), mon = mn && mn.querySelector(".nav.on");
  if (mon) mn.scrollLeft = mon.offsetLeft - (mn.clientWidth - mon.offsetWidth) / 2;
  // prix Hero SMS charges tout seuls a l'arrivee sur l'etape
  if (document.querySelector('[data-act="smsPrices"]') && !S.smsPrices && !S.smsPricesLoading) {
    S.smsPricesLoading = true;
    api("sms/prices").then((p) => { S.smsPrices = p; render(); }).catch(() => {}).finally(() => (S.smsPricesLoading = false));
    loadBalances().then(() => document.querySelector('[data-act="smsPrices"]') && render());
  }
  // code e-mail : pareil, toutes les 5 s
  clearInterval(emailPoll);
  if (document.querySelector("[data-emailwait]") && S.data.emailAct && S.data.emailAct.status === "attente") {
    emailPoll = setInterval(async () => {
      if (!document.querySelector("[data-emailwait]")) return clearInterval(emailPoll);
      try {
        const act = await api(`email/${S.data.emailAct.id}/code`, {});
        if (act.code || act.status !== "attente") {
          clearInterval(emailPoll);
          if (act.code) toast("Code reçu : " + act.code);
          else toast("L'e-mail a expiré. Prends-en un autre.", true);
          await refresh();
        }
      } catch {}
    }, 5000);
  }
  // code SMS : on verifie toutes les 5 s tant qu'il n'est pas arrive
  clearInterval(smsPoll);
  const waiting = document.querySelector("[data-smswait]");
  if (waiting && S.data.sms && S.data.sms.status === "attente") {
    smsPoll = setInterval(async () => {
      if (!document.querySelector("[data-smswait]")) return clearInterval(smsPoll);
      try {
        const act = await api(`sms/${S.data.sms.id}/code`, {});
        const left = document.querySelector("[data-smsleft]");
        if (left) {
          const l = Math.max(0, Math.round((new Date(act.expiredAt).getTime() - Date.now()) / 1000));
          left.textContent = `${String(Math.floor(l / 60)).padStart(2, "0")}:${String(l % 60).padStart(2, "0")}`;
        }
        if (act.code || act.status !== "attente") {
          clearInterval(smsPoll);
          if (act.code) toast("Code SMS reçu : " + act.code);
          else toast("Le numéro a expiré. Prends-en un autre.", true);
          await refresh();
        }
      } catch {}
    }, 5000);
  }
  // rappel 2 s, une fois par jour, des pseudos violets a warm-up
  if (S.tab === "today" && warmList().length) {
    let seen = "";
    try { seen = localStorage.getItem("warm_seen") || ""; } catch {}
    if (seen !== S.data.today) {
      try { localStorage.setItem("warm_seen", S.data.today); } catch {}
      warmPop(`<b>Warm-up du jour</b><br>${warmList().map((a) => "@" + esc(a.pseudo)).join(" · ")}<br><span>10 min chacun · 3-4 likes · 3-4 commentaires · 2 abonnements max</span>`);
    }
  }
  // traductions FR manquantes : une requete pour tout l'ecran, puis on remplit sur place
  const need = [...document.querySelectorAll("[data-fr]")].map((el) => el.dataset.fr).filter((t) => !S.tr?.[t]);
  if (need.length && !S.trLoading && (S.trTries || 0) < 3) {
    S.trLoading = true;
    S.trTries = (S.trTries || 0) + 1;
    api("tr", { texts: need })
      .then(async (r) => {
        delete r._fail;
        // ce que le serveur n'a pas pu traduire : le navigateur demande a Google, puis le CRM le garde en cache
        const miss = need.filter((t) => !r[t]);
        if (miss.length) {
          const got = {};
          for (const t of miss) {
            try {
              const g = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=fr&dt=t&q=${encodeURIComponent(t)}`);
              const j = await g.json();
              const fr = (j?.[0] || []).map((x) => x?.[0] || "").join("").trim();
              if (fr) got[t] = fr;
            } catch {}
          }
          if (Object.keys(got).length) {
            Object.assign(r, got);
            api("tr", { save: got }).catch(() => {});
          }
        }
        S.tr = { ...(S.tr || {}), ...r };
        if (Object.keys(r).length) S.trTries = 0;
        document.querySelectorAll("[data-fr]").forEach((el) => {
          const fr = S.tr[el.dataset.fr];
          if (fr) el.querySelector(".frv").textContent = fr;
        });
      })
      .catch(() => {})
      .finally(() => {
        S.trLoading = false;
        if ([...document.querySelectorAll("[data-fr]")].some((el) => !S.tr?.[el.dataset.fr])) setTimeout(afterRenderTr, 1500);
      });
  }
  // remettre les chronos en route
  document.querySelectorAll("[data-timer]").forEach((el) => {
    const end = Number(sessionStorage.getItem("timer_" + el.dataset.timer) || 0);
    if (end) tick(el, end);
  });
}
function afterRenderTr() {
  if (document.querySelector("[data-fr]")) afterRender();
}
function tick(el, end) {
  const draw = () => {
    const s = Math.max(0, Math.round((end - Date.now()) / 1000));
    el.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    if (!s) {
      el.textContent = "00:00";
      clearInterval(timerInt);
    }
  };
  draw();
  clearInterval(timerInt);
  timerInt = setInterval(draw, 1000);
}

// ------------------------------------------------------------ actions
const ACT = {
  myPassword() {
    modal(`<h3>Changer mon mot de passe</h3><form id="pwform"><input type="text" name="username" autocomplete="username" value="${esc(S.data.me.name)}" hidden />
      <label class="f" for="pw-cur">Mot de passe actuel</label><input id="pw-cur" type="password" autocomplete="current-password" required />
      <label class="f" for="pw-new">Nouveau mot de passe</label><input id="pw-new" type="password" autocomplete="new-password" required />
      <label class="f" for="pw-new2">Encore une fois</label><input id="pw-new2" type="password" autocomplete="new-password" required />
      <p class="muted">8 caractères minimum, pas seulement des chiffres, pas ton prénom.</p>
      <button class="btn accent" type="submit">Enregistrer</button></form>`);
    $("#pw-cur").focus();
  },
  vNew() {
    S.vForm = {};
    render();
  },
  vCancel() {
    S.vForm = null;
    render();
  },
  vEdit(b) {
    const e = S.data.vault.entries.find((x) => x.id === b.dataset.id);
    if (!e) return;
    S.vForm = { ...e };
    render();
    window.scrollTo(0, 0);
  },
  async vSave(b) {
    const v = (k) => $(`[data-v="${k}"]`);
    const body = { id: S.vForm.id, title: v("title").value, login: v("login").value, url: v("url").value, cat: v("cat").value, private: v("private").checked };
    // en modification, un champ secret laisse vide garde la valeur actuelle
    for (const k of ["password", "twofa", "note"]) if (v(k).value || !S.vForm.id) body[k] = v(k).value;
    if (body.twofa && !cleanTotpC(body.twofa)) return toast("Clé 2FA invalide : colle la clé (lettres et chiffres) ou le lien otpauth://.", true);
    await run(b, async () => {
      S.data.vault = await api("vault/save", body);
      S.vForm = null;
      S.vShown = {};
      render();
      toast("Accès enregistré");
    });
  },
  async vShow(b) {
    const k = b.dataset.id + ":" + b.dataset.f;
    S.vShown = S.vShown || {};
    if (S.vShown[k] != null) {
      delete S.vShown[k];
      return render();
    }
    await run(b, async () => {
      S.vShown[k] = (await api("vault/reveal", { id: b.dataset.id, field: b.dataset.f })).value;
      render();
      // masque tout seul au bout de 30 s
      setTimeout(() => { if (S.vShown && S.vShown[k] != null) { delete S.vShown[k]; if (S.tab === "vault") render(); } }, 30000);
    });
  },
  async vCopy(b) {
    await run(b, async () => {
      copy((await api("vault/reveal", { id: b.dataset.id, field: b.dataset.f })).value);
    });
  },
  async vCode(b) {
    await run(b, async () => {
      const sec = cleanTotpC((await api("vault/reveal", { id: b.dataset.id, field: "twofa" })).value);
      if (!sec) throw new Error("Clé 2FA invalide dans le coffre.");
      const code = await totpCode(sec);
      copy(code);
      toast(`Code 2FA ${code} copié (valable ${30 - (Math.floor(Date.now() / 1000) % 30)} s)`);
    });
  },
  async vDel(b) {
    if (!confirmTwice(b)) return;
    await run(b, async () => {
      S.data.vault = await api("vault/delete", { id: b.dataset.id });
      render();
      toast("Accès supprimé");
    });
  },
  cKind(b) {
    readCForm();
    S.cForm.kind = b.dataset.k;
    S.cForm.cat = "";
    if (b.dataset.k === "gain") S.cForm.monthly = false;
    render();
  },
  cCancel() {
    S.cForm = null;
    render();
  },
  async cSave(b) {
    readCForm();
    await run(b, async () => {
      const f = S.cForm;
      S.data.compta = await api("compta/entry", { ...f, cat: f.cat || (S.data.compta.cats[f.kind] || [])[0] });
      const keep = { kind: f.kind, date: f.date, currency: f.currency, paidBy: f.paidBy, forWho: "50/50" };
      S.cForm = keep;
      render();
      toast(f.id ? "Ligne modifiée" : f.kind === "gain" ? "Gain ajouté" : "Dépense ajoutée");
    });
  },
  cEdit(b) {
    const e = S.data.compta.entries.find((x) => x.id === b.dataset.id);
    if (!e) return;
    S.cForm = { id: e.id, kind: e.kind, date: e.date, amount: String(e.amountCents / 100).replace(".", ","), currency: e.currency, cat: e.cat, label: e.label, paidBy: e.paidBy, forWho: e.forWho, monthly: !!e.monthly };
    render();
    window.scrollTo(0, 0);
  },
  async cDel(b) {
    if (!confirmTwice(b)) return;
    await run(b, async () => {
      S.data.compta = await api("compta/delete", { id: b.dataset.id });
      if (S.cForm && S.cForm.id === b.dataset.id) S.cForm = null;
      render();
      toast("Ligne supprimée");
    });
  },
  async cRate(b) {
    await run(b, async () => {
      S.data.compta = await api("compta/settings", { usdRate: $("[data-cusd]").value });
      render();
      toast("Taux fixé à la main");
    });
  },
  async cRateAuto(b) {
    await run(b, async () => {
      S.data.compta = await api("compta/settings", { auto: true });
      render();
      toast("Taux du jour remis");
    });
  },
  async nsfwScanAll(b) {
    await run(b, async () => {
      const todo = S.data.media.filter((m) => !m.nsfwV);
      let n = 0, blocked = 0, fails = 0;
      for (const m of todo) {
        b.innerHTML = `<span class="spin"></span> ${++n}/${todo.length}`;
        const nsfw = await nsfwScan(`/api/media/${m.id}`);
        if (!nsfw) { fails++; continue; }
        const r = await api(`media/${m.id}/nsfw`, { nsfw });
        if (r.nsfwV === "bloquee") blocked++;
      }
      await refresh();
      toast(`${n - fails} photo(s) scannée(s)` + (blocked ? ` · ${blocked} bloquée(s) pour nudité` : "") + (fails ? ` · ${fails} pas lue(s)` : ""), !!(blocked || fails));
    });
  },
  async nsfwAllow(b) {
    await run(b, async () => {
      await api(`media/${b.dataset.id}/nsfw`, { allow: b.dataset.v === "1" });
      await refresh();
      toast(b.dataset.v === "1" ? "Photo autorisée" : "Photo bloquée");
    });
  },
  copy: (b) => copy(b.dataset.v),
  async followersSync(b) {
    await run(b, async () => {
      const r = await api("metricool/followers", {});
      const ok = r.results.filter((x) => x.followers !== undefined);
      const ko = r.results.filter((x) => x.error);
      toast(`${ok.length} compte(s) mis à jour` + (ko.length ? ` · ${ko.length} erreur(s) : ${ko[0].error || ko[0].sample}` : ""), !!ko.length);
      await refresh();
    });
  },
  async copyTotp(b) {
    const sec = totpSecret(b.dataset.id);
    if (!sec) return toast("Colle d'abord la clé 2FA du compte.", true);
    const code = await totpCode(sec);
    copy(code);
    toast(`Code 2FA ${code} copié (valable ${30 - (Math.floor(Date.now() / 1000) % 30)} s)`);
  },
  help(b) {
    const k = b.dataset.k;
    const h = helpData()[k];
    if (!h) return;
    const v = helpVideo(k);
    modal(`<h3>${esc(h.t)}</h3>${v ? videoEmbed(v) : ""}<ol class="helpsteps">${h.more.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>${h.trap ? `<div class="alert c-red"><b>Piège</b> : ${esc(h.trap)}</div>` : ""}<p class="muted">Tu bloques encore ? Écris à ton manager avec une capture d'écran.</p>`);
    api("help/seen", { k }).catch(() => {});
  },
  closeModal,
  logout,
  rotateGuard(b) {
    if (!creating()) return ACT.rotate(b);
    modal(`<h3>Un compte est en cours de création</h3><p>Si tu changes l'IP maintenant, Threads voit l'IP sauter en pleine inscription et demande une vérification. Le compte est presque toujours perdu.</p>
      <p><b>Le point gris n'est pas un problème</b> : l'IP marche toujours. Il veut juste dire qu'elle a plus de 15 minutes.</p>
      <p>Change l'IP seulement pour <b>commencer un nouveau compte</b> (après « Non, ça n'a pas marché »).</p>
      <div class="row" style="margin-top:14px"><button class="btn" data-act="closeModal">Garder cette IP</button><button class="btn light" data-act="rotateForce" data-wait="Changement de l'IP...">Changer quand même</button></div>`);
  },
  async rotateForce(b) {
    closeModal();
    await ACT.rotate(b);
  },
  // IP grillée (datacenter, proxy/VPN, déjà utilisée) : on rechange tout seul, 2 fois max (8 nov.)
  async rotate(b) {
    await run(b, async () => {
      let r, tries = 0;
      for (;;) {
        r = await rotateOnce(b);
        S.data.lastIp = r;
        if (!r.bad || !r.retryOk || tries >= 2) break;
        tries++;
        b.innerHTML = `<span class="spin"></span> ${esc(r.bad)} : je rechange (${tries}/2)`;
      }
      if (!r.bad) toast(`Nouvelle IP ${r.ip} ${r.country || ""}${r.q ? " · " + r.q.why.toLowerCase() : ""}${tries ? ` (${tries} IP grillée(s) sautée(s))` : ""}`);
      else if (!r.retryOk) toast(`${r.bad}. Rechange-la dans 5 min.`, true);
      else toast(`${r.bad}, 3 fois de suite. Réessaie dans 1 min, et préviens Awen si ça recommence.`, true);
      await refresh();
    });
  },
  wizNext() {
    const w = S.wiz;
    readWizFields();
    if (w.step === 2) {
      const gp = String(w.f.geelarkProfile || "").trim().toLowerCase();
      if (!gp) return toast(isAds() ? "Écris le nom du nouveau profil AdsPower." : "Écris le nom du nouveau téléphone GeeLark.", true);
      const used = (S.data.geelarkBurned || []).includes(gp) || S.data.accounts.some((a) => String(a.geelarkProfile || "").trim().toLowerCase() === gp);
      if (used) return toast(isAds() ? "Ce nom de profil a déjà servi. Crée un NOUVEAU profil dans AdsPower et donne-lui un autre nom." : "Ce téléphone GeeLark a déjà servi. Crée un NOUVEAU téléphone dans GeeLark et donne-lui un autre nom.", true);
    }
    if (w.kind === "have" && w.step === 2 && !w.f.stockId && S.data.stock?.dispo) {
      w.step = 3;
      render();
      return ACT.stockTake(null);
    }
    if (w.kind === "have" && w.step === 3) {
      if (!w.f.pseudo || !w.f.password) return toast("Mets l'identifiant et le mot de passe.", true);
      if (w.f.totp && !cleanTotpC(w.f.totp)) return toast("Clé 2FA invalide : colle la clé reçue avec le compte (lettres et chiffres).", true);
      w.f.pseudo = w.f.pseudo.replace(/^@/, "");
      w.step++;
      return render();
    }
    if (w.step === 3 && !w.f.phone && !w.f.email) return toast("Prends un e-mail ou un numéro.", true);
    if (w.step === 4 && (!w.f.pseudo || !w.f.password)) return toast("Mets le pseudo et le mot de passe.", true);
    w.step++;
    render();
  },
  usePseudo() {
    readWizFields();
    S.wiz.f.pseudo = S.wiz.pseudoPick;
    render();
  },
  otherPseudo() {
    readWizFields();
    const bank = (S.data.settings.pseudoBank || []).filter((x) => x !== S.wiz.pseudoPick);
    if (bank.length) S.wiz.pseudoPick = bank[Math.floor(Math.random() * bank.length)];
    render();
  },
  wizBack() {
    readWizFields();
    S.wiz.step = Math.max(1, S.wiz.step - 1);
    render();
  },
  wizReset() {
    S.wiz = { step: 1, f: {} };
    render();
  },
  wizDomain(b) {
    readWizFields();
    S.wiz.f.linkDomain = b.dataset.v;
    render();
  },
  genPass() {
    readWizFields();
    S.wiz.f.password = genPass();
    render();
  },
  async wizCreate(b) {
    const po = document.querySelector("[data-passok]");
    if (po && !po.checked) return toast("Coche d'abord : j'ai collé exactement ce mot de passe dans Instagram.", true);
    await run(b, async () => {
      const a = await api("accounts/create", { ...S.wiz.f, bought: S.wiz.kind === "have" || !!S.wiz.f.stockId });
      toast(`@${a.pseudo} enregistré` + (a.link ? " · lien " + a.link : a.linkNote ? " · lien non créé : " + a.linkNote : ""), !!a.linkNote);
      S.wiz = { step: 6, f: {}, createdId: a.id };
      await refresh();
    });
  },
  wizFail() {
    const other = prof() === "uk" ? "France" : "UK";
    if (S.wiz.kind === "have") return ACT.boughtFail();
    modal(`<h3>Ça n'a pas marché ?</h3><p>Pas grave. On note et on recommence.</p>
      <label class="f">Pourquoi ?</label><select id="failwhy"><option>« Try again later » (limite Instagram)</option><option>Compte bloqué direct</option><option>Demande de vérification</option><option>Code jamais reçu</option><option>Numéro ou e-mail refusé</option><option>Autre</option></select>
      <div class="alert c-yellow" style="margin-top:12px"><b>Avant de recommencer :</b><br>1. Supprime ce ${devW()}${S.wiz.f.geelarkProfile ? ` (« ${esc(S.wiz.f.geelarkProfile)} »)` : ""} : il est grillé pour Instagram.<br>2. Crée un <b>nouveau</b> ${devW()}${isAds() ? " (autre nom)" : ""}.<br>3. Si c'était « Try again later » : Instagram bloque les inscriptions sur ce proxy pendant quelques heures. ${ukReady() ? `Passe sur <b>${other}</b> à l'étape 1.` : "Fais une pause et réessaie plus tard."}</div>
      <button class="btn big bad" style="margin-top:14px" data-act="wizFailSend">Noter et recommencer</button>`);
  },
  async wizFailSend(b) {
    const why = $("#failwhy").value;
    await run(b, async () => {
      await api("accounts/failed", { bought: S.wiz.kind === "have", stockId: S.wiz.f.stockId || "", phone: S.wiz.f.phone || S.wiz.f.email || S.wiz.f.pseudo || "", smsId: S.wiz.f.smsId || "", emailId: S.wiz.f.emailId || "", geelarkProfile: S.wiz.f.geelarkProfile || "", reason: $("#failwhy").value });
      closeModal();
      // jamais le meme telephone GeeLark apres un echec ; on reste sur le meme type (achete / nouveau)
      S.wiz = { step: 1, f: {}, kind: S.wiz.kind };
      await refresh();
      toast("Noté. Change l'IP et on recommence");
    });
  },
  startTimer(b) {
    const end = Date.now() + (Number(S.data.settings.warmupMinutes) || 10) * 60e3;
    sessionStorage.setItem("timer_" + b.dataset.id, end);
    tick($(`[data-timer="${b.dataset.id}"]`), end);
  },
  async warmupDone(b) {
    const boxes = [...document.querySelectorAll(`[data-wcheck="${b.dataset.id}"] input`)];
    if (boxes.some((x) => !x.checked)) return toast("Coche toutes les cases d'abord.", true);
    const npEl = $(`[data-newpseudo="${b.dataset.id}"]`);
    const newPseudo = npEl ? npEl.value.trim().replace(/^@/, "").toLowerCase() : "";
    if (npEl && !/^[a-z0-9._]{3,30}$/.test(newPseudo)) return toast("Mets le nouveau pseudo d'abord (minuscules, chiffres, point, tiret bas).", true);
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/warmup`, npEl ? { newPseudo } : {});
      sessionStorage.removeItem("timer_" + b.dataset.id);
      toast("Warm-up validé. Place au setup.");
      if (S.wiz?.step === 6) S.wiz = { step: 1, f: {} };
      await refresh();
      S.setup = { id: b.dataset.id };
      S.tab = "setup";
      render();
    });
  },
  npOther(b) {
    const a = acc(b.dataset.id);
    const bank = (S.data.settings.pseudoBank || []).filter((x) => x !== S.np?.[a.id]);
    if (!bank.length) return toast("Plus de pseudo dans la banque : écris-en un toi-même.", true);
    S.np[a.id] = bank[Math.floor(Math.random() * bank.length)];
    delete S.np[a.id + "_own"];
    const el = $(`[data-newpseudo="${a.id}"]`);
    if (el) el.value = S.np[a.id];
  },
  npCopy(b) {
    copy($(`[data-newpseudo="${b.dataset.id}"]`)?.value || "");
  },
  async npTaken(b) {
    const a = acc(b.dataset.id);
    const bank = (S.data.settings.pseudoBank || []).filter((x) => x !== a.newPseudo);
    if (!bank.length) return toast("Plus de pseudo dans la banque. Préviens Awen ou Bilot.", true);
    await run(b, async () => {
      await api(`accounts/${a.id}/edit`, { newPseudo: bank[Math.floor(Math.random() * bank.length)] });
      await refresh();
      toast("Nouveau pseudo : @" + acc(a.id).newPseudo);
    });
  },
  startSetup(b) {
    S.setup = { id: b.dataset.id };
    S.tab = "setup";
    render();
  },
  setupCancel() {
    S.setup = null;
    render();
  },
  otherPfp() {
    const pfps = S.data.media.filter((m) => m.kind === "pfp" && usable(m));
    S.setup.pfp = pfps[Math.floor(Math.random() * pfps.length)]?.id;
    render();
  },
  otherBio() {
    const st = S.data.settings;
    const strat = acc(S.setup.id)?.strategy || "epingle";
    const bios = ((st.bioBank && st.bioBank[strat]) || []).filter((x) => x !== S.setup.bioPick);
    if (!bios.length) return toast("Pas d'autre bio dans cette banque.", true);
    S.setup.bio = S.setup.bioPick = bios[Math.floor(Math.random() * bios.length)];
    render();
  },
  copyBio() {
    copy($("[data-setupbio]").value);
  },
  async setupDone(b) {
    if ([...document.querySelectorAll("[data-scheck] input")].some((x) => !x.checked)) return toast("Coche toutes les cases d'abord.", true);
    if (!$("[data-setupbio]").value.trim()) return toast("Mets une bio d'abord.", true);
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/setup`, { bio: $("[data-setupbio]").value, bioPick: S.setup?.bioPick || "" });
      S.setup = null;
      let msg = "Setup fini ! Prochaine étape : Metricool.";
      if (S.data.configured.metricool) {
        try {
          await api(`accounts/${b.dataset.id}/mcconnect`, {});
          msg = "Setup fini ! Marque Metricool créée : connecte Threads.";
        } catch (e) {
          msg = "Setup fini. Metricool : " + e.message;
        }
      }
      toast(msg);
      S.tab = "metricool";
      await refresh();
    });
  },
  copyField(b) {
    const el = document.querySelector(`[data-f="${b.dataset.v}"]`);
    const v = el ? el.value.trim().replace(b.dataset.v === "pseudo" ? /^@/ : /^$/, "") : "";
    if (!v) return toast("Champ vide : colle d'abord l'info du compte.", true);
    copy(v);
  },
  async stockTake(b) {
    await run(b, async () => {
      readWizFields();
      const it = await api("stock/take", {});
      Object.assign(S.wiz.f, stockFill(it));
      toast(`Compte @${it.user} pris : tout est rempli`);
      await refresh();
    });
  },
  stockNextAsk() {
    readWizFields();
    ACT.boughtFail();
  },
  // compte achete qui ne marche pas : un seul choix clair, gros boutons (plus de liste avec un choix par defaut)
  boughtFail() {
    readWizFields();
    const fromStock = !!S.wiz.f.stockId;
    const gp = S.wiz.f.geelarkProfile ? ` (« ${esc(S.wiz.f.geelarkProfile)} »)` : "";
    const NEWDEV = isAds() ? "Nouveau profil AdsPower" : "Nouveau téléphone GeeLark";
    const SAMEDEV = isAds() ? "Même profil" : "Même téléphone";
    const opt = (k, title, sub) => `<button class="btn light failopt" data-act="boughtFailPick" data-k="${k}" style="text-align:left;display:block;width:100%"><b>${title}</b><br><small class="muted">${sub}</small></button>`;
    modal(`<h3>Qu'est-ce qui ne va pas avec @${esc(S.wiz.f.pseudo || "ce compte")} ?</h3>
      <div class="col" style="display:grid;gap:8px;margin-top:10px">
      ${opt("ban", "Compte suspendu / banni", `« Nous avons suspendu votre compte », « Compte désactivé », « Faire appel ». ${NEWDEV} et nouvelle IP.`)}
      ${opt("pass", "Mot de passe refusé", `« Mot de passe incorrect ». ${SAMEDEV}, compte suivant.`)}
      ${opt("2fa", "Code 2FA refusé", `Le code à 6 chiffres ne passe pas. ${SAMEDEV}, compte suivant.`)}
      ${opt("verif", "Demande de vérification", `Selfie, e-mail, numéro à confirmer. ${NEWDEV} et nouvelle IP.`)}
      ${fromStock ? opt("autre", "Autre souci", `Le compte retourne à la fin du stock. ${SAMEDEV}, compte suivant.`) : opt("autre", "Autre souci", `${NEWDEV} et nouvelle IP.`)}
      </div>
      <p class="muted" style="margin-top:10px">${NEWDEV} : supprime l'ancien${gp} dans ${isAds() ? "AdsPower" : "GeeLark"} avant d'en créer un.</p>`);
  },
  async boughtFailPick(b) {
    const k = b.dataset.k;
    const w = S.wiz;
    const label = { ban: "Compte suspendu / banni", pass: "Mot de passe refusé", "2fa": "Code 2FA refusé", verif: "Demande de vérification", autre: "Autre souci" }[k];
    // banni ou verification : Meta a vu ce telephone + cette IP avec ce compte, on ne les reutilise pas
    const burn = k === "ban" || k === "verif" || (k === "autre" && !w.f.stockId);
    await run(b, async () => {
      let next = null;
      if (w.f.stockId && k !== "verif") {
        const r = await api("stock/next", { id: w.f.stockId, reason: label, scam: k !== "autre", burn, geelarkProfile: w.f.geelarkProfile || "" });
        next = r.next;
      } else {
        await api("accounts/failed", { bought: true, stockId: w.f.stockId || "", phone: w.f.pseudo || "", geelarkProfile: w.f.geelarkProfile || "", reason: label });
      }
      closeModal();
      if (burn) {
        S.wiz = { step: 1, f: {}, kind: "have" };
        await refresh();
        toast(next ? `Noté. Supprime ce ${devW()}, change l'IP. Compte suivant prêt : @${next.user}` : `Noté. Supprime ce ${devW()} et change l'IP`, !next && !!w.f.stockId);
        return;
      }
      for (const x of ["stockId", "stockOrder", "pseudo", "password", "totp", "email", "emailPassword"]) delete w.f[x];
      if (next) Object.assign(w.f, stockFill(next));
      w.step = 3;
      await refresh();
      toast(next ? `Nouveau compte : @${next.user}. Même téléphone, connecte-le.` : "Plus d'autre compte en stock. Préviens Awen.", !next);
    });
  },
  async stockNext(b) {
    const w = S.wiz;
    await run(b, async () => {
      const r = await api("stock/next", { id: w.f.stockId, reason: b.dataset.r, scam: b.dataset.scam === "1" });
      closeModal();
      for (const k of ["stockId", "stockOrder", "pseudo", "password", "totp", "email", "emailPassword"]) delete w.f[k];
      if (r.next) {
        Object.assign(w.f, stockFill(r.next));
        toast(`Nouveau compte : @${r.next.user}. Même téléphone, connecte-le.`);
      } else toast("Plus d'autre compte en stock. Préviens Awen.", true);
      w.step = 3;
      await refresh();
    });
  },
  async stockRelease(b) {
    await run(b, async () => {
      await api("stock/release", { id: S.wiz.f.stockId });
      for (const k of ["stockId", "stockOrder", "pseudo", "password", "totp"]) delete S.wiz.f[k];
      toast("Compte rendu au stock");
      await refresh();
    });
  },
  async transferCreate(b) {
    await run(b, async () => {
      const r = await api("transfer/create", {});
      S.transferCode = r.code;
      render();
      toast("Code créé, valable 15 min");
    });
  },
  async stockImport(b) {
    const ta = $('[data-set="stockText"]');
    const files = [...($("#stockFiles")?.files || [])];
    let text = ta.value;
    for (const f of files) text += "\n" + (await f.text());
    if (!text.trim()) return toast("Colle la liste ou choisis les fichiers .txt.", true);
    await run(b, async () => {
      const lot = {};
      $$("[data-lot]").forEach((i) => (lot[i.dataset.lot] = i.value));
      const r = await api("stock/import", { text, lot });
      toast(`${r.added} compte(s) ajouté(s)${r.lot ? ` dans « ${r.lot} »` : ""}${r.skipped ? `, ${r.skipped} déjà connu(s)` : ""} · ${r.dispo} en stock`);
      ta.value = "";
      $$("[data-lot]").forEach((i) => { if (i.tagName !== "SELECT") i.value = ""; });
      await refresh();
    });
  },
  lotEdit(b) {
    const l = (S.data.lots || []).find((x) => x.key === b.dataset.k);
    if (!l) return;
    const f = (k, lab, v, ph = "") => `<label class="f">${lab}</label><input data-lote="${k}" value="${esc(v ?? "")}" placeholder="${ph}" />`;
    modal(`<h3>${esc(l.name)}</h3>
      ${f("name", "Nom du lot", l.name)}${f("supplier", "Fournisseur", l.supplier, "StoneBarracuda")}${f("supplierUrl", "Lien du fournisseur", l.supplierUrl, "https://...")}
      ${f("productUrl", "Lien de l'annonce", l.productUrl, "https://...")}${f("product", "Annonce", l.product)}
      <div class="grid2"><div>${f("unitPrice", "Prix par compte", l.unitPrice || "")}</div><div><label class="f">Devise</label><select data-lote="currency">${["RUB", "EUR", "USD"].map((c) => `<option value="${c}" ${l.currency === c ? "selected" : ""}>${{ RUB: "Roubles", EUR: "Euros", USD: "Dollars" }[c]}</option>`).join("")}</select></div></div>
      ${f("total", "Total payé (vide = prix × nombre)", l.total || "")}${f("note", "Note", l.note)}
      <div class="row" style="margin-top:12px;gap:8px"><button class="btn" data-act="lotSave" data-k="${esc(l.key)}" data-wait="...">Enregistrer</button><button class="btn light" data-act="closeModal">Annuler</button></div>`);
  },
  async lotSave(b) {
    const body = { key: b.dataset.k };
    $$("[data-lote]").forEach((i) => (body[i.dataset.lote] = i.value));
    await run(b, async () => {
      await api("lots/save", body);
      closeModal();
      toast("Lot enregistré");
      await refresh();
    });
  },
  wizKind(b) {
    readWizFields();
    S.wiz.kind = b.dataset.v === "have" ? "have" : "new";
    render();
  },
  wizMode(b) {
    readWizFields();
    S.wiz.mode = b.dataset.v;
    render();
  },
  async emailDomains(b) {
    await run(b, async () => {
      S.emailDomains = await api("email/domains");
      render();
    });
  },
  async emailBuy(b) {
    if (!S.wiz) S.wiz = { step: 1, f: {} };
    if (S.tab === "create") readWizFields();
    await run(b, async () => {
      const act = await api("email/buy", {});
      S.wiz.f.email = act.email;
      S.wiz.f.emailId = act.id;
      await refresh();
      toast(`E-mail pris : ${act.email}`);
    });
  },
  async emailCode(b) {
    await run(b, async () => {
      const act = await api(`email/${S.data.emailAct.id}/code`, {});
      if (!act.code) toast("Pas encore de code. Vérifie que tu as bien demandé le code dans Threads.", true);
      else toast("Code reçu : " + act.code);
      await refresh();
    });
  },
  async emailCancel(b) {
    await run(b, async () => {
      await api(`email/${S.data.emailAct.id}/cancel`, {});
      if (S.wiz) {
        S.wiz.f.email = "";
        S.wiz.f.emailId = "";
      }
      await refresh();
      toast("E-mail annulé et remboursé. Reprends-en un autre.");
    });
  },
  async smsPrices(b) {
    S.smsPrices = null;
    await run(b, async () => {
      S.smsPrices = await api("sms/prices");
      await loadBalances();
      render();
    });
  },
  async smsBuy(b) {
    if (S.wiz) readWizFields();
    await run(b, async () => {
      const act = await api("sms/buy", { country: Number(b.dataset.v) || 78, prov: b.dataset.prov || undefined });
      // le numero suit le compte en cours de creation, qu'il soit pris ici, dans l'onglet Numero ou a l'etape 4
      if (!S.wiz) S.wiz = { step: 1, f: {} };
      S.wiz.f.phone = act.phone;
      S.wiz.f.smsId = act.id;
      await refresh();
      toast(`Numéro pris : ${act.phone}`);
    });
  },
  async smsCode(b) {
    await run(b, async () => {
      const act = await api(`sms/${S.data.sms.id}/code`, {});
      if (!act.code) toast("Toujours rien. Patiente, ça arrive en général sous 1 à 2 minutes.", true);
      else toast("Code reçu : " + act.code);
      await refresh();
    });
  },
  async driveImport(b) {
    const link = $("[data-drivelink]").value.trim();
    const dest = $("[data-drivedest]").value;
    if (!link) return toast("Colle le lien du dossier.", true);
    await run(b, async () => {
      const list = (await api("drive/list?folder=" + encodeURIComponent(link))).filter((f) => !f.already);
      if (!list.length) return toast("Rien de nouveau dans ce dossier.");
      let ok = 0, blocked = 0;
      const fails = [];
      for (const f of list) {
        b.innerHTML = `<span class="spin"></span> ${ok + fails.length + 1}/${list.length}`;
        try {
          const r = await fetch("/api/drive/file?id=" + f.id, { headers: { authorization: "Bearer " + S.token } });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "erreur " + r.status);
          const dataUrl = await compress(await r.blob());
          const nsfw = await nsfwScan(dataUrl);
          const meta = await api("media/upload", dest === "__pfp" ? { kind: "pfp", dataUrl, filename: f.name, driveId: f.id, nsfw } : { group: dest, dataUrl, filename: f.name, driveId: f.id, nsfw });
          if (meta.nsfwV === "bloquee") blocked++;
          ok++;
        } catch (e) {
          fails.push(`${f.name} : ${e.message}`);
        }
      }
      await refresh();
      toast(`${ok} photo(s) importée(s)` + (blocked ? ` · ${blocked} bloquée(s) pour nudité` : "") + (fails.length ? ` · ${fails.length} échec(s) : ${fails[0]}` : ""), !!fails.length || !!blocked);
    });
  },
  async tinyModel(b) {
    await run(b, async () => {
      const r = await api("tiny/model", {});
      await refresh();
      toast("Lien créé : " + r.link);
    });
  },
  async tinyScan(b) {
    await run(b, async () => {
      S.tinyScan = await api("tiny/cleanup");
      render();
    });
  },
  tinyClean() {
    const n = S.tinyScan.count;
    modal(`<h3>Supprimer ${n} liens ${esc(S.tinyScan.domain)} ?</h3><p>C'est définitif : ces liens ne marcheront plus jamais. Les liens des comptes du CRM sont gardés.</p>
      <button class="btn big bad" style="margin-top:14px" data-act="tinyCleanGo" data-wait="Suppression en cours...">Oui, supprimer les ${n} liens</button>`);
  },
  async tinyCleanGo(b) {
    await run(b, async () => {
      const r = await api("tiny/cleanup", { confirm: S.tinyScan.domain });
      closeModal();
      S.tinyScan = null;
      toast(`${r.deleted} lien(s) supprimé(s)` + (r.failedCount ? ` · ${r.failedCount} échec(s) : ${r.failed[0]}` : ""), !!r.failedCount);
      render();
    });
  },
  async emailDone(b) {
    await run(b, async () => {
      await api(`email/${S.data.emailAct.id}/finish`, {});
      if (S.wiz && S.wiz.f.emailId === S.data.emailAct.id) {
        S.wiz.f.email = "";
        S.wiz.f.emailId = "";
      }
      await refresh();
      toast("E-mail fermé. Tu peux en prendre un autre.");
    });
  },
  async smsDone(b) {
    await run(b, async () => {
      await api(`sms/${S.data.sms.id}/finish`, {});
      await refresh();
      toast("Numéro fermé. Tu peux en prendre un autre.");
    });
  },
  async smsCancel(b) {
    readWizFields();
    await run(b, async () => {
      await api(`sms/${S.data.sms.id}/cancel`, {});
      S.wiz.f.phone = "";
      S.wiz.f.smsId = "";
      await refresh();
      toast("Remboursé. Prends le pays suivant.");
    });
  },
  async mcConnect(b) {
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/mcconnect`, {});
      await refresh();
      toast("Marque créée. Suis les étapes pour connecter Threads.");
    });
  },
  async mcVerify(b) {
    await run(b, async () => {
      const r = await api(`accounts/${b.dataset.id}/mcverify`, {});
      if (!r.connected) return toast("Threads n'est pas encore connecté sur Metricool. Finis les étapes puis reclique.", true);
      const p = r.plan || { created: [], problems: [] };
      await refresh();
      toast(`Threads connecté (@${r.threads}). ${p.created.length} post(s) programmé(s)` + (p.problems.length ? " · " + p.problems[0] : ""), !!p.problems.length);
    });
  },
  async loadBrands(b) {
    await run(b, async () => {
      S.brands = await api("metricool/brands");
      toast(`${S.brands.length} marque(s) trouvée(s)`);
      render();
    });
  },
  async link(b) {
    const blogId = $(`[data-brand="${b.dataset.id}"]`).value;
    if (!blogId) return toast("Choisis la marque.", true);
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/metricool`, { blogId });
      toast("Relié ! Je planifie 3 jours...");
      const r = await api("metricool/plan", { accountId: b.dataset.id, days: 3 });
      toast(`${r.created.length} post(s) programmé(s)` + (r.problems.length ? " · " + r.problems[0] : ""), !!r.problems.length);
      S.brands = null;
      await refresh();
    });
  },
  async plan(b) {
    await run(b, async () => {
      const r = await planFull(b.dataset.id, Number(b.dataset.days) || 3, b, "", b.dataset.mode);
      await refresh();
      const a = acc(b.dataset.id);
      toast(`${r.created} post(s) programmé(s)` + (a?.plannedUntil ? ` · prévu jusqu'au ${a.plannedUntil}` : "") + (r.problems.length ? " · " + r.problems[0] : ""), !!r.problems.length);
    });
  },
  async postsSync(b) {
    await run(b, async () => {
      const r = await api("posts/sync", {});
      await refresh();
      toast(`Vérifié : ${r.accounts} compte(s), ${r.changed} post(s) mis à jour` + (r.errors.length ? " · " + r.errors[0] : ""), !!r.errors.length);
    });
  },
  dayPosts(b) {
    const a = acc(b.dataset.id);
    const now = Date.now();
    const ps = S.data.posts.filter((p) => p.accountId === a.id && p.day === b.dataset.v && p.status !== "annule").sort((x, y) => (x.at < y.at ? -1 : 1));
    const lab = { publie: ["c-green", "Publié"], erreur: ["c-red", "Erreur"], programme: ["c-blue", "Prévu"], retard: ["c-yellow", "En retard"] };
    modal(`<h3>@${esc(a.pseudo)} · ${esc(b.dataset.v)}</h3>${ps.map((p) => {
      const k = p.status === "programme" && new Date(p.at).getTime() < now - 2 * 3600e3 ? "retard" : p.status;
      const [c, l] = lab[k] || ["", k];
      const t = S.data.texts.find((x) => x.id === p.textId);
      return `<div class="card" style="margin:8px 0"><div class="row"><b>${esc((p.local || "").slice(11, 16))}</b><span class="pill ${c}">${l}</span>${p.url ? `<a class="btn sm light" href="${esc(p.url)}" target="_blank" rel="noopener">Voir le post</a>` : ""}</div>
        ${t ? `<p style="margin:8px 0 0">${esc(t.text)}</p>${t.fr ? `<p class="muted" style="margin:4px 0 0">${esc(t.fr)}</p>` : ""}` : ""}${p.mediaId ? `<div class="thumbs" style="max-width:120px;margin-top:8px"><figure><img src="/api/media/${p.mediaId}" /></figure></div>` : ""}
        ${p.error ? `<div class="alert c-red" style="margin-top:8px">${esc(p.error)}</div>` : ""}${k === "retard" ? '<div class="alert c-yellow" style="margin-top:8px">L\'heure est passée et Metricool ne l\'a pas encore publié. Clique « Vérifier sur Metricool ». Si ça reste orange : regarde si le compte doit être reconnecté.</div>' : ""}</div>`;
    }).join("")}`);
  },
  async planAll(b) {
    await run(b, async () => {
      let n = 0;
      const probs = [];
      for (const a of S.data.accounts.filter((x) => x.status === "actif" && x.blogId)) {
        try {
          const r = await planFull(a.id, Number(b.dataset.days) || 3, b, `@${a.pseudo}`);
          n += r.created;
          if (r.problems.length) probs.push(`@${a.pseudo} : ${r.problems[0]}`);
        } catch (e) {
          probs.push(`@${a.pseudo} : ${e.message}`);
        }
      }
      toast(`${n} post(s) programmé(s)` + (probs.length ? ` · ${probs.length} souci(s)` : ""), !!probs.length);
      if (probs.length) modal(`<h3>Soucis de planification</h3>${probs.map((p) => `<div class="alert c-red">${esc(p)}</div>`).join("")}`);
      await refresh();
    });
  },
  manual(b) {
    const a = acc(b.dataset.id);
    const texts = S.data.texts.filter((t) => t.group === a.group && !t.off);
    const used = new Set(S.data.posts.filter((p) => p.accountId === a.id).map((p) => p.textId));
    const t = texts.find((x) => !used.has(x.id)) || texts[0];
    const photos = S.data.media.filter((m) => m.group === a.group && m.kind !== "pfp" && usable(m));
    const m = group(a.group).withPhoto ? photos[Math.floor(Math.random() * photos.length)] : null;
    modal(`<h3>Post à la main pour @${esc(a.pseudo)}</h3><p class="muted">Si Metricool bloque : copie, colle dans Metricool, programme.</p>
      ${t ? `<div class="copyline"><span class="v" style="white-space:pre-wrap">${esc(t.text)}</span><button class="btn sm light" data-act="copy" data-v="${esc(t.text)}">Copier</button></div>${t.fr ? `<p class="muted">${esc(t.fr)}</p>` : ""}` : '<p class="muted">Plus de texte libre.</p>'}
      ${m ? `<div class="thumbs" style="max-width:220px"><figure><img src="/api/media/${m.id}" /></figure></div><a class="btn light" href="/api/media/${m.id}" download>Télécharger la photo</a>` : ""}`);
  },
  warmTip(b) {
    const a = acc(b.dataset.id);
    warmPop(`<b>@${esc(a?.pseudo || "")}</b> : à warm-up aujourd'hui<br><span>10 min · 3-4 likes · 3-4 commentaires en chinois · 2 abonnements max</span>`);
  },
  async manualDone(b) {
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/manualdone`, { textId: b.dataset.text || "", mediaId: b.dataset.media || "" });
      await refresh();
      toast("Noté pour aujourd'hui");
    });
  },
  async offMc(b) {
    const a = acc(b.dataset.id);
    if (!confirm(`Sortir @${a.pseudo} de Metricool ? Ses posts à venir sont annulés, il passe « À la main ».`)) return;
    await run(b, async () => {
      const r = await api(`accounts/${b.dataset.id}/offmc`, {});
      await refresh();
      toast(`Hors Metricool · ${r.removed} post(s) annulé(s)`);
    });
  },
  async engaged(b) {
    const followers = $(`[data-efollowers="${b.dataset.id}"]`)?.value;
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/engaged`, { followers });
      await refresh();
      toast("Engagement noté");
    });
  },
  async engageToggle(b) {
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/engage`, { on: b.dataset.v === "1" });
      await refresh();
      toast(b.dataset.v === "1" ? "Pseudo en violet : warm-up tous les jours" : "Violet enlevé");
    });
  },
  async engagePick(b) {
    await run(b, async () => {
      const r = await api("engage/pick", { n: 5 });
      await refresh();
      toast(r.picked.length ? `En violet : ${r.picked.map((p) => "@" + p).join(", ")}` : `Personne à mettre en violet (${r.total} déjà en violet, ou pas assez de comptes actifs)`, !r.picked.length);
    });
  },
  async check(b) {
    const followers = $(`[data-followers="${b.dataset.id}"]`)?.value;
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/check`, { status: b.dataset.st, followers });
      await refresh();
      toast("Noté");
    });
  },
  dead(b) {
    const a = acc(b.dataset.id);
    modal(`<h3>@${esc(a.pseudo)} a sauté ?</h3><ol><li>Le CRM annule ses posts programmés et libère sa marque Metricool tout seul.</li><li>Crée tout de suite le remplaçant : il reprend sa place, sa marque et son lien.</li></ol>
      ${videoEmbed(S.data.settings.videos?.remplacement)}<label class="f">Note <small>(facultatif)</small></label><input id="deadnote" placeholder="ex : suspendu, demande de selfie..." />
      <button class="btn big bad" style="margin-top:14px" data-act="deadConfirm" data-id="${a.id}" data-wait="...">Oui, il a sauté</button>`);
  },
  async deadConfirm(b) {
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/check`, { status: "saute", note: $("#deadnote").value });
      closeModal();
      toast("Noté. Va dans Créer pour le remplacer.");
      S.wiz = { step: 1, f: {} };
      await refresh();
    });
  },
  edit(b) {
    const a = acc(b.dataset.id);
    const fields = [["displayName", "Nom affiché (ex : XiixiChloe)"], ["pseudo", "Pseudo (connexion Threads)"], ["password", "Mot de passe"], ["phone", "Numéro"], ["email", "Email"], ["emailPassword", "Mot de passe email"], ["totp", "Clé 2FA"], ["geelarkProfile", isAds(a) ? "Profil AdsPower" : "Profil GeeLark"], ["link", "Lien"], ["notes", "Notes"]];
    modal(`<h3>${psTag(a, "span")}</h3>${fields.map(([k, l]) => k === "notes" ? `<label class="f">${l} <small>(tout ce que tu veux retenir sur ce compte)</small></label><textarea data-ed="notes">${esc(a.notes || "")}</textarea>` : `<label class="f">${l}</label><input data-ed="${k}" value="${esc(k === "displayName" ? a.displayName || nameOf(a) : a[k] || "")}" />`).join("")}
      ${isAdmin() ? `<label class="f">Groupe</label><select data-ed="group">${S.data.settings.groups.map((g) => `<option value="${g.id}" ${g.id === a.group ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select>
      <label class="f">Stratégie</label><select data-ed="strategy">${Object.entries(S.data.strategyLabels || {}).map(([k, l]) => `<option value="${k}" ${k === a.strategy ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
      <label class="f">Où vit le compte</label><select data-ed="tool"><option value="adspower" ${isAds(a) ? "selected" : ""}>Profil AdsPower</option><option value="geelark" ${isAds(a) ? "" : "selected"}>Téléphone GeeLark</option></select>
      <label class="f">Statut</label><select data-ed="status">${Object.entries(S.data.statusLabels).map(([k, l]) => `<option value="${k}" ${k === a.status ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>` : ""}
      ${totpLine(a)}<p class="muted">IP de création : ${esc(a.ip || "?")} · Marque Metricool : ${esc(a.blogId || "aucune")}</p>
      <div class="row" style="margin-top:14px"><button class="btn" data-act="saveEdit" data-id="${a.id}" data-wait="...">Enregistrer</button>${a.blogId ? `<button class="btn light" data-act="unlink" data-id="${a.id}">Délier Metricool</button>` : ""}${isAdmin() ? `<div class="spacer"></div><button class="btn sm bad" data-act="delAcc" data-id="${a.id}">Supprimer</button>` : ""}</div>`);
  },
  async saveEdit(b) {
    const body = {};
    document.querySelectorAll("[data-ed]").forEach((el) => (body[el.dataset.ed] = el.value));
    const a = acc(b.dataset.id);
    if (body.status === a.status) delete body.status;
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/edit`, body);
      closeModal();
      await refresh();
      toast("Enregistré");
    });
  },
  async unlink(b) {
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/unlink`, {});
      closeModal();
      await refresh();
      toast("Délié de Metricool");
    });
  },
  async delAcc(b) {
    if (!confirmTwice(b)) return;
    await run(b, async () => {
      await api(`accounts/${b.dataset.id}/delete`, {});
      closeModal();
      await refresh();
      toast("Supprimé");
    });
  },
  async makeLink(b) {
    await run(b, async () => {
      const r = await api(`accounts/${b.dataset.id}/makelink`, { linkDomain: b.dataset.v });
      await refresh();
      toast("Lien créé : " + r.link);
    });
  },
  async linkStats(b) {
    await run(b, async () => {
      const r = await api("links/stats", {});
      await refresh();
      toast(`${Object.keys(r.links).length} lien(s) relevé(s)` + (r.errors.length ? ` · ${r.errors.length} souci(s)` : ""), !!r.errors.length);
    });
  },
  async health(b) {
    await run(b, async () => {
      const r = await api("metricool/health", {});
      await refresh();
      toast(r.length ? `${r.length} alerte(s)` : "Tout est connecté", !!r.length);
    });
  },
  async bulk(b) {
    const g = b.dataset.g;
    const lines = $(`[data-bulk="${g}"]`).value;
    await run(b, async () => {
      const r = await api("texts/bulk", { group: g, lines });
      await refresh();
      toast(`${r.added} texte(s) ajouté(s)`);
    });
  },
  async seed(b) {
    const g = $("[data-seedgroup]").value;
    await run(b, async () => {
      const list = await (await fetch("/seed-textes.json")).json();
      const r = await api("texts/bulk", { group: g, lines: list.map((x) => `${x.text} || ${x.fr}`).join("\n") });
      await refresh();
      toast(`${r.added} texte(s) importé(s) dans ${group(g).name}`);
    });
  },
  async toggleText(b) {
    await run(b, async () => {
      await api(`texts/${b.dataset.id}/toggle`, {});
      await refresh();
    });
  },
  async delText(b) {
    if (!confirmTwice(b)) return;
    await run(b, async () => {
      await api(`texts/${b.dataset.id}/delete`, {});
      await refresh();
    });
  },
  async delMedia(b) {
    if (!confirmTwice(b)) return;
    await run(b, async () => {
      await api(`media/${b.dataset.id}/delete`, {});
      await refresh();
    });
  },
  async saveContent(b) {
    const lines = (k) => $(`[data-set="${k}"]`).value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    await run(b, async () => {
      const blocks = (sel) => $(sel).value.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
      const bioBank = { epingle: blocks('[data-bank="epingle"]'), lien: blocks('[data-bank="lien"]'), relais: blocks('[data-bank="relais"]') };
      const strategies = { epingle: Number($('[data-strat="epingle"]').value) || 0, lien: Number($('[data-strat="lien"]').value) || 0, relais: Number($('[data-strat="relais"]').value) || 0 };
      const hub = { pseudo: $('[data-hub="pseudo"]').value.trim().replace(/^@/, ""), postUrl: $('[data-hub="postUrl"]').value.trim() };
      await api("settings", { bioBank, strategies, hub, relayText: $('[data-set="relayText"]').value.trim(), warmupTargets: [...new Set($('[data-set="warmupTargets"]').value.split(/\n/).map((x) => x.trim().replace(/^.*threads\.(?:com|net)\/@?/i, "").replace(/^@/, "").replace(/[/?#].*$/, "")).filter(Boolean))], links: lines("links"), pinnedPost: $('[data-set="pinnedPost"]').value.trim(), pinnedReply: $('[data-set="pinnedReply"]').value.trim(), pseudoBank: $('[data-set="pseudoBank"]').value.split(/\n/).map((x) => x.trim()).filter(Boolean) });
      await refresh();
      toast("Enregistré");
    });
  },
  async pickProfile(b) {
    if (b.dataset.v === prof()) return;
    await run(b, async () => {
      await api("ip/profile", { profile: b.dataset.v });
      S.smsPrices = null;
      await refresh();
      toast(b.dataset.v === "uk" ? "UK choisi : change l'IP, le numéro sera UK" : "France choisie : change l'IP, le numéro sera français");
    });
  },
  async setIpProfile(b) {
    await run(b, async () => {
      await api("settings", { ipProfile: b.dataset.v });
      S.smsPrices = null;
      await refresh();
      toast(`Proxy actif : ${b.dataset.v === "uk" ? "Royaume-Uni (numéros UK)" : "France"}. La VA doit changer l'IP avant le prochain compte.`);
    });
  },
  async clearSp(b) {
    await run(b, async () => {
      await api("secrets", { clear: "spKey" });
      toast("SMSPool débranché");
      await refresh();
    });
  },
  async clearSo(b) {
    await run(b, async () => {
      await api("secrets", { clear: "soKey" });
      await api("secrets", { clear: "soUserId" });
      toast("SMSOnline effacé : retour sur Hero SMS");
      await refresh();
    });
  },
  async saveSecrets(b) {
    const body = {};
    document.querySelectorAll("[data-sec]").forEach((el) => el.value.trim() && (body[el.dataset.sec] = el.value.trim()));
    const sp = ($('[data-st="socksPort"]')?.value || "").replace(/\D/g, "");
    const spChanged = sp !== String(S.data.settings.socksPortFr || "");
    const px = {};
    document.querySelectorAll("[data-pxuk]").forEach((el) => (px[el.dataset.pxuk] = el.value.trim()));
    if (px.host || px.port || px.user || px.pass) {
      if (!px.host || !/^\d{2,5}$/.test(px.port || "")) return toast("Proxy UK : il faut au moins l'hôte et le port (un nombre).", true);
      body.proxyUk = [px.host.replace(/^https?:\/\//, "").replace(/\/.*$/, ""), px.port, px.user || "", px.pass || ""].join(":").replace(/:+$/, "");
    }
    const spUkEl = $('[data-st="socksPortUk"]');
    const spUk = (spUkEl?.value || "").replace(/\D/g, "");
    const spUkChanged = !!spUkEl && spUk !== String(S.data.settings.socksPortUk || "");
    if (!Object.keys(body).length && !spChanged && !spUkChanged) return toast("Rien à enregistrer.", true);
    await run(b, async () => {
      const proxy = body.proxy;
      const proxyUk = body.proxyUk;
      delete body.proxy;
      delete body.proxyUk;
      if (proxy || spChanged || proxyUk || spUkChanged) await api("settings", { ...(proxy ? { proxy } : {}), ...(spChanged ? { socksPort: sp } : {}), ...(proxyUk ? { proxyUk } : {}), ...(spUkChanged ? { socksPortUk: spUk } : {}) });
      if (Object.keys(body).length) await api("secrets", body);
      await refresh();
      toast("Enregistré (caché pour la sécurité)");
    });
  },
  async testMc(b) {
    await run(b, async () => {
      const r = await api("metricool/test", {});
      toast(`Metricool OK : ${r.brands} marque(s)`);
    });
  },
  async testIp(b) {
    await run(b, async () => {
      const r = await api("ip");
      toast(`Proxy OK : ${r.ip} ${r.country} ${r.city}`);
    });
  },
  async saveSettings(b) {
    const v = (k) => $(`[data-st="${k}"]`).value;
    const groups = v("groups").split(/\r?\n/).map((l) => l.split("|").map((x) => x.trim())).filter((p) => p[0]).map(([id, name, photo, color]) => ({ id: id.toLowerCase().replace(/[^a-z0-9_-]/g, ""), name: name || id, withPhoto: /^o|^y|^1|^t/i.test(photo || ""), color: color || "#eee" }));
    if (!groups.length) return toast("Il faut au moins un groupe.", true);
    const videos = {};
    document.querySelectorAll("[data-vid]").forEach((el) => (videos[el.dataset.vid] = el.value.trim()));
    const smsCountries = [...document.querySelectorAll("[data-smsc]")].filter((el) => el.checked).map((el) => Number(el.dataset.smsc));
    if (!smsCountries.length) return toast("Garde au moins un pays pour les numéros.", true);
    const body = {
      smsCountries,
      smsSiteUrl: v("smsSiteUrl").trim(),
      geelarkUrl: v("geelarkUrl").trim(),
      tool: v("tool") === "geelark" ? "geelark" : "adspower",
      metricoolUrl: v("metricoolUrl").trim(),
      timezone: v("timezone").trim(),
      postsPerDay: Number(v("postsPerDay")) || 3,
      slots: v("slots").split(",").map((x) => x.trim().padStart(5, "0")).filter(Boolean),
      jitterMin: Number(v("jitterMin")) || 0,
      reserveTarget: Number(v("reserveTarget")) || 0,
      mcSlots: v("mcSlots").trim() === "" ? 15 : Math.max(0, Number(v("mcSlots")) || 0),
      warmupMinutes: Number(v("warmupMinutes")),
      groups,
      videos,
      sopExtra: v("sopExtra"),
      model: { name: $('[data-model="name"]').value.trim(), link: $('[data-model="link"]').value.trim() },
      tinyDomain: $('[data-st="tinyDomain"]').value.trim(),
    };
    await run(b, async () => {
      await api("settings", body);
      await refresh();
      toast("Réglages enregistrés");
    });
  },
  async saveUser(b) {
    const v = (k) => $(`[data-u="${k}"]`).value.trim();
    await run(b, async () => {
      await api("users", { name: v("name"), password: $('[data-u="password"]').value, role: v("role") });
      await refresh();
      toast("Accès enregistré");
    });
  },
  async delUser(b) {
    if (!confirmTwice(b)) return;
    await run(b, async () => {
      await api("users", { name: b.dataset.name, remove: true });
      await refresh();
    });
  },
};
function readCForm() {
  if (!S.cForm) return;
  document.querySelectorAll("[data-c]").forEach((el) => (S.cForm[el.dataset.c] = el.type === "checkbox" ? el.checked : el.value.trim()));
}
function confirmTwice(b) {
  if (b.dataset.armed) return true;
  b.dataset.armed = "1";
  const old = b.textContent;
  b.textContent = "Sûr ?";
  setTimeout(() => {
    delete b.dataset.armed;
    if (document.body.contains(b)) b.textContent = old;
  }, 3000);
  return false;
}
function readWizFields() {
  document.querySelectorAll("[data-f]").forEach((el) => (S.wiz.f[el.dataset.f] = el.value.trim()));
}

// ------------------------------------------------------------ evenements
document.addEventListener("click", async (e) => {
  const tabB = e.target.closest("[data-tab]");
  if (tabB) {
    S.tab = tabB.dataset.tab;
    localStorage.setItem("hq_tab", S.tab);
    window.scrollTo(0, 0);
    return render();
  }
  const fB = e.target.closest("[data-filter]");
  if (fB) {
    S.filter = fB.dataset.filter;
    return render();
  }
  const a = e.target.closest("[data-act]");
  if (a && ACT[a.dataset.act]) {
    e.preventDefault();
    ACT[a.dataset.act](a);
  }
  if (e.target.id === "modal") closeModal();
});
// garde les guides ouverts/fermes d'un rendu a l'autre
document.addEventListener("toggle", (e) => {
  const k = e.target?.dataset?.sop;
  if (!k) return;
  if (!S.sopOpen) S.sopOpen = new Set([...document.querySelectorAll("details[data-sop][open]")].map((d) => d.dataset.sop));
  e.target.open ? S.sopOpen.add(k) : S.sopOpen.delete(k);
}, true);
document.addEventListener("input", (e) => {
  // on garde chaque champ de l'assistant en mémoire à chaque frappe (pas seulement au clic suivant)
  if (e.target.matches("[data-f]") && S.wiz) S.wiz.f[e.target.dataset.f] = e.target.value.trim();
  if (e.target.matches("[data-newpseudo]")) {
    S.np = S.np || {};
    S.np[e.target.dataset.newpseudo] = e.target.value.trim();
    S.np[e.target.dataset.newpseudo + "_own"] = true;
  }
  if (e.target.matches("[data-vsearch]")) {
    S.vSearch = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const el = $("[data-vsearch]");
    el.focus();
    el.setSelectionRange(pos, pos);
  }
  if (e.target.matches("[data-search]")) {
    S.search = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const el = $("[data-search]");
    el.focus();
    el.setSelectionRange(pos, pos);
  }
});
document.addEventListener("change", async (e) => {
  if (e.target.matches("[data-cmonth]")) {
    readCForm();
    S.cMonth = e.target.value;
    return render();
  }
  if (e.target.matches("[data-c]") && e.target.tagName === "SELECT") {
    readCForm();
    return render();
  }
  if (e.target.matches("[data-logfilter]")) {
    S.logFilter = e.target.value;
    return render();
  }
  if (e.target.matches("[data-upload]")) {
    const g = e.target.dataset.upload;
    const files = [...e.target.files];
    toast(`Envoi de ${files.length} photo(s)...`);
    let ok = 0, blocked = 0;
    for (const f of files) {
      try {
        const dataUrl = await compress(f);
        const nsfw = await nsfwScan(dataUrl);
        const meta = await api("media/upload", g === "__pfp" ? { kind: "pfp", dataUrl, filename: f.name, nsfw } : { group: g, dataUrl, filename: f.name, nsfw });
        if (meta.nsfwV === "bloquee") blocked++;
        ok++;
      } catch (err) {
        toast(`${f.name} : ${err.message}`, true);
      }
    }
    await refresh();
    toast(`${ok} photo(s) ajoutée(s)` + (blocked ? ` · ${blocked} bloquée(s) pour nudité` : ""), !!blocked);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeModal();
});
document.addEventListener("submit", async (e) => {
  if (e.target.id === "loginform") {
    e.preventDefault();
    const btn = e.target.querySelector("button[type=submit]");
    const name = $("#lg-name").value.trim();
    await run(btn, async () => {
      const r = await api("login", { name, password: $("#lg-pass").value });
      try { localStorage.setItem("hq_last", r.user.name); } catch {}
      S.token = r.token;
      localStorage.setItem("hq_token", r.token);
      S.firstRun = false;
      await refresh();
    });
    if (!S.data && $("#lg-pass")) { $("#lg-pass").value = ""; $("#lg-pass").focus(); }
  }
  if (e.target.id === "mustform") {
    e.preventDefault();
    await run(e.target.querySelector("button[type=submit]"), async () => {
      await changePassword($("#mc-cur").value, $("#mc-new").value, $("#mc-new2").value);
      await refresh();
      toast("Mot de passe enregistré");
    });
  }
  if (e.target.id === "pwform") {
    e.preventDefault();
    await run(e.target.querySelector("button[type=submit]"), async () => {
      await changePassword($("#pw-cur").value, $("#pw-new").value, $("#pw-new2").value);
      closeModal();
      toast("Mot de passe changé");
    });
  }
});

// ------------------------------------------------------------ demarrage
(async () => {
  try {
    if (S.token) await refresh();
    else {
      S.firstRun = (await api("status")).firstRun;
      render();
    }
  } catch {
    try {
      S.firstRun = (await api("status")).firstRun;
    } catch {}
    render();
  }
  // nouvelle version du CRM ? verifiee chaque minute sur tous les onglets (le rafraichissement ci-dessous
  // saute warm-up / setup / creation, la ou la VA passe ses journees)
  const checkBuild = async () => {
    try {
      const b = (await api("status")).build || "";
      if (!b || !S.build || b === S.build) return;
      const busy = creating() || S.busy || !$("#modal").classList.contains("hidden") || document.activeElement?.matches("input,textarea,select");
      if (!busy) return location.reload();
      if (!S.updateWarned) { S.updateWarned = true; toast("Nouvelle version du CRM : appuie sur Ctrl + F5 dès que tu as fini ce compte.", true); }
    } catch {}
  };
  setInterval(checkBuild, 60000);
  window.addEventListener("focus", checkBuild);
  // rafraichit les compteurs chaque minute, mais jamais au milieu d'un assistant ou d'une saisie
  setInterval(() => {
    const working = ["create", "warmup", "setup", "content", "settings", "compta", "vault"].includes(S.tab) || S.setup;
    // une video en lecture (ou en plein ecran) ne doit jamais etre coupee par le rafraichissement
    const watching = document.fullscreenElement || [...document.querySelectorAll("video")].some((v) => !v.paused && !v.ended);
    if (S.token && S.data && !S.busy && !working && !watching && $("#modal").classList.contains("hidden") && !document.activeElement?.matches("input,textarea,select")) refresh().catch(() => {});
  }, 60000);
})();
