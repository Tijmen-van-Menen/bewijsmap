#!/usr/bin/env node
// Web server. Local mode: only reachable from this computer. Hosted mode: behind HTTPS and a password (see lib/auth.js).
import { createServer } from "node:http";
import { readFileSync, existsSync, createReadStream } from "node:fs";
import { join, extname } from "node:path";
import * as S from "./lib/store.js";
import * as P from "./lib/prompts.js";
import * as C from "./lib/claude.js";
import * as F from "./lib/portflow.js";
import * as A from "./lib/auth.js";
import * as M from "./lib/media.js";
import { toPdf } from "./lib/pdf.js";
import { extract } from "./lib/extract.js";
import { related } from "./lib/related.js";
const { UserError } = S;
const PORT = +process.env.PORT || 4317;
// In Docker the app listens on all addresses inside the container; compose only publishes it on your computer's 127.0.0.1.
const HOST = process.env.HOST || "127.0.0.1", IN_DOCKER = !!process.env.IN_DOCKER;
const VERSION = JSON.parse(readFileSync(join(S.ROOT, "package.json"), "utf8")).version;
const MAX_FILE = 200 * 1024 * 1024;

/* ---------- Claude jobs: they keep running on the server, even if you close the page ---------- */
const busy = new Map(); // "stuk:<id>" or "vragen:<skill>" -> {kind, since}
const errors = new Map();
function job(key, kind, fn) {
  if (busy.has(key)) throw new UserError("Claude is already working on this.", 409);
  busy.set(key, { kind, since: Date.now() }); errors.delete(key);
  fn().catch((e) => { if (!(e instanceof UserError)) console.error(e); errors.set(key, e instanceof UserError ? e.message : "Something went wrong: " + e.message); })
    .finally(() => busy.delete(key));
  return { started: true };
}
const RATINGS = ["sterk", "oke", "zwak", "niet_bruikbaar"];
async function scan(id) {
  const it = S.getItem(id), r = await C.ask(P.scan(it));
  const skill = it.skill || r.vaardigheid, ids = [skill, it.sideSkill].filter(Boolean).flatMap((s) => S.criteriaOf(s, S.levelOf(s, it.round)).map((c) => c.id));
  const seen = new Set(), criteria = r.criteria.filter((c) => ids.includes(c.id) && !seen.has(c.id) && seen.add(c.id));
  S.patchItem(id, { skill, rating: RATINGS.includes(r.oordeel) ? r.oordeel : "zwak", sideRating: r.oordeel_tweede || null, summary: r.samenvatting, criteria, improvements: r.verbeterpunten.slice(0, 6), scannedAt: new Date().toISOString(), scannedText: it.text });
}
async function makeQuestions(skill, followUp) {
  const prev = followUp ? S.getDraft(skill) : null;
  const level = prev?.level || S.levelOf(skill), r = await C.ask(P.questions(skill, prev));
  const cur = followUp ? S.getDraft(skill) : null; // read again: someone may have typed in the meantime
  const round = (cur?.round || 0) + 1;
  const qs = r.vragen.slice(0, 10).map((q, i) => ({ ...q, criteria: q.criteria.slice(0, 2), id: `r${round}q${i + 1}`, round }));
  if (!qs.length) throw new UserError(followUp ? "Claude has no more follow-up questions: your answers are complete enough." : "Claude didn't come up with questions. Try again.");
  S.saveDraft(skill, { level, round, focus: cur?.focus || r.focus, questions: [...(cur?.questions || []), ...qs], answers: cur?.answers || {} });
}
async function writeDoc(skill) {
  const d = S.getDraft(skill), r = await C.ask(P.write(skill, d));
  const it = S.createItem({ title: r.titel.slice(0, 200), text: r.document.trim(), skill, basis: P.answersText(d) });
  S.saveDraft(skill, { ...S.getDraft(skill), lastItem: it.id });
}
// A new document replaces a pending proposal; the same text as the evidence means the proposal is withdrawn.
const proposalFrom = (doc, it) => (!doc ? {} : { proposal: doc === it.text.trim() ? null : { text: doc, base: it.text } });
async function chat(id, message, names, comments, refs) {
  const it = S.getItem(id), at = () => new Date().toISOString();
  S.patchItem(id, { chat: [...it.chat, { van: "ik", tekst: message, at: at(), ...(names.length ? { files: names.map((name) => ({ name })) } : {}), ...(comments.length ? { comments } : {}), ...(refs.length ? { refs } : {}) }] });
  const files = await M.loadChatFiles(id, names, it.chat);
  const r = await C.ask({ ...P.chat(it, message, files, comments, await related(it, refs.map((r) => r.id))), media: files.blocks }), cur = S.getItem(id), doc = r.document?.trim();
  S.patchItem(id, { chat: [...cur.chat, { van: "claude", tekst: r.antwoord, at: at() }], ...proposalFrom(doc, cur) });
}

/* ---------- routes ---------- */
const state = () => ({
  version: VERSION, hosted: A.hosted, settings: S.getSettings(), ...S.getRounds(), lef: S.LEF, drafts: S.listDrafts(), busy: Object.fromEntries(busy), errors: Object.fromEntries(errors),
  items: S.listItems().map((it) => ({ ...it, versions: it.versions.map(({ text, ...v }) => ({ ...v, chars: text.length })), scannedText: undefined,
    scanStale: !!it.scannedAt && it.scannedText !== undefined && it.scannedText !== it.text, openSpots: F.openSpots(it).length, uploadStale: !!it.portflow && it.portflow.hash !== F.fingerprint(it) })),
});
const ITEM_FIELDS = ["title", "skill", "sideSkill", "text", "makePdf", "validated", "validatedNote", "versionNote", "proposal"];
const pick = (o, ks) => Object.fromEntries(ks.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
function checkItem(b, it) {
  const f = pick(b, ITEM_FIELDS);
  for (const k of ["skill", "sideSkill"]) if (f[k]) S.mustSkill(f[k]); else if (f[k] === "") f[k] = null;
  for (const k of ["title", "text", "validatedNote", "versionNote"]) if (f[k] !== undefined && typeof f[k] !== "string") throw new UserError(`Invalid field: ${k}`);
  if (f.title !== undefined) f.title = f.title.trim().slice(0, 200) || "Untitled evidence";
  if (f.proposal !== undefined) f.proposal = null; // the browser can only resolve a proposal, not create one
  const skill = f.skill !== undefined ? f.skill : it?.skill, side = f.sideSkill !== undefined ? f.sideSkill : it?.sideSkill;
  if (side && side === skill) f.sideSkill = null;
  return f;
}
const quiet = () => { if (busy.size) throw new UserError("Claude or an upload is still busy. Wait until that's done.", 409); };
const routes = [
  ["GET", "/api/state", () => state()],
  ["PATCH", "/api/settings", ({ body }) => { const { portflow, ...rest } = body; if (rest.context !== undefined) rest.context = String(rest.context); if (rest.model && !C.MODELS.includes(rest.model)) throw new UserError("Unknown model"); if (rest.language && !["nl", "en"].includes(rest.language)) throw new UserError("Unknown language"); return S.patchSettings(rest); }],
  ["POST", "/api/stop", () => { if (IN_DOCKER) throw new UserError("The app is running in Docker.", 423); quiet(); setTimeout(() => process.kill(process.pid, "SIGTERM"), 100); return {}; }],
  ["PATCH", "/api/canvas", ({ body }) => { F.setCanvas(String(body.canvasUrl || "")); return {}; }],
  ["GET", "/api/claude", () => C.status(true)],
  ["POST", "/api/rondes", ({ body }) => { quiet(); return S.createRound(body); }],
  ["POST", "/api/rondes/eerder", ({ body }) => S.addPastRound(pick(body, ["name", "date"]))],
  ["DELETE", "/api/rondes/:id", ({ p }) => { S.removeRound(p.id); return {}; }],
  ["POST", "/api/items/:id/verplaatsen", ({ p, body }) => S.moveItem(p.id, String(body.round || ""))],
  ["PATCH", "/api/rondes/:id", ({ p, body }) => S.patchRound(p.id, pick(body, ["name", "date", "collectionId", "collectionName", "targets"]))],
  ["POST", "/api/rondes/:id/activeren", ({ p }) => { quiet(); S.activateRound(p.id); return {}; }],
  ["POST", "/api/items/:id/overnemen", ({ p }) => S.copyToCurrent(p.id)],
  ["POST", "/api/items", ({ body }) => S.createItem(checkItem(body))],
  ["POST", "/api/items/bestand", async ({ raw, url }) => {
    const name = S.safeName(url.searchParams.get("name")), ex = await extract(name, raw);
    const it = S.createItem({ title: name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "), text: ex.text, makePdf: ex.isText, note: ex.note });
    if (!ex.isText) S.addFile(it.id, name, raw);
    return S.getItem(it.id);
  }],
  ["PATCH", "/api/items/:id", ({ p, body }) => { const it = S.openItem(p.id), f = checkItem(body, it); if (f.text !== undefined && body.rev !== undefined) S.checkRev(it, f.text, body.rev); return S.patchItem(p.id, f); }],
  ["DELETE", "/api/items/:id", ({ p }) => { if (busy.has("stuk:" + p.id)) throw new UserError("Claude is still working on this.", 409); S.openItem(p.id); S.trashItem(p.id); return {}; }],
  ["POST", "/api/items/:id/beoordelen", ({ p }) => { if (!S.openItem(p.id).text.trim()) throw new UserError("There is no text to assess yet."); return job("stuk:" + p.id, "beoordelen", () => scan(p.id)); }],
  ["POST", "/api/items/:id/chat", ({ p, body }) => { S.openItem(p.id); const m = String(body.message || "").trim().slice(0, 20_000); const names = [...new Set((Array.isArray(body.files) ? body.files : []).map(S.safeName))];
    if (names.length > M.MAX_CHAT_FILES) throw new UserError(`Send at most ${M.MAX_CHAT_FILES} files at a time.`); names.forEach((n) => S.chatFilePath(p.id, n));
    const cut = (v, n) => String(v ?? "").slice(0, n), comments = (Array.isArray(body.comments) ? body.comments : []).slice(0, 20).map((c) => ({ source: cut(c?.source, 200), quote: cut(c?.quote, 3000), before: cut(c?.before, 100), after: cut(c?.after, 100), text: cut(c?.text, 4000).trim() })).filter((c) => c.quote.trim() && c.text);
    const refs = [...new Set((Array.isArray(body.refs) ? body.refs : []).map(String))].filter((r) => r !== p.id).slice(0, 10).map((r) => { const { id, title } = S.getItem(r); return { id, title }; });
    if (!m && !names.length && !comments.length) throw new UserError("Type a message, add a comment or add a file first."); return job("stuk:" + p.id, "chat", () => chat(p.id, m, names, comments, refs)); }],
  ["GET", "/api/items/:id/bijlagen/:name/tekst", async ({ p }) => { const t = (await extract(p.name, readFileSync(S.filePath(p.id, p.name)))).text; return { text: t.slice(0, 300_000) }; }],
  ["POST", "/api/items/:id/chatbestanden", async ({ p, raw, url }) => { S.openItem(p.id); const name = S.safeName(url.searchParams.get("name") || ""); await M.checkChatFile(name, raw); return S.addChatFile(p.id, name, raw); }],
  ["DELETE", "/api/items/:id/chatbestanden/:name", ({ p }) => { S.openItem(p.id); S.removeChatFile(p.id, p.name); return {}; }],
  ["POST", "/api/items/:id/chatbestanden/:name/bewijs", ({ p }) => { S.openItem(p.id); return S.addFile(p.id, p.name, readFileSync(S.chatFilePath(p.id, p.name))); }],
  ["GET", "/api/items/:id/versies/:n", ({ p }) => { const v = S.getItem(p.id).versions[+p.n]; if (!v) throw new UserError("Version not found", 404); return v; }],
  ["POST", "/api/items/:id/bijlagen", ({ p, raw, url }) => { S.openItem(p.id); if (!raw.length) throw new UserError("The file is empty."); return S.addFile(p.id, url.searchParams.get("name") || "", raw); }],
  ["DELETE", "/api/items/:id/bijlagen/:name", ({ p }) => { S.openItem(p.id); return S.removeFile(p.id, p.name); }],
  ["PATCH", "/api/vragen/:skill", ({ p, body }) => { const d = S.getDraft(p.skill); if (!d) throw new UserError("No questions", 404); const ids = d.questions.map((q) => q.id); return S.saveDraft(p.skill, { ...d, answers: { ...d.answers, ...pick(body.answers || {}, ids) } }); }],
  ["POST", "/api/vragen/:skill/maken", ({ p, body }) => { S.mustSkill(p.skill); if (body.followUp && !S.getDraft(p.skill)) throw new UserError("There is no first set of questions yet."); return job("vragen:" + p.skill, "vragen", () => makeQuestions(p.skill, !!body.followUp)); }],
  ["POST", "/api/vragen/:skill/schrijven", ({ p }) => {
    const d = S.getDraft(p.skill); if (!d) throw new UserError("There are no questions yet.");
    if (d.questions.filter((q) => !d.answers[q.id]?.overgeslagen && d.answers[q.id]?.antwoord?.trim()).length < Math.min(3, d.questions.length)) throw new UserError("Answer at least 3 questions first.");
    return job("vragen:" + p.skill, "schrijven", () => writeDoc(p.skill)); }],
  ["GET", "/api/portflow", () => F.status()],
  ["POST", "/api/portflow", ({ body }) => F.connect({ canvasUrl: String(body.canvasUrl || ""), ltiPath: String(body.ltiPath || ""), token: String(body.token || "") })],
  ["DELETE", "/api/portflow", async () => { await F.forget(); return {}; }],
  ["GET", "/api/portflow/sessie", () => F.session()],
  ["POST", "/api/portflow/sessie", ({ body }) => F.receiveSession(body)],
  ["POST", "/api/portflow/overdracht", ({ body }) => F.handOver(body)],
  ["GET", "/api/portflow/doelen", () => F.targets()],
  ["POST", "/api/portflow/collecties", ({ body }) => F.createCollection(body.name, body.sectionId)],
  ["PUT", "/api/portflow/keuze/:skill", ({ p, body }) => { F.rememberTargets(p.skill, String(body.collectionId || ""), String(body.collectionName || ""), (body.goalIds || []).map(String)); return {}; }],
  ["POST", "/api/items/:id/upload", async ({ p, body }) => {
    const key = "upload:" + p.id; if (busy.has(key) || busy.has("stuk:" + p.id)) throw new UserError("Something is already running for this item.", 409);
    busy.set(key, { kind: "upload" }); try { return await F.uploadItem(p.id, { collectionId: body.collectionId, goalIds: body.goalIds, allowOpen: !!body.allowOpen }); } finally { busy.delete(key); } }],
];
function match(method, path) {
  for (const [m, pat, fn] of routes) {
    if (m !== method) continue;
    const a = pat.split("/"), b = path.split("/"); if (a.length !== b.length) continue;
    const p = {}; if (a.every((s, i) => (s[0] === ":" ? ((p[s.slice(1)] = decodeURIComponent(b[i])), b[i] !== "") : s === b[i]))) return { fn, p };
  }
}
async function readBody(req, max = MAX_FILE) {
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new UserError("This file is too large (max. 200 MB).", 413); parts.push(c); }
  return Buffer.concat(parts);
}
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".pdf": "application/pdf" };
const STATIC = { "/": "public/index.html", "/app.js": "public/app.js", "/style.css": "public/style.css", "/editor.js": "public/editor.js", "/viewer.js": "public/viewer.js", "/marked.js": "node_modules/marked/lib/marked.esm.js" };
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const server = createServer(async (req, res) => {
  const send = (code, v) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(v)); };
  try {
    // Only this page may use the server; other websites in your browser may not.
    const origin = A.originOf(req, server.address().port);
    if (!origin) return send(403, { error: A.hosted ? "This address isn't configured. Check PUBLIC_URL." : "Not allowed" });
    const fromExtension = req.method === "POST" && req.url === "/api/portflow/sessie"; // carries its own secret key instead of a login
    // x-bewijsmap: the app's former name, still sent by extensions installed before the rename.
    if (req.method !== "GET" && ((req.headers["x-evydex"] || req.headers["x-bewijsmap"]) !== "1" || (req.headers.origin && req.headers.origin !== origin && !(fromExtension && req.headers.origin.startsWith("chrome-extension://"))))) return send(403, { error: "Not allowed" });
    const url = new URL(req.url, origin), path = url.pathname;
    res.setHeader("Content-Security-Policy", CSP); res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "no-referrer");
    if (req.method === "GET" && STATIC[path]) { res.writeHead(200, { "Content-Type": TYPES[extname(STATIC[path])], "Cache-Control": "no-cache" }); return res.end(readFileSync(join(S.ROOT, STATIC[path]))); }
    // pdf.js, the same for everyone. The app version is in the address, so browsers can keep it until the next update.
    const lib = req.method === "GET" && path.match(/^\/pdfjs\/[\w.-]+\/(\w[\w.-]*)$/), libFile = lib && join(S.ROOT, "public/pdfjs", lib[1]);
    if (libFile && existsSync(libFile)) { res.writeHead(200, { "Content-Type": TYPES[extname(libFile)] || "application/octet-stream", "Cache-Control": "public, max-age=31536000, immutable" }); return res.end(readFileSync(libFile)); }
    if (origin.startsWith("https:")) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    if (A.hosted && req.method === "POST" && path === "/api/login") {
      let b = {}; try { b = JSON.parse(await readBody(req, 10_000)); } catch (e) { if (e instanceof UserError) throw e; }
      res.setHeader("Set-Cookie", A.login(req, origin, b?.password ?? "")); return send(200, {});
    }
    if (!fromExtension && !A.loggedIn(req, origin)) return send(401, { error: "Log in first.", login: true });
    if (A.hosted && req.method === "POST" && path === "/api/logout") { res.setHeader("Set-Cookie", A.logout(req, origin)); return send(200, {}); }
    let m;
    if (req.method === "GET" && (m = path.match(/^\/pdf\/([^/]+)$/))) { const it = S.getItem(m[1]); const b = await toPdf(it, F.subtitle(it)); res.writeHead(200, { "Content-Type": "application/pdf", "Cache-Control": "no-store" }); return res.end(b); }
    const zip = (name, b) => { res.writeHead(200, { "Content-Type": "application/zip", "Cache-Control": "no-store", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` }); res.end(b); };
    if (req.method === "GET" && path === "/evydex-extension.zip") {
      if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") return send(403, { error: "Not allowed" });
      return zip("evydex-extension.zip", await F.extensionZip(origin));
    }
    if (req.method === "GET" && (m = path.match(/^\/zip\/([a-z]{2})$/))) { const s = S.mustSkill(m[1]), r = S.currentId(); return zip(`${s.name}.zip`, await F.skillZip(S.listItems().filter((i) => i.round === r && (i.skill === s.id || i.sideSkill === s.id)))); }
    if (req.method === "GET" && (m = path.match(/^\/(bijlage|chatbestand)\/([^/]+)\/([^/]+)$/))) {
      const name = decodeURIComponent(m[3]), file = (m[1] === "bijlage" ? S.filePath : S.chatFilePath)(m[2], name), ext = extname(name).toLowerCase(), t = ext === ".svg" ? null : TYPES[ext]; const inline = t && !/html|javascript|css/.test(t);
      res.writeHead(200, { "Content-Type": inline ? t : "application/octet-stream", "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}` });
      return createReadStream(file).pipe(res);
    }
    const r = match(req.method, path); if (!r) return send(404, { error: "Not found" });
    const raw = req.method === "GET" ? null : await readBody(req, fromExtension ? 100_000 : MAX_FILE);
    const isJson = (req.headers["content-type"] || "").startsWith("application/json");
    let body = {}; if (isJson && raw?.length) try { body = JSON.parse(raw); } catch { throw new UserError("Invalid request"); }
    send(200, await r.fn({ p: r.p, body: body || {}, raw, url }));
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    if (!res.headersSent) send(e.status || 500, { ...(e.conflict ? { conflict: true } : {}), error: e instanceof UserError ? e.message : "Something went wrong: " + e.message }); else res.end();
  }
});
// If an earlier start of this app is still running, the new one takes over.
let tried = false;
server.on("error", async (e) => {
  if (e.code !== "EADDRINUSE") { console.error(e); process.exit(1); }
  if (!tried) {
    tried = true;
    const r = await fetch(`http://127.0.0.1:${PORT}/api/stop`, { method: "POST", headers: { "X-Evydex": "1", "X-Bewijsmap": "1" }, signal: AbortSignal.timeout(3000) }).catch(() => null);
    if (r?.ok) { console.log("Stopped the previous run of the app."); return setTimeout(() => server.listen(PORT, HOST), 700); }
    if (r?.status === 423) { console.error("The app is already running in Docker. Stop it first with: docker compose down"); process.exit(1); }
    if (r?.status === 409) { console.error("The app is already running and Claude is still busy. Wait a moment and try again."); process.exit(1); }
  }
  console.error(`Port ${PORT} is already in use, probably by an older run of this app in another terminal window.\nStop it there with Ctrl+C, or run: kill $(lsof -ti tcp:${PORT} -s tcp:listen)`); process.exit(1);
});
server.on("listening", () => { S.migrate(); console.log(`Evydex is running at ${process.env.PUBLIC_URL || `http://localhost:${server.address().port}`}${A.hosted ? " (hosted, password required)" : ""}`); });
try { A.checkConfig(); } catch (e) { console.error(e.message); process.exit(1); }
server.listen(PORT, HOST);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, async () => { await F.disconnect().catch(() => {}); process.exit(0); });
