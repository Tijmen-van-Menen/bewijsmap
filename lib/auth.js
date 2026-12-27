// Two modes:
//  local  (default)          no password, only reachable as localhost
//  hosted (PUBLIC_URL set)   password required, only reachable at that address (and localhost), HTTPS only
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA, UserError } from "./store.js";

const PASSWORD = process.env.APP_PASSWORD || "", RAW_URL = (process.env.PUBLIC_URL || "").trim();
const DAYS = 90, MAX_FAILS = 10, WINDOW = 15 * 60_000;
export const hosted = !!(PASSWORD || RAW_URL);

export class ConfigError extends Error {}
function parsePublic() {
  if (!RAW_URL) return null;
  let u; try { u = new URL(RAW_URL); } catch { throw new ConfigError(`PUBLIC_URL is not a valid address: ${RAW_URL}`); }
  if (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(u.hostname)) throw new ConfigError("PUBLIC_URL must start with https://. Use Tailscale Serve or a reverse proxy such as Caddy for HTTPS (see README).");
  if (u.pathname !== "/" || u.search || u.hash || u.username) throw new ConfigError("PUBLIC_URL must be only the address, without a path. For example https://bewijsmap.example.com");
  return u;
}
export function checkConfig() {
  parsePublic();
  if (hosted && PASSWORD.length < 12) throw new ConfigError("Set APP_PASSWORD to at least 12 characters. A hosted app without a good password would expose your evidence and your Claude and Portflow logins.");
}

// Which address did the browser use? Anything unknown is refused, which also stops DNS rebinding.
export function originOf(req, port) {
  const host = req.headers.host || "", pub = parsePublic();
  if (pub && host === pub.host) return pub.origin;
  return host === `localhost:${port}` || host === `127.0.0.1:${port}` ? `http://${host}` : null;
}

/* ---------- sessions ---------- */
// Only a keyed hash of each session is stored. The password is part of the key, so changing it logs every device out.
const file = join(DATA, "sessions.json");
const idOf = (token) => createHmac("sha256", PASSWORD).update(token).digest("hex");
function read() { try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}; } catch { return {}; } }
function write(all) {
  const now = Date.now(); mkdirSync(DATA, { recursive: true, mode: 0o700 });
  writeFileSync(file + ".tmp", JSON.stringify(Object.fromEntries(Object.entries(all).filter(([, until]) => until > now))), { mode: 0o600 }); renameSync(file + ".tmp", file);
}
const cookieName = (origin) => (origin.startsWith("https:") ? "__Host-bewijsmap" : "bewijsmap");
const cookie = (origin, value, age) => `${cookieName(origin)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${origin.startsWith("https:") ? "; Secure" : ""}`;
const tokenOf = (req, origin) => (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(cookieName(origin) + "="))?.split("=")[1] || "";

export function loggedIn(req, origin) {
  if (!hosted) return true;
  const t = tokenOf(req, origin);
  return /^[a-f0-9]{64}$/.test(t) && (read()[idOf(t)] || 0) > Date.now();
}

const fails = new Map(); // client -> timestamps of failed attempts
// Behind a proxy the last X-Forwarded-For entry is the one the proxy itself added.
const clientOf = (req) => (req.headers["x-forwarded-for"] || "").split(",").at(-1).trim() || req.socket.remoteAddress || "?";
export function login(req, origin, password) {
  const now = Date.now(), who = clientOf(req);
  for (const [k, v] of fails) { const left = v.filter((t) => t > now - WINDOW); left.length ? fails.set(k, left) : fails.delete(k); }
  const mine = fails.get(who) || [];
  if (mine.length >= MAX_FAILS || [...fails.values()].reduce((n, v) => n + v.length, 0) >= MAX_FAILS * 20) throw new UserError("Too many attempts. Wait 15 minutes and try again.", 429);
  const sha = (s) => createHash("sha256").update(String(s)).digest();
  if (!timingSafeEqual(sha(password), sha(PASSWORD))) { fails.set(who, [...mine, now]); console.warn(`Failed login from ${who.slice(0, 60)}`); throw new UserError("That password is not correct.", 403); }
  fails.delete(who);
  const token = randomBytes(32).toString("hex"); write({ ...read(), [idOf(token)]: now + DAYS * 864e5 });
  return cookie(origin, token, DAYS * 86400);
}
export function logout(req, origin) { const all = read(); delete all[idOf(tokenOf(req, origin))]; write(all); return cookie(origin, "", 0); }
