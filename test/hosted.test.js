// Hosted mode: password, sessions, allowed addresses, and two devices editing the same text.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { JWT } from "./mock.mjs";

const home = mkdtempSync(join(tmpdir(), "evydex-h-")), root = resolve(import.meta.dirname, ".."), PW = "correct horse battery", PUB = "https://evydex.example.test";
const port = 20000 + Math.floor(Math.random() * 30000), env = { PATH: process.env.PATH, HOME: home, EVYDEX_DATA: join(home, "data"), PORT: String(port), EVYDEX_CLAUDE_BIN: join(root, "test/fake-claude.mjs") };
let app;
const start = (password) => new Promise((res, rej) => { app = spawn(process.execPath, ["server.js"], { cwd: root, env: { ...env, PUBLIC_URL: PUB, APP_PASSWORD: password } }); app.stdout.on("data", (d) => /running/.test(d) && res()); app.on("exit", () => rej(new Error("app stopped"))); });
const stop = () => new Promise((r) => { app.removeAllListeners("exit"); app.on("exit", r); app.kill(); });
before(() => start(PW)); after(async () => { await stop(); rmSync(home, { recursive: true, force: true }); });

// node:http, because fetch doesn't allow a custom Host header
const call = (method, path, { body, cookie, host = "evydex.example.test", ip = "1.1.1.1", ...headers } = {}) => new Promise((res, rej) => {
  const r = request({ host: "127.0.0.1", port, method, path, headers: { Host: host, "X-Forwarded-For": ip, ...(method === "GET" ? {} : { "X-Evydex": "1", "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}), ...headers } }, (x) => { const p = []; x.on("data", (d) => p.push(d)).on("end", () => { const raw = Buffer.concat(p); let v; try { v = JSON.parse(raw); } catch {} res({ status: x.statusCode, headers: x.headers, raw, v }); }); });
  r.on("error", rej); r.end(body ? JSON.stringify(body) : undefined);
});
const login = async (o) => { const r = await call("POST", "/api/login", { body: { password: PW }, ...o }); assert.equal(r.status, 200); return r.headers["set-cookie"][0]; };
let A, B;

test("refuses to start with an unsafe configuration", () => {
  const run = (e) => spawnSync(process.execPath, ["server.js"], { cwd: root, env: { ...env, PORT: "1", ...e }, encoding: "utf8", timeout: 10_000 });
  for (const e of [{ PUBLIC_URL: PUB }, { PUBLIC_URL: PUB, APP_PASSWORD: "short" }, { PUBLIC_URL: "http://example.test", APP_PASSWORD: PW }, { PUBLIC_URL: PUB + "/path", APP_PASSWORD: PW }]) { const r = run(e); assert.equal(r.status, 1); assert.match(r.stderr, /PUBLIC_URL|APP_PASSWORD/); assert.ok(!r.stderr.includes(PW)); }
});
test("nothing is readable without logging in", async () => {
  for (const p of ["/api/state", "/api/claude", "/api/portflow", "/pdf/abcdef", "/zip/rf", "/bijlage/abcdef/x.png", "/chatbestand/abcdef/x.png", "/evydex-extension.zip"]) assert.equal((await call("GET", p)).status, 401, p);
  for (const p of ["/api/items", "/api/stop", "/api/logout", "/api/rondes", "/api/portflow/overdracht"]) assert.equal((await call("POST", p, { body: {} })).status, 401, p);
  assert.equal((await call("GET", "/")).status, 200);
  assert.equal((await call("GET", "/", { host: "evil.example" })).status, 403);
});
test("login gives a secure cookie, wrong passwords are limited per client", async () => {
  assert.equal((await call("POST", "/api/login", { body: { password: PW }, Origin: "https://evil.example" })).status, 403);
  for (let i = 0; i < 10; i++) assert.equal((await call("POST", "/api/login", { body: { password: "wrong" + i }, ip: "9.9.9.9" })).status, 403);
  assert.equal((await call("POST", "/api/login", { body: { password: PW }, ip: "9.9.9.9" })).status, 429);
  assert.equal((await call("POST", "/api/login", { body: { password: PW }, ip: "8.8.8.8, 9.9.9.9" })).status, 429, "a forged first entry doesn't help");
  const c = await login({ Origin: PUB }); for (const x of ["__Host-", "HttpOnly", "Secure", "SameSite=Lax"]) assert.ok(c.includes(x), x);
  A = c.split(";")[0]; B = (await login()).split(";")[0]; assert.notEqual(A, B);
  assert.equal((await call("GET", "/api/state", { cookie: A })).v.hosted, true);
  assert.ok(!readFileSync(join(home, "data/sessions.json"), "utf8").includes(A.split("=")[1]));
});
test("two devices: an outdated text never overwrites a newer one", async () => {
  await call("POST", "/api/rondes", { cookie: A, body: { name: "E1" } });
  const it = (await call("POST", "/api/items", { cookie: A, body: { title: "T", text: "start" } })).v, patch = (cookie, text, rev) => call("PATCH", "/api/items/" + it.id, { cookie, body: { text, rev } });
  const a = await patch(A, "from A", it.rev || 0); assert.equal(a.status, 200); assert.equal(a.v.rev, 1);
  const b = await patch(B, "from B", 0); assert.equal(b.status, 409); assert.equal(b.v.conflict, true);
  const now = (await call("GET", "/api/state", { cookie: B })).v.items[0]; assert.equal(now.text, "from A");
  assert.equal((await call("GET", `/api/items/${it.id}/versies/${now.versions.length - 1}`, { cookie: B })).v.text, "from B");
  assert.equal((await patch(B, "B after refresh", now.rev)).status, 200);
});
test("the extension works for the hosted address", async () => {
  const zip = await JSZip.loadAsync((await call("GET", "/evydex-extension.zip", { cookie: A })).raw), get = (f) => zip.file("evydex-extension/" + f).async("string");
  const cfg = await get("config.js"); assert.ok(cfg.includes(PUB)); assert.ok(JSON.parse(await get("manifest.json")).host_permissions.includes(PUB + "/*"));
  const post = (sleutel) => call("POST", "/api/portflow/sessie", { Origin: "chrome-extension://x", body: { token: JWT, portfolioId: 1, base: "https://portfolio.drieam.app", sleutel } });
  assert.equal((await post("wrong")).status, 403); assert.equal((await post(cfg.match(/KEY = "(\w+)"/)[1])).status, 200);
});
test("sessions survive a restart, but not logging out or a new password", async () => {
  await stop(); await start(PW); assert.equal((await call("GET", "/api/state", { cookie: A })).status, 200);
  await call("POST", "/api/logout", { cookie: A }); assert.equal((await call("GET", "/api/state", { cookie: A })).status, 401); assert.equal((await call("GET", "/api/state", { cookie: B })).status, 200);
  await stop(); await start("another long password"); assert.equal((await call("GET", "/api/state", { cookie: B })).status, 401);
});
