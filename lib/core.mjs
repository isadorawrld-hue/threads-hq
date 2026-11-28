// Coeur du CRM : toutes les routes /api/*.
// Le stockage et le reseau sont injectes (Netlify Blobs en prod, memoire en test).

const enc = new TextEncoder();
const TZ_DEFAULT = "Asia/Taipei";
const MC = "https://app.metricool.com/api";
const HERO = "https://hero-sms.com/api/v1";
// SMSOnline (premium.smsonline.cloud) : 2e fournisseur de numeros, utilise des que sa cle + userId sont dans Reglages.
// Doc : https://premium.smsonline.cloud/static/api.html (base trouvee dans le site : api-x.smsonline.cloud/v3)
const SMSO = "https://api-x.smsonline.cloud/v3";
// SMSPool (smspool.net) : 3e fournisseur. Service 457 = « Instagram / Threads ». Pays SMSPool : France 23, USA (vrais numeros) 1.
const SPOOL = "https://api.smspool.net";
const SPOOL_SVC = 457;
const SPOOL_COUNTRY = { 78: 23, 187: 1, 16: 2 };
const PROV_NAME = { smspool: "SMSPool", smsonline: "SMSOnline", hero: "Hero SMS" };
const DIAL = { 78: "33", 187: "1", 12: "1", 14: "852", 196: "65", 16: "44", 55: "886", 52: "66" };
const HAN_RE = /[\u3400-\u9fff]/;
// ------------------------------------------------------------ banque de pseudos « chloe + un mot »
// Format Threads/Instagram : minuscules, chiffres, point, tiret bas, 30 caracteres max.
// Style des pseudos taïwanais / hongkongais : pinyin redoublé, petits mots, chiffres porte-bonheur (520 = je t'aime, 1314 = pour toujours),
// dates, points et tirets bas. Toujours des chiffres : « chloe » est trop courant, un pseudo sans chiffre est souvent déjà pris.
const PSEUDO_WORDS = ["xiaoke", "keke", "baobei", "tangtang", "mimi", "qiqi", "yaya", "tingting", "xinxin", "lele", "doudou", "guaiguai", "meimei", "nannan", "yueyue", "xiaoyu", "jiajia", "zhizhi", "momo", "tutu", "zhuzhu", "miaomiao", "ruirui", "linlin", "wenwen", "yiyi", "feifei", "xixi", "nini", "pupu", "dudu", "baibai", "lulu", "bobo", "huahua", "ningning", "yuyu", "keai", "mochi", "boba", "tw", "hk", "tpe", "kh", "tc", "twn", "hkg", "mk", "taipei", "xinyi", "ximen", "tamsui", "jiufen", "monkok", "tst", "naicha", "zhenzhu", "douhua", "mangguo", "taozi", "caomei", "xiongmao", "tuzi", "maomi", "xiaomao", "xiaotu", "xiaoxiong", "tianxin", "baobao", "xiaobao", "aiai", "ai", "ling", "mei", "xiao"];
const PSEUDO_NUMS = ["520", "1314", "521", "0520", "88", "888", "66", "666", "99", "77", "1111", "0214", "1225", "0101", "0303", "0606", "0707", "0909", "1010", "1212", "2001", "2002", "2003", "2004", "02", "03", "04", "07", "13", "17", "22", "23", "25", "29", "33", "58", "68", "86", "98"];
function buildPseudoBank() {
  const out = [];
  const seen = new Set();
  let seed = 11;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const fmt = [
    (w, n) => `chloe.${w}${n}`,
    (w, n) => `chloe_${w}.${n}`,
    (w, n) => `${w}.chloe${n}`,
    (w, n) => `${w}_chloe_${n}`,
    (w, n) => `chloe${n}.${w}`,
    (w, n) => `chloe__${w}${n}`,
    (w, n) => `xiao.chloe.${w}${n}`,
    (w, n) => `chloe.${w}_${n}`,
    (w, n) => `${w}${n}.chloe`,
    (w, n) => `c.hloe.${w}${n}`,
  ];
  for (const f of fmt) for (const w of PSEUDO_WORDS) {
    for (let k = 0; k < 2; k++) {
      const p = f(w, pick(PSEUDO_NUMS)).toLowerCase();
      if (p.length <= 30 && /^[a-z0-9._]+$/.test(p) && !/\.\.|\.$|^\./.test(p) && !seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
const PSEUDO_BANK_VERSION = 2;

async function sha1(t) {
  const d = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(t));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export const SMS_COUNTRIES = [
  { id: 78, name: "France", flag: "FR", note: "en premier : même pays que le proxy" },
  { id: 187, name: "USA", flag: "US", note: "si la France ne marche pas" },
  { id: 14, name: "Hong Kong", flag: "HK", note: "souvent bloqué par Instagram" },
  { id: 196, name: "Singapour", flag: "SG", note: "en dernier" },
  { id: 16, name: "Royaume-Uni", flag: "GB", note: "avec le proxy UK" },
];
// Profils de proxy : « fr » (proxy principal) et « uk » (test du 30 oct. : proxy UK + numeros UK).
// Le profil actif decide du proxy montre a la VA, du lien de rotation, et des pays de numeros proposes.
export const IP_PROFILES = { fr: { name: "France", minRotateMin: 0 }, uk: { name: "Royaume-Uni", minRotateMin: 5, countries: [16] } };
function ipProfile(settings) {
  return settings.ipProfile === "uk" ? "uk" : "fr";
}
function activeProxy(settings, secrets = {}) {
  const k = ipProfile(settings);
  return k === "uk"
    ? { k, proxy: settings.proxyUk || "", socksPort: settings.socksPortUk || "", rotationUrl: secrets.rotationUrlUk || "" }
    : { k, proxy: settings.proxy || "", socksPort: settings.socksPort || "", rotationUrl: secrets.rotationUrl || "" };
}

export const STATUS = {
  warmup: "Warm-up en cours",
  attente_setup: "Setup à faire",
  setup_ok: "Setup fait",
  actif: "Actif sur Metricool",
  shadowban: "Shadowban",
  restreint: "Restreint",
  saute: "Sauté",
};
export const STRATEGY = {
  epingle: "Post épinglé avec le lien",
  lien: "Lien direct dans la bio",
  relais: "Relais du post épinglé du compte pivot",
};
const IP_SAVE_MAX_H = 4;
const ALIVE = ["warmup", "attente_setup", "setup_ok", "actif", "shadowban", "restreint"];

const DEFAULT_SETTINGS = {
  timezone: TZ_DEFAULT,
  postsPerDay: 3,
  slots: ["08:00", "12:30", "20:30"],
  jitterMin: 25,
  reserveTarget: 3,
  mcSlots: 15, // places Metricool pour le CRM (plan Advanced 15 marques) ; au-dela, les comptes restent « hors Metricool » (posts a la main)
  warmupMinutes: 10,
  proxy: "",
  smsSiteUrl: "",
  smsCountry: 14,
  smsService: "ig",
  geelarkUrl: "https://www.geelark.com/",
  tool: "adspower", // outil des nouveaux comptes : adspower (profil navigateur, depuis le 14 nov.) ou geelark (telephone cloud)
  metricoolUrl: "https://app.metricool.com/",
  pinnedPost: "",
  pinnedReply: "",
  model: { name: "Chloé", link: "" },
  tinyDomain: "chauna.live",
  bios: [],
  bioBank: { epingle: [], lien: [], relais: [] },
  pseudoBank: buildPseudoBank(),
  pseudoBankV: PSEUDO_BANK_VERSION,
  pseudosUsed: [],
  strategies: { epingle: 5, lien: 5, relais: 5 },
  hub: { pseudo: "", postUrl: "" },
  links: [],
  groups: [
    { id: "textes", name: "Textes", withPhoto: false, color: "#ffd6e8" },
    { id: "photos", name: "Photos", withPhoto: true, color: "#d6ecff" },
    { id: "villes", name: "Villes", withPhoto: false, color: "#dcf7e3" },
  ],
  videos: {},
  sopExtra: "",
};

// ------------------------------------------------------------ outils
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const err = (msg, status = 400) => json({ error: msg }, status);
const nowIso = () => new Date().toISOString();
const rid = (n = 10) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
};
const b64u = (buf) => Buffer.from(buf).toString("base64url");
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
async function sha(s) {
  return b64u(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}
function safeEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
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
  if (!host || !port) return null;
  return { host, port, user: user || "", pass: pass || "" };
}
// cle 2FA (TOTP) : on accepte la cle brute (avec espaces) ou un lien otpauth://, on garde le base32 propre
export function cleanTotp(v) {
  let x = String(v ?? "").trim();
  const m = x.match(/[?&]secret=([^&]+)/i);
  if (m) x = decodeURIComponent(m[1]);
  x = x.replace(/[\s-]/g, "").toUpperCase().replace(/=+$/, "");
  return /^[A-Z2-7]{8,128}$/.test(x) ? x : "";
}
// fichier de comptes achetes (ex. darkstore) : « identifiant <tab> mot de passe <tab> CLE 2FA »
// les lignes de pub / en-tete sont ignorees ; le numero de commande (« Заказ: 123 ») est garde comme source
export function parseBoughtList(text) {
  const out = [];
  let order = "";
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    const o = line.match(/^(?:Заказ|Order|Commande)\s*[:#]\s*(\d+)/i);
    if (o) { order = o[1]; continue; }
    // separateur franc (tab ; : |) : on coupe dessus, jamais sur les espaces, car la cle 2FA peut contenir des espaces
    // (bug du 12 nov. : « login:mdp:IBBB N4DP ... » donnait mdp « mdp:IBBB » et une cle amputee)
    if (/[\t;:|]/.test(line)) {
      const f = line.split(/\s*[\t;:|]\s*/).map((x) => x.trim()).filter(Boolean);
      if (f.length >= 3 && /^@?[A-Za-z0-9._]{3,40}$/.test(f[0])) {
        let ki = f.length - 1;
        while (ki >= 2 && !cleanTotp(f[ki])) ki--;
        const totp = ki >= 2 ? cleanTotp(f[ki]) : "";
        if (totp) { out.push({ user: f[0].replace(/^@/, "").toLowerCase(), pass: f[1], totp, order }); continue; }
      }
    }
    const m = line.match(/^@?([A-Za-z0-9._]{3,40})[\t ;:|]+(\S+)[\t ;:|]+([A-Za-z2-7][A-Za-z2-7 ]{7,200})$/);
    if (!m) continue;
    const totp = cleanTotp(m[3]);
    if (!totp) continue;
    out.push({ user: m[1].toLowerCase(), pass: m[2], totp, order });
  }
  return out;
}
export function proxyUrl(p) {
  const x = parseProxy(p);
  if (!x) return null;
  const auth = x.user ? `${encodeURIComponent(x.user)}:${encodeURIComponent(x.pass)}@` : "";
  return `http://${auth}${x.host}:${x.port}`;
}
// Date locale "YYYY-MM-DDTHH:mm:00" dans un fuseau, et l'instant UTC correspondant.
function tzParts(date, tz) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const o = Object.fromEntries(f.formatToParts(date).map((p) => [p.type, p.value]));
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute };
}
function localToUtc(y, m, d, h, mi, tz) {
  let guess = Date.UTC(y, m - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const p = tzParts(new Date(guess), tz);
    const diff = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Date.UTC(y, m - 1, d, h, mi);
    guess -= diff;
  }
  return new Date(guess);
}
const pad = (n) => String(n).padStart(2, "0");
export const todayLocal = (tz) => {
  const p = tzParts(new Date(), tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
};

// ------------------------------------------------------------ stockage
async function getSettings(store) {
  const s = (await store.get("settings")) || {};
  // ancienne banque de pseudos (v1, sans chiffres) : remplacée par la nouvelle, moins les pseudos déjà pris
  if (s.pseudoBank && s.pseudoBankV !== PSEUDO_BANK_VERSION) {
    const used = new Set((s.pseudosUsed || []).map((x) => String(x).toLowerCase()));
    s.pseudoBank = buildPseudoBank().filter((x) => !used.has(x));
    s.pseudoBankV = PSEUDO_BANK_VERSION;
  }
  return { ...structuredClone(DEFAULT_SETTINGS), ...s };
}
async function saveSettings(store, s) {
  await store.set("settings", s);
}
async function getSecrets(store) {
  return (await store.get("secrets")) || {};
}

// --- lots de comptes achetes (12 nov., demande d'Awen) : fournisseur, prix, et ce que devient chaque compte
const LOT_CUR = ["RUB", "EUR", "USD"];
function lotKey(x) { return x.lot || (x.order ? "cmd:" + x.order : "cmd:?" + String(x.addedAt || "").slice(0, 10)); }
function lotStats(stock, accounts, lots) {
  const byId = Object.fromEntries(accounts.map((a) => [a.id, a]));
  const meta = Object.fromEntries(lots.map((l) => [l.id, l]));
  const groups = {};
  for (const x of stock) (groups[lotKey(x)] ||= []).push(x);
  const now = Date.now();
  const out = Object.entries(groups).map(([key, items]) => {
    const m = meta[key] || {};
    const c = { dispo: 0, pris: 0, utilise: 0, rate: 0, scam: 0 };
    for (const x of items) c[x.status] = (c[x.status] || 0) + 1;
    const accs = items.map((x) => byId[x.accountId]).filter(Boolean);
    const alive = accs.filter((a) => ALIVE.includes(a.status));
    const dead = accs.filter((a) => a.status === "saute");
    const days = (a, end) => Math.max(0, Math.round(((end ? new Date(end).getTime() : now) - new Date(a.createdAt).getTime()) / 86400000));
    const deadDays = dead.map((a) => days(a, a.deadAt)).sort((x, y) => x - y);
    const used = accs.length;
    const qty = items.length;
    const total = Math.round((Number(m.total) || (Number(m.unitPrice) ? Number(m.unitPrice) * qty : 0)) * 100) / 100;
    const survie = used ? Math.round((alive.length / used) * 100) : null;
    const oldest = used ? Math.max(...accs.map((a) => days(a))) : 0;
    // verdict seulement quand on a du recul : au moins 5 comptes montes et 7 jours
    let verdict = "trop tot";
    if (used >= 5 && oldest >= 7) verdict = survie >= 70 ? "bon" : survie >= 40 ? "moyen" : "mauvais";
    else if (used >= 3 && survie === 0) verdict = "mauvais";
    return {
      key, real: !!meta[key], name: m.name || (key.startsWith("cmd:?") ? "Sans numéro de commande" : "Commande " + key.slice(4)),
      supplier: m.supplier || "", supplierUrl: m.supplierUrl || "", productUrl: m.productUrl || "", product: m.product || "",
      unitPrice: Number(m.unitPrice) || 0, currency: m.currency || "RUB", total, note: m.note || "",
      boughtAt: m.boughtAt || items.map((x) => x.addedAt).sort()[0] || "", order: items.find((x) => x.order)?.order || "",
      qty, ...c, used, alive: alive.length, dead: dead.length, survie, oldest,
      medianDeadDays: deadDays.length ? deadDays[Math.floor(deadDays.length / 2)] : null,
      costPerAlive: alive.length && total ? Math.round((total / alive.length) * 100) / 100 : null,
      verdict,
      accounts: items.map((x) => { const a = byId[x.accountId]; return { user: x.user, status: x.status, reason: x.reason || "", pseudo: a?.pseudo || "", acc: a ? (ALIVE.includes(a.status) ? "vivant" : a.status) : "", days: a ? days(a, a.status === "saute" ? a.deadAt : null) : null }; }),
    };
  });
  return out.sort((a, b) => (a.boughtAt < b.boughtAt ? 1 : -1));
}
function cleanLot(b) {
  const url = (v) => { const t = String(v || "").trim().slice(0, 400); return /^https?:\/\//i.test(t) ? t : ""; };
  const cur = String(b.currency || "RUB").toUpperCase();
  return {
    supplier: String(b.supplier || "").trim().slice(0, 80), supplierUrl: url(b.supplierUrl), productUrl: url(b.productUrl),
    product: String(b.product || "").trim().slice(0, 200), unitPrice: Math.max(0, Number(String(b.unitPrice ?? "").replace(",", ".")) || 0),
    currency: LOT_CUR.includes(cur) ? cur : "RUB", total: Math.max(0, Number(String(b.total ?? "").replace(",", ".")) || 0), note: String(b.note || "").trim().slice(0, 500),
  };
}


// Repare un compte importe avec l'ancien lecteur : mot de passe « mdp:IBBB » + cle 2FA amputee de « IBBB ».
// Signe sur : la cle stockee n'a pas une longueur multiple de 8, la cle recollee si.
function fixBoughtCreds(pass, totp) {
  const m = String(pass || "").match(/^(.+?)[:;|]([A-Za-z2-7]{1,8})$/);
  const t = String(totp || "");
  if (!m || !t || t.length % 8 === 0) return null;
  const full = cleanTotp(m[2] + t);
  if (!full || full.length % 8 !== 0) return null;
  return { pass: m[1], totp: full };
}
async function repairBought(store) {
  const st = (await store.get("stock/bought")) || [];
  let n = 0;
  for (const x of st) { const f = fixBoughtCreds(x.pass, x.totp); if (f) { x.pass = f.pass; x.totp = f.totp; x.credsFixed = nowIso(); if (x.status === "scam" && /mot de passe|2fa/i.test(x.reason || "")) { x.status = "dispo"; x.reason = ""; x.takenBy = ""; } n++; } }
  if (n) await store.set("stock/bought", st);
  for (const a of await listJson(store, "accounts/")) { if (!a.bought) continue; const f = fixBoughtCreds(a.password, a.totp); if (f) { a.password = f.pass; a.totp = f.totp; await store.set(`accounts/${a.id}`, a); n++; } }
  return n;
}

async function listJson(store, prefix) {
  const keys = await store.list(prefix);
  const out = await Promise.all(keys.map((k) => store.get(k)));
  return out.filter(Boolean);
}
async function log(store, who, action, details = {}) {
  const at = nowIso();
  const entry = { id: rid(6), at, who: who?.name || "systeme", role: who?.role || "", action, ...details };
  await store.set(`logs/${at}_${entry.id}`, entry);
  return entry;
}

// ------------------------------------------------------------ mots de passe (PBKDF2-SHA256, sel par utilisateur)
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MIN = 15;
async function passHash(pw, salt = rid(16), iter = 150000) {
  const k = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: iter }, k, 256);
  return `pbkdf2$${iter}$${salt}$${b64u(new Uint8Array(bits))}`;
}
async function passCheck(pw, stored) {
  const [kind, iter, salt] = String(stored || "").split("$");
  if (kind !== "pbkdf2" || !salt) return false;
  return safeEq(await passHash(pw, salt, Number(iter)), stored);
}
function passProblem(pw, name = "") {
  if (pw.length < 8) return "Mot de passe : 8 caractères minimum.";
  if (pw.length > 200) return "Mot de passe trop long.";
  if (/^\d+$/.test(pw)) return "Mot de passe : pas seulement des chiffres.";
  if (name.length >= 3 && pw.toLowerCase().includes(name.toLowerCase())) return "Mot de passe : pas le prénom dedans.";
  return "";
}

// ------------------------------------------------------------ auth
async function secret(store) {
  let s = await store.get("secret");
  if (!s) {
    s = { v: rid(40) };
    await store.set("secret", s);
  }
  return s.v;
}
async function makeToken(store, user) {
  const payload = b64u(enc.encode(JSON.stringify({ n: user.name, r: user.role, e: Date.now() + 30 * 864e5 })));
  return `${payload}.${await hmac(await secret(store), payload)}`;
}
async function readToken(store, req) {
  const h = req.headers.get("authorization") || "";
  const t = h.replace(/^Bearer\s+/i, "");
  const [payload, sig] = t.split(".");
  if (!payload || !sig) return null;
  if (!safeEq(sig, await hmac(await secret(store), payload))) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (o.e < Date.now()) return null;
    const users = (await store.get("users")) || [];
    const u = users.find((x) => x.name === o.n);
    if (!u) return null;
    return { name: u.name, role: u.role };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ reseau (IP / Metricool)
async function currentIp(env, settings) {
  const purl = proxyUrl(activeProxy(settings).proxy);
  const urls = ["https://ipinfo.io/json", "https://api.ipify.org?format=json"];
  for (const u of urls) {
    try {
      const r = await env.proxyFetch(u, purl, 12000);
      if (!r.ok) continue;
      const j = await r.json();
      if (j.ip) return { ip: j.ip, country: j.country || "", city: j.city || "", org: j.org || "", viaProxy: !!purl };
    } catch {}
  }
  return null;
}
// Une requete externe qui ne doit jamais bloquer le CRM : abandon apres ms millisecondes.
function within(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("trop long")), ms))]);
}

// Qualite d'une IP (ajoute le 8 nov., demande d'Awen : « si c'est grillé, ça change l'IP direct »).
// ip-api.com (liste public-apis, sans cle) : mobile, proxy/VPN, hebergeur (datacenter).
//  - grillee  : IP de datacenter (hebergeur) et pas mobile. Threads repere ces IP : on n'y cree jamais de compte.
//  - suspecte : marquee proxy/VPN et pas mobile. Utilisable, mais on rechange si on peut.
//  - ok       : IP mobile ou residentielle propre.
// Si ip-api ne repond pas, on renvoie null : ca ne bloque jamais la VA.
export function ipVerdict(j) {
  if (!j || j.status !== "success") return null;
  const mobile = !!j.mobile;
  const hosting = !!j.hosting && !mobile;
  const proxy = !!j.proxy && !mobile;
  const v = hosting ? "grillee" : proxy ? "suspecte" : "ok";
  const why = hosting ? "IP de datacenter" : proxy ? "IP marquée proxy / VPN" : mobile ? "IP mobile" : "IP résidentielle";
  return { v, why, mobile, hosting: !!j.hosting, proxy: !!j.proxy, isp: String(j.isp || j.org || "").slice(0, 80), as: String(j.as || "").slice(0, 80), cc: String(j.countryCode || "") };
}
async function ipQuality(env, ip) {
  if (!/^[0-9a-f.:]{3,45}$/i.test(String(ip || ""))) return null;
  try {
    const r = await within(env.fetch(`http://ip-api.com/json/${ip}?fields=status,message,countryCode,isp,org,as,mobile,proxy,hosting`), env.ipqTimeoutMs || 5000);
    if (!r.ok) return null;
    return ipVerdict(await r.json());
  } catch {
    return null;
  }
}

// Taux du dollar en euros, tout seul (ajoute le 8 nov.). Sources sans cle de la liste public-apis :
// currency-api (fawazahmed0, via jsDelivr puis son miroir), puis Frankfurter (BCE). Garde 12 h en cache.
// Format verifie sur le paquet npm @fawazahmed0/currency-api : { date, usd: { eur: 0.8969, ... } }.
const FX_SOURCES = [
  ["currency-api", "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json", (j) => [j?.usd?.eur, j?.date]],
  ["currency-api", "https://latest.currency-api.pages.dev/v1/currencies/usd.min.json", (j) => [j?.usd?.eur, j?.date]],
  ["BCE (Frankfurter)", "https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR", (j) => [j?.rates?.EUR, j?.date]],
];
async function fxUsdEur(env, store) {
  const cached = await store.get("fx/usdeur");
  if (cached && Date.now() - new Date(cached.at).getTime() < 12 * 3600e3) return cached;
  for (const [src, url, read] of FX_SOURCES) {
    try {
      const r = await within(env.fetch(url), env.fxTimeoutMs || 5000);
      if (!r.ok) continue;
      const [rate, date] = read(await r.json());
      if (!(rate > 0.3 && rate < 3)) continue;
      const rec = { rate: Math.round(rate * 10000) / 10000, date: String(date || "").slice(0, 10), src, at: nowIso() };
      await store.set("fx/usdeur", rec);
      return rec;
    } catch {}
  }
  return cached || null; // toutes les sources en panne : on garde le dernier taux connu
}

async function mcFetch(env, secrets, path, opts = {}) {
  if (!secrets.mcToken || !secrets.mcUserId) throw new Error("Metricool pas configuré (Réglages).");
  const sep = path.includes("?") ? "&" : "?";
  const url = `${env.mcBase || MC}${path}${sep}userId=${encodeURIComponent(secrets.mcUserId)}`;
  const r = await env.fetch(url, {
    method: opts.method || "GET",
    headers: { "X-Mc-Auth": secrets.mcToken, "Content-Type": "application/json" },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const txt = await r.text();
  let data;
  try {
    data = JSON.parse(txt);
  } catch {
    data = txt;
  }
  if (!r.ok) throw new Error(`Metricool ${r.status} : ${typeof data === "string" ? data.slice(0, 200) : JSON.stringify(data).slice(0, 300)}`);
  return data;
}
// Hero SMS coupe parfois (« fetch failed », 502/503/504, 429) : on retente 3 fois avant d'abandonner.
// Bug reel du 29 oct. : la VA voyait « fetch failed » et ne recevait aucun numero.
const HERO_RETRY_MS = [700, 1800];
// Le domaine principal peut disparaitre du DNS (29 oct. : hero-sms.com en NXDOMAIN ; hero-sms.io = adresse de
// secours de Hero, memes serveurs de noms Cloudflare, validee par Awen). On essaie les 2 et on garde celle qui repond.
const HERO_HOSTS = ["hero-sms.com", "hero-sms.io"];
let heroHostOk = null;
function heroUrls(url) {
  if (!/\/\/hero-sms\.(com|io)\//.test(url)) return [url];
  const order = heroHostOk ? [heroHostOk, ...HERO_HOSTS.filter((h) => h !== heroHostOk)] : HERO_HOSTS;
  return order.map((h) => url.replace(/hero-sms\.(com|io)/, h));
}
async function heroSend(env, url, init) {
  let last;
  for (let i = 0; i <= HERO_RETRY_MS.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, env.heroRetryMs ?? HERO_RETRY_MS[i - 1]));
    for (const u of heroUrls(url)) {
      try {
        const r = await env.fetch(u, init);
        if ([429, 502, 503, 504].includes(r.status)) { last = new Error(`Hero SMS ${r.status}`); continue; }
        heroHostOk = (u.match(/hero-sms\.(com|io)/) || [])[0] || heroHostOk;
        return r;
      } catch (e) {
        last = e;
        if (init?.beforeRetry) {
          const found = await init.beforeRetry().catch(() => null);
          if (found) return found;
        }
      }
    }
  }
  const why = last ? [last.cause?.code, last.cause?.message, last.message].filter(Boolean).join(" / ").slice(0, 160) : "";
  const e = new Error(`Hero SMS ne répond pas en ce moment. Réessaie dans 1 minute.${why ? ` (${why})` : ""}`);
  e.status = 503;
  e.cause = last;
  throw e;
}
// ------------------------------------------------------------ SMSOnline
const soOn = (secrets) => !!(secrets.soKey && secrets.soUserId);
async function soFetch(env, secrets, path, opts = {}) {
  const base = env.soBase || SMSO;
  const method = opts.method || "GET";
  const sep = path.includes("?") ? "&" : "?";
  const url = method === "GET" ? `${base}${path}${sep}apiKey=${encodeURIComponent(secrets.soKey)}` : `${base}${path}`;
  let r, last;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((res) => setTimeout(res, env.heroRetryMs ?? 900 * i));
    try {
      r = await env.fetch(url, { method, headers: { "Content-Type": "application/json", Accept: "application/json" }, body: method === "GET" ? undefined : JSON.stringify({ apiKey: secrets.soKey, ...(opts.body || {}) }) });
      if ([429, 502, 503, 504].includes(r.status) && i < 2) continue;
      break;
    } catch (e) {
      last = e;
      r = null;
      if (method === "PUT") break; // achat : jamais 2 fois a l'aveugle
    }
  }
  if (!r) {
    const e = new Error(`SMSOnline ne répond pas en ce moment. Réessaie dans 1 minute.${last?.cause?.code ? ` (${last.cause.code})` : ""}`);
    e.status = 503;
    throw e;
  }
  const txt = await r.text();
  let data;
  try { data = JSON.parse(txt); } catch { data = txt; }
  if (!r.ok || (data && data.ok === false)) {
    const b = data && typeof data === "object" ? data.body ?? data.message ?? data.error : data;
    const msg = typeof b === "string" ? b : JSON.stringify(b || data).slice(0, 200);
    const e = new Error(`SMSOnline ${r.status} : ${String(msg).slice(0, 200)}`);
    e.status = r.ok ? 400 : r.status;
    throw e;
  }
  return data.body;
}
// cherche le service Instagram/Threads dans un pays : renvoie { id, price, quantity, m, n }
async function soOffer(env, secrets, country, svcWanted) {
  const list = await soFetch(env, secrets, `/numbers/lookup/${encodeURIComponent(secrets.soUserId)}/${country}/any`);
  const arr = (list && list.data) || (Array.isArray(list) ? list : []);
  const want = String(svcWanted || "ig").toLowerCase();
  return arr.find((x) => String(x.id).toLowerCase() === want) || arr.find((x) => /instagram/i.test(x.name || "")) || null;
}
function soCode(order) {
  const sms = order && order.receivedSMS;
  if (!sms) return null;
  const text = typeof sms === "string" ? sms : JSON.stringify(sms);
  const code = (text.match(/\b\d{3}[ -]?\d{3}\b/) || text.match(/\d{4,8}/) || [null])[0];
  return code ? { code: code.replace(/[ -]/g, ""), text } : null;
}

// ------------------------------------------------------------ SMSPool
async function spFetch(env, secrets, path, form = {}, opts = {}) {
  const body = new URLSearchParams({ key: secrets.spKey, ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, String(v)])) }).toString();
  let r, last;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((res) => setTimeout(res, env.heroRetryMs ?? 900 * i));
    try {
      r = await env.fetch(`${env.spBase || SPOOL}${path}`, { method: "POST", headers: { Authorization: `Bearer ${secrets.spKey}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body });
      if ([429, 502, 503, 504].includes(r.status) && i < 2 && !opts.once) continue;
      break;
    } catch (e) {
      last = e;
      r = null;
      if (opts.once) break; // achat : jamais 2 fois a l'aveugle
    }
  }
  if (!r) {
    const e = new Error(`SMSPool ne répond pas en ce moment. Réessaie dans 1 minute.${last?.cause?.code ? ` (${last.cause.code})` : ""}`);
    e.status = 503;
    throw e;
  }
  const txt = await r.text();
  let d;
  try { d = JSON.parse(txt); } catch { d = { message: txt.slice(0, 200) }; }
  if (!r.ok || (d && (d.success === 0 || d.success === false))) {
    const msg = (d && (d.message || (d.errors && JSON.stringify(d.errors)))) || `HTTP ${r.status}`;
    const e = new Error(`SMSPool : ${String(msg).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200)}`);
    e.status = r.ok ? 400 : r.status;
    throw e;
  }
  return d;
}
// fournisseurs branches, dans l'ordre de preference
function smsProvs(secrets) {
  return [secrets.spKey && "smspool", soOn(secrets) && "smsonline", secrets.heroToken && "hero"].filter(Boolean);
}
function smsCountriesOn(settings) {
  const prof = IP_PROFILES[ipProfile(settings)];
  if (prof.countries) return SMS_COUNTRIES.filter((c) => prof.countries.includes(c.id));
  const on = Array.isArray(settings.smsCountries) && settings.smsCountries.length ? settings.smsCountries.map(Number) : SMS_COUNTRIES.filter((c) => c.id !== 16).map((c) => c.id);
  return SMS_COUNTRIES.filter((c) => on.includes(c.id));
}
function phoneParts(raw, country) {
  const cc = DIAL[country] || "";
  let digits = String(raw || "").replace(/\D/g, "");
  const localLen = cc === "1" ? 10 : 9;
  if (cc && !(digits.startsWith(cc) && digits.length > localLen)) digits = cc + digits;
  return { phone: "+" + digits, dial: cc ? "+" + cc : "", local: cc && digits.startsWith(cc) ? digits.slice(cc.length) : digits };
}
// Hero n'a pas d'option « highest success rate » comme SMSPool : on lit ses stats de livraison (24 h)
// et on achete chez l'operateur qui a le meilleur taux de reussite pour ce pays (avec un minimum de volume).
async function heroBestOperator(env, secrets, service, country) {
  try {
    // successCount = tranche de volume du pays (low < 50 reussites, medium 50+, high 500+, very_high 1000+) : on essaie les 4
    let row = null;
    for (const lvl of ["very_high", "high", "medium", "low"]) {
      const d = await heroFetch(env, secrets, `/stats/deliverability?services[]=${encodeURIComponent(service)}&countries[]=${country}&interval=24&successCount=${lvl}&withOperators=true`);
      const rows = (d.data && !Array.isArray(d.data) && d.data[service]) || [];
      row = rows.find((r) => Number(r.country) === Number(country));
      if (row) break;
    }
    const ops = ((row && row.operators) || []).filter((o) => o.code && o.code !== "any" && Number(o.share) >= 2);
    ops.sort((a, b) => Number(b.successRate) - Number(a.successRate));
    return { countryRate: row ? Number(row.successRate) : null, best: ops[0] ? { code: String(ops[0].code), rate: Number(ops[0].successRate) } : null };
  } catch {
    return { countryRate: null, best: null };
  }
}
async function heroFetch(env, secrets, path, opts = {}) {
  if (!secrets.heroToken) throw new Error("Hero SMS pas branché (Réglages > Connexions, champ 6).");
  const r = await heroSend(env, `${env.heroBase || HERO}${path}`, {
    method: opts.method || "GET",
    headers: { Authorization: `ApiKey ${secrets.heroToken}`, "Content-Type": "application/json", Accept: "application/json" },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    beforeRetry: opts.beforeRetry,
  });
  const txt = await r.text();
  let data;
  try {
    data = JSON.parse(txt);
  } catch {
    data = txt;
  }
  if (!r.ok) {
    const msg = typeof data === "object" && data ? data.details || data.title || data.message || JSON.stringify(data) : String(data).slice(0, 200);
    const e = new Error(`Hero SMS ${r.status} : ${msg}`);
    e.status = r.status;
    throw e;
  }
  return data;
}
// ferme une activation Hero SMS : "fini" (payee) ou "auto" (rembourse si aucun code recu)
// ferme un e-mail d'activation Hero : « fini » (paye) ou « auto » (rembourse si aucun code recu)
async function emailClose(env, store, eid, mode) {
  const act = await store.get(`emaillog/${eid}`);
  if (!act || act.status !== "attente") return;
  const secrets = await getSecrets(store);
  if (mode === "auto" && !act.code) {
    try { await heroFetch(env, secrets, `/emails/${eid}`, { method: "DELETE" }); } catch {}
    act.status = "annule";
  } else act.status = "fini";
  await store.set(`emaillog/${eid}`, act);
  const cur = await store.get("email/current");
  if (cur && cur.id === eid) await store.set("email/current", null);
}
async function smsClose(env, store, sid, mode) {
  const act = await store.get(`smslog/${sid}`);
  if (!act || act.status !== "attente") return;
  const secrets = await getSecrets(store);
  const refund = mode === "auto" && !act.code;
  try {
    if (act.prov === "smspool") {
      if (refund) await spFetch(env, secrets, "/sms/cancel", { orderid: sid });
    } else if (act.prov === "smsonline") {
      if (refund) await soFetch(env, secrets, `/numbers/${encodeURIComponent(secrets.soUserId)}/order/${sid}/refund`, { method: "PATCH" });
    } else if (refund) await heroFetch(env, secrets, `/activations/${sid}`, { method: "DELETE" });
    else await heroFetch(env, secrets, `/activations/${sid}/finish`, { method: "POST" });
  } catch {}
  act.status = refund ? "annule" : "fini";
  await store.set(`smslog/${sid}`, act);
  const cur = await store.get("sms/current");
  if (cur && cur.id === sid) await store.set("sms/current", null);
}
async function tinyCreate(env, secrets, settings, pseudo, mode) {
  if (!secrets.tinyToken) throw new Error("TinyURL pas branché (Réglages > Connexions, champ 5).");
  const dest = (settings.model && settings.model.link || "").trim();
  if (!dest) throw new Error("Lien de la modèle manquant (Réglages > Modèle en cours).");
  const domain = mode === "tinyurl" ? "tinyurl.com" : (settings.tinyDomain || "tinyurl.com").trim();
  const base = env.tinyBase || "https://api.tinyurl.com";
  const root = pseudo.toLowerCase().replace(/[^a-z0-9_-]+/g, "").slice(0, 28) || "link";
  const tries = [root, root + "x", root + "2", root + "-" + rid(3)];
  let last = "";
  for (const alias of tries) {
    const r = await env.fetch(`${base}/create`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secrets.tinyToken}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ url: dest.startsWith("http") ? dest : "https://" + dest, domain, alias, tags: ["threads"] }),
    });
    const t = await r.text();
    let d;
    try { d = JSON.parse(t); } catch { d = { errors: [t.slice(0, 120)] }; }
    if (r.ok && d.data) return { link: d.data.tiny_url || `https://${domain}/${d.data.alias || alias}`, alias: d.data.alias || alias, domain };
    last = (d.errors || []).join(" ") || `HTTP ${r.status}`;
    if (!/alias|available|taken|exist/i.test(last)) break;
  }
  throw new Error("TinyURL : " + last);
}
// dernier nombre d'une reponse timeline Metricool (forme exacte non verifiee : on accepte les formes courantes)
function lastFollowerValue(data) {
  let last = null;
  const walk = (o) => {
    if (o == null) return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (typeof o === "object") {
      if (typeof o.value === "number") last = o.value;
      for (const k of ["data", "values", "points", "series", "timeline"]) if (k in o) walk(o[k]);
    }
  };
  walk(data);
  return last;
}
function brandThreads(b) {
  const nd = b.networksData || b.networks || {};
  const key = Object.keys(nd).find((k) => /threads/i.test(k) && nd[k]);
  const t = key ? nd[key] : b.threads || null;
  if (!t) return null;
  if (typeof t !== "object") return String(t);
  const handle = t.username || t.userName || t.screenName || t.name || t.handle || t.id;
  return handle ? String(handle) : "connecté";
}

// ------------------------------------------------------------ choix des posts
function pickText(texts, account, posts, dayKey) {
  const mine = new Set(posts.filter((p) => p.accountId === account.id).map((p) => p.textId));
  const sameDay = new Set(posts.filter((p) => p.day === dayKey).map((p) => p.textId));
  const usage = {};
  for (const p of posts) usage[p.textId] = (usage[p.textId] || 0) + 1;
  const pool = texts.filter((t) => t.group === account.group && !t.off && !mine.has(t.id));
  const fresh = pool.filter((t) => !sameDay.has(t.id));
  const list = fresh.length ? fresh : pool;
  if (!list.length) return null;
  list.sort((a, b) => (usage[a.id] || 0) - (usage[b.id] || 0) || Math.random() - 0.5);
  return list[0];
}
// Scan anti-nudite des photos (ajoute le 8 nov.) : NSFWJS tourne dans le navigateur de l'admin a l'envoi
// (ou bouton « Scanner »), le serveur garde les scores. Une photo « bloquee » n'est jamais postee ni donnee
// a la VA, sauf si un admin clique « Autoriser » (nsfwOk). « osee » = postee, mais signalee.
export function nsfwClean(x) {
  if (!x || typeof x !== "object") return null;
  const n = (k) => {
    const v = Number(x[k]);
    return v >= 0 && v <= 1 ? Math.round(v * 1000) / 1000 : 0;
  };
  return { porn: n("porn"), hentai: n("hentai"), sexy: n("sexy"), at: nowIso() };
}
export function nsfwVerdict(n) {
  if (!n) return null;
  const nude = n.porn + n.hentai;
  return nude >= 0.5 ? "bloquee" : nude >= 0.25 || n.sexy >= 0.85 ? "osee" : "ok";
}
export const mediaUsable = (m) => m.nsfwV !== "bloquee" || !!m.nsfwOk;

export function pickMedia(media, account, posts) {
  const pool = media.filter((m) => m.group === account.group && m.kind !== "pfp" && mediaUsable(m));
  if (!pool.length) return null;
  const mine = new Set(posts.filter((p) => p.accountId === account.id).map((p) => p.mediaId));
  const usage = {};
  for (const p of posts) if (p.mediaId) usage[p.mediaId] = (usage[p.mediaId] || 0) + 1;
  const fresh = pool.filter((m) => !mine.has(m.id));
  const list = fresh.length ? fresh : pool;
  list.sort((a, b) => (usage[a.id] || 0) - (usage[b.id] || 0) || Math.random() - 0.5);
  return list[0];
}

// ------------------------------------------------------------ sante Metricool
// Liste les comptes vivants dont la marque n'a plus Threads connecte (ils ne postent plus).
async function mcHealth(env, store) {
  const secrets = await getSecrets(store);
  const data = await mcFetch(env, secrets, "/v2/settings/brands");
  const list = Array.isArray(data) ? data : data.data || [];
  const accounts = (await listJson(store, "accounts/")).filter((a) => a.blogId && ["actif", "shadowban", "restreint"].includes(a.status));
  const alerts = [];
  for (const a of accounts) {
    const b = list.find((x) => String(x.id ?? x.blogId) === a.blogId);
    if (!b) alerts.push({ accountId: a.id, pseudo: a.pseudo, msg: "Marque Metricool introuvable" });
    else if (!brandThreads(b)) alerts.push({ accountId: a.id, pseudo: a.pseudo, msg: "Threads déconnecté dans Metricool (compte peut-être sauté)" });
  }
  const at = nowIso();
  await store.set("alerts", alerts.map((x) => ({ ...x, at })));
  await store.set("alertsAt", at);
  return alerts;
}

// ------------------------------------------------------------ places Metricool (7 nov.)
// Le plan Metricool a un nombre fixe de marques. Au-dela, un compte fini reste « hors Metricool » (acc.offMc) :
// la VA le warm-up et poste a la main chaque jour. Quand une place se libere (compte saute), le plus ancien
// compte hors Metricool est propose a la connexion. Le lien Metricool n'est cree qu'a ce moment (il expire en 3 jours).
function mcPlaces(accounts, settings, exceptId = null) {
  const alive = accounts.filter((a) => ALIVE.includes(a.status) && !a.offMc && a.id !== exceptId);
  const held = new Set(alive.filter((a) => a.blogId).map((a) => String(a.blogId)));
  const waiting = alive.filter((a) => !a.blogId && a.status === "setup_ok").length;
  const slots = Math.max(0, Number(settings.mcSlots ?? 15) || 0);
  const used = held.size + waiting;
  return { slots, used, free: Math.max(0, slots - used) };
}

// ------------------------------------------------------------ vue des taches
function computeTasks(accounts, settings, today, alerts = [], posts = []) {
  const now = Date.now();
  // posts qui ne sont pas sortis : erreur Metricool, ou heure passee depuis plus de 2 h sans publication
  const aliveIds = new Set(accounts.filter((a) => ALIVE.includes(a.status)).map((a) => a.id));
  const recent = posts.filter((p) => aliveIds.has(p.accountId) && new Date(p.at).getTime() > now - 3 * 864e5);
  const postErrors = recent.filter((p) => p.status === "erreur");
  const postLate = recent.filter((p) => p.status === "programme" && new Date(p.at).getTime() < now - 2 * 3600e3);
  const alive = accounts.filter((a) => ALIVE.includes(a.status));
  const warmupDue = alive.filter((a) => a.status === "warmup");
  const setupReady = alive.filter((a) => a.status === "attente_setup");
  const setupWaiting = [];
  const places = mcPlaces(accounts, settings);
  const offMc = alive.filter((a) => a.offMc && ["actif", "shadowban", "restreint"].includes(a.status)).sort((a, b) => ((a.setupAt || a.createdAt) < (b.setupAt || b.createdAt) ? -1 : 1));
  // une place libre = le plus ancien compte hors Metricool passe a la connexion (en bonne sante d'abord)
  const promote = [...offMc.filter((a) => a.status === "actif"), ...offMc.filter((a) => a.status !== "actif")].slice(0, places.free);
  const toConnect = [...alive.filter((a) => a.status === "setup_ok" && !a.offMc), ...promote];
  const toManual = offMc.filter((a) => a.lastManualDay !== today);
  const active = alive.filter((a) => a.status === "actif" && !a.offMc);
  const toCheck = alive.filter((a) => ["actif", "shadowban", "restreint"].includes(a.status) && a.lastCheckDay !== today);
  const toPlan = active.filter((a) => !a.plannedUntil || a.plannedUntil < addDays(today, 2));
  const dead = accounts.filter((a) => a.status === "saute" && !a.replacedBy);
  // compte vivant mais Threads deconnecte de sa marque Metricool : il ne poste plus
  const broken = new Set(alerts.map((x) => x.accountId));
  const toReconnect = alive.filter((a) => broken.has(a.id) && ["actif", "shadowban", "restreint"].includes(a.status));
  const reserve = alive.filter((a) => ["warmup", "attente_setup", "setup_ok"].includes(a.status) || a.offMc).length;
  const toEngage = alive.filter((a) => a.engage && ["actif", "shadowban", "restreint"].includes(a.status) && a.lastEngageDay !== today);
  return {
    toEngage: toEngage.map((a) => a.id),
    toCheck: toCheck.map((a) => a.id),
    toReplace: dead.map((a) => a.id),
    warmup: warmupDue.map((a) => a.id),
    setupReady: setupReady.map((a) => a.id),
    setupWaiting: setupWaiting.map((a) => a.id),
    toConnect: toConnect.map((a) => a.id),
    toPlan: toPlan.filter((a) => !broken.has(a.id) && !a.offMc && a.blogId).map((a) => a.id),
    toManual: toManual.map((a) => a.id),
    offMc: offMc.map((a) => a.id),
    mcPlaces: places,
    toReconnect: toReconnect.map((a) => a.id),
    postErrors: postErrors.map((p) => p.id),
    postLate: postLate.map((p) => p.id),
    reserve,
    reserveMissing: Math.max(0, (settings.reserveTarget || 0) - reserve),
    active: active.length,
  };
}
function addDays(day, n) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ------------------------------------------------------------ planification Metricool d'un compte
// mode "fill" (defaut) : remplit les trous d'aujourd'hui a J+days-1.
// mode "add" (+3 / +7 jours) : ajoute days jours APRES le dernier jour deja prevu. Le 1er appel fixe la date de fin
// (renvoyee dans until) ; le navigateur la renvoie aux appels suivants si le travail a ete coupe (partial).
async function planAccount({ env, store, me, req }, acc, daysWanted, opts = {}) {
    const settings = await getSettings(store);
    const secrets = await getSecrets(store);
    const days = Math.min(Math.max(daysWanted || 3, 1), 14);
    const t0 = Date.now();
    const budget = env.planBudgetMs || 7000; // une fonction Netlify coupe vers 10 s : on rend la main avant, le navigateur relance
    let partial = false;
    const tz = settings.timezone || TZ_DEFAULT;
    const texts = await listJson(store, "texts/");
    const media = await listJson(store, "mediameta/");
    const group = settings.groups.find((g) => g.id === acc.group) || {};
    let posts = await listJson(store, "posts/");
    const today = todayLocal(tz);
    const mine = posts.filter((p) => p.accountId === acc.id && p.status !== "annule");
    const created = [];
    const problems = [];
    const origin = env.publicOrigin || new URL(req.url).origin;
    const maxDay = addDays(today, 30);
    let until = addDays(today, days - 1);
    if (/^\d{4}-\d{2}-\d{2}$/.test(opts.until || "")) until = opts.until < maxDay ? opts.until : maxDay;
    else if (opts.mode === "add") {
      const lastPlanned = mine.map((p) => p.day).sort().pop();
      const start = lastPlanned && lastPlanned >= today ? addDays(lastPlanned, 1) : today;
      until = addDays(start, days - 1);
      if (until > maxDay) until = maxDay;
    }
    for (let day = today; day <= until; day = addDays(day, 1)) {
      const slots = (settings.slots || []).slice(0, settings.postsPerDay || 3);
      for (const slot of slots) {
        if (mine.some((p) => p.day === day && p.slot === slot)) continue;
        const [hh, mm] = slot.split(":").map(Number);
        const jitter = Math.round((Math.random() * 2 - 1) * (settings.jitterMin || 0));
        let when = localToUtc(+day.slice(0, 4), +day.slice(5, 7), +day.slice(8, 10), hh, mm, tz);
        when = new Date(when.getTime() + jitter * 60e3);
        if (when.getTime() < Date.now() + 10 * 60e3) continue;
        const text = pickText(texts, acc, posts, day);
        if (!text) {
          problems.push(`Plus de texte libre dans le groupe ${group.name || acc.group}.`);
          break;
        }
        let m = null;
        if (group.withPhoto) {
          m = pickMedia(media, acc, posts);
          if (!m) {
            problems.push(`Pas de photo dans le groupe ${group.name}.`);
            break;
          }
        }
        const lp = tzParts(when, tz);
        const dateTime = `${lp.y}-${pad(lp.m)}-${pad(lp.d)}T${pad(lp.h)}:${pad(lp.mi)}:00`;
        const payload = {
          publicationDate: { dateTime, timezone: tz },
          text: text.text,
          providers: [{ network: "threads" }],
          autoPublish: true,
          draft: false,
          firstCommentText: "",
          shortener: false,
          smartLinkData: { ids: [] },
          descendants: [],
          media: [],
          mediaAltText: [],
          threadsData: {},
        };
        if (m) {
          const publicUrl = `${origin}/api/media/${m.id}.${(m.filename || "x.jpg").split(".").pop()}`;
          const norm = await mcFetch(env, secrets, `/actions/normalize/image/url?url=${encodeURIComponent(publicUrl)}`);
          const normUrl = typeof norm === "string" ? norm : norm.url || norm.data || norm.mediaUrl || publicUrl;
          payload.media = [normUrl];
        }
        let res;
        try {
          res = await mcFetch(env, secrets, `/v2/scheduler/posts?blogId=${acc.blogId}`, { method: "POST", body: payload });
        } catch (e) {
          problems.push(e.message);
          break;
        }
        const mcId = res?.data?.id ?? res?.id ?? null;
        const p = { id: rid(8), accountId: acc.id, pseudo: acc.pseudo, blogId: acc.blogId, textId: text.id, mediaId: m?.id || null, day, slot, at: when.toISOString(), local: dateTime, mcId, status: "programme", by: me.name, createdAt: nowIso() };
        await store.set(`posts/${p.id}`, p);
        posts.push(p);
        mine.push(p);
        created.push(p);
      }
      if (problems.length) break;
    }
    const lastDay = mine.map((p) => p.day).sort().pop() || null;
    if (lastDay) acc.plannedUntil = lastDay;
    await store.set(`accounts/${acc.id}`, acc);
    await log(store, me, "planif", { accountId: acc.id, pseudo: acc.pseudo, posts: created.length, jusquau: lastDay, problemes: problems.slice(0, 3) });
    return { created, problems, plannedUntil: lastDay, partial, until };
}

// ------------------------------------------------------------ verification des posts sur Metricool
// Relit le planning Metricool de chaque compte : publie (avec le lien du post), en erreur, ou toujours en attente.
const MC_STATUS = { PUBLISHED: "publie", ERROR: "erreur" };
async function postsSync(env, store) {
  const secrets = await getSecrets(store);
  const settings = await getSettings(store);
  const tz = settings.timezone || TZ_DEFAULT;
  const today = todayLocal(tz);
  const from = addDays(today, -3);
  const to = addDays(today, 15);
  const accounts = (await listJson(store, "accounts/")).filter((a) => a.blogId && ALIVE.includes(a.status));
  const posts = await listJson(store, "posts/");
  let changed = 0;
  const errors = [];
  for (const a of accounts) {
    let list;
    try {
      const d = await mcFetch(env, secrets, `/v2/scheduler/posts?blogId=${a.blogId}&start=${from}T00:00:00&end=${to}T23:59:59&timezone=${encodeURIComponent(tz)}`);
      list = Array.isArray(d) ? d : d.data || [];
    } catch (e) {
      errors.push(`@${a.pseudo} : ${e.message}`);
      continue;
    }
    const byId = new Map(list.map((x) => [String(x.id), x]));
    for (const p of posts.filter((x) => x.accountId === a.id && x.mcId && ["programme", "erreur"].includes(x.status))) {
      const m = byId.get(String(p.mcId));
      if (!m) continue;
      const prov = (m.providers || []).find((x) => /threads/i.test(x.network || "")) || (m.providers || [])[0] || {};
      const st = MC_STATUS[prov.status] || "programme";
      const url = prov.publicUrl || "";
      const why = st === "erreur" ? String(prov.detailedStatus || "Erreur Metricool").slice(0, 200) : "";
      if (st !== p.status || url !== (p.url || "") || why !== (p.error || "")) {
        p.status = st;
        p.url = url;
        p.error = why;
        p.checkedAt = nowIso();
        if (st === "publie" && !p.publishedAt) p.publishedAt = nowIso();
        await store.set(`posts/${p.id}`, p);
        changed++;
      }
    }
  }
  await store.set("postsSyncAt", nowIso());
  return { changed, errors, accounts: accounts.length };
}

// ------------------------------------------------------------ coffre-fort (admins)
// AES-256-GCM. Cle = SHA-256 de VAULT_SECRET (variable Netlify, conseillee) ou, a defaut, du secret du site.
// Changer VAULT_SECRET rend les entrees existantes illisibles.
async function vaultKey(env, store) {
  const base = env.vaultSecret && env.vaultSecret.length >= 32 ? env.vaultSecret : await secret(store);
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(base + ":vault"));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function vaultEnc(key, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plain));
  return `${b64u(iv)}.${b64u(new Uint8Array(ct))}`;
}
async function vaultDec(key, stored) {
  try {
    const [iv, ct] = String(stored).split(".").map((x) => Buffer.from(x, "base64url"));
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct));
  } catch {
    return null;
  }
}
async function vaultList(store, me) {
  const all = await listJson(store, "vault/");
  return {
    entries: all
      .filter((e) => !e.private || e.by === me.name)
      .sort((a, b) => a.title.localeCompare(b.title, "fr"))
      .map((e) => ({ id: e.id, title: e.title, login: e.login, url: e.url, cat: e.cat || "", private: !!e.private, by: e.by, updatedAt: e.updatedAt, updatedBy: e.updatedBy, hasPassword: !!e.passwordEnc, hasTwofa: !!e.twofaEnc, hasNote: !!e.noteEnc })),
  };
}

// ------------------------------------------------------------ compta (admins)
// Chaque ligne : depense ou gain, en EUR ou USD, payee / recue par un associe (ou la caisse commune).
// Partage 50/50 par defaut ; une depense peut etre a la charge d'un seul associe.
export const COMPTA_PEOPLE = ["Awen", "Bilot"];
export const COMPTA_CATS = {
  depense: ["Paie VA", "Comptes achetés", "Numéros et e-mails", "Proxy et IP", "GeeLark", "Metricool et outils", "Contenu et photos", "Pub", "Autre"],
  gain: ["OnlyChat", "Autre"],
};
function cleanComptaEntry(b) {
  const kind = b.kind === "gain" ? "gain" : "depense";
  const date = String(b.date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date + "T00:00:00Z"))) return { error: "Date invalide." };
  const amount = Number(String(b.amount ?? "").replace(/\s/g, "").replace(",", "."));
  if (!(amount > 0) || amount > 1e7) return { error: "Montant invalide." };
  const currency = b.currency === "USD" ? "USD" : "EUR";
  const cat = COMPTA_CATS[kind].includes(b.cat) ? b.cat : "Autre";
  const label = String(b.label || "").trim().slice(0, 120);
  if (!label) return { error: "Mets un libellé (ex : paie Sandra semaine 44)." };
  const paidBy = [...COMPTA_PEOPLE, "Caisse"].includes(b.paidBy) ? b.paidBy : null;
  if (!paidBy) return { error: kind === "gain" ? "Dis qui a reçu l'argent." : "Dis qui a payé." };
  const forWho = COMPTA_PEOPLE.includes(b.forWho) ? b.forWho : "50/50";
  return { kind, date, amountCents: Math.round(amount * 100), currency, cat, label, paidBy, forWho: kind === "gain" ? "50/50" : forWho, monthly: kind === "depense" && !!b.monthly, note: String(b.note || "").trim().slice(0, 300) };
}
// Taux du dollar : celui du jour (fxUsdEur) par defaut ; un taux tape a la main (manual) passe devant
// jusqu'au clic sur « Revenir au taux du jour ». Toutes les sources en panne et rien en cache : 0,92.
async function comptaState(store, env) {
  const entries = (await listJson(store, "compta/")).sort((a, b) => (a.date === b.date ? (a.at < b.at ? 1 : -1) : a.date < b.date ? 1 : -1));
  const cs = (await store.get("comptaSettings")) || {};
  const fx = cs.manual ? null : await fxUsdEur(env, store);
  const rate = cs.manual ? { usdRate: cs.usdRate, rateAuto: false } : fx ? { usdRate: fx.rate, rateAuto: true, rateDate: fx.date, rateSrc: fx.src } : { usdRate: 0.92, rateAuto: false, rateDown: true };
  return { entries, ...rate, people: COMPTA_PEOPLE, cats: COMPTA_CATS };
}

// ------------------------------------------------------------ routeur
// Emmy/HQ : nouveau pseudo d'un compte acheté (choisi au warm-up). Format Threads, unique dans le CRM, sort de la banque.
async function claimNewPseudo(store, settings, acc, raw) {
  const p = String(raw || "").trim().replace(/^@/, "").toLowerCase();
  if (!p) return "Mets le nouveau pseudo d'abord.";
  if (!/^[a-z0-9._]{3,30}$/.test(p)) return "Pseudo invalide : 3 à 30 caractères, minuscules, chiffres, point ou tiret bas.";
  const all = await listJson(store, "accounts/");
  // comptes sautes compris : Instagram garde le pseudo d'un compte mort (1er nov. : « chloexiao8 » refusé par Instagram)
  if (all.some((a) => a.id !== acc.id && [a.pseudo, a.newPseudo, a.oldPseudo].some((x) => String(x || "").toLowerCase() === p))) return "Ce pseudo est déjà pris (par un compte du CRM, même mort : Instagram le garde). Clique « Un autre ».";
  const prev = acc.newPseudo;
  acc.newPseudo = p;
  settings.pseudoBank = (settings.pseudoBank || []).filter((x) => String(x).toLowerCase() !== p);
  settings.pseudosUsed = [...new Set([...(settings.pseudosUsed || []), p])].slice(-5000);
  await saveSettings(store, settings);
  if (prev && prev !== p) acc.pseudoTried = [...new Set([...(acc.pseudoTried || []), prev])].slice(-20);
  return "";
}
export async function handle(req, env) {
  const store = env.store;
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  const method = req.method;
  const body = method === "GET" ? {} : await req.json().catch(() => ({}));

  try {
    // --- public : images pour Metricool / pour la VA
    if (path.startsWith("media/") && method === "GET") {
      const id = path.slice(6).replace(/\.[a-z0-9]+$/i, "");
      const meta = await store.get(`mediameta/${id}`);
      const bin = await store.getBinary(`mediabin/${id}`);
      if (!meta || !bin) return new Response("introuvable", { status: 404 });
      return new Response(bin, { headers: { "content-type": meta.contentType || "image/jpeg", "cache-control": "public, max-age=31536000, immutable", "content-disposition": `inline; filename="${meta.filename || id}"` } });
    }

    // --- transfert des connexions vers un autre CRM (Threads Emmy) : de serveur a serveur.
    // L'admin cree un code a usage unique (15 min) ; l'autre CRM l'envoie ici et recoit proxy + cles.
    // Le navigateur ne voit jamais les cles, seulement le code.
    if (path === "transfer/pull" && method === "POST") {
      const code = String(body.code || "").trim();
      if (!/^TE-[a-z0-9]{32}$/.test(code)) return err("Code de transfert invalide.", 400);
      const key = `transfer/${await sha(code)}`;
      const t = await store.get(key);
      if (!t || t.used || Date.now() - new Date(t.at).getTime() > 15 * 60e3) {
        await log(store, null, "transfert_refuse", {});
        return err("Code de transfert expiré ou déjà utilisé. Crée-en un nouveau.", 403);
      }
      t.used = nowIso();
      await store.set(key, t);
      const st = await getSettings(store);
      const sec = await getSecrets(store);
      const pick = (o, ks) => Object.fromEntries(ks.filter((k) => o[k] !== undefined && o[k] !== "" && o[k] !== null).map((k) => [k, o[k]]));
      await log(store, { name: t.by, role: "admin" }, "transfert_envoye", { vers: String(body.to || "").slice(0, 80) });
      return json({
        settings: pick(st, ["proxy", "socksPort", "proxyUk", "socksPortUk", "smsCountries", "smsMaxPrice", "emailSite"]),
        secrets: pick(sec, ["rotationUrl", "rotationUrlUk", "heroToken", "soKey", "soUserId", "spKey"]),
      });
    }

    // --- connexion
    if (path === "status" && method === "GET") {
      const users = (await store.get("users")) || [];
      return json({ firstRun: users.length === 0, build: env.build || "" });
    }
    if (path === "login" && method === "POST") {
      // identifiant (prenom) + mot de passe. Anciens comptes a code : le code sert de mot de passe une fois,
      // puis l'appli demande d'en choisir un vrai (mustChange).
      const name = String(body.name || "").trim().slice(0, 30);
      const password = String(body.password || "");
      if (!name || !password) return err("Mets ton identifiant et ton mot de passe.");
      let users = (await store.get("users")) || [];
      if (users.length === 0) {
        const bad = passProblem(password, name);
        if (bad) return err(bad);
        users = [{ name, role: "admin", passHash: await passHash(password) }];
        await store.set("users", users);
        await log(store, { name, role: "admin" }, "premier_acces", {});
      }
      const lockKey = `loginfail/${(await sha(name.toLowerCase())).slice(0, 24)}`;
      const lock = (await store.get(lockKey)) || { n: 0 };
      if (lock.until && Date.now() < lock.until) return err(`Trop d'essais ratés. Réessaie dans ${Math.ceil((lock.until - Date.now()) / 60e3)} min.`, 429);
      const u = users.find((x) => x.name.toLowerCase() === name.toLowerCase());
      let ok = false;
      if (u && u.passHash) ok = await passCheck(password, u.passHash);
      else if (u && u.pinHash && /^\d{4,8}$/.test(password)) {
        ok = safeEq(u.pinHash, await sha("pin:" + password));
        if (ok && !u.mustChange) {
          u.mustChange = true;
          await store.set("users", users);
        }
      }
      if (!ok) {
        lock.n = (lock.n || 0) + 1;
        if (lock.n >= LOGIN_MAX_FAILS) {
          lock.until = Date.now() + LOGIN_LOCK_MIN * 60e3;
          lock.n = 0;
        }
        await store.set(lockKey, lock);
        await log(store, null, "code_faux", { name });
        return err("Identifiant ou mot de passe faux.", 401);
      }
      if (lock.n || lock.until) await store.delete(lockKey);
      await log(store, u, "connexion", {});
      return json({ token: await makeToken(store, u), user: { name: u.name, role: u.role, mustChange: !!u.mustChange } });
    }

    const me = await readToken(store, req);
    if (!me) return err("Session expirée, reconnecte-toi.", 401);
    const isAdmin = me.role === "admin";
    const needAdmin = () => {
      if (!isAdmin) throw Object.assign(new Error("Réservé à Awen et Bilot."), { status: 403 });
    };
    if (path === "me/password" && method === "POST") {
      const users = (await store.get("users")) || [];
      const u = users.find((x) => x.name === me.name);
      const cur = String(body.current || "");
      const ok = u.passHash ? await passCheck(cur, u.passHash) : !!u.pinHash && safeEq(u.pinHash, await sha("pin:" + cur));
      if (!ok) return err("Mot de passe actuel faux.", 403);
      const next = String(body.next || "");
      const bad = passProblem(next, u.name);
      if (bad) return err(bad);
      u.passHash = await passHash(next);
      delete u.pinHash;
      delete u.mustChange;
      await store.set("users", users);
      await log(store, me, "mdp_change", {});
      return json({ ok: true });
    }
    if (path === "transfer/create" && method === "POST") {
      needAdmin();
      const code = "TE-" + rid(32);
      await store.set(`transfer/${await sha(code)}`, { at: nowIso(), by: me.name, used: false });
      await log(store, me, "transfert_code", {});
      return json({ code, expiresAt: new Date(Date.now() + 15 * 60e3).toISOString() });
    }

    // --- coffre-fort (admins) : mots de passe chiffres AES-256-GCM, jamais envoyes dans l'etat.
    // Une valeur ne sort que sur demande (vault/reveal), et chaque affichage est note au journal.
    if (path === "vault" && method === "GET") {
      needAdmin();
      return json(await vaultList(store, me));
    }
    if (path === "vault/save" && method === "POST") {
      needAdmin();
      const title = String(body.title || "").trim().slice(0, 80);
      if (!title) return err("Mets un nom (ex : GeeLark, Hero SMS, Gmail de Chloé).");
      const old = body.id ? await store.get(`vault/${body.id}`) : null;
      if (body.id && (!old || (old.private && old.by !== me.name))) return err("Entrée introuvable.", 404);
      const key = await vaultKey(env, store);
      const keepOr = async (field, v, max) => {
        if (v === undefined || v === null) return old ? old[field] : null; // champ non envoye = on garde
        const s = String(v).slice(0, max);
        return s.trim() ? await vaultEnc(key, s) : null;
      };
      const e = {
        id: old ? old.id : rid(10),
        title,
        login: String(body.login || "").trim().slice(0, 120),
        url: String(body.url || "").trim().slice(0, 300),
        cat: String(body.cat || "").trim().slice(0, 40),
        private: !!body.private,
        passwordEnc: await keepOr("passwordEnc", body.password, 300),
        twofaEnc: await keepOr("twofaEnc", body.twofa === undefined ? undefined : cleanTotp(body.twofa) || String(body.twofa || "").trim(), 300),
        noteEnc: await keepOr("noteEnc", body.note, 1000),
        by: old ? old.by : me.name,
        at: old ? old.at : nowIso(),
        updatedAt: nowIso(),
        updatedBy: me.name,
      };
      await store.set(`vault/${e.id}`, e);
      await log(store, me, old ? "coffre_modif" : "coffre_ajout", { coffre: title });
      return json(await vaultList(store, me));
    }
    if (path === "vault/reveal" && method === "POST") {
      needAdmin();
      const e = await store.get(`vault/${String(body.id || "")}`);
      if (!e || (e.private && e.by !== me.name)) return err("Entrée introuvable.", 404);
      const field = { password: "passwordEnc", twofa: "twofaEnc", note: "noteEnc" }[body.field];
      if (!field || !e[field]) return err("Rien à afficher.", 404);
      const value = await vaultDec(await vaultKey(env, store), e[field]);
      if (value === null) return err("Indéchiffrable : la clé du coffre a changé.", 500);
      await log(store, me, "coffre_vu", { coffre: e.title, champ: { password: "mot de passe", twofa: "2FA", note: "note" }[body.field] });
      return json({ value });
    }
    if (path === "vault/delete" && method === "POST") {
      needAdmin();
      const e = await store.get(`vault/${String(body.id || "")}`);
      if (!e || (e.private && e.by !== me.name)) return err("Entrée introuvable.", 404);
      await store.delete(`vault/${e.id}`);
      await log(store, me, "coffre_suppr", { coffre: e.title });
      return json(await vaultList(store, me));
    }

    // --- compta (admins seulement) : depenses et gains d'Awen et Bilot, partages 50/50
    if (path === "compta" && method === "GET") {
      needAdmin();
      return json(await comptaState(store, env));
    }
    if (path === "compta/entry" && method === "POST") {
      needAdmin();
      const e = cleanComptaEntry(body);
      if (e.error) return err(e.error);
      const old = body.id ? await store.get(`compta/${body.id}`) : null;
      const id = old ? old.id : rid(10);
      const entry = { ...e, id, by: old ? old.by : me.name, at: old ? old.at : nowIso(), editedAt: old ? nowIso() : undefined };
      await store.set(`compta/${id}`, entry);
      await log(store, me, old ? "compta_modif" : "compta_ajout", { compta: `${entry.kind === "gain" ? "Gain" : "Dépense"} ${(entry.amountCents / 100).toFixed(2)} ${entry.currency} : ${entry.label}` });
      return json(await comptaState(store, env));
    }
    if (path === "compta/delete" && method === "POST") {
      needAdmin();
      const old = await store.get(`compta/${String(body.id || "")}`);
      if (!old) return err("Ligne introuvable.", 404);
      await store.delete(`compta/${old.id}`);
      await log(store, me, "compta_suppr", { compta: `${old.kind === "gain" ? "Gain" : "Dépense"} ${(old.amountCents / 100).toFixed(2)} ${old.currency} : ${old.label}` });
      return json(await comptaState(store, env));
    }
    if (path === "compta/settings" && method === "POST") {
      needAdmin();
      const cs = (await store.get("comptaSettings")) || {};
      if (body.auto) {
        cs.manual = false;
        await store.set("comptaSettings", cs);
        await log(store, me, "compta_taux", { compta: "taux du jour (automatique)" });
        return json(await comptaState(store, env));
      }
      const rate = Number(String(body.usdRate ?? "").replace(",", "."));
      if (!(rate > 0.3 && rate < 3)) return err("Taux dollar vers euro invalide (ex : 0,92).");
      cs.usdRate = Math.round(rate * 10000) / 10000;
      cs.manual = true;
      await store.set("comptaSettings", cs);
      await log(store, me, "compta_taux", { compta: `1 $ = ${cs.usdRate} € (à la main)` });
      return json(await comptaState(store, env));
    }

    // --- etat complet pour l'interface
    if (path === "state" && method === "GET") {
      // migration unique (12 nov.) : comptes achetes mal lus par l ancien lecteur
      if (!(await store.get("migr/creds1"))) { const n = await repairBought(store); await store.set("migr/creds1", { at: nowIso(), n }); if (n) await log(store, null, "comptes_repares", { n }); }
      const settings = await getSettings(store);
      const secrets = await getSecrets(store);
      // sante Metricool verifiee toute seule toutes les 20 min : un compte qui ne poste plus remonte en priorite
      if (secrets.mcToken && secrets.mcUserId) {
        const last = await store.get("alertsAt");
        if (!last || Date.now() - new Date(last).getTime() > 20 * 60e3) {
          try { await mcHealth(env, store); } catch {}
          try { await postsSync(env, store); } catch {}
        }
      }
      const alerts = (await store.get("alerts")) || [];
      const accounts = await listJson(store, "accounts/");
      const stockAll = (await store.get("stock/bought")) || [];
      const texts = await listJson(store, "texts/");
      const media = (await listJson(store, "mediameta/")).sort((a, b) => (a.at < b.at ? 1 : -1));
      const posts = await listJson(store, "posts/");
      const today = todayLocal(settings.timezone);
      const meU = ((await store.get("users")) || []).find((u) => u.name === me.name);
      const out = {
        me: { ...me, mustChange: !!meU?.mustChange },
        build: env.build || "",
        today,
        statusLabels: STATUS,
        strategyLabels: STRATEGY,
        settings: { ...settings, proxy: activeProxy(settings).proxy, socksPort: activeProxy(settings).socksPort, proxyFr: settings.proxy, socksPortFr: settings.socksPort, ipProfile: ipProfile(settings), ipProfiles: IP_PROFILES },
        configured: { rotation: !!activeProxy(settings, secrets).rotationUrl, rotationFr: !!secrets.rotationUrl, rotationUk: !!secrets.rotationUrlUk, proxyUk: !!settings.proxyUk, metricool: !!(secrets.mcToken && secrets.mcUserId), mcToken: !!secrets.mcToken, mcUserId: !!secrets.mcUserId, proxy: !!activeProxy(settings).proxy, tiny: !!secrets.tinyToken, sms: smsProvs(secrets).length > 0, smsHero: !!secrets.heroToken, smsOnline: soOn(secrets), smsPool: !!secrets.spKey, smsProvider: PROV_NAME[smsProvs(secrets)[0]] || "Hero SMS", smsProvs: smsProvs(secrets).map((k) => ({ k, name: PROV_NAME[k] })) },
        smsCountries: smsCountriesOn(settings),
        sms: (await store.get("sms/current")) || null,
        emailAct: (await store.get("email/current")) || null,
        geelarkBurned: (await store.get("geelark/burned")) || [],
        stock: (() => {
          const st = stockAll;
          const mine = st.find((x) => x.status === "pris" && x.takenBy === me.name);
          return { dispo: st.filter((x) => x.status === "dispo").length, pris: st.filter((x) => x.status === "pris").length, utilise: st.filter((x) => x.status === "utilise").length, rate: st.filter((x) => x.status === "rate").length, scam: st.filter((x) => x.status === "scam").length, mine: mine ? { id: mine.id, user: mine.user, pass: mine.pass, totp: mine.totp, order: mine.order } : null, list: isAdmin ? st.map((x) => ({ id: x.id, user: x.user, order: x.order, status: x.status, takenBy: x.takenBy || "", reason: x.reason || "", accountId: x.accountId || "", addedAt: x.addedAt })) : undefined };
        })(),
        smsHistory: (await listJson(store, "smslog/")).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 15),
        linkStats: (await store.get("linkstats")) || null,
        extraLinks: (await store.get("extralinks")) || [],
        postsSyncAt: (await store.get("postsSyncAt")) || null,
        lastIp: (await store.get("lastip")) || null,
        accounts: accounts.sort((a, b) => a.num - b.num),
        texts: texts.map((t) => ({ id: t.id, group: t.group, text: t.text, fr: t.fr || "", off: !!t.off })),
        media: media.map((m) => ({ id: m.id, group: m.group, kind: m.kind || "post", filename: m.filename, at: m.at, nsfwV: m.nsfwV, nsfwOk: m.nsfwOk })),
        posts: posts.sort((a, b) => (a.at < b.at ? -1 : 1)),
        tasks: computeTasks(accounts, settings, today, alerts, posts),
        mcAlerts: alerts.map((x) => ({ accountId: x.accountId, pseudo: x.pseudo, msg: x.msg })),
      };
      if (isAdmin) {
        const logKeys = (await store.list("logs/")).sort().slice(-300);
        out.logs = (await Promise.all(logKeys.map((k) => store.get(k)))).filter(Boolean).reverse();
        out.users = ((await store.get("users")) || []).map((u) => ({ name: u.name, role: u.role }));
        out.alerts = alerts;
        out.compta = await comptaState(store, env);
        out.vault = await vaultList(store, me);
        out.lots = lotStats(stockAll, accounts, await listJson(store, "lots/"));
      }
      return json(out);
    }

    // --- stock de comptes achetes : Awen colle / glisse le fichier, la VA en prend un, tout se remplit
    if (path === "stock/import" && method === "POST") {
      needAdmin();
      const items = parseBoughtList(body.text);
      if (!items.length) return err("Aucun compte trouvé. Format attendu par ligne : identifiant, mot de passe, clé 2FA.");
      const st = (await store.get("stock/bought")) || [];
      const accounts = await listJson(store, "accounts/");
      const known = new Set([...st.map((x) => x.user), ...accounts.flatMap((a) => [a.pseudo, a.oldPseudo].filter(Boolean).map((x) => String(x).toLowerCase()))]);
      const lotIn = body.lot && typeof body.lot === "object" ? cleanLot(body.lot) : null;
      const hasLot = lotIn && (lotIn.supplier || lotIn.supplierUrl || lotIn.productUrl || lotIn.unitPrice || lotIn.total);
      const lot = hasLot ? { id: "lot" + rid(8), ...lotIn, boughtAt: nowIso(), by: me.name } : null;
      let added = 0;
      for (const it of items) {
        if (known.has(it.user)) continue;
        known.add(it.user);
        st.push({ id: rid(8), ...it, status: "dispo", addedAt: nowIso(), ...(lot ? { lot: lot.id } : {}) });
        added++;
      }
      if (lot && added) {
        const n = (await store.list("lots/")).length + 1;
        lot.name = `Lot ${n}${lot.supplier ? " · " + lot.supplier : ""}`;
        lot.qty = added;
        if (!lot.total && lot.unitPrice) lot.total = Math.round(lot.unitPrice * added * 100) / 100;
        await store.set(`lots/${lot.id}`, lot);
      }
      await store.set("stock/bought", st);
      await log(store, me, "stock_importe", { ajoutes: added, doublons: items.length - added, lot: lot && added ? lot.name : undefined });
      return json({ added, skipped: items.length - added, dispo: st.filter((x) => x.status === "dispo").length, lot: lot && added ? lot.name : null });
    }

    // fiche d'un lot : fournisseur, liens, prix. Un ancien lot (numero de commande) devient un vrai lot a la 1re modif.
    if (path === "lots/save" && method === "POST") {
      needAdmin();
      const key = String(body.key || "");
      const data = cleanLot(body);
      const st = (await store.get("stock/bought")) || [];
      let lot = key.startsWith("lot") ? await store.get(`lots/${key}`) : null;
      if (key.startsWith("lot") && !lot) return err("Lot introuvable.", 404);
      if (!lot) {
        const items = st.filter((x) => lotKey(x) === key);
        if (!items.length) return err("Lot introuvable.", 404);
        const n = (await store.list("lots/")).length + 1;
        lot = { id: "lot" + rid(8), name: `Lot ${n}`, boughtAt: items.map((x) => x.addedAt).sort()[0] || nowIso(), by: me.name, qty: items.length };
        for (const x of items) x.lot = lot.id;
        await store.set("stock/bought", st);
      }
      Object.assign(lot, data);
      const nm = String(body.name || "").trim().slice(0, 80);
      if (nm) lot.name = nm;
      lot.updatedAt = nowIso();
      await store.set(`lots/${lot.id}`, lot);
      await log(store, me, "lot_modifie", { lot: lot.name, fournisseur: lot.supplier || undefined });
      return json({ ok: true, key: lot.id });
    }
    if (path === "stock/take" && method === "POST") {
      const st = (await store.get("stock/bought")) || [];
      // deja un compte pris par cette personne et pas fini : on le redonne (pas deux a la fois)
      let it = st.find((x) => x.status === "pris" && x.takenBy === me.name);
      if (!it) {
        it = st.find((x) => x.status === "dispo");
        if (!it) return err("Plus de compte acheté en stock. Préviens Awen.");
        it.status = "pris";
        it.takenBy = me.name;
        it.takenAt = nowIso();
        await store.set("stock/bought", st);
        await log(store, me, "stock_pris", { user: it.user });
      }
      return json({ id: it.id, user: it.user, pass: it.pass, totp: it.totp, order: it.order });
    }
    // compte du stock qui ne marche pas : on passe au suivant tout de suite (même téléphone GeeLark, même IP).
    // scam = faute du vendeur (mot de passe faux, 2FA refusée, déjà banni) : rangé à part pour le remboursement.
    // sinon : remis en stock, à la FIN de la file (avant : « Rendre au stock » redonnait toujours le même compte).
    if (path === "stock/next" && method === "POST") {
      const st = (await store.get("stock/bought")) || [];
      const i = st.findIndex((x) => x.id === String(body.id || ""));
      const it = st[i];
      if (!it || it.status !== "pris") return err("Ce compte n'est plus en cours.");
      if (it.takenBy !== me.name && !isAdmin) return err("Ce compte est pris par quelqu'un d'autre.");
      delete it.takenBy;
      delete it.takenAt;
      it.reason = String(body.reason || "").slice(0, 200);
      if (body.scam) {
        it.status = "scam";
        it.scamAt = nowIso();
        it.scamBy = me.name;
      } else {
        it.status = "dispo";
        it.skippedAt = nowIso();
        st.splice(i, 1);
        st.push(it);
      }
      const next = st.find((x) => x.status === "dispo" && x.id !== it.id);
      if (next) {
        next.status = "pris";
        next.takenBy = me.name;
        next.takenAt = nowIso();
      }
      await store.set("stock/bought", st);
      // banni a la connexion : Meta a lie ce telephone GeeLark au compte banni, on ne le reutilise plus
      const gpb = body.burn ? String(body.geelarkProfile || "").trim().slice(0, 60).toLowerCase() : "";
      if (gpb) {
        const burned = (await store.get("geelark/burned")) || [];
        if (!burned.includes(gpb)) burned.push(gpb);
        await store.set("geelark/burned", burned.slice(-300));
      }
      await log(store, me, body.scam ? "stock_scam" : "stock_saute_file", { user: it.user, reason: it.reason || undefined, order: it.order || undefined, geelarkProfile: gpb || undefined });
      if (next) await log(store, me, "stock_pris", { user: next.user });
      return json({ next: next ? { id: next.id, user: next.user, pass: next.pass, totp: next.totp, order: next.order } : null, dispo: st.filter((x) => x.status === "dispo").length });
    }
    if (path === "stock/release" && method === "POST") {
      const st = (await store.get("stock/bought")) || [];
      const i = st.findIndex((x) => x.id === String(body.id || ""));
      const it = st[i];
      if (!it || it.status !== "pris") return err("Ce compte n'est plus en cours.");
      if (it.takenBy !== me.name && !isAdmin) return err("Ce compte est pris par quelqu'un d'autre.");
      it.status = "dispo";
      delete it.takenBy;
      delete it.takenAt;
      // à la fin de la file : le prochain « Prendre » donne un autre compte
      st.splice(i, 1);
      st.push(it);
      await store.set("stock/bought", st);
      await log(store, me, "stock_rendu", { user: it.user });
      return json({ ok: true });
    }

    // --- aide : on note quand la VA ouvre une explication (montre ou le tuto est flou)
    if (path === "help/seen" && method === "POST") {
      const k = String(body.k || "").replace(/[^a-z0-9_]/gi, "").slice(0, 30);
      if (k) await log(store, me, "aide_ouverte", { aide: k });
      return json({ ok: true });
    }

    // --- IP
    if (path === "ip" && method === "GET") {
      const settings = await getSettings(store);
      const ip = await currentIp(env, settings);
      if (!ip) return err("Impossible de lire l'IP du proxy. Vérifie le proxy dans Réglages.", 502);
      return json(ip);
    }
    // la VA choisit France ou UK au debut de chaque compte : proxy, rotation et pays du numero suivent
    if (path === "ip/profile" && method === "POST") {
      const settings = await getSettings(store);
      const secrets = await getSecrets(store);
      const k = body.profile === "uk" ? "uk" : body.profile === "fr" ? "fr" : null;
      if (!k) return err("Choisis France ou UK.");
      if (k === "uk" && !(settings.proxyUk && secrets.rotationUrlUk)) return err("Le proxy UK n'est pas encore réglé (demande à Awen).");
      const cur = await store.get("sms/current");
      if (cur && cur.status === "attente" && new Date(cur.expiredAt).getTime() > Date.now()) return err(`Un numéro est en cours (${cur.phone}) : finis ce compte ou rembourse le numéro avant de changer de proxy.`);
      if (settings.ipProfile !== k) {
        settings.ipProfile = k;
        await saveSettings(store, settings);
        await log(store, me, "profil_ip", { profil: k });
      }
      return json({ ipProfile: k });
    }
    // attend la nouvelle IP sans dépasser le budget d'un appel ; « pending » si elle n'est pas encore là
    async function rotateWait(pend, t0) {
      const settings = await getSettings(store);
      const budget = env.rotateBudgetMs ?? 6000;
      const maxWait = env.rotateWaitMs ?? 60000;
      let after = null;
      while (Date.now() - t0 < budget) {
        await new Promise((r) => setTimeout(r, env.rotatePollMs ?? 1500));
        const left = budget - (Date.now() - t0);
        if (left < 500) break;
        const cur = await within(currentIp(env, settings), Math.min(env.ipReadMs ?? 3500, left)).catch(() => null);
        if (cur && (!pend.before || cur.ip !== pend.before)) {
          after = cur;
          break;
        }
      }
      if (!after) {
        if (Date.now() - new Date(pend.at).getTime() < maxWait) return json({ pending: true, since: pend.at });
        await store.delete("rotate/pending");
        await log(store, me, "ip_pas_changee", { before: pend.before, rotateStatus: pend.rotateStatus });
        return err("L'IP n'a pas changé. Réessaie dans 30 secondes.", 409);
      }
      await store.delete("rotate/pending");
      const minMin = IP_PROFILES[pend.profile].minRotateMin;
      const used = (await listJson(store, "accounts/")).find((a) => a.ip === after.ip);
      const q = await within(ipQuality(env, after.ip), 2000).catch(() => null);
      // bad = raison de rechanger tout de suite (le navigateur relance seul, 2 fois max, si le proxy le permet)
      const bad = used ? `IP déjà utilisée par @${used.pseudo}` : q && q.v !== "ok" ? q.why : null;
      const rec = { ...after, at: nowIso(), by: me.name, usedBy: used ? used.pseudo : null, profile: pend.profile, q, bad, retryOk: !minMin };
      await store.set("lastip", rec);
      await log(store, me, "ip_changee", { before: pend.before, ip: after.ip, country: after.country, ipq: q ? `${q.why}${q.isp ? ", " + q.isp : ""}` : null });
      return json(rec);
    }
    if (path === "rotate" && method === "POST") {
      const settings = await getSettings(store);
      const secrets = await getSecrets(store);
      const ap = activeProxy(settings, secrets);
      if (!ap.rotationUrl) return err(`Lien de rotation pas configuré pour le proxy ${IP_PROFILES[ap.k].name} (Réglages).`);
      const minMin = IP_PROFILES[ap.k].minRotateMin;
      const prev = await store.get("lastip");
      if (minMin && prev && prev.profile === ap.k) {
        const left = minMin * 60e3 - (Date.now() - new Date(prev.at).getTime());
        if (left > 0) return err(`Le proxy ${IP_PROFILES[ap.k].name} ne change d'IP que toutes les ${minMin} min. Réessaie dans ${Math.ceil(left / 60e3)} min.`, 429);
      }
      // 28 nov. (Volana : « Erreur 504 à chaque fois ») : une fonction Netlify est coupée au bout de
      // quelques secondes. Avant, on attendait jusqu'à 45 s ici que l'IP change : dès que le proxy
      // mettait un peu de temps, Netlify coupait et renvoyait sa page 504. Maintenant chaque appel
      // reste court (budget ~7 s) : si l'IP n'a pas encore changé, on répond « pending » et le
      // navigateur redemande via rotate/check jusqu'à ce que la nouvelle IP arrive.
      const t0 = Date.now();
      const before = await within(currentIp(env, settings), env.ipReadMs ?? 3500).catch(() => null);
      let rotateStatus = null;
      try {
        const r = await within(env.fetch(ap.rotationUrl, { headers: { "user-agent": "Mozilla/5.0" } }), env.rotateCallMs ?? 4000);
        rotateStatus = r.status;
      } catch (e) {
        // lien lent : la demande est partie, le proxy change souvent l'IP quand même. On attend la suite.
        if (e.message !== "trop long") return err("Le lien de rotation ne répond pas : " + e.message, 502);
        rotateStatus = "lent";
      }
      if (typeof rotateStatus === "number" && rotateStatus >= 400) {
        await log(store, me, "ip_pas_changee", { before: before?.ip || null, rotateStatus });
        return err(`Le lien de rotation a répondu une erreur (code ${rotateStatus}). Attends 1 min et réessaie. Si ça recommence, préviens Awen : le lien a peut-être expiré (Réglages > Connexions).`, 502);
      }
      const pend = { before: before?.ip || null, profile: ap.k, at: nowIso(), rotateStatus, by: me.name };
      await store.set("rotate/pending", pend);
      return rotateWait(pend, t0);
    }
    if (path === "rotate/check" && method === "POST") {
      const pend = await store.get("rotate/pending");
      if (!pend) return err("Aucun changement d'IP en cours. Clique sur « Changer l'IP ».", 409);
      return rotateWait(pend, Date.now());
    }

    // --- comptes
    // --- comptes
    if (path === "accounts/create" && method === "POST") {
      const settings = await getSettings(store);
      const lastip = await store.get("lastip");
      const pseudo = String(body.pseudo || "").trim().replace(/^@/, "");
      if (!pseudo) return err("Mets le pseudo du compte.");
      // compte achete (« J'ai déjà un compte ») : pas de numero ni d'e-mail a nous, la 2FA sert a se connecter
      const bought = !!body.bought;
      if (!bought && !String(body.phone || "").trim() && !String(body.email || "").trim()) return err("Mets le numéro ou l'e-mail utilisé.");
      if (String(body.totp || "").trim() && !cleanTotp(body.totp)) return err("Clé 2FA invalide : colle la clé (lettres et chiffres) ou le lien otpauth://.");
      if (!String(body.password || "").trim()) return err("Mets le mot de passe.");
      const accounts = await listJson(store, "accounts/");
      if (accounts.some((a) => a.pseudo.toLowerCase() === pseudo.toLowerCase() && a.status !== "saute")) return err("Ce pseudo existe déjà dans le CRM.");
      const gpc = String(body.geelarkProfile || "").trim().toLowerCase();
      if (gpc && ((await store.get("geelark/burned")) || []).includes(gpc)) return err(settings.tool === "geelark" ? "Ce téléphone GeeLark a déjà raté une inscription : crée un NOUVEAU téléphone GeeLark." : "Ce profil AdsPower a déjà raté une inscription : crée un NOUVEAU profil AdsPower (autre nom).");
      // L'IP doit etre fraiche pour COMMENCER (etape 1, controle cote navigateur, 15 min).
      // La creation complete (GeeLark, SMS, inscription) prend souvent 30 a 60 min : a
      // l'enregistrement on accepte l'IP changee jusqu'a IP_SAVE_MAX_H heures, tant qu'aucun
      // autre compte ne l'utilise (controle juste en dessous).
      if (!lastip) return err("Change l'IP avant de créer le compte (bouton 🔄).");
      if (Date.now() - new Date(lastip.at).getTime() > IP_SAVE_MAX_H * 3600e3) return err(`L'IP a été changée il y a plus de ${IP_SAVE_MAX_H} h. Change l'IP et recommence le compte.`);
      if ((lastip.profile || "fr") !== ipProfile(settings)) return err(`L'IP actuelle vient du proxy ${IP_PROFILES[lastip.profile || "fr"].name}, mais le compte est en ${IP_PROFILES[ipProfile(settings)].name}. Change l'IP.`);
      if (accounts.some((a) => a.ip === lastip.ip)) return err("Cette IP a déjà servi pour un autre compte. Change l'IP.");
      if (lastip.q && lastip.q.v === "grillee") return err("Cette IP est une IP de datacenter : Threads la repère. Change l'IP.");
      // groupe : celui du compte remplace, sinon le groupe le moins rempli
      let replaces = null;
      let group = body.group;
      const dead = accounts.filter((a) => a.status === "saute" && !a.replacedBy).sort((a, b) => (a.deadAt < b.deadAt ? -1 : 1));
      if (dead.length) {
        replaces = dead[0];
        group = replaces.group;
      }
      if (!group || !settings.groups.some((g) => g.id === group)) {
        const alive = accounts.filter((a) => ALIVE.includes(a.status));
        const count = (g) => alive.filter((a) => a.group === g.id).length;
        // seulement les groupes qui ont de quoi poster (textes actifs, et photos si le groupe en demande)
        const texts = await listJson(store, "texts/");
        const media = await listJson(store, "mediameta/");
        const ready = settings.groups.filter((g) => texts.some((t) => t.group === g.id && !t.off) && (!g.withPhoto || media.some((m) => m.group === g.id && (m.kind || "post") === "post" && mediaUsable(m))));
        group = [...(ready.length ? ready : settings.groups)].sort((a, b) => count(a) - count(b))[0].id;
      }
      // stratégie : celle du compte remplacé, sinon la moins remplie par rapport à la cible
      let strategy = replaces ? replaces.strategy : null;
      if (!strategy || !STRATEGY[strategy]) {
        const target = settings.strategies || { epingle: 5, lien: 5, relais: 5 };
        const alive = accounts.filter((a) => ALIVE.includes(a.status));
        const countS = (k) => alive.filter((a) => a.strategy === k).length;
        const usable = Object.keys(STRATEGY).filter((k) => k !== "relais" || (settings.hub && settings.hub.pseudo));
        strategy = usable.map((k) => ({ k, gap: (target[k] || 0) - countS(k), ratio: countS(k) / Math.max(1, target[k] || 0) })).sort((a, b) => b.gap - a.gap || a.ratio - b.ratio)[0].k;
      }
      // lien : cree sur TinyURL avec le pseudo ; sinon le prochain lien libre de la liste
      const usedLinks = new Set(accounts.filter((a) => a.status !== "saute").map((a) => a.link));
      let link = (settings.links || []).find((l) => l && !usedLinks.has(l)) || (replaces ? replaces.link : "") || "";
      let linkNote = "";
      let linkAlias = "";
      const secretsC = await getSecrets(store);
      if (strategy !== "relais" && secretsC.tinyToken) {
        try {
          const made = await tinyCreate(env, secretsC, settings, pseudo, body.linkDomain);
          link = made.link;
          linkAlias = made.alias;
        } catch (e) {
          linkNote = e.message;
        }
      }
      const num = accounts.reduce((m, a) => Math.max(m, a.num || 0), 0) + 1;
      const acc = {
        id: rid(8),
        num,
        pseudo,
        phone: String(body.phone || "").trim(),
        smsId: String(body.smsId || "").trim(),
        emailId: String(body.emailId || "").trim(),
        password: String(body.password).trim(),
        email: String(body.email || "").trim(),
        emailPassword: String(body.emailPassword || "").trim(),
        totp: cleanTotp(body.totp),
        bought,
        geelarkProfile: String(body.geelarkProfile || "").trim(),
        tool: settings.tool === "geelark" ? "geelark" : "adspower",
        group,
        strategy,
        link: strategy === "relais" ? "" : link,
        linkAlias: strategy === "relais" ? "" : linkAlias,
        linkNote,
        linkDomain: body.linkDomain === "tinyurl" ? "tinyurl" : "brand",
        status: "warmup",
        createdAt: nowIso(),
        createdBy: me.name,
        ip: lastip.ip,
        ipCountry: lastip.country,
        ipProfile: lastip.profile || "fr",
        // qualite de l'IP a la creation : pour comparer plus tard les comptes qui sautent (mobile, residentielle, proxy)
        ipq: lastip.q ? { v: lastip.q.v, why: lastip.q.why, isp: lastip.q.isp } : null,
        replaces: replaces ? replaces.id : null,
        history: [{ at: nowIso(), by: me.name, status: "warmup" }],
      };
      // un remplaçant garde la place du mort dans le test engagement (le groupe test reste à la même taille)
      if (replaces?.engage) {
        acc.engage = true;
        acc.engageSince = todayLocal(settings.timezone);
        acc.engagePending = true; // le test commence vraiment le jour où il est branché à Metricool
      }
      await store.set(`accounts/${acc.id}`, acc);
      // pseudo utilise : il sort de la banque pour de bon
      {
        const low = pseudo.toLowerCase();
        if ((settings.pseudoBank || []).some((x) => String(x).toLowerCase() === low) || !(settings.pseudosUsed || []).includes(low)) {
          settings.pseudoBank = (settings.pseudoBank || []).filter((x) => String(x).toLowerCase() !== low);
          settings.pseudosUsed = [...new Set([...(settings.pseudosUsed || []), low])].slice(-5000);
          await saveSettings(store, settings);
        }
      }
      if (replaces) {
        replaces.replacedBy = acc.id;
        await store.set(`accounts/${replaces.id}`, replaces);
      }
      if (body.stockId) {
        const st = (await store.get("stock/bought")) || [];
        const it = st.find((x) => x.id === String(body.stockId));
        if (it) {
          it.status = "utilise";
          it.accountId = acc.id;
          it.usedAt = nowIso();
          await store.set("stock/bought", st);
        }
      }
      await log(store, me, "compte_cree", { accountId: acc.id, pseudo, achete: bought || undefined, ip: acc.ip, group, strategy, lien: acc.link || null, replaces: replaces?.pseudo || null });
      if (acc.smsId) await smsClose(env, store, acc.smsId, "fini");
      if (acc.emailId) await emailClose(env, store, acc.emailId, "fini");
      if (linkNote) await log(store, me, "lien_non_cree", { accountId: acc.id, pseudo, raison: linkNote });
      return json(acc);
    }
    // --- TinyURL : lien perso de la modele (ex chauna.live/chloe -> page de liens), garde a vie par le menage
    if (path === "tiny/model" && method === "POST") {
      needAdmin();
      const secrets = await getSecrets(store);
      const settings = await getSettings(store);
      const alias = String(body.alias || settings.model?.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const made = await tinyCreate(env, secrets, settings, alias, body.linkDomain);
      const extra = await store.get("extralinks") || [];
      extra.push({ link: made.link, alias: made.alias, to: settings.model?.link || "", at: nowIso(), by: me.name });
      await store.set("extralinks", extra);
      await log(store, me, "lien_cree", { lien: made.link, vers: settings.model?.link || "" });
      return json(made);
    }
    // --- TinyURL : menage des vieux liens d'un domaine (jamais ceux des comptes du CRM)
    if (path === "tiny/cleanup" && (method === "GET" || method === "POST")) {
      needAdmin();
      const secrets = await getSecrets(store);
      if (!secrets.tinyToken) return err("TinyURL pas branché (Réglages > Connexions, champ 5).");
      const settings = await getSettings(store);
      const domain = String(url.searchParams.get("domain") || body.domain || settings.tinyDomain || "").trim().toLowerCase();
      if (!domain) return err("Domaine manquant.");
      const base = env.tinyBase || "https://api.tinyurl.com";
      const H = { Authorization: `Bearer ${secrets.tinyToken}`, Accept: "application/json", "Content-Type": "application/json" };
      const keep = new Set([...(await listJson(store, "accounts/")).filter((a) => a.link).map((a) => a.link), ...((await store.get("extralinks")) || []).map((x) => x.link)].map((l) => l.replace(/^https?:\/\//, "").toLowerCase()));
      const found = [];
      for (const type of ["available", "archived"]) {
        for (let page = 1; page <= 60; page++) {
          const r = await env.fetch(`${base}/urls/${type}?page=${page}`, { headers: H });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) return err(`TinyURL ${r.status} : ${(j.errors || []).join(" ") || "liste refusée"}`);
          const items = Array.isArray(j.data) ? j.data : [];
          for (const it of items) {
            const list = Array.isArray(it.aliases) && it.aliases.length ? it.aliases : [it];
            for (const x of list) {
              const d = String(x.domain?.name || x.domain || "").toLowerCase();
              const al = String(x.alias || "");
              if (d === domain && al && !keep.has(`${d}/${al.toLowerCase()}`) && !found.some((f) => f.alias === al)) found.push({ alias: al, type });
            }
          }
          const more = j.meta?.pagination ? page < (j.meta.pagination.total_pages || j.meta.pagination.last_page || 0) : items.length > 0 && (j.hasMore ?? j.links?.next ?? items.length >= 25);
          if (!items.length || !more) break;
        }
      }
      if (method === "GET") return json({ domain, count: found.length, kept: keep.size, sample: found.slice(0, 10).map((f) => `${domain}/${f.alias}`) });
      if (body.confirm !== domain) return err("Confirmation manquante.");
      let deleted = 0;
      const failed = [];
      for (const f of found) {
        const r = await env.fetch(`${base}/alias/${encodeURIComponent(domain)}/${encodeURIComponent(f.alias)}`, { method: "DELETE", headers: H });
        if (r.ok) deleted++;
        else failed.push(`${f.alias} (${r.status})`);
      }
      await log(store, me, "tiny_menage", { domaine: domain, supprimes: deleted, echecs: failed.length });
      return json({ domain, deleted, failed: failed.slice(0, 10), failedCount: failed.length });
    }
    // --- numeros Hero SMS
    // --- e-mails d'activation (Hero) : creer le compte Threads/Instagram avec un e-mail, le code arrive ici.
    // Ajoute le 30 oct. : les numeros virtuels ne recoivent le code qu'environ 1 fois sur 13 en France.
    if (path === "email/domains" && method === "GET") {
      const secrets = await getSecrets(store);
      if (!secrets.heroToken) return err("Hero SMS pas branché (Réglages > Connexions, champ 6).");
      const settings = await getSettings(store);
      const d = await heroFetch(env, secrets, `/emails/domains?site=${encodeURIComponent(settings.emailSite || "instagram.com")}`);
      return json((d.data || []).map((x) => ({ name: x.name, cost: Number(x.cost), count: Number(x.count) })));
    }
    if (path === "email/buy" && method === "POST") {
      const secrets = await getSecrets(store);
      if (!secrets.heroToken) return err("Hero SMS pas branché (Réglages > Connexions, champ 6).");
      const settings = await getSettings(store);
      const cur = await store.get("email/current");
      if (cur && cur.status === "attente") return err(`Un e-mail est déjà en cours (${cur.email}). Utilise-le ou annule-le.`);
      const site = settings.emailSite || "instagram.com";
      // domaines a essayer : les grands webmails d'abord (Instagram leur fait plus confiance), puis le moins cher.
      // La liste de Hero annonce parfois du stock qui n'existe plus (« No numbers / mailboxes ») : on passe au suivant.
      let cands = String(body.domain || "").trim() ? [String(body.domain).trim()] : [];
      if (!cands.length) {
        const doms = ((await heroFetch(env, secrets, `/emails/domains?site=${encodeURIComponent(site)}`)).data || []).filter((x) => Number(x.count) > 0);
        const big = /^(gmail|outlook|hotmail|live|yahoo|icloud|aol|gmx|mail|proton)\./i;
        doms.sort((a, b) => (big.test(b.name) ? 1 : 0) - (big.test(a.name) ? 1 : 0) || Number(a.cost) - Number(b.cost));
        cands = doms.slice(0, 8).map((x) => x.name);
        if (!cands.length) return err("Hero n'a plus d'e-mail disponible pour Instagram. Réessaie plus tard ou prends un numéro.");
      }
      let d = null;
      let domain = "";
      let lastErr = null;
      for (const dom of cands) {
        try {
          d = await heroFetch(env, secrets, "/emails", { method: "POST", body: { site, domain: dom } });
          domain = dom;
          break;
        } catch (e) {
          lastErr = e;
          if (!(e.status === 404 || /no numbers|mailbox|not available|out of stock/i.test(e.message))) break;
        }
      }
      if (!d) {
        if (lastErr && (lastErr.status === 404 || /no numbers|mailbox|not available|out of stock/i.test(lastErr.message))) return err("Hero n'a plus d'e-mail disponible en ce moment. Réessaie dans quelques minutes ou prends un numéro.");
        if (lastErr && (lastErr.status === 422 || lastErr.status === 400)) return err(`Hero refuse l'achat de l'e-mail (${lastErr.message.replace(/^Hero SMS /, "")}).`);
        throw lastErr || new Error("Hero n'a pas renvoyé d'e-mail.");
      }
      const x = d.data || d;
      if (!x || !x.id || !x.email) throw new Error("Hero n'a pas renvoyé d'e-mail.");
      const act = { id: String(x.id), email: x.email, domain, site, price: Number(x.cost || 0), createdAt: nowIso(), status: "attente", code: null, by: me.name };
      await store.set("email/current", act);
      await store.set(`emaillog/${act.id}`, act);
      await log(store, me, "email_achete", { emailId: act.id, email: act.email, prix: act.price });
      return json(act);
    }
    const emMatch = path.match(/^email\/([a-zA-Z0-9]+)\/(code|cancel|finish)$/);
    if (emMatch && method === "POST") {
      const [, eid, what] = emMatch;
      const secrets = await getSecrets(store);
      const act = await store.get(`emaillog/${eid}`);
      if (!act) return err("E-mail introuvable.", 404);
      const save = async () => {
        await store.set(`emaillog/${eid}`, act);
        const cur = await store.get("email/current");
        if (cur && cur.id === eid) await store.set("email/current", act.status === "attente" ? act : null);
      };
      if (what === "code") {
        if (act.code) return json(act);
        const d = await heroFetch(env, secrets, `/emails/${eid}`);
        const x = d.data || d;
        const raw = String(x.value || x.message || "");
        const m6 = raw.match(/\b\d{3}[ -]?\d{3}\b/);
        const code = raw ? (m6 ? m6[0].replace(/[ -]/g, "") : (raw.match(/\d{4,8}/) || [null])[0]) : null;
        if (code) {
          act.code = code;
          act.codeText = raw.slice(0, 300);
          act.codeAt = nowIso();
          await save();
          await log(store, me, "code_recu", { emailId: eid, email: act.email });
        } else if (x.status === "CANCEL" && act.status === "attente") {
          act.status = "expire";
          await save();
        }
        return json(act);
      }
      if (what === "cancel") {
        if (act.code) return err("Un code est déjà arrivé : cet e-mail ne peut plus être remboursé.");
        try {
          await heroFetch(env, secrets, `/emails/${eid}`, { method: "DELETE" });
        } catch (e) {
          if (e.status === 400 && /minute|first|yet/i.test(e.message)) return err("Hero ne rembourse pas encore cet e-mail. Attends 1 à 2 minutes et reclique.");
          if (e.status !== 404 && e.status !== 422) throw e;
        }
        act.status = "annule";
        await save();
        await log(store, me, "email_annule", { emailId: eid, email: act.email });
        return json(act);
      }
      act.status = "fini";
      await save();
      return json(act);
    }
    if (path === "sms/prices" && method === "GET") {
      const secrets = await getSecrets(store);
      const settings = await getSettings(store);
      const provs = smsProvs(secrets);
      if (!provs.length) return err("Aucun site de numéros branché (Réglages > Connexions).");
      const want = String(url.searchParams.get("countries") || "").split(",").map(Number).filter(Boolean);
      const countries = want.length && me.role === "admin" ? SMS_COUNTRIES.filter((c) => want.includes(c.id)) : smsCountriesOn(settings);
      const out = [];
      for (const prov of provs) {
        try {
          if (prov === "smspool") {
            for (const c of countries) {
              if (!SPOOL_COUNTRY[c.id]) continue;
              let price = null;
              try { const d = await spFetch(env, secrets, "/request/price", { country: SPOOL_COUNTRY[c.id], service: SPOOL_SVC }); price = Number(d.price ?? d.high_price); } catch (e) { if (e.status === 401 || e.status === 403) throw e; }
              // /request/price donne le prix le plus bas affiche (0,14 $), pas ce qui est facture (1,63 $ le 30 oct.) : on montre le plafond
              const cap = Number(settings.smsMaxPrice) > 0 ? Number(settings.smsMaxPrice) : 2;
              out.push({ ...c, prov, provName: PROV_NAME[prov], price: null, maxPrice: cap, stock: Number.isFinite(price) ? null : 0 });
            }
          } else if (prov === "smsonline") {
            for (const c of countries) {
              let o = null;
              try { o = await soOffer(env, secrets, c.id, settings.smsService); } catch (e) { if (e.status === 401 || e.status === 403) throw e; }
              out.push({ ...c, prov, provName: PROV_NAME[prov], price: o ? Number(o.price) : null, stock: o ? Number(o.quantity || 0) : 0 });
            }
          } else {
            const ids = countries.map((c) => c.id).join(",");
            const data = await heroFetch(env, secrets, `/activations/offers/sms?services=${settings.smsService || "ig"}&countries=${ids}`);
            const svc = (data.data || {})[settings.smsService || "ig"] || {};
            for (const c of countries) {
              const o = svc[String(c.id)] || null;
              out.push({ ...c, prov, provName: PROV_NAME[prov], price: o ? Number(o.prices?.default ?? o.prices?.min ?? 0) : null, stock: o ? Number(o.counts?.total || 0) : 0 });
            }
          }
        } catch (e) {
          out.push(...countries.map((c) => ({ ...c, prov, provName: PROV_NAME[prov], price: null, stock: 0, error: e.message.slice(0, 120) })));
        }
      }
      await store.set("smsprices", { at: nowIso(), list: out });
      return json(out);
    }
    if (path === "sms/balance" && method === "GET") {
      const secrets = await getSecrets(store);
      if (url.searchParams.get("prov") === "smspool" || (!url.searchParams.get("prov") && smsProvs(secrets)[0] === "smspool")) {
        if (!secrets.spKey) return err("SMSPool pas branché (Réglages > Connexions, champ 9).");
        const d = await spFetch(env, secrets, "/request/balance");
        return json({ balance: Number(d.balance) || 0, provider: "SMSPool" });
      }
      if (url.searchParams.get("prov") === "hero") { /* force Hero */ } else if (soOn(secrets)) {
        const b = await soFetch(env, secrets, `/customers/${encodeURIComponent(secrets.soUserId)}/balance`);
        return json({ balance: Number(b && b.balance) || 0, provider: "SMSOnline" });
      }
      if (!secrets.heroToken) return err("Hero SMS pas branché (Réglages > Connexions, champ 6).");
      const r = await heroSend(env, `${(env.heroBase || HERO).replace(/\/api\/v1$/, "")}/stubs/handler_api.php?action=getBalance&api_key=${encodeURIComponent(secrets.heroToken)}`);
      const t = await r.text();
      const m = t.match(/ACCESS_BALANCE:([\d.]+)/);
      if (!m) return err("Hero SMS : " + t.slice(0, 120));
      return json({ balance: Number(m[1]) });
    }
    if (path === "sms/buy" && method === "POST") {
      const secrets = await getSecrets(store);
      if (!smsProvs(secrets).length) return err("Aucun site de numéros branché (Réglages > Connexions).");
      const settings = await getSettings(store);
      const country = Number(body.country) || Number(settings.smsCountry) || 14;
      if (!SMS_COUNTRIES.some((c) => c.id === country)) return err("Pays inconnu.");
      if (!smsCountriesOn(settings).some((c) => c.id === country)) return err("Ce pays est désactivé (Réglages). Prends un numéro France.");
      const provs = smsProvs(secrets);
      const prov = provs.includes(body.prov) ? body.prov : provs[0];
      const cur = await store.get("sms/current");
      if (cur && cur.status === "attente" && new Date(cur.expiredAt).getTime() > Date.now()) return err(`Un numéro est déjà en cours (${cur.phone}). Annule-le ou utilise-le.`);
      if (prov === "smspool") {
        if (!SPOOL_COUNTRY[country]) return err("SMSPool n'a pas ce pays ici. Prends un numéro France.");
        // prix plafonne : sans max_price, SMSPool a facture 1,63 $ au lieu de 0,14 $ (test du 30 oct.)
        const maxPrice = Number(settings.smsMaxPrice) > 0 ? Number(settings.smsMaxPrice) : 2;
        // pricing_option 1 = « highest success rate » (le code arrive plus souvent et plus vite, demande d'Awen le 30 oct.) ;
        // si aucun pool de ce type sous le plafond, on retombe sur le moins cher (0)
        const noPool = (e) => (e.status === 400 || e.status === 422) && /price|stock|available|no number|pool/i.test(e.message);
        let d;
        try {
          d = await spFetch(env, secrets, "/purchase/sms", { country: SPOOL_COUNTRY[country], service: SPOOL_SVC, pricing_option: 1, max_price: maxPrice }, { once: true });
        } catch (e) {
          if (!noPool(e)) throw e;
          try {
            d = await spFetch(env, secrets, "/purchase/sms", { country: SPOOL_COUNTRY[country], service: SPOOL_SVC, pricing_option: 0, max_price: maxPrice }, { once: true });
          } catch (e2) {
            if (noPool(e2)) return err(`SMSPool n'a pas de numéro ${SMS_COUNTRIES.find((c) => c.id === country)?.name || ""} à moins de ${maxPrice} $ en ce moment. Réessaie dans quelques minutes ou prends Hero SMS.`);
            throw e2;
          }
        }
        if (!d.order_id) throw new Error("SMSPool n'a pas renvoyé de numéro.");
        const pp = phoneParts(d.number || d.phonenumber, country);
        const act = {
          id: String(d.order_id),
          prov: "smspool",
          ...pp,
          country,
          countryName: SMS_COUNTRIES.find((c) => c.id === country)?.name || String(country),
          price: Number(d.cost ?? d.price ?? 0),
          createdAt: nowIso(),
          expiredAt: new Date(Date.now() + (Number(d.expires_in) > 0 ? Number(d.expires_in) * 1000 : 20 * 60e3)).toISOString(),
          status: "attente",
          code: null,
          smsText: null,
          by: me.name,
        };
        await store.set("sms/current", act);
        await store.set(`smslog/${act.id}`, act);
        await log(store, me, "numero_achete", { smsId: act.id, phone: act.phone, pays: act.countryName, prix: act.price, fournisseur: "SMSPool" });
        return json(act);
      }
      if (prov === "smsonline") {
        const offer = await soOffer(env, secrets, country, settings.smsService);
        if (!offer || !Number(offer.quantity)) return err("Plus de numéro disponible dans ce pays. Essaie un autre pays.");
        const o = await soFetch(env, secrets, `/numbers/${encodeURIComponent(secrets.soUserId)}/order`, { method: "PUT", body: { country: String(country), service: String(offer.id), carrier: "any", maximumPrice: String(offer.price), m: offer.m, n: offer.n, failover: true } });
        if (!o || !o.orderId) throw new Error("SMSOnline n'a pas renvoyé de numéro.");
        const phone = String(o.phoneNumber || "").replace(/^\+/, "");
        const cc = DIAL[country] || "";
        const act = {
          id: String(o.orderId),
          prov: "smsonline",
          phone: "+" + phone,
          local: cc && phone.startsWith(cc) ? phone.slice(cc.length) : phone,
          dial: cc ? "+" + cc : "",
          country,
          countryName: SMS_COUNTRIES.find((c) => c.id === country)?.name || String(country),
          price: Number(o.purchasePrice ?? offer.price ?? 0),
          createdAt: nowIso(),
          expiredAt: o.expiredAtUTC ? new Date(o.expiredAtUTC).toISOString() : new Date(Date.now() + 20 * 60e3).toISOString(),
          status: "attente",
          code: null,
          smsText: null,
          by: me.name,
        };
        await store.set("sms/current", act);
        await store.set(`smslog/${act.id}`, act);
        await log(store, me, "numero_achete", { smsId: act.id, phone: act.phone, pays: act.countryName, prix: act.price, fournisseur: "SMSOnline" });
        return json(act);
      }
      let data;
      let heroOp = null;
      try {
        const t0 = Date.now() - 5000;
        // si la reponse s'est perdue mais que Hero a quand meme cree le numero, on le reprend (pas de double achat)
        const beforeRetry = async () => {
          const act = await heroFetch(env, secrets, "/activations?size=5");
          const fresh = (act.data || []).find((x) => new Date(x.createdAt || 0).getTime() >= t0);
          return fresh ? new Response(JSON.stringify({ data: [fresh] }), { status: 200 }) : null;
        };
        const svcCode = settings.smsService || "ig";
        const pick = settings.heroBestOperator === false ? { best: null } : await heroBestOperator(env, secrets, svcCode, country);
        heroOp = pick.best;
        const buyBody = { service: svcCode, country, amount: 1, verificationType: "sms", ...(heroOp ? { operator: heroOp.code } : {}) };
        try {
          data = await heroFetch(env, secrets, "/activations", { method: "POST", body: buyBody, beforeRetry });
        } catch (e) {
          // plus de stock chez le meilleur operateur : on reprend n'importe quel operateur
          if (!heroOp || !(e.status === 404 || /NO_NUMBERS|not found|no numbers/i.test(e.message))) throw e;
          heroOp = null;
          delete buyBody.operator;
          data = await heroFetch(env, secrets, "/activations", { method: "POST", body: buyBody, beforeRetry });
        }
      } catch (e) {
        if (e.status === 404 || /NO_NUMBERS|not found/i.test(e.message)) return err("Plus de numéro disponible dans ce pays. Essaie un autre pays.");
        throw e;
      }
      const a = Array.isArray(data.data) ? data.data[0] : data.data || data;
      if (!a || !a.id) throw new Error("Hero SMS n'a pas renvoyé de numéro.");
      const phone = String(a.phone || "").replace(/^\+/, "");
      const cc = String(a.countryPhoneCode || "");
      const act = {
        id: String(a.id),
        phone: "+" + phone,
        local: cc && phone.startsWith(cc) ? phone.slice(cc.length) : phone,
        dial: cc ? "+" + cc : "",
        country,
        countryName: SMS_COUNTRIES.find((c) => c.id === country)?.name || String(country),
        price: Number(a.price || 0),
        createdAt: nowIso(),
        expiredAt: a.expiredAt || new Date(Date.now() + 20 * 60e3).toISOString(),
        status: "attente",
        code: null,
        smsText: null,
        by: me.name,
      };
      if (heroOp) { act.operator = heroOp.code; act.opRate = heroOp.rate; }
      await store.set("sms/current", act);
      await store.set(`smslog/${act.id}`, act);
      await log(store, me, "numero_achete", { smsId: act.id, phone: act.phone, pays: act.countryName, prix: act.price, operateur: heroOp ? `${heroOp.code} (${heroOp.rate} %)` : "au hasard" });
      return json(act);
    }
    // diagnostic admin : ce que Hero voit vraiment (activations actives, OTP recus, delivrabilite par pays)
    if (path === "sms/debug" && method === "GET") {
      needAdmin();
      const secrets = await getSecrets(store);
      const out = {};
      const grab = async (k, p) => {
        try { out[k] = await heroFetch(env, secrets, p); } catch (e) { out[k] = { error: e.message }; }
      };
      await grab("actives", "/activations?size=20");
      const id = url.searchParams.get("id");
      if (id) await grab("otps", `/activations/${id}/otp?size=20`);
      for (const lvl of ["very_high", "high", "medium", "low"]) await grab("deliv_" + lvl, `/stats/deliverability?services[]=ig&countries[]=78&countries[]=16&interval=24&successCount=${lvl}&withOperators=true`);
      return json(out);
    }
    const smsMatch = path.match(/^sms\/([a-zA-Z0-9]+)\/(code|cancel|finish)$/);
    if (smsMatch && method === "POST") {
      const [, sid, what] = smsMatch;
      const secrets = await getSecrets(store);
      let act = (await store.get(`smslog/${sid}`)) || null;
      if (!act) return err("Numéro introuvable.", 404);
      const save = async () => {
        await store.set(`smslog/${sid}`, act);
        const cur = await store.get("sms/current");
        if (cur && cur.id === sid) await store.set("sms/current", act.status === "attente" ? act : null);
      };
      if (act.prov === "smspool") {
        if (what === "code") {
          if (act.code) return json(act);
          const d = await spFetch(env, secrets, "/sms/check", { orderid: sid });
          const raw = String(d.sms || "").trim();
          const code = raw && /\d/.test(raw) ? (raw.match(/\d{3}[ -]?\d{3}/) || raw.match(/\d{4,8}/) || [raw])[0].replace(/[ -]/g, "") : null;
          if (code) {
            act.code = code;
            act.smsText = String(d.full_sms || raw).slice(0, 300);
            act.codeAt = nowIso();
            await save();
            await log(store, me, "code_recu", { smsId: sid, phone: act.phone });
          } else if (([2, 5, 6].includes(Number(d.status)) || new Date(act.expiredAt).getTime() < Date.now()) && act.status === "attente") {
            act.status = "expire";
            await save();
          }
          return json(act);
        }
        if (what === "cancel") {
          if (act.code) return err("Un code est déjà arrivé : ce numéro ne peut plus être remboursé. Clique « Terminer ».");
          try {
            await spFetch(env, secrets, "/sms/cancel", { orderid: sid });
          } catch (e) {
            if (e.status === 400) return err("SMSPool refuse le remboursement pour l'instant (" + e.message.replace(/^SMSPool : /, "") + "). Attends 1 à 2 minutes et reclique.");
            throw e;
          }
          act.status = "annule";
          await save();
          await log(store, me, "numero_annule", { smsId: sid, phone: act.phone });
          return json(act);
        }
        act.status = "fini";
        await save();
        return json(act);
      }
      if (what === "code" && act.prov === "smsonline") {
        if (act.code) return json(act);
        const b = await soFetch(env, secrets, `/numbers/${encodeURIComponent(secrets.soUserId)}/order/${sid}`);
        const order = Array.isArray(b) ? b[0] : b;
        const got = soCode(order);
        if (got) {
          act.code = got.code;
          act.smsText = got.text.slice(0, 300);
          act.codeAt = nowIso();
          await save();
          await log(store, me, "code_recu", { smsId: sid, phone: act.phone });
        } else if ((new Date(act.expiredAt).getTime() < Date.now() || /expir|refund|cancel/i.test(order?.status || "")) && act.status === "attente") {
          act.status = "expire";
          await save();
        }
        return json(act);
      }
      if (what === "cancel" && act.prov === "smsonline") {
        if (act.code) return err("Un code est déjà arrivé : ce numéro ne peut plus être remboursé. Clique « Terminer ».");
        try {
          await soFetch(env, secrets, `/numbers/${encodeURIComponent(secrets.soUserId)}/order/${sid}/refund`, { method: "PATCH" });
        } catch (e) {
          if (e.status !== 404 && e.status !== 400) throw e;
        }
        act.status = "annule";
        await save();
        await log(store, me, "numero_annule", { smsId: sid, phone: act.phone });
        return json(act);
      }
      if (what === "finish" && act.prov === "smsonline") {
        act.status = "fini";
        await save();
        return json(act);
      }
      if (what === "code") {
        if (act.code) return json(act);
        let otp = null;
        try {
          const d = await heroFetch(env, secrets, `/activations/${sid}/otp/last`);
          otp = d.data || null;
        } catch (e) {
          // pas encore de SMS : Hero repondait 404, il repond maintenant 400 « Waiting for the first sms » (29 oct.)
          if (e.status !== 404 && !(e.status === 400 && /waiting/i.test(e.message))) throw e;
        }
        if (otp && (otp.smsCode || otp.smsText)) {
          act.code = otp.smsCode || (String(otp.smsText).match(/\d{4,8}/) || [null])[0];
          act.smsText = otp.smsText || "";
          act.codeAt = nowIso();
          await save();
          await log(store, me, "code_recu", { smsId: sid, phone: act.phone });
        } else if (new Date(act.expiredAt).getTime() < Date.now() && act.status === "attente") {
          act.status = "expire";
          await save();
        }
        return json(act);
      }
      if (what === "cancel") {
        if (act.code) return err("Un code est déjà arrivé : ce numéro ne peut plus être remboursé. Clique « Terminer ».");
        try {
          await heroFetch(env, secrets, `/activations/${sid}`, { method: "DELETE" });
        } catch (e) {
          if (e.status === 400 && /2 minutes|first/i.test(e.message)) return err("Hero ne rembourse pas un numéro avant 2 minutes. Attends un peu (de toute façon le code peut encore arriver), puis reclique.");
          if (e.status !== 404 && e.status !== 422) throw e;
        }
        act.status = "annule";
        await save();
        await log(store, me, "numero_annule", { smsId: sid, phone: act.phone });
        return json(act);
      }
      if (what === "finish") {
        try {
          await heroFetch(env, secrets, `/activations/${sid}/finish`, { method: "POST" });
        } catch (e) {
          if (e.status !== 404 && e.status !== 422) throw e;
        }
        act.status = "fini";
        await save();
        return json(act);
      }
    }
    if (path === "accounts/failed" && method === "POST") {
      const gp = String(body.geelarkProfile || "").trim().slice(0, 60);
      await log(store, me, "creation_ratee", { achete: body.bought ? true : undefined, phone: String(body.phone || ""), reason: String(body.reason || "").slice(0, 200), geelarkProfile: gp, ip: ((await store.get("lastip")) || {}).ip || "" });
      // un telephone GeeLark qui a rate une inscription est grille pour Instagram : on ne le laisse plus reutiliser
      if (gp) {
        const burned = (await store.get("geelark/burned")) || [];
        if (!burned.includes(gp.toLowerCase())) burned.push(gp.toLowerCase());
        await store.set("geelark/burned", burned.slice(-300));
      }
      if (body.smsId) await smsClose(env, store, String(body.smsId), "auto");
      if (body.emailId) await emailClose(env, store, String(body.emailId), "auto");
      if (body.stockId) {
        const st = (await store.get("stock/bought")) || [];
        const it = st.find((x) => x.id === String(body.stockId));
        if (it && it.status === "pris") {
          it.status = "rate";
          it.reason = String(body.reason || "").slice(0, 200);
          it.failedAt = nowIso();
          await store.set("stock/bought", st);
        }
      }
      return json({ ok: true });
    }
    const accMatch = path.match(/^accounts\/([a-z0-9]+)\/(warmup|setup|metricool|mcconnect|mcverify|unlink|check|edit|delete|makelink|engage|engaged|manualdone|offmc)$/);
    if (accMatch && method === "POST") {
      const [, id, action] = accMatch;
      const acc = await store.get(`accounts/${id}`);
      if (!acc) return err("Compte introuvable.", 404);
      const settings = await getSettings(store);
      const push = (status, extra = {}) => {
        acc.status = status;
        acc.history = [...(acc.history || []), { at: nowIso(), by: me.name, status, ...extra }];
      };
      if (action === "engage") {
        // admin : met le compte dans le groupe test « engagement manuel » (ou l'en sort)
        needAdmin();
        acc.engage = !!body.on;
        if (acc.engage) acc.engageSince = acc.engageSince || todayLocal(settings.timezone);
        await store.set(`accounts/${id}`, acc);
        await log(store, me, "engagement_test", { accountId: id, pseudo: acc.pseudo, on: acc.engage });
        return json(acc);
      }
      if (action === "engaged") {
        if (!acc.engage) return err("Ce compte n'est pas dans le test engagement.");
        if (!ALIVE.includes(acc.status)) return err("Ce compte n'est plus vivant.");
        const day = todayLocal(settings.timezone);
        acc.lastEngageDay = day;
        acc.engageDays = [...new Set([...(acc.engageDays || []), day])].slice(-120);
        if (body.followers !== undefined && body.followers !== "") {
          acc.followers = Number(body.followers) || 0;
          acc.followersLog = [...(acc.followersLog || []).filter((x) => x.day !== day), { day, n: acc.followers }].slice(-120);
        }
        await store.set(`accounts/${id}`, acc);
        await log(store, me, "engagement_fait", { accountId: id, pseudo: acc.pseudo });
        return json(acc);
      }
      if (action === "manualdone") {
        // compte hors Metricool : la VA a fait le warm-up et poste le texte du jour a la main
        if (!acc.offMc) return err("Ce compte est sur Metricool : il poste tout seul.");
        if (!["actif", "shadowban", "restreint"].includes(acc.status)) return err("Ce compte n'est plus vivant.");
        const day = todayLocal(settings.timezone);
        if (acc.lastManualDay === day) return err("Déjà fait aujourd'hui pour ce compte.");
        const posts = await listJson(store, "posts/");
        const textId = String(body.textId || "");
        if (textId) {
          const tx = await store.get(`texts/${textId}`);
          if (!tx) return err("Texte introuvable.");
          if (posts.some((p) => p.accountId === id && p.textId === textId && p.status !== "annule")) return err("Ce compte a déjà posté ce texte : prends-en un autre.");
          const pid = rid();
          await store.set(`posts/${pid}`, { id: pid, accountId: id, pseudo: acc.pseudo, textId, mediaId: body.mediaId || null, at: nowIso(), day, local: "", slot: "main", status: "publie", manual: true, by: me.name, createdAt: nowIso(), publishedAt: nowIso() });
        }
        acc.lastManualDay = day;
        acc.manualDays = [...new Set([...(acc.manualDays || []), day])].slice(-120);
        await store.set(`accounts/${id}`, acc);
        await log(store, me, "manuel_fait", { accountId: id, pseudo: acc.pseudo, texte: textId || null });
        return json(acc);
      }
      if (action === "offmc") {
        // admin : sort un compte de Metricool (place libre ou marque partagee par erreur). Ses posts a venir sont annules.
        needAdmin();
        if (!ALIVE.includes(acc.status)) return err("Ce compte n'est plus vivant.");
        const secrets = await getSecrets(store);
        const all = await listJson(store, "accounts/");
        const shared = acc.blogId ? all.find((a) => a.id !== id && ALIVE.includes(a.status) && String(a.blogId || "") === String(acc.blogId)) : null;
        const posts = (await listJson(store, "posts/")).filter((p) => p.accountId === id && p.status === "programme" && new Date(p.at).getTime() > Date.now());
        let removed = 0;
        for (const p of posts) {
          try {
            if (p.mcId && (p.blogId || acc.blogId)) await mcFetch(env, secrets, `/v2/scheduler/posts/${p.mcId}?blogId=${p.blogId || acc.blogId}`, { method: "DELETE" });
            p.status = "annule";
            await store.set(`posts/${p.id}`, p);
            removed++;
          } catch {}
        }
        if (acc.blogId && !shared) {
          try { await mcFetch(env, secrets, `/v2/settings/brands/connections/threads?blogId=${acc.blogId}`, { method: "DELETE" }); } catch {}
          acc.oldBlogId = acc.blogId; // marque du CRM, reprise par le prochain compte connecte
        }
        await log(store, me, "hors_metricool", { accountId: id, pseudo: acc.pseudo, blogId: acc.blogId || null, partagee: shared ? shared.pseudo : undefined, postsAnnules: removed });
        acc.blogId = null;
        acc.mcLink = "";
        acc.plannedUntil = null;
        acc.offMc = nowIso();
        if (acc.status === "setup_ok") push("actif", { note: "hors Metricool" });
        await store.set(`accounts/${id}`, acc);
        return json({ account: acc, removed });
      }
      if (action === "makelink") {
        if (acc.strategy === "relais") return err("Un compte relais n'a pas de lien.");
        const secrets = await getSecrets(store);
        if (body.linkDomain) acc.linkDomain = body.linkDomain === "tinyurl" ? "tinyurl" : "brand";
        const made = await tinyCreate(env, secrets, settings, acc.pseudo, acc.linkDomain);
        acc.link = made.link;
        acc.linkAlias = made.alias;
        acc.linkNote = "";
        await log(store, me, "lien_cree", { accountId: id, pseudo: acc.pseudo, lien: acc.link });
      } else if (action === "warmup") {
        // compte acheté : la VA choisit son nouveau pseudo Chloé pendant le warm-up (obligatoire), elle le met sur le compte au setup
        if (acc.bought && !acc.newPseudo) {
          const e = await claimNewPseudo(store, settings, acc, body.newPseudo);
          if (e) return err(e);
        }
        acc.warmupDoneAt = nowIso();
        acc.setupDueAt = nowIso();
        push("attente_setup");
        await log(store, me, "warmup_fait", { accountId: id, pseudo: acc.pseudo });
      } else if (action === "setup") {
        if (acc.status !== "attente_setup") return err("Ce compte n'attend pas de setup.");
        acc.setupAt = nowIso();
        acc.bio = String(body.bio || acc.bio || "");
        // une bio utilisee sort de la banque pour de bon : jamais deux comptes avec la meme bio
        const used = [String(body.bioPick || "").trim(), acc.bio.trim()].filter(Boolean);
        if (used.length) {
          const strat = acc.strategy || "epingle";
          settings.bioBank = settings.bioBank || {};
          settings.bioBank[strat] = (settings.bioBank[strat] || []).filter((b) => !used.includes(String(b).trim()));
          settings.biosUsed = [...new Set([...(settings.biosUsed || []), ...used])].slice(-3000);
          await saveSettings(store, settings);
        }
        if (acc.newPseudo) {
          // le pseudo du vendeur est remplacé sur Threads : c'est maintenant le vrai pseudo (Metricool vérifie celui-ci)
          acc.oldPseudo = acc.pseudo;
          acc.pseudo = acc.newPseudo;
          delete acc.newPseudo;
        }
        const allAcc = await listJson(store, "accounts/");
        const places = mcPlaces(allAcc, settings, id);
        // les comptes deja hors Metricool passent d'abord (les plus anciens) : un nouveau ne prend une place que s'il en reste apres eux
        const queued = allAcc.filter((a) => a.id !== id && a.offMc && ["actif", "shadowban", "restreint"].includes(a.status)).length;
        if (!acc.blogId && places.free - queued <= 0) {
          // Metricool plein : le compte vit « hors Metricool », la VA le fait tourner a la main jusqu'a ce qu'une place se libere
          acc.offMc = nowIso();
          push("actif", { note: "hors Metricool (plus de place)" });
        } else push("setup_ok");
        await log(store, me, "setup_fait", { accountId: id, pseudo: acc.pseudo, ancienPseudo: acc.oldPseudo || undefined, horsMetricool: acc.offMc ? true : undefined });
      } else if (action === "mcconnect") {
        if (!["setup_ok", "actif", "shadowban", "restreint"].includes(acc.status)) return err("Fais d'abord le setup de ce compte.");
        const secrets = await getSecrets(store);
        const label = "@" + acc.pseudo;
        if (!acc.blogId && acc.replaces) {
          // on reprend la marque du compte mort (deja liberee au check)
          const old = await store.get(`accounts/${acc.replaces}`);
          // Bug reel du 4 nov. : deux comptes vivants sur la meme marque (keke_chloe_23 a pris celle de maomi_chloe_02,
          // les posts de maomi sortaient sur keke). On ne reprend la marque que si aucun compte vivant ne l'a deja.
          const holderOld = old?.blogId ? (await listJson(store, "accounts/")).find((a) => a.id !== acc.id && ALIVE.includes(a.status) && String(a.blogId || "") === String(old.blogId)) : null;
          if (old?.blogId && !holderOld) {
            acc.blogId = old.blogId;
            try { await mcFetch(env, secrets, `/v2/settings/brands/connections/threads?blogId=${acc.blogId}`, { method: "DELETE" }); } catch {}
            try { await mcFetch(env, secrets, `/admin/update-label-blog?blogId=${acc.blogId}&newName=${encodeURIComponent(label)}`); } catch {}
          }
        }
        // admin : attribuer a la main une marque libre deja verifiee (ex. marque vide de Metricool), 1er nov.
        if (!acc.blogId && body.useBlogId) {
          needAdmin();
          const want = String(body.useBlogId).trim();
          if (!/^\d+$/.test(want)) return err("Marque Metricool invalide.");
          const all = await listJson(store, "accounts/");
          const holder = all.find((a) => a.id !== acc.id && a.status !== "saute" && String(a.blogId || "") === want);
          if (holder) return err(`Cette marque est déjà prise par @${holder.pseudo}.`);
          const data = await mcFetch(env, secrets, "/v2/settings/brands");
          const b = (Array.isArray(data) ? data : data.data || []).find((x) => String(x.id ?? x.blogId) === want);
          if (!b) return err("Marque introuvable sur Metricool.");
          if (brandThreads(b)) return err("Cette marque a déjà un compte Threads branché : choisis une marque vide.");
          acc.blogId = want;
          try { await mcFetch(env, secrets, `/admin/update-label-blog?blogId=${want}&newName=${encodeURIComponent(label)}`); } catch {}
          await log(store, me, "marque_reprise", { accountId: id, pseudo: acc.pseudo, blogId: want, main: true });
        }
        if (!acc.blogId) {
          // 1er choix : reprendre la marque d'un compte du CRM mort (saute) ou delie, deja payee, au lieu d'en creer une.
          // Jamais une marque que le CRM n'a pas creee (Awen a d'autres marques sur Metricool).
          // Bug reel du 1er nov. : « User has reached the maximum number of brands allowed » (plan 15 marques plein).
          const all = await listJson(store, "accounts/");
          const taken = new Set(all.filter((a) => a.id !== acc.id && a.status !== "saute" && a.blogId).map((a) => String(a.blogId)));
          const ours = new Set(all.flatMap((a) => (a.status === "saute" ? [a.blogId, a.oldBlogId] : [a.oldBlogId])).filter(Boolean).map(String));
          let free = null;
          try {
            const data = await mcFetch(env, secrets, "/v2/settings/brands");
            const list = Array.isArray(data) ? data : data.data || [];
            free = list.map((b) => String(b.id ?? b.blogId)).find((bid) => bid && ours.has(bid) && !taken.has(bid)) || null;
          } catch {}
          if (free) {
            acc.blogId = free;
            try { await mcFetch(env, secrets, `/v2/settings/brands/connections/threads?blogId=${free}`, { method: "DELETE" }); } catch {}
            try { await mcFetch(env, secrets, `/admin/update-label-blog?blogId=${free}&newName=${encodeURIComponent(label)}`); } catch {}
            await log(store, me, "marque_reprise", { accountId: id, pseudo: acc.pseudo, blogId: free });
          } else {
            let made;
            try {
              made = await mcFetch(env, secrets, "/v2/settings/brands", { method: "POST", body: { brandLabel: label } });
            } catch (e) {
              if (/maximum number of brands/i.test(e.message)) throw Object.assign(new Error("Metricool est plein : toutes les marques de l'abonnement sont prises. Préviens Awen (il faut un plan Metricool avec plus de marques). Le compte reste ici, tu le connecteras après."), { status: 409 });
              throw e;
            }
            const bid = made?.data?.id ?? made?.id;
            if (!bid) throw new Error("Metricool n'a pas créé la marque (limite de marques atteinte ?).");
            acc.blogId = String(bid);
            await log(store, me, "marque_creee", { accountId: id, pseudo: acc.pseudo, blogId: acc.blogId });
          }
        }
        const lk = await mcFetch(env, secrets, `/v2/settings/brands/connections/anonymous-link?blogId=${acc.blogId}`, { method: "POST" });
        acc.mcLink = lk?.data?.link || lk?.link || "";
        acc.mcLinkExpires = lk?.data?.expiresAt?.dateTime || "";
        if (!acc.mcLink) throw new Error("Metricool n'a pas donné de lien de connexion.");
        await log(store, me, "lien_metricool", { accountId: id, pseudo: acc.pseudo, blogId: acc.blogId });
      } else if (action === "mcverify") {
        if (!acc.blogId) return err("Clique d'abord sur Connecter à Metricool.");
        const secrets = await getSecrets(store);
        const data = await mcFetch(env, secrets, "/v2/settings/brands");
        const list = Array.isArray(data) ? data : data.data || [];
        const b = list.find((x) => String(x.id ?? x.blogId) === String(acc.blogId));
        if (!b) return err("Marque Metricool introuvable. Clique de nouveau sur Connecter.");
        const th = brandThreads(b);
        if (!th) return json({ connected: false, account: acc });
        if (acc.oldPseudo && th.replace(/^@/, "").toLowerCase() === acc.oldPseudo.toLowerCase()) {
          try { await mcFetch(env, secrets, `/v2/settings/brands/connections/threads?blogId=${acc.blogId}`, { method: "DELETE" }); } catch {}
          return err(`Le pseudo n'a pas été changé sur Threads (encore @${acc.oldPseudo}). Change-le en @${acc.pseudo} dans Instagram (${acc.tool === "adspower" ? "instagram.com, Modifier le profil, Espace Comptes, Nom d'utilisateur" : "appli Instagram, Profil, Modifier le profil, Nom d'utilisateur"}), puis reconnecte.`);
        }
        if (th.replace(/^@/, "").toLowerCase() !== acc.pseudo.toLowerCase()) {
          try { await mcFetch(env, secrets, `/v2/settings/brands/connections/threads?blogId=${acc.blogId}`, { method: "DELETE" }); } catch {}
          return err(`Mauvais compte connecté (@${th}) : c'était le mauvais ${acc.tool === "adspower" ? "profil AdsPower" : "téléphone GeeLark"}. Je l'ai déconnecté. Ouvre le lien dans le ${acc.tool === "adspower" ? "profil AdsPower" : "téléphone"} ${acc.geelarkProfile ? `« ${acc.geelarkProfile} »` : "de ce compte"}, connecté à @${acc.pseudo}.`);
        }
        try { await mcFetch(env, secrets, `/v2/settings/brands/connections/anonymous-link?blogId=${acc.blogId}`, { method: "DELETE" }); } catch {}
        acc.mcLink = "";
        acc.metricoolAt = nowIso();
        if (acc.status === "setup_ok") push("actif");
        if (acc.offMc) {
          delete acc.offMc;
          await log(store, me, "hors_metricool_fini", { accountId: id, pseudo: acc.pseudo, blogId: acc.blogId });
        }
        if (acc.engage && acc.engagePending) { acc.engageSince = todayLocal(settings.timezone); delete acc.engagePending; }
        const alerts = (await store.get("alerts")) || [];
        if (alerts.some((x) => x.accountId === id)) await store.set("alerts", alerts.filter((x) => x.accountId !== id));
        await log(store, me, "metricool_relie", { accountId: id, pseudo: acc.pseudo, blogId: acc.blogId, threads: th });
        await store.set(`accounts/${id}`, acc);
        let plan = null;
        try { plan = await planAccount({ env, store, me, req }, acc, 3); } catch (e) { plan = { created: [], problems: [e.message] }; }
        const fresh = await store.get(`accounts/${id}`);
        return json({ connected: true, threads: th, plan, account: fresh });
      } else if (action === "metricool") {
        const blogId = String(body.blogId || "").trim();
        if (!/^\d+$/.test(blogId)) return err("Choisis la marque Metricool.");
        const accounts = await listJson(store, "accounts/");
        const other = accounts.find((a) => a.blogId === blogId && a.id !== id && ALIVE.includes(a.status));
        if (other) return err(`Cette marque est déjà reliée à @${other.pseudo}.`);
        acc.blogId = blogId;
        acc.metricoolAt = nowIso();
        push("actif");
        if (acc.engage && acc.engagePending) { acc.engageSince = todayLocal(settings.timezone); delete acc.engagePending; }
        await log(store, me, "metricool_relie", { accountId: id, pseudo: acc.pseudo, blogId });
      } else if (action === "check") {
        const st = body.status;
        if (!["actif", "shadowban", "restreint", "saute"].includes(st)) return err("Statut inconnu.");
        acc.lastCheckDay = todayLocal(settings.timezone);
        acc.lastCheckAt = nowIso();
        if (body.followers !== undefined && body.followers !== "") {
          acc.followers = Number(body.followers) || 0;
          acc.followersLog = [...(acc.followersLog || []).filter((x) => x.day !== acc.lastCheckDay), { day: acc.lastCheckDay, n: acc.followers }].slice(-120);
        }
        if (st === "saute") {
          acc.deadAt = nowIso();
          push("saute", { note: String(body.note || "") });
          // on retire ses posts programmes sur Metricool
          const secrets = await getSecrets(store);
          // marque partagee avec un compte encore vivant (bug du 4 nov.) : on ne coupe pas son Threads
          const sharedWith = acc.blogId ? (await listJson(store, "accounts/")).find((o) => o.id !== id && ALIVE.includes(o.status) && String(o.blogId || "") === String(acc.blogId)) : null;
          if (acc.blogId && !sharedWith) {
            try { await mcFetch(env, secrets, `/v2/settings/brands/connections/threads?blogId=${acc.blogId}`, { method: "DELETE" }); acc.mcFreed = nowIso(); } catch (e) { acc.mcFreeError = e.message; }
          }
          const posts = (await listJson(store, "posts/")).filter((p) => p.accountId === id && p.status === "programme" && new Date(p.at).getTime() > Date.now());
          let removed = 0;
          for (const p of posts) {
            try {
              if (p.mcId && acc.blogId) await mcFetch(env, secrets, `/v2/scheduler/posts/${p.mcId}?blogId=${acc.blogId}`, { method: "DELETE" });
              p.status = "annule";
              await store.set(`posts/${p.id}`, p);
              removed++;
            } catch {}
          }
          // il ne garde pas la marque de l'autre : personne ne pourra la reprendre par erreur
          if (sharedWith) { acc.oldBlogId = acc.blogId; acc.blogId = null; }
          await log(store, me, "compte_saute", { accountId: id, pseudo: acc.pseudo, postsAnnules: removed, marquePartagee: sharedWith ? sharedWith.pseudo : undefined });
        } else {
          if (acc.status !== st) push(st);
          await log(store, me, "check", { accountId: id, pseudo: acc.pseudo, status: st, followers: acc.followers ?? null });
        }
      } else if (action === "unlink") {
        await log(store, me, "metricool_delie", { accountId: id, pseudo: acc.pseudo, blogId: acc.blogId });
        acc.oldBlogId = acc.blogId;
        acc.blogId = null;
        acc.unlinkedAt = nowIso();
      } else if (action === "edit") {
        if (body.newPseudo !== undefined && acc.newPseudo !== undefined) {
          const e = await claimNewPseudo(store, settings, acc, body.newPseudo);
          if (e) return err(e);
          delete body.newPseudo;
        }
        for (const k of ["displayName", "pseudo", "phone", "password", "email", "emailPassword", "geelarkProfile", "link", "notes", "bio"]) if (k in body) acc[k] = String(body[k] ?? "").trim();
        if ("tool" in body && ["adspower", "geelark"].includes(body.tool)) acc.tool = body.tool;
        if ("totp" in body) {
          const t = cleanTotp(body.totp);
          if (String(body.totp || "").trim() && !t) return err("Clé 2FA invalide : colle la clé (lettres A-Z et chiffres 2-7) ou le lien otpauth://.");
          acc.totp = t;
        }
        if (isAdmin && body.group && settings.groups.some((g) => g.id === body.group)) acc.group = body.group;
        if (isAdmin && body.strategy && STRATEGY[body.strategy]) acc.strategy = body.strategy;
        if (isAdmin && body.status && STATUS[body.status]) push(body.status, { note: "modifié à la main" });
        await log(store, me, "compte_modifie", { accountId: id, pseudo: acc.pseudo, fields: Object.keys(body) });
      } else if (action === "delete") {
        needAdmin();
        await store.delete(`accounts/${id}`);
        await log(store, me, "compte_supprime", { accountId: id, pseudo: acc.pseudo });
        return json({ ok: true });
      }
      await store.set(`accounts/${id}`, acc);
      return json(acc);
    }

    // --- Metricool
    if (path === "metricool/brands" && method === "GET") {
      const secrets = await getSecrets(store);
      const data = await mcFetch(env, secrets, "/v2/settings/brands");
      const list = (Array.isArray(data) ? data : data.data || []).map((b) => ({
        blogId: String(b.id ?? b.blogId),
        label: b.label || b.title || b.description || `Marque ${b.id ?? b.blogId}`,
        threads: brandThreads(b),
        timezone: b.timezone || "",
      }));
      const accounts = await listJson(store, "accounts/");
      for (const b of list) {
        const a = accounts.find((x) => x.blogId === b.blogId && ALIVE.includes(x.status));
        b.linkedTo = a ? a.pseudo : null;
      }
      return json(list);
    }
    // abonnés Threads par compte : total (followers_count) depuis la marque Metricool, lu en lecture seule
    if (path === "metricool/followers" && method === "POST") {
      const settings = await getSettings(store);
      const secrets = await getSecrets(store);
      const accounts = await listJson(store, "accounts/");
      const from = "2025-01-01T00:00:00%2B01:00";
      const to = new Date(Date.now() + 86400e3).toISOString().slice(0, 10) + "T23:59:59%2B01:00";
      const results = [];
      for (const a of accounts.filter((x) => x.blogId && ALIVE.includes(x.status))) {
        try {
          const data = await mcFetch(env, secrets, `/v2/analytics/timelines?from=${from}&to=${to}&metric=followers_count&network=threads&timezone=Europe%2FParis&subject=account&blogId=${a.blogId}`);
          const n = lastFollowerValue(data);
          if (n === null) { results.push({ pseudo: a.pseudo, error: "réponse sans valeur", sample: JSON.stringify(data).slice(0, 200) }); continue; }
          a.followers = n;
          a.followersAt = nowIso();
          a.followersLog = [...(a.followersLog || []).filter((x) => x.day !== todayLocal(settings.timezone)), { day: todayLocal(settings.timezone), n }].slice(-120);
          await store.set(`accounts/${a.id}`, a);
          results.push({ pseudo: a.pseudo, followers: n });
        } catch (e) {
          results.push({ pseudo: a.pseudo, error: e.message });
        }
      }
      await log(store, me, "followers_maj", { comptes: results.filter((r) => r.followers !== undefined).length });
      return json({ results });
    }
    if (path === "metricool/health" && method === "POST") {
      return json(await mcHealth(env, store));
    }
    if (path === "posts/sync" && method === "POST") {
      return json(await postsSync(env, store));
    }
    if (path === "metricool/plan" && method === "POST") {
      const acc = await store.get(`accounts/${body.accountId}`);
      if (!acc) return err("Compte introuvable.", 404);
      if (!acc.blogId) return err("Relie d'abord ce compte à Metricool.");
      const out = await planAccount({ env, store, me, req }, acc, Number(body.days) || 3, { mode: body.mode === "add" ? "add" : "fill", until: body.until });
      return json(out);
    }
    if (path === "metricool/test" && method === "POST") {
      needAdmin();
      const secrets = await getSecrets(store);
      const data = await mcFetch(env, secrets, "/v2/settings/brands");
      const list = Array.isArray(data) ? data : data.data || [];
      return json({ ok: true, brands: list.length, sample: list.slice(0, 2) });
    }


    // --- stats des liens (TinyURL)
    if (path === "links/stats" && method === "POST") {
      const secrets = await getSecrets(store);
      if (!secrets.tinyToken) return err("TinyURL pas encore branché (Réglages > Connexions).");
      const accounts = (await listJson(store, "accounts/")).filter((a) => a.link);
      const base = env.tinyBase || "https://api.tinyurl.com";
      const out = { at: nowIso(), links: {}, errors: [] };
      const parse = (link) => {
        try {
          const u = new URL(link.startsWith("http") ? link : "https://" + link);
          return { domain: u.hostname, alias: u.pathname.replace(/^\/+/, "").split("/")[0] };
        } catch {
          return null;
        }
      };
      const tiny = async (q) => {
        const r = await env.fetch(`${base}${q}`, { headers: { Authorization: `Bearer ${secrets.tinyToken}`, Accept: "application/json" } });
        const t = await r.text();
        let d;
        try { d = JSON.parse(t); } catch { d = t; }
        if (!r.ok) throw new Error(`TinyURL ${r.status} : ${typeof d === "string" ? d.slice(0, 120) : JSON.stringify(d.errors || d).slice(0, 160)}`);
        return d;
      };
      const since = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
      const today = new Date().toISOString().slice(0, 10);
      const count = (d) => {
        const data = d?.data ?? d;
        if (Array.isArray(data)) return data.reduce((n, x) => n + (Number(x.count ?? x.clicks ?? x.hits ?? x.value ?? 0) || 0), 0);
        if (data && typeof data === "object") return Number(data.total ?? data.hits ?? data.clicks ?? data.count ?? 0) || 0;
        return 0;
      };
      const seen = new Set();
      for (const a of accounts) {
        const p = parse(a.link);
        if (!p || !p.alias || seen.has(a.link)) continue;
        seen.add(a.link);
        try {
          const q = (from) => `/analytics/timeline?alias=${encodeURIComponent(p.alias)}&domain=${encodeURIComponent(p.domain)}&from=${from}&to=${today}`;
          const [d7, d30] = await Promise.all([tiny(q(since(7))), tiny(q(since(30)))]);
          out.links[a.link] = { clicks7: count(d7), clicks30: count(d30) };
        } catch (e) {
          out.errors.push(`${a.link} : ${e.message}`);
        }
      }
      await store.set("linkstats", out);
      await log(store, me, "stats_liens", { liens: Object.keys(out.links).length, erreurs: out.errors.length });
      return json(out);
    }

    // --- contenu
    if (path === "texts/bulk" && method === "POST") {
      needAdmin();
      const settings = await getSettings(store);
      const group = body.group;
      if (!settings.groups.some((g) => g.id === group)) return err("Groupe inconnu.");
      const existing = await listJson(store, "texts/");
      const have = new Set(existing.filter((t) => t.group === group).map((t) => t.text.trim()));
      const lines = String(body.lines || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      let added = 0;
      for (const l of lines) {
        const [text, fr] = l.split(" || ");
        if (have.has(text.trim())) continue;
        const t = { id: rid(8), group, text: text.trim(), fr: (fr || "").trim(), at: nowIso(), by: me.name };
        await store.set(`texts/${t.id}`, t);
        have.add(t.text);
        added++;
      }
      await log(store, me, "textes_ajoutes", { group, added });
      return json({ added });
    }
    const txtMatch = path.match(/^texts\/([a-z0-9]+)\/(toggle|delete)$/);
    if (txtMatch && method === "POST") {
      needAdmin();
      const t = await store.get(`texts/${txtMatch[1]}`);
      if (!t) return err("Texte introuvable.", 404);
      if (txtMatch[2] === "delete") await store.delete(`texts/${t.id}`);
      else {
        t.off = !t.off;
        await store.set(`texts/${t.id}`, t);
      }
      return json({ ok: true });
    }
    // --- test engagement : tire N comptes actifs au hasard
    if (path === "engage/pick" && method === "POST") {
      needAdmin();
      const settings = await getSettings(store);
      const n = Math.min(Math.max(Number(body.n) || 5, 1), 20);
      const all = await listJson(store, "accounts/");
      const already = all.filter((a) => a.engage && ALIVE.includes(a.status)).length;
      const need = Math.max(0, n - already);
      const pool = all.filter((a) => a.status === "actif" && a.blogId && !a.engage).sort(() => Math.random() - 0.5);
      const picked = pool.slice(0, need); // au hasard, point
      const day = todayLocal(settings.timezone);
      for (const a of picked) {
        a.engage = true;
        a.engageSince = day;
        await store.set(`accounts/${a.id}`, a);
      }
      await log(store, me, "engagement_test", { tires: picked.map((a) => a.pseudo) });
      return json({ picked: picked.map((a) => a.pseudo), total: already + picked.length });
    }
    // --- traduction FR des textes chinois montres a la VA (post epingle, relais, bios). Cache par texte.
    if (path === "tr" && method === "POST") {
      const texts = [...new Set((Array.isArray(body.texts) ? body.texts : []).map((t) => String(t || "").slice(0, 1500)).filter(Boolean))].slice(0, 30);
      const out = {};
      const t0 = Date.now();
      // le navigateur a traduit lui-meme (Google refuse parfois les serveurs) : on garde en cache pour tout le monde
      if (body.save && typeof body.save === "object") {
        for (const [t, fr] of Object.entries(body.save).slice(0, 30)) {
          const src = String(t).slice(0, 1500);
          const tr = String(fr || "").slice(0, 3000).trim();
          if (src && tr && HAN_RE.test(src)) await store.set(`tr/${await sha1(src)}`, { fr: tr, at: nowIso(), by: "nav" });
        }
        return json({ ok: true });
      }
      let fail = "";
      for (const t of texts) {
        const key = `tr/${await sha1(t)}`;
        const hit = await store.get(key).catch(() => null);
        if (hit?.fr) {
          out[t] = hit.fr;
          continue;
        }
        if (Date.now() - t0 > (env.planBudgetMs || 7000)) continue; // le client redemande le reste
        try {
          const r = await env.fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=fr&dt=t&q=${encodeURIComponent(t)}`, { headers: { "User-Agent": "Mozilla/5.0" } });
          if (!r.ok) {
            fail = `google ${r.status}`;
            continue;
          }
          const j = await r.json();
          const fr = (j?.[0] || []).map((x) => x?.[0] || "").join("").trim();
          if (!fr) continue;
          await store.set(key, { fr, at: nowIso() });
          out[t] = fr;
        } catch (e) {
          fail = e.message;
        }
      }
      return json(fail ? { ...out, _fail: fail } : out);
    }
    // --- import depuis un dossier Google Drive public (« tous ceux qui ont le lien »)
    if (path === "drive/list" && method === "GET") {
      needAdmin();
      const raw = String(url.searchParams.get("folder") || "");
      const folder = (raw.match(/folders\/([A-Za-z0-9_-]{10,})/) || raw.match(/^([A-Za-z0-9_-]{10,})$/) || [])[1];
      if (!folder) return err("Colle le lien du dossier Google Drive.");
      const r = await env.fetch(`https://drive.google.com/embeddedfolderview?id=${folder}`, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (!r.ok) return err("Dossier introuvable ou pas partagé (mets « Tous ceux qui ont le lien »).");
      const html = await r.text();
      const files = [];
      const re = /id="entry-([A-Za-z0-9_-]{10,})"[\s\S]*?flip-entry-title">([^<]*)</g;
      let m;
      while ((m = re.exec(html))) files.push({ id: m[1], name: m[2].replace(/&amp;/g, "&").replace(/&#39;/g, "'").trim() });
      const imgs = files.filter((f) => /\.(jpe?g|png|webp|heic)$/i.test(f.name) || !/\./.test(f.name));
      const already = new Set((await listJson(store, "mediameta/")).map((x) => x.driveId).filter(Boolean));
      return json(imgs.map((f) => ({ ...f, already: already.has(f.id) })).sort((a, b) => a.name.localeCompare(b.name, "fr", { numeric: true })));
    }
    if (path === "drive/file" && method === "GET") {
      needAdmin();
      const id = String(url.searchParams.get("id") || "");
      if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return err("Fichier invalide.");
      // miniature haute definition : plus legere que l'original, toujours une image
      const r = await env.fetch(`https://drive.google.com/thumbnail?id=${id}&sz=w1600`, { headers: { "User-Agent": "Mozilla/5.0" } });
      const ct = r.headers.get("content-type") || "";
      if (!r.ok || !ct.startsWith("image/")) return err("Image pas accessible (dossier pas partagé ?).");
      const buf = new Uint8Array(await r.arrayBuffer());
      return new Response(buf, { status: 200, headers: { "content-type": ct, "cache-control": "no-store" } });
    }
    if (path === "media/upload" && method === "POST") {
      needAdmin();
      const settings = await getSettings(store);
      if (!settings.groups.some((g) => g.id === body.group) && body.kind !== "pfp") return err("Groupe inconnu.");
      const m = String(body.dataUrl || "").match(/^data:(image\/[a-z+.-]+);base64,(.+)$/i);
      if (!m) return err("Image invalide.");
      const bin = Buffer.from(m[2], "base64");
      if (bin.length > 8 * 1024 * 1024) return err("Image trop lourde (8 Mo max).");
      const id = rid(16);
      if (body.driveId && (await listJson(store, "mediameta/")).some((x) => x.driveId === body.driveId)) return err("Déjà importée.");
      const meta = { id, driveId: body.driveId ? String(body.driveId).slice(0, 80) : undefined, group: body.group || "", kind: body.kind === "pfp" ? "pfp" : "post", filename: String(body.filename || `${id}.jpg`).slice(0, 80), contentType: m[1], size: bin.length, at: nowIso(), by: me.name };
      const nsfw = nsfwClean(body.nsfw);
      if (nsfw) Object.assign(meta, { nsfw, nsfwV: nsfwVerdict(nsfw) });
      await store.setBinary(`mediabin/${id}`, bin);
      await store.set(`mediameta/${id}`, meta);
      await log(store, me, "photo_ajoutee", { group: meta.group, kind: meta.kind });
      return json(meta);
    }
    // scores du scan anti-nudite d'une photo deja envoyee, ou « Autoriser quand meme » (allow)
    const nsMatch = path.match(/^media\/([a-z0-9]+)\/nsfw$/);
    if (nsMatch && method === "POST") {
      needAdmin();
      const meta = await store.get(`mediameta/${nsMatch[1]}`);
      if (!meta) return err("Photo introuvable.", 404);
      if ("allow" in body) {
        meta.nsfwOk = !!body.allow;
        await log(store, me, "photo_autorisee", { group: meta.group, kind: meta.kind, ok: meta.nsfwOk });
      } else {
        const nsfw = nsfwClean(body.nsfw);
        if (!nsfw) return err("Scan invalide.");
        Object.assign(meta, { nsfw, nsfwV: nsfwVerdict(nsfw) });
      }
      await store.set(`mediameta/${meta.id}`, meta);
      return json(meta);
    }
    const medMatch = path.match(/^media\/([a-z0-9]+)\/delete$/);
    if (medMatch && method === "POST") {
      needAdmin();
      await store.delete(`mediameta/${medMatch[1]}`);
      await store.delete(`mediabin/${medMatch[1]}`);
      return json({ ok: true });
    }

    // --- reglages
    if (path === "settings" && method === "POST") {
      needAdmin();
      const s = await getSettings(store);
      const allowed = ["timezone", "postsPerDay", "slots", "jitterMin", "reserveTarget", "mcSlots", "warmupMinutes", "proxy", "socksPort", "proxyUk", "socksPortUk", "ipProfile", "smsSiteUrl", "smsCountry", "smsCountries", "smsMaxPrice", "emailSite", "geelarkUrl", "tool", "metricoolUrl", "pinnedPost", "pinnedReply", "model", "bios", "bioBank", "strategies", "hub", "relayText", "warmupTargets", "tinyDomain", "links", "groups", "videos", "sopExtra", "pseudoBank"];
      if ("ipProfile" in body && !["fr", "uk"].includes(body.ipProfile)) return err("Profil de proxy inconnu.");
      if ("tool" in body && !["adspower", "geelark"].includes(body.tool)) return err("Outil inconnu (adspower ou geelark).");
      if (body.ipProfile === "uk" && !(body.proxyUk || s.proxyUk)) return err("Mets d'abord le proxy UK (Réglages > Proxy UK).");
      if ("socksPortUk" in body) {
        const sp = String(body.socksPortUk || "").trim();
        if (sp && !(/^\d{2,5}$/.test(sp) && +sp >= 1 && +sp <= 65535)) return err(`Port SOCKS5 UK invalide (${sp}).`);
        body.socksPortUk = sp;
      }
      if ("socksPort" in body) {
        const sp = String(body.socksPort || "").trim();
        if (sp && !(/^\d{2,5}$/.test(sp) && +sp >= 1 && +sp <= 65535)) return err(`Port SOCKS5 invalide (${sp}) : un nombre entre 1 et 65535, ex 17157.`);
        body.socksPort = sp;
      }
      for (const k of allowed) if (k in body) s[k] = body[k];
      // une page Contenu ouverte depuis longtemps ne doit pas remettre des bios deja utilisees
      if (body.bioBank && s.biosUsed?.length) {
        const usedSet = new Set(s.biosUsed.map((x) => String(x).trim()));
        for (const k of Object.keys(s.bioBank)) s.bioBank[k] = (s.bioBank[k] || []).filter((b) => !usedSet.has(String(b).trim()));
      }
      // un pseudo deja pris par un compte ne revient jamais dans la banque
      if (body.pseudoBank) {
        const taken = new Set([...(s.pseudosUsed || []), ...(await listJson(store, "accounts/")).map((a) => a.pseudo)].map((x) => String(x).trim().toLowerCase()));
        s.pseudoBank = [...new Set((Array.isArray(body.pseudoBank) ? body.pseudoBank : []).map((x) => String(x).trim().replace(/^@/, "").toLowerCase()).filter((x) => /^[a-z0-9._]{3,30}$/.test(x)))].filter((x) => !taken.has(x));
      }
      if (s.timezone) {
        try {
          new Intl.DateTimeFormat("en", { timeZone: s.timezone });
        } catch {
          return err("Fuseau horaire invalide.");
        }
      }
      s.slots = (s.slots || []).filter((x) => /^\d{2}:\d{2}$/.test(x));
      await saveSettings(store, s);
      await log(store, me, "reglages_modifies", { fields: Object.keys(body).filter((k) => allowed.includes(k)) });
      return json(s);
    }
    if (path === "secrets" && method === "POST") {
      needAdmin();
      const sec = await getSecrets(store);
      if (typeof body.mcUserId === "string") {
        const m = body.mcUserId.match(/userId=(\d+)/) || body.mcUserId.trim().match(/^(\d+)$/);
        if (body.mcUserId.trim() && !m) return err("userId Metricool : mets le nombre (ou colle l'adresse de Metricool).");
        body.mcUserId = m ? m[1] : "";
      }
      for (const k of ["rotationUrl", "rotationUrlUk", "mcToken", "mcUserId", "tinyToken", "heroToken", "soKey", "soUserId", "spKey"]) if (typeof body[k] === "string" && body[k].trim()) sec[k] = body[k].trim();
      if (body.clear && ["rotationUrl", "rotationUrlUk", "mcToken", "mcUserId", "tinyToken", "heroToken", "soKey", "soUserId", "spKey"].includes(body.clear)) delete sec[body.clear];
      await store.set("secrets", sec);
      await log(store, me, "secrets_modifies", { fields: Object.keys(body).filter((k) => k !== "clear" && body[k]) });
      return json({ rotation: !!sec.rotationUrl, rotationUk: !!sec.rotationUrlUk, metricool: !!(sec.mcToken && sec.mcUserId), mcToken: !!sec.mcToken, mcUserId: !!sec.mcUserId, tiny: !!sec.tinyToken, sms: smsProvs(sec).length > 0, smsHero: !!sec.heroToken, smsOnline: soOn(sec), smsPool: !!sec.spKey, smsProvider: PROV_NAME[smsProvs(sec)[0]] || "Hero SMS", smsProvs: smsProvs(sec).map((k) => ({ k, name: PROV_NAME[k] })) });
    }
    if (path === "users" && method === "POST") {
      needAdmin();
      const name = String(body.name || "").trim().slice(0, 30);
      const role = body.role === "admin" ? "admin" : "va";
      if (!name) return err("Mets un prénom.");
      let users = (await store.get("users")) || [];
      if (body.remove) {
        if (name === me.name) return err("Tu ne peux pas te supprimer toi-même.");
        users = users.filter((u) => u.name !== name);
      } else {
        const password = String(body.password || "");
        const ex = users.find((u) => u.name.toLowerCase() === name.toLowerCase());
        if (!ex && !password) return err("Choisis un mot de passe pour ce nouvel accès.");
        if (password) {
          const bad = passProblem(password, name);
          if (bad) return err(bad);
        }
        if (ex) {
          ex.role = role;
          if (password) {
            ex.passHash = await passHash(password);
            delete ex.pinHash;
            ex.mustChange = ex.name !== me.name; // mot de passe donne par l'admin : la personne le change a la 1re connexion
          }
        } else users.push({ name, role, passHash: await passHash(password), mustChange: true });
      }
      await store.set("users", users);
      await log(store, me, body.remove ? "utilisateur_supprime" : "utilisateur_modifie", { name, role });
      return json(users.map((u) => ({ name: u.name, role: u.role })));
    }

    return err("Route inconnue : " + path, 404);
  } catch (e) {
    return err(e.message || "Erreur", e.status || 500);
  }
}
