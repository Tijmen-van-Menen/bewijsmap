// Portflow through the bundled portflow-mcp server (vendor/), as an MCP client over stdio.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFileSync, writeFileSync, chmodSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
import { ROOT, DATA, UserError, getSettings, patchSettings, patchItem, filePath, safeName, SKILL, mustSkill, levelOf, openItem, getRound, patchRound, currentId, findItem, refIds } from "./store.js";
import JSZip from "jszip";
import { toPdf } from "./pdf.js";

// The same places portflow-mcp uses by default; outside the project folder, readable only by you.
const CANVAS_TOKEN = join(homedir(), ".canvas-token"), PF_TOKEN = join(homedir(), ".portflow-token"), PF_ID = join(homedir(), ".portflow-portfolio-id");
const secret = (path, v) => { writeFileSync(path, v + "\n", { mode: 0o600 }); chmodSync(path, 0o600); };
export const hasLogin = () => existsSync(CANVAS_TOKEN) || existsSync(PF_TOKEN);

let conn = null;
async function client() {
  if (conn) return conn;
  const { canvasUrl, ltiPath, baseUrl } = getSettings().portflow;
  const env = { HOME: homedir(), PATH: process.env.PATH, CANVAS_BASE_URL: canvasUrl, ...(ltiPath ? { PORTFLOW_LTI_TOOL_PATH: ltiPath } : {}), ...(baseUrl ? { PORTFLOW_BASE_URL: baseUrl } : {}) };
  for (const k of ["PORTFLOW_BASE_URL", "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS"]) if (process.env[k]) env[k] = process.env[k];
  const c = new Client({ name: "evydex", version: "0.1.0" });
  c.onclose = () => { conn = null; };
  conn = c.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, "vendor/portflow-mcp/server.js")], env })).then(() => c);
  conn.catch(() => { conn = null; });
  return conn;
}
export async function disconnect() { const c = conn; conn = null; if (c) await (await c.catch(() => null))?.close(); }

async function call(name, args = {}, timeout = 60_000) {
  if (!session().valid) throw new UserError("Portflow isn't connected yet.", 401);
  const r = await (await client()).callTool({ name, arguments: args }, undefined, { timeout });
  const text = r.content?.[0]?.text || "";
  if (r.isError) {
    if (/token|login/i.test(text)) throw new UserError("Can't log in to Portflow. Check the connection in Settings. (" + text.split(/Easiest fix|Or refresh/)[0].trim().slice(0, 250) + ")", 401);
    throw new UserError("Portflow: " + text.slice(0, 300), 502);
  }
  return JSON.parse(text);
}

/* ---------- connecting through the browser extension ---------- */
const jwtExp = (t) => { try { return JSON.parse(Buffer.from(t.split(".")[1], "base64url")).exp * 1000 || 0; } catch { return 0; } };
export function session() { // only looks locally, so cheap enough to poll
  if (existsSync(CANVAS_TOKEN)) return { valid: true, autoRenew: true };
  const until = existsSync(PF_TOKEN) ? jwtExp(readFileSync(PF_TOKEN, "utf8").trim()) : 0;
  return { valid: until > Date.now() + 60_000, until, autoRenew: false };
}
// The key is only in your own download, so no other site or extension can connect the app to someone else's portfolio.
function extKey() {
  const p = join(DATA, "extensie-sleutel"); mkdirSync(DATA, { recursive: true, mode: 0o700 });
  if (!existsSync(p)) secret(p, randomBytes(24).toString("hex"));
  return readFileSync(p, "utf8").trim();
}
export async function extensionZip(origin) {
  const zip = new JSZip(), d = zip.folder("evydex-extension");
  const manifest = JSON.parse(readFileSync(join(ROOT, "extension", "manifest.json"), "utf8")), u = new URL(origin);
  manifest.host_permissions = [...new Set([...manifest.host_permissions, `${u.protocol}//${u.hostname}/*`])]; // when hosted: also your own address
  d.file("manifest.json", JSON.stringify(manifest, null, 2));
  for (const f of ["portflow.js", "background.js", "popup.html", "popup.js"]) d.file(f, readFileSync(join(ROOT, "extension", f)));
  d.file("config.js", `const APP = ${JSON.stringify(origin)}, KEY = ${JSON.stringify(extKey())};\n`);
  return zip.generateAsync({ type: "nodebuffer" });
}
function parseSession({ token, portfolioId, base }) {
  if (!/^eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+$/.test(token || "") || jwtExp(token) < Date.now()) throw new UserError("Not a valid Portflow login, or it has expired. Refresh Portflow and try again.");
  let u; try { u = new URL(String(base)); } catch {} if (u?.protocol !== "https:" || !u.hostname.endsWith(".drieam.app")) throw new UserError("Unknown Portflow address");
  return { token, base: u.origin, pid: /^\d+$/.test(String(portfolioId ?? "")) ? String(portfolioId) : null };
}
async function useSession({ token, base, pid }) {
  rmSync(CANVAS_TOKEN, { force: true }); secret(PF_TOKEN, token);
  if (pid) secret(PF_ID, pid); else rmSync(PF_ID, { force: true });
  patchSettings({ portflow: { baseUrl: base } });
  await disconnect();
  return { ok: true };
}
export async function receiveSession(body) { // from the extension, which proves itself with its key
  const a = Buffer.from(String(body.sleutel || "")), b = Buffer.from(extKey());
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UserError("Unknown extension. Download it again in the app.", 403);
  return useSession(parseSession(body));
}
// Through a tab: the page is logged in, and the user confirms whose portfolio it is. So a stray link can't connect someone else's.
export async function handOver(body) {
  const s = parseSession(body);
  if (body.confirmed === true) return useSession(s);
  const r = await fetch(`${s.base}/api/v1/users/current`, { headers: { Authorization: `Bearer ${s.token}`, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!r?.ok) throw new UserError("Portflow doesn't accept this login. Refresh Portflow and try again.");
  const u = await r.json(); return { name: u.name || u.full_name || [u.first_name, u.last_name].filter(Boolean).join(" ") || "unknown" };
}

/* ---------- connecting with a token (schools that allow it) or a copied request ---------- */
const UA = "evydex/0.1 (local)";
function checkUrl(u) {
  let x; try { x = new URL(u); } catch { throw new UserError("Enter a valid Canvas address, for example https://canvas.hu.nl"); }
  if (x.protocol !== "https:" && x.hostname !== "127.0.0.1") throw new UserError("The Canvas address must start with https://");
  return x.origin;
}
export const setCanvas = (u) => patchSettings({ portflow: { canvasUrl: checkUrl(u) } });
// Looks for the Portflow link in the Canvas menu. If that fails, the user enters it.
export async function discoverLti(canvasUrl, token) {
  const r = await fetch(`${canvasUrl}/login/session_token`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": UA } });
  if (!r.ok) return null;
  let url = (await r.json()).session_url; const jar = new Map();
  for (let i = 0; i < 12 && url; i++) {
    if (new URL(url).origin !== canvasUrl) return null;
    const p = await fetch(url, { redirect: "manual", headers: { "User-Agent": UA, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const c of p.headers.getSetCookie()) { const [kv] = c.split(";"), j = kv.indexOf("="); jar.set(kv.slice(0, j), kv.slice(j + 1)); }
    const loc = p.headers.get("location");
    if (loc) { url = new URL(loc, url).href; continue; }
    const html = await p.text();
    for (const [, href, label] of html.matchAll(/<a\b[^>]*href="([^"]*\/external_tools\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi))
      if (/portf/i.test(label.replace(/<[^>]+>/g, " "))) { const u = new URL(href.replaceAll("&amp;", "&"), url); return u.pathname + u.search; }
    return null;
  }
  return null;
}
export async function connect({ canvasUrl, ltiPath = "", token = "" }) {
  const base = checkUrl(canvasUrl); let lti = ltiPath.trim();
  if (/^https?:/i.test(lti)) { const u = new URL(lti); if (u.origin !== base) throw new UserError("The Portflow link doesn't belong to this Canvas address"); lti = u.pathname + u.search; }
  if (lti && !lti.startsWith("/")) throw new UserError("The Portflow link must start with / or https://");
  const canvas = token.match(/\b\d{1,6}~[A-Za-z0-9]{30,}\b/)?.[0];
  const jwt = token.match(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/)?.[0];
  if (token.trim() && !canvas && !jwt) throw new UserError("There is no Canvas token (1234~…) or Portflow token (eyJ…) in this.");
  if (canvas) {
    const r = await fetch(`${base}/api/v1/users/self`, { headers: { Authorization: `Bearer ${canvas}`, "User-Agent": UA } }).catch(() => null);
    if (!r?.ok) throw new UserError(`Canvas doesn't accept this token (${r?.status || "no connection"}).`);
    if (!lti) lti = (await discoverLti(base, canvas).catch(() => null)) || "";
    secret(CANVAS_TOKEN, canvas); rmSync(PF_TOKEN, { force: true }); rmSync(PF_ID, { force: true });
  } else if (jwt) {
    if (jwtExp(jwt) < Date.now()) throw new UserError("This Portflow login has expired. Refresh Portflow and copy the request again.");
    rmSync(CANVAS_TOKEN, { force: true }); secret(PF_TOKEN, jwt);
    const pid = token.match(/\/portfolios\/(\d+)/)?.[1]; if (pid) secret(PF_ID, pid); else rmSync(PF_ID, { force: true });
  }
  patchSettings({ portflow: { canvasUrl: base, ltiPath: lti } });
  await disconnect();
  if (existsSync(CANVAS_TOKEN) && !lti && !jwt) throw new UserError("Your Canvas token works and is saved, but the Portflow link wasn't in the Canvas menu. Enter it below: right-click Portflow in Canvas and choose ‘Copy link’.", 422);
  return status();
}
export async function status() {
  if (!hasLogin()) return { connected: false, reason: "Not connected yet." };
  if (!session().valid) return { connected: false, expired: true, reason: "Your Portflow login has expired. Open Portflow in Canvas to reconnect the app." };
  try {
    const w = await call("whoami");
    if (!w.portfolio_id) return { connected: false, reason: "Logged in, but your portfolio wasn't found. Open your portfolio in Portflow and try again." };
    return { connected: true, name: w.user?.name || w.user?.full_name || [w.user?.first_name, w.user?.last_name].filter(Boolean).join(" ") || "unknown", ...session() };
  } catch (e) { return { connected: false, reason: e.message }; }
}
export async function forget() { for (const f of [CANVAS_TOKEN, PF_TOKEN, PF_ID]) rmSync(f, { force: true }); await disconnect(); }

export async function targets() {
  const [c, g] = await Promise.all([call("list_collections"), call("list_goals")]);
  const col = (x, sectie = "") => ({ id: String(x.id), name: x.name, sectie, count: x.evidence_count });
  return {
    collections: [...c.sections.flatMap((s) => s.collections.map((x) => col(x, s.name || s.title || ""))), ...c.collections_without_section.map((x) => col(x))],
    sections: c.sections.map((s) => ({ id: String(s.id), name: s.name || s.title || `Section ${s.id}` })),
    goals: (Array.isArray(g.goals) ? g.goals : []).map((x) => ({ id: String(x.id), name: x.name || x.title || x.goal?.name || `Goal ${x.id}` })),
  };
}

export async function createCollection(name, sectionId) {
  const n = String(name || "").trim().slice(0, 200);
  if (!n) throw new UserError("Give the collection a name.");
  const r = await call("create_collection", { name: n, ...(sectionId ? { section_id: String(sectionId) } : {}) });
  return { id: r.collection_id ? String(r.collection_id) : null, name: n };
}

/* ---------- uploading ---------- */
export const subtitle = (it) => [it.skill, it.sideSkill].filter(Boolean).map((s) => `${SKILL[s].name}, ${getSettings().language === "en" ? "level" : "niveau"} ${levelOf(s, it.round)}`).join(" · ");
// References count too: once the other evidence is in Portflow, a new version of this PDF gets a working link.
const refUrls = (it) => (it.makePdf ? refIds(it.text).map((id) => findItem(id)?.portflow?.url).filter(Boolean) : []);
export const fingerprint = (it) => createHash("sha256").update(JSON.stringify([it.title, it.makePdf ? it.text : "", it.makePdf, it.files.map((f) => [f.name, f.size, f.addedAt]), ...(refUrls(it).length ? [refUrls(it)] : [])])).digest("hex").slice(0, 16);
export const openSpots = (it) => (it.makePdf ? it.text.match(/\[(AANVULLEN|BEWIJS OPHALEN|TO ADD|PROOF NEEDED)\b[^\]]*\]/g) || [] : []);

export async function uploadItem(id, { collectionId, goalIds = [], allowOpen = false }) {
  const it = openItem(id);
  if (!it.makePdf && !it.files.length) throw new UserError("This item has no files to upload.");
  if (it.makePdf && !it.text.trim()) throw new UserError("This item has no text yet.");
  if (openSpots(it).length && !allowOpen) throw new UserError(`There are still ${openSpots(it).length} gaps in the text.`);
  const tmp = join(DATA, "tmp", randomUUID()); mkdirSync(tmp, { recursive: true, mode: 0o700 });
  try {
    const paths = [];
    if (it.makePdf) { const p = join(tmp, safeName(it.title.replace(/\//g, "-") + ".pdf")); writeFileSync(p, await toPdf(it, subtitle(it))); paths.push(p); }
    for (const f of it.files) paths.push(filePath(id, f.name));
    const hash = fingerprint(it), T = 15 * 60_000;
    if (it.portflow?.evidenceId) {
      const r = await call("add_evidence_version", { evidence_id: it.portflow.evidenceId, file_paths: paths }, T);
      patchItem(id, { portflow: { ...it.portflow, hash, at: new Date().toISOString(), version: r.version_number } });
      return { kind: "versie", url: r.url };
    }
    const r = await call("create_evidence", { name: it.title.slice(0, 200), file_paths: paths, collection_ids: collectionId ? [collectionId] : [], goal_ids: goalIds }, T);
    if (!r.evidence_id) throw new UserError("Portflow didn't confirm. Check in Portflow whether the evidence is there before trying again.", 502);
    patchItem(id, { portflow: { evidenceId: r.evidence_id, url: r.url, hash, at: new Date().toISOString() } });
    return { kind: "nieuw", url: r.url, goalsLinked: goalIds.length ? (r.goals_count ?? null) : undefined };
  } catch (e) {
    if (/timed? ?out/i.test(e.message)) throw new UserError("The upload took too long. Check in Portflow whether the evidence is already there before trying again.", 504);
    throw e;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// Fallback: everything for one skill as a zip, to drag into Portflow yourself.
export async function skillZip(items) {
  const zip = new JSZip(), used = new Set();
  for (const it of items) {
    let name = safeName(it.title.replace(/\//g, "-")); for (let i = 2; used.has(name.toLowerCase()); i++) name = `${safeName(it.title.replace(/\//g, "-"))} (${i})`; used.add(name.toLowerCase());
    const d = zip.folder(name);
    if (it.makePdf && it.text.trim()) d.file(name + ".pdf", await toPdf(it, subtitle(it)));
    for (const f of it.files) d.file(f.name, readFileSync(filePath(it.id, f.name)));
  }
  return zip.generateAsync({ type: "nodebuffer" });
}
export function rememberTargets(skill, collectionId, collectionName, goalIds) {
  mustSkill(skill); const r = getRound(currentId());
  patchRound(r.id, { collectionId, collectionName, goals: { ...r.goals, [skill]: goalIds } });
}
