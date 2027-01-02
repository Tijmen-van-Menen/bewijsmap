// Storage: plain JSON files in data/. One file per evidence item, attachments next to it.
// Stored keys, folder names and API routes are partly Dutch: ronde = evaluation, vragen = questions, stuk = evidence item,
// bijlagen = attachments, prullenbak = trash. Renaming them would break existing data.
import { mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, existsSync, unlinkSync, copyFileSync } from "node:fs";
import { join, resolve, basename, extname } from "node:path";
import { randomUUID } from "node:crypto";

export const ROOT = resolve(import.meta.dirname, "..");
export const DATA = resolve(process.env.EVYDEX_DATA || join(ROOT, "data"));
const dir = (...p) => { const d = join(DATA, ...p); mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
const now = () => new Date().toISOString();

export class UserError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

function readJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, "utf8")); // broken file: better an error than silently overwriting it
}
function writeJson(path, value) {
  const tmp = `${path}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
  return value;
}

/* ---------- LEF criteria ---------- */
export const LEF = JSON.parse(readFileSync(join(ROOT, "lib", "lef.json"), "utf8"));
export const SKILL = Object.fromEntries(LEF.skills.map((s) => [s.id, s]));
export const criteriaOf = (skill, level) =>
  (SKILL[skill]?.levels[level] || []).map((text, i) => ({ id: `${skill}${level}.${i + 1}`, text }));
export const mustSkill = (id) => { if (!Object.hasOwn(SKILL, id)) throw new UserError("Unknown skill", 404); return SKILL[id]; };

/* ---------- settings ---------- */
const DEFAULTS = {
  context: "", model: "sonnet", language: "nl",
  portflow: { canvasUrl: "https://canvas.hu.nl", ltiPath: "", baseUrl: "" },
};
export function getSettings() {
  const s = readJson(join(dir(), "settings.json"), {});
  return { ...DEFAULTS, ...s, portflow: { ...DEFAULTS.portflow, ...s.portflow } };
}
export function patchSettings(patch) {
  const cur = getSettings(), next = { ...cur };
  for (const k of Object.keys(DEFAULTS)) if (patch[k] !== undefined)
    next[k] = k === "portflow" ? { ...cur.portflow, ...patch.portflow } : patch[k];
  return writeJson(join(dir(), "settings.json"), next);
}

/* ---------- rounds: every evaluation has its own evidence, questions, target levels and Portflow collection ---------- */
const roundsPath = () => join(dir(), "rondes.json");
export const getRounds = () => readJson(roundsPath(), { currentId: null, rounds: [] });
export const getRound = (id) => { const r = getRounds().rounds.find((x) => x.id === id); if (!r) throw new UserError("Evaluation not found", 404); return r; };
export function currentId() { const id = getRounds().currentId; if (!id) throw new UserError("Start an evaluation first.", 409); return id; }
export const levelOf = (skill, roundId = currentId()) => +getRound(roundId).targets[skill] || 1;
function roundFields(f) {
  const out = {};
  if (f.name !== undefined) { out.name = String(f.name).trim().slice(0, 80); if (!out.name) throw new UserError("Give the evaluation a name."); }
  if (f.date !== undefined) { if (f.date && !/^\d{4}-\d\d-\d\d$/.test(f.date)) throw new UserError("Invalid date"); out.date = f.date || ""; }
  for (const k of ["collectionId", "collectionName"]) if (f[k] !== undefined) out[k] = String(f[k] || "");
  if (f.targets) out.targets = Object.fromEntries(LEF.skills.map((s) => [s.id, Math.min(4, Math.max(1, +f.targets[s.id] || 1))]));
  if (f.goals) out.goals = f.goals;
  return out;
}
export function createRound(f) {
  const d = getRounds(), prev = d.rounds.find((r) => r.id === d.currentId) || d.rounds.at(-1);
  const r = { date: "", collectionId: "", collectionName: "", targets: prev?.targets || {}, goals: prev?.goals || {}, ...roundFields({ name: "", ...f }), id: randomUUID(), createdAt: now(), closedAt: null };
  writeJson(roundsPath(), { currentId: r.id, rounds: [...d.rounds.map((x) => (x.id === d.currentId ? { ...x, closedAt: now() } : x)), r] });
  return r;
}
// Add an evaluation from the past, to sort old evidence into.
export function addPastRound(f) {
  const d = getRounds(), prev = d.rounds.filter((r) => r.id !== d.currentId).at(-1);
  const r = { date: "", collectionId: "", collectionName: "", targets: prev?.targets || {}, goals: {}, ...roundFields({ name: "", ...f }), id: randomUUID(), createdAt: now(), closedAt: now() };
  writeJson(roundsPath(), { ...d, rounds: [r, ...d.rounds] });
  return r;
}
export function removeRound(id) {
  getRound(id); const d = getRounds();
  if (id === d.currentId) throw new UserError("You can't remove your current evaluation.", 409);
  if (listItems().some((i) => i.round === id)) throw new UserError("This evaluation still contains evidence. Move it first.", 409);
  const v = join(DATA, "vragen", id); if (existsSync(v)) renameSync(v, join(dir("prullenbak"), "vragen-" + id));
  writeJson(roundsPath(), { ...d, rounds: d.rounds.filter((r) => r.id !== id) });
}
// Only between past evaluations: what you're making now stays in the current one.
export function moveItem(id, roundId) {
  const it = getItem(id), cur = getRounds().currentId; getRound(roundId);
  if (it.round === cur || roundId === cur) throw new UserError("You can only move evidence between past evaluations.", 409);
  return writeJson(itemPath(id), { ...it, round: roundId });
}
export function patchRound(id, f) {
  getRound(id); const d = getRounds();
  writeJson(roundsPath(), { ...d, rounds: d.rounds.map((r) => (r.id === id ? { ...r, ...roundFields(f) } : r)) });
  return getRound(id);
}
export function activateRound(id) {
  getRound(id); const d = getRounds();
  return writeJson(roundsPath(), { currentId: id, rounds: d.rounds.map((r) => (r.id === id ? { ...r, closedAt: null } : r.id === d.currentId ? { ...r, closedAt: now() } : r)) });
}
// Data from before evaluations existed goes to the archive as a whole; the app then starts empty.
export function migrate() {
  if (existsSync(roundsPath())) return;
  const old = listItems().filter((i) => !i.round), drafts = readdirSync(dir("vragen")).filter((f) => f.endsWith(".json")), rounds = [];
  if (old.length || drafts.length) {
    const id = randomUUID(), s = readJson(join(dir(), "settings.json"), {});
    rounds.push({ id, name: "Earlier evidence", date: "", collectionId: s.portflow?.collectionId || "", collectionName: "", goals: s.portflow?.goals || {}, targets: s.targets || {}, createdAt: old.at(-1)?.createdAt || now(), closedAt: now() });
    for (const it of old) writeJson(itemPath(it.id), { ...it, round: id });
    for (const f of drafts) renameSync(join(dir("vragen"), f), join(dir("vragen", id), f));
  }
  writeJson(roundsPath(), { currentId: null, rounds });
}

/* ---------- evidence ---------- */
const okId = (id) => { if (!/^[a-z0-9-]{6,40}$/i.test(id)) throw new UserError("Invalid id", 404); return id; };
const itemPath = (id) => join(dir("items"), okId(id) + ".json");
export function listItems() {
  return readdirSync(dir("items")).filter((f) => f.endsWith(".json"))
    .map((f) => readJson(join(dir("items"), f))).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
export function getItem(id) {
  const it = readJson(itemPath(id), null);
  if (!it) throw new UserError("Evidence not found", 404);
  return it;
}
export const findItem = (id) => { try { return getItem(id); } catch { return null; } };
// References to other evidence in a text: [title](evidence:<id>)
export const refIds = (text) => [...new Set([...text.matchAll(/\]\(evidence:([a-z0-9-]{6,40})\)/gi)].map((m) => m[1]))];
export function createItem(fields) {
  const id = randomUUID();
  return writeJson(itemPath(id), {
    title: "Untitled evidence", skill: null, sideSkill: null, text: "", files: [], makePdf: true, criteria: [],
    improvements: [], chat: [], versions: [], round: currentId(), ...fields, id, createdAt: fields.createdAt || now(), updatedAt: now(),
  });
}
// Two devices may have the same text open. A save based on an outdated text is refused, but kept as a version so nothing is lost.
export function checkRev(it, text, rev) {
  if (rev === (it.rev || 0) || text === it.text) return;
  writeJson(itemPath(it.id), { ...it, versions: [...it.versions, { at: now(), note: "Not applied: written on another device", text }].slice(-30) });
  throw Object.assign(new UserError("This text was changed on another device. Your version is kept under Files → Earlier versions.", 409), { conflict: true });
}
export function patchItem(id, patch) {
  const it = getItem(id);
  if (patch.text !== undefined && patch.text !== it.text) it.rev = (it.rev || 0) + 1;
  if (patch.text !== undefined && patch.text !== it.text && it.text) {
    // Rapid saves (typing) create one version per 10 minutes; a change by Claude always gets its own version.
    const last = it.versions.at(-1);
    if (patch.versionNote || !last || Date.now() - new Date(last.at) > 600_000)
      it.versions = [...it.versions, { at: now(), note: patch.versionNote || "Before manual edits", text: it.text }].slice(-30);
  }
  // The text changed while only separate files are sent: an outdated file would be uploaded.
  if (patch.makePdf !== undefined) it.oldFile = false;
  else if (patch.text !== undefined && patch.text !== it.text && !it.makePdf && it.files.length) it.oldFile = true;
  const { versionNote, id: _id, ...rest } = patch;
  return writeJson(itemPath(id), { ...it, ...rest, updatedAt: now() });
}
// Evidence from a closed evaluation is locked, so you can always see what you handed in.
export function openItem(id) {
  const it = getItem(id);
  if (it.round !== getRounds().currentId) throw new UserError("This item belongs to a past evaluation and is locked. Copy it to the current evaluation to keep working on it.", 409);
  return it;
}
export function copyToCurrent(id) {
  const it = getItem(id), round = currentId(), had = listItems().find((x) => x.round === round && x.copiedFrom === id);
  if (it.round === round) return it;
  if (had) return had;
  const { title, skill, sideSkill, text, makePdf, basis, summary, validated, validatedNote, note } = it;
  const copy = createItem({ title, skill, sideSkill, text, makePdf, basis, summary, validated, validatedNote, note, files: it.files, copiedFrom: id });
  for (const f of it.files) copyFileSync(filePath(id, f.name), join(filesDir(copy.id), f.name));
  return copy;
}
export function trashItem(id) { // nothing is really deleted: the JSON file moves to data/prullenbak (trash)
  getItem(id);
  renameSync(itemPath(id), join(dir("prullenbak"), okId(id) + ".json"));
}

/* ---------- attachments ---------- */
export const filesDir = (id) => dir("files", okId(id));
export function safeName(name) {
  const n = basename(String(name).replace(/\\/g, "/")).replace(/[\x00-\x1f<>:"|?*]/g, "").replace(/^\.+/, "").trim().slice(-150);
  if (!n) throw new UserError("Invalid file name");
  return n;
}
export function filePath(id, name) {
  const p = join(filesDir(id), safeName(name));
  if (!existsSync(p)) throw new UserError("Attachment not found", 404);
  return p;
}
export function addFile(id, name, bytes) {
  const it = getItem(id), ext = extname(safeName(name)), stem = safeName(name).slice(0, -ext.length || undefined);
  let final = stem + ext;
  for (let i = 2; existsSync(join(filesDir(id), final)); i++) final = `${stem} (${i})${ext}`;
  writeFileSync(join(filesDir(id), final), bytes, { mode: 0o600 });
  return patchItem(id, { files: [...it.files, { name: final, size: bytes.length, addedAt: now() }] });
}
export function removeFile(id, name) {
  unlinkSync(filePath(id, name));
  return patchItem(id, { files: getItem(id).files.filter((f) => f.name !== name) });
}

/* ---------- files sent in the chat ---------- */
// Kept apart from attachments: these are context for Claude and only go to Portflow if the student adds them as evidence.
const chatDir = (id) => dir("chat", okId(id));
export function chatFilePath(id, name) {
  const p = join(chatDir(id), safeName(name));
  if (!existsSync(p)) throw new UserError("File not found", 404);
  return p;
}
export function addChatFile(id, name, bytes) {
  const clean = safeName(name), ext = extname(clean), stem = clean.slice(0, -ext.length || undefined); let final = clean;
  for (let i = 2; existsSync(join(chatDir(id), final)); i++) final = `${stem} (${i})${ext}`;
  writeFileSync(join(chatDir(id), final), bytes, { mode: 0o600 });
  return { name: final, size: bytes.length };
}
export function removeChatFile(id, name) { // only files that weren't sent yet
  if (getItem(id).chat.some((m) => m.files?.some((f) => f.name === safeName(name)))) throw new UserError("This file is already part of the chat.", 409);
  unlinkSync(chatFilePath(id, name));
}

/* ---------- questions ---------- */
const draftPath = (skill) => { mustSkill(skill); return join(dir("vragen", currentId()), skill + ".json"); };
export const getDraft = (skill) => readJson(draftPath(skill), null);
export const saveDraft = (skill, d) => writeJson(draftPath(skill), { ...d, skill, updatedAt: now() });
export const listDrafts = () => !getRounds().currentId ? {} : Object.fromEntries(LEF.skills.map((s) => [s.id, getDraft(s.id)]).filter(([, d]) => d));

/* ---------- coverage ---------- */
export function coverage(skill, level, items) {
  return criteriaOf(skill, level).map((c) => {
    const st = items.flatMap((it) => it.criteria.filter((x) => x.id === c.id && (it.skill === skill || it.sideSkill === skill)).map((x) => x.status));
    return { ...c, status: st.includes("ok") ? "ok" : st.includes("dun") ? "dun" : "mist" };
  });
}
