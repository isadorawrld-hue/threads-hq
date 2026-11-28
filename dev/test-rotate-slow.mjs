// Proxy lent (bug « Erreur 504 » de Volana, 28 nov.) : Netlify coupe une fonction au bout de quelques
// secondes. rotate doit répondre vite « pending », puis rotate/check donne la nouvelle IP.
// A lancer apres dev/test-api.mjs, sur le meme serveur local.
import assert from "node:assert/strict";
const B = process.env.BASE || "http://localhost:8788";
async function call(path, body, t) {
  const r = await fetch(B + "/api/" + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: "Bearer " + t }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) };
}
const step = (m) => console.log("✓", m);
const va = (await call("login", { name: "VA", password: "nuage-vert-1111" })).j.token;
const dev = (p) => fetch(B + p);
await call("ip/profile", { profile: "fr" }, va);

const before = (await call("state", undefined, va)).j.lastIp?.ip;
await dev("/__dev/rotslow?ms=1200");
let t = Date.now();
let r = await call("rotate", {}, va);
assert.equal(r.s, 200, JSON.stringify(r.j));
assert.equal(r.j.pending, true, "proxy lent : rotate répond pending");
assert.ok(Date.now() - t < 4000, "rotate rend la main vite (pas de 504)");
for (let i = 0; i < 10 && r.j.pending; i++) r = await call("rotate/check", {}, va);
assert.equal(r.s, 200, JSON.stringify(r.j));
assert.ok(r.j.ip && r.j.ip !== before, "rotate/check donne la nouvelle IP");
assert.equal((await call("state", undefined, va)).j.lastIp?.ip, r.j.ip, "nouvelle IP enregistrée");
assert.equal((await call("rotate/check", {}, va)).s, 409, "plus rien en cours");
step("proxy lent : pending puis nouvelle IP");

// proxy qui ne change jamais : message clair au bout du temps max (3 s en dev), pas de 504
await dev("/__dev/rotslow?ms=-1");
r = await call("rotate", {}, va);
for (let i = 0; i < 10 && r.j?.pending; i++) r = await call("rotate/check", {}, va);
assert.equal(r.s, 409);
assert.match(r.j.error, /n'a pas changé/);
step("proxy bloqué : « L'IP n'a pas changé » après le temps max");
await dev("/__dev/rotslow?ms=0");
await new Promise((ok) => setTimeout(ok, 100));
console.log("\nROTATION LENTE OK");
