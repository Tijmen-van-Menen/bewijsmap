// The student's other evidence, for Claude to read along. Read only: a chat can only ever change the item it belongs to.
import { readFileSync } from "node:fs";
import { listItems, getRound, currentId, filePath, refIds, SKILL, levelOf } from "./store.js";
import { extract } from "./extract.js";
const MAX_ITEM = 30_000, MAX_TOTAL = 150_000;

// An item without text may still have a document attached.
async function textOf(it) {
  if (it.text.trim()) return it.text;
  const parts = [];
  for (const f of it.files.filter((x) => /\.(pdf|docx|md|txt)$/i.test(x.name)).slice(0, 3)) try { parts.push((await extract(f.name, readFileSync(filePath(it.id, f.name)))).text); } catch {}
  return parts.join("\n\n").trim();
}
// refs: ids the student points at in this message. Those come first, then earlier and written references, this evaluation, and the same skill.
export async function related(item, refs = []) {
  const all = listItems(), copied = new Set(all.filter((i) => i.round === currentId()).map((i) => i.copiedFrom).filter(Boolean));
  const named = new Set([...item.chat.slice(-10).flatMap((m) => m.refs || []).map((r) => r.id), ...refIds(item.text), ...refIds(item.proposal?.text || "")]);
  const same = (i) => [i.skill, i.sideSkill].some((s) => s && [item.skill, item.sideSkill].includes(s));
  const score = (i) => (refs.includes(i.id) ? 8 : 0) + (named.has(i.id) ? 4 : 0) + (i.round === item.round ? 2 : 0) + (same(i) ? 1 : 0);
  // An older or newer copy of the same piece would only look like a contradiction.
  const list = all.filter((i) => i.id !== item.id && (refs.includes(i.id) || named.has(i.id) || (i.id !== item.copiedFrom && i.copiedFrom !== item.id && !copied.has(i.id)))).sort((a, b) => score(b) - score(a));
  const out = []; let total = 0;
  for (const i of list) {
    const full = await textOf(i), room = Math.min(MAX_ITEM, MAX_TOTAL - total), text = room > 1000 ? full.slice(0, room) : ""; total += text.length;
    let round = ""; try { round = getRound(i.round).name; } catch {}
    out.push({ id: i.id, title: i.title, round, current: i.round === currentId(), skills: [i.skill, i.sideSkill].filter(Boolean).map((s) => `${SKILL[s].name} level ${levelOf(s, i.round)}`).join(" + "), text, cut: text.length < full.length, summary: i.summary || "", asked: refs.includes(i.id) });
  }
  return out;
}
