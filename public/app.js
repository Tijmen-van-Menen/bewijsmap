import { Marked, lexer } from "/marked.js";
import { createEditor, markComment } from "/editor.js";
import { createPdfView } from "/viewer.js";
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const RATING = { sterk: "Strong", oke: "Okay", zwak: "Weak", niet_bruikbaar: "Doesn't fit" };
const ST = { ok: "shown", dun: "partly shown", mist: "still open" };
const KIND = { product: "Product skills", sociaal: "Social skills", persoon: "Personal skills" };
const PROOF = [["heb", "I have it"], ["ophalen", "I can get it"], ["geen", "I don't have it"]];
const LVL = { 1: "Level 1", 2: "Level 2", 3: "Level 3", 4: "Level 4" };
const SCHOOLS = { hu: ["Hogeschool Utrecht", "https://canvas.hu.nl", ""], fontys: ["Fontys ICT", "https://fontysict.instructure.com", "/accounts/1/external_tools/23360?launch_type=global_navigation"], anders: ["Other school", "", ""] };
let D = null, view = { tab: "edit" }, chatDraft = {}, chatFiles = {}, chatRefs = {}, comments = {}, pf = null, claude = null, dest = null, setup = null;
const ICON = { plus: "M12 5v14M5 12h14", home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z", doc: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6", box: "M3 5h18v4H3zM5 9v11h14V9M10 13h4", gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5", note: "M5 4h14v12h-7l-4 4v-4H5z", clip: "M20 11.5l-8 8a5 5 0 01-7-7l8.5-8.5a3.3 3.3 0 014.7 4.7L10 17a1.6 1.6 0 01-2.3-2.3l7.3-7.3", x: "M6 6l12 12M18 6L6 18", at: "M15.5 12a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0zM15.5 8.5V13a2.3 2.3 0 004.6 0v-1a8.1 8.1 0 10-3.2 6.5", bin: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5", up: "M12 19V5M6 11l6-6 6 6", menu: "M4 7h16M4 12h16M4 17h16" };
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
const e = encodeURIComponent;

async function api(method, path, body, raw) {
  const r = await fetch("/api" + path, { method, headers: { ...(method === "GET" ? {} : { "X-Evydex": "1" }), ...(raw ? { "Content-Type": "application/octet-stream" } : body ? { "Content-Type": "application/json" } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) })
    .catch(() => { throw new Error("The app isn't responding. Is it still running?"); });
  const v = await r.json().catch(() => ({})); if (r.status === 401 && v.login) { showLogin(); throw Object.assign(new Error("Log in first."), { login: true }); }
  if (!r.ok) throw Object.assign(new Error(v.error || "Something went wrong"), { conflict: v.conflict }); return v;
}
let tt; const toast = (m) => { $("#toast").textContent = m; clearTimeout(tt); tt = setTimeout(() => ($("#toast").textContent = ""), 4500); };
// Load the latest state. If someone types while it is on its way (slow connection), try again instead of overwriting their text.
async function load() {
  for (let i = 0; i < 4; i++) {
    await flush().catch((x) => { if (x.login) throw x; }); await Promise.all(saving); const n = edits, next = await api("GET", "/state");
    if (!D || (n === edits && !pending.size && !saving.size)) { D = next; checkState(); return true; }
  }
  return false;
}
const checkState = () => { if (!D.rounds) throw new Error("An old version of the app is still running, probably in another terminal window. Stop it there with Ctrl+C, then start the app again."); };
const skill = (id) => D.lef.skills.find((s) => s.id === id);
const round = (id = D.currentId) => D.rounds.find((r) => r.id === id);
const level = (id, r = round()) => +r.targets[id] || 1;
const item = (id) => D.items.find((i) => i.id === id);
const nowItems = () => D.items.filter((i) => i.round === D.currentId);
const of = (id) => nowItems().filter((i) => i.skill === id || i.sideSkill === id);
const crits = (id, lv = level(id)) => (skill(id).levels[lv] || []).map((text, i) => ({ id: `${id}${lv}.${i + 1}`, text }));
const cover = (id) => crits(id).map((c) => { const st = of(id).flatMap((i) => i.criteria.filter((x) => x.id === c.id).map((x) => x.status)); return { ...c, status: st.includes("ok") ? "ok" : st.includes("dun") ? "dun" : "mist" }; });
const pill = (cls, t) => `<span class="pill ${cls}">${esc(t)}</span>`;
const spin = (t) => `<div class="note"><span class="spin"></span>${esc(t)}</div>`;
const fmt = (d) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function md(text, id) {
  const m = new Marked({ renderer: {
    html: (t) => esc(t.text),
    link(t) { const x = this.parser.parseInline(t.tokens), ref = /^evidence:([\w-]+)$/.exec(t.href)?.[1]; if (ref) return item(ref) ? `<a class="ref" href="#/stuk/${ref}" title="${esc(item(ref).title)}">${x}</a>` : `${x} <span class="muted small">(no longer in Evydex)</span>`; return /^(https?:|mailto:)/i.test(t.href) ? `<a href="${esc(t.href)}" target="_blank" rel="noopener noreferrer">${x}</a>` : x; },
    image: (t) => { const n = /^bijlage:(.+)$/.exec(t.href)?.[1]; if (!n) return `<em>[image: ${esc(t.text)}]</em>`; let name = n; try { name = decodeURIComponent(n); } catch {} return `<img src="/bijlage/${e(id)}/${e(name)}" alt="${esc(t.text)}">`; },
  } });
  return m.parse(text || "").replace(/\[(AANVULLEN|BEWIJS OPHALEN|TO ADD|PROOF NEEDED)\b[^\]<]*\]/g, "<mark>$&</mark>");
}

/* ---------- saving while you type ---------- */
const pending = new Map(), saving = new Set(); let edits = 0;
function later(key, fn, ms = 700) { edits++; clearTimeout(pending.get(key)?.t); saved("Saving…"); pending.set(key, { fn, t: setTimeout(() => flush(key).catch(() => {}), ms) }); }
const saved = (t) => $$("[data-saved]").forEach((x) => (x.textContent = t));
async function flush(key) {
  for (const k of key ? [key] : [...pending.keys()]) {
    const p = pending.get(k); if (!p) continue; clearTimeout(p.t); pending.delete(k);
    const run = p.fn(), mark = run.catch(() => {}); saving.add(mark); mark.then(() => saving.delete(mark));
    try { await run; if (!pending.size) saved("Saved"); } catch (err) { if (!pending.has(k)) pending.set(k, { fn: p.fn }); saved("Not saved"); toast("Saving failed: " + err.message); throw err; }
  }
}
addEventListener("beforeunload", (ev) => { if (pending.size) { flush().catch(() => {}); ev.preventDefault(); } });


// Texts are saved one after the other, each based on the revision the server last confirmed.
let textQueue = Promise.resolve();
function saveText(id, body) {
  const run = textQueue.then(async () => {
    const it = item(id); if (!it) return;
    try { const r = await api("PATCH", "/items/" + id, { ...body, rev: it.rev || 0 }); const now = item(id); if (now) now.rev = r.rev || 0; }
    catch (x) { if (!x.conflict) throw x; pending.delete(id + "text"); toast(x.message); setTimeout(() => guard(refresh()), 0); }
  });
  textQueue = run.catch(() => {}); return run;
}

/* ---------- login (hosted mode) ---------- */
function showLogin() {
  if ($("[data-form=login]")) return; stopWait(); clearTimeout(timer); if ($("#dlg").open) $("#dlg").close();
  $("#app").innerHTML = `<div class="setup"><div><form class="stack" data-form="login"><div class="stack tight"><h1>Evydex</h1><p class="muted">Your evidence, written together. Log in to continue.</p></div><div class="note bad" id="loginerr" role="alert" hidden></div><input type="text" name="username" value="evydex" autocomplete="username" hidden><label class="field"><b>Password</b><input class="wide" type="password" name="password" autocomplete="current-password" required autofocus></label><div><button class="btn primary">Log in</button></div></form></div></div>`;
  $("[name=password]").focus();
}

/* ---------- theme ---------- */
const dark = matchMedia("(prefers-color-scheme: dark)");
const theme = () => { const t = localStorage.getItem("thema") || "systeem"; document.documentElement.dataset.theme = t === "donker" || (t === "systeem" && dark.matches) ? "dark" : "light"; };
theme(); dark.addEventListener("change", theme);

/* ---------- shell ---------- */
const day = (d) => new Date(d + "T00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const daysTo = (d) => Math.round((new Date(d + "T00:00") - new Date(new Date().toLocaleDateString("sv") + "T00:00")) / 864e5);
const when = (r) => { if (!r.date) return ""; const n = daysTo(r.date); return n > 1 ? `${n} days until your evaluation` : n === 1 ? "Your evaluation is tomorrow" : n === 0 ? "Your evaluation is today" : `Evaluation was on ${day(r.date)}`; };
function shell(body, r, id) {
  const nav = (h, k, ic, t) => `<a class="nav ${r === k ? "on" : ""}" href="#/${h}">${icon(ic)}${t}</a>`;
  return `<div class="shell"><nav class="side" id="side" aria-label="Menu"><a class="brand" href="#/">Evydex</a>
  <button class="nav new" data-act="new">${icon("plus")}New evidence</button>${nav("", "", "home", "Skills")}${nav("stukken", "stukken", "doc", "Evidence")}${nav("archief", "archief", "box", "Past evaluations")}
  <div class="lab">${esc(round().name)}</div><div class="recents" data-keep="recents">${nowItems().map((i) => `<a href="#/stuk/${i.id}" class="${id === i.id ? "on" : ""}" title="${esc(i.title)}">${esc(i.title)}</a>`).join("") || `<p class="muted small" style="padding:4px 10px">No evidence yet</p>`}</div>
  <div class="bottom">${nav("ronde", "ronde", "plus", "Start a new evaluation")}${nav("instellingen", "instellingen", "gear", "Settings")}</div></nav>
  <div class="main" data-keep="main"><button class="menu" data-act="menu" aria-label="Open menu">${icon("menu")}Evydex</button>${body}</div></div>`;
}

/* ---------- first-run setup ---------- */
const schoolOf = (u) => Object.keys(SCHOOLS).find((k) => SCHOOLS[k][1] === u) || "anders";
function newSetup() { const last = D.rounds.at(-1); return { step: 0, school: schoolOf(D.settings.portflow.canvasUrl), canvasUrl: D.settings.portflow.canvasUrl, ltiPath: D.settings.portflow.ltiPath, token: "", error: "", name: "", date: "", collectionId: "", targets: { ...(last?.targets || {}) } }; }
const canvasOf = (f) => (/^https?:/.test(f.canvasUrl) ? f.canvasUrl : "https://canvas.hu.nl");
const linkFields = (f) => `<div class="field"><b>Which school do you go to?</b><div class="choices">${Object.entries(SCHOOLS).map(([k, [n]]) => `<label><input type="radio" name="school" value="${k}" data-ch="school" ${f.school === k ? "checked" : ""}><span>${n}</span></label>`).join("")}</div></div>
  <label class="field" ${f.school === "anders" ? "" : "hidden"} id="otherurl"><b>Your school's Canvas address</b><input class="wide" type="text" name="canvasUrl" data-in="canvasurl" placeholder="https://canvas.yourschool.edu" value="${esc(f.canvasUrl)}"></label>
  <div class="stack"><b style="font-weight:500">One time: add the connector to Chrome or Edge</b><ol class="steps"><li><a href="/evydex-extension.zip" download>Download the extension</a> and unzip it somewhere permanent, such as Documents.</li><li>In your browser, go to <code>chrome://extensions</code> and turn on <b>Developer mode</b> at the top right. In Edge that's <code>edge://extensions</code>.</li><li>Click <b>Load unpacked</b> and choose the <code>evydex-extension</code> folder.</li></ol></div>
  <p class="muted small">${D?.hosted ? "Did you install the extension before, from another address such as localhost? Remove that one first; each download belongs to one address. " : ""}Nothing happening? Click the extension's icon in your browser: it shows what's wrong and can send the login through a tab.</p><div class="stack"><b style="font-weight:500">Then: open Portflow</b><p class="muted small">Log in to Canvas as usual and click Portflow. This page continues by itself. A login lasts 8 hours; after that, just open Portflow again.</p><div class="row"><a class="btn primary" id="canvaslink" target="_blank" rel="noopener noreferrer" href="${esc(canvasOf(f))}">Open Canvas</a><span class="muted small"><span class="spin"></span>Waiting for Portflow…</span></div></div>
  <details ${f.token || f.ltiPath ? "open" : ""}><summary>Prefer not to use the extension?</summary><div class="stack" style="margin-top:12px"><div class="field"><b>Copied request or access token</b><span class="muted small">Open Portflow, press F12, choose Network and filter on <code>api/v1</code>. Click something in Portflow, right-click a request that contains <code>portfolios</code>, choose Copy → ‘Copy as cURL’ and paste it here. Works for 8 hours. If your school allows Canvas access tokens, you can paste one here too.</span><input class="wide" type="password" name="token" autocomplete="off" aria-label="Request or token" value="${esc(f.token || "")}"></div>
  <label class="field"><b>Link to Portflow</b><span class="muted small">Only needed with a Canvas token, if the app can't find the link by itself.</span><input class="wide" type="text" name="ltiPath" value="${esc(f.ltiPath)}"></label><div><button class="btn">Connect with this</button></div></div></details>`;
// Wait until the extension has passed on a (new) login.
let waitT; function waitSession(fn) { clearTimeout(waitT); const tick = async () => { const s = await api("GET", "/portflow/sessie").catch(() => ({})); if (s.valid) return guard(fn()); waitT = setTimeout(tick, 2000); }; waitT = setTimeout(tick, 1500); }
const stopWait = () => clearTimeout(waitT);
async function sessionArrived() { // setup or settings is open and the login has arrived
  if (!D.currentId ? setup?.step !== 0 : route()[0] !== "instellingen") return;
  if (!D.currentId) { const f = $("[data-form=setup]"); if (f?.elements.school) Object.assign(setup, readLink(f), { token: "" }); }
  const x = await api("GET", "/portflow"); await flush().catch(() => {}); await fetchDest(); pf = x; if (!D.currentId) { if (x.connected) setup.step = 1; else setup.error = x.reason; } render(); if (x.connected) toast("Portflow is connected");
}
const wantSession = () => { const open = !D.currentId ? setup?.step === 0 && !pf?.connected : route()[0] === "instellingen" && pf && !pf.connected; if (open) waitSession(sessionArrived); };
const collPick = (sel) => `<div class="stack" id="collpick">${!dest ? `<p class="muted"><span class="spin"></span>Fetching your collections…</p>` : dest.error ? `<div class="note bad">${esc(dest.error)}</div>` : `<div class="pick">${dest.collections.map((c) => `<label><input type="radio" name="collectionId" value="${esc(c.id)}" ${c.id === sel ? "checked" : ""}><span><b>${esc(c.name)}</b>${c.sectie ? `<br><span class="muted small">${esc(c.sectie)}</span>` : ""}</span></label>`).join("")}<label><input type="radio" name="collectionId" value="" ${sel ? "" : "checked"}><span>Choose later</span></label></div>
  <div><button type="button" class="btn" data-act="collnew">${icon("plus")}New collection</button></div>
  <div class="panel stack" id="collform" hidden><label class="field"><b>Collection name</b><input class="wide" type="text" id="collname" maxlength="200" autocomplete="off" placeholder="E.g. Semester 4 Open Projects"></label>
    ${dest.sections?.length ? `<label class="field"><b>Section</b><select id="collsection">${dest.sections.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}<option value="">No section</option></select></label>` : ""}
    <div class="note bad" id="collerr" role="alert" hidden></div><div class="row"><button type="button" class="btn primary" data-act="collmake">Create in Portflow</button><button type="button" class="btn link" data-act="collcancel">Cancel</button></div></div>`}</div>`;
const kindHead = (k, tag = "h2") => `<div><${tag}>${KIND[k]}</${tag}>${k === "product" ? `<p class="muted small">These are assessed in your guild.</p>` : ""}</div>`;
const levels = (t) => Object.keys(KIND).map((k) => `<div class="lvgroup">${kindHead(k, "h3")}<div class="levels">${D.lef.skills.filter((s) => s.kind === k).map((s) => `<label><span>${esc(s.name)}</span><select name="lv-${s.id}">${[1, 2, 3, 4].map((l) => `<option value="${l}" ${(+t[s.id] || 1) === l ? "selected" : ""}>${LVL[l]}</option>`).join("")}</select></label>`).join("")}</div></div>`).join("");
const nameDate = (f) => `<label class="field"><b>Evaluation name</b><input class="wide" type="text" name="name" required maxlength="80" placeholder="E.g. Evaluation 3" value="${esc(f.name)}"></label><label class="field"><b>Date</b><span class="muted small">Optional.</span><span><input type="date" name="date" value="${esc(f.date)}"></span></label>`;
function vSetup() {
  setup ||= newSetup(); const f = setup, err = f.error ? `<div class="note bad" role="alert">${esc(f.error)}</div>` : "";
  const steps = [
    () => `<div class="stack tight"><h1>Welcome to Evydex</h1><p class="muted">First we connect your Portflow, so one click puts your evidence in the right place.</p></div>${err}${pf?.connected ? `<div class="note good">Connected as ${esc(pf.name)}.</div>` : linkFields(f)}<div class="row between"><button type="button" class="btn link" data-act="skip">Connect later</button>${pf?.connected ? `<button class="btn primary">Continue</button>` : ""}</div>`,
    () => `<div class="stack tight"><h1>Where should your evidence go?</h1><p class="muted">Choose the Portflow collection for this evaluation. You can pick a different one for every new evaluation.</p></div>${err}${collPick(f.collectionId)}<div class="row between"><button type="button" class="btn link" data-act="back">Back</button><button class="btn primary" ${dest ? "" : "disabled"}>Continue</button></div>`,
    () => `<div class="stack tight"><h1>Your evaluation</h1><p class="muted">Every evaluation has its own folder. Previous ones are kept under ‘Past evaluations’.</p></div>${err}${nameDate(f)}<div class="field"><b>Which level do you want to show?</b>${levels(f.targets)}</div><div class="row between"><button type="button" class="btn link" data-act="back">Back</button><button class="btn primary">Continue</button></div>`,
    () => `<div class="stack tight"><h1>Tell us a bit about yourself</h1><p class="muted">Claude uses this to ask questions that fit your work.</p></div>${err}${ctxBox()}<div class="row between"><button type="button" class="btn link" data-act="back">Back</button><button class="btn primary">Get started</button></div>`,
  ];
  return `<div class="setup"><div><form class="stack" data-form="setup"><div class="dots" role="img" aria-label="Step ${f.step + 1} of 4">${steps.map((_, i) => `<i class="${i <= f.step ? "on" : ""}"></i>`).join("")}</div>${steps[f.step]()}</form></div></div>`;
}
const fetchDest = async () => { dest = null; dest = await api("GET", "/portflow/doelen").catch((x) => ({ collections: [], goals: [], error: x.message })); };
const readForm = (f) => { const o = {}; for (const k of ["name", "date", "collectionId"]) if (f.elements[k]) o[k] = f.elements[k].value; if (f.elements["lv-oc"]) o.targets = Object.fromEntries(D.lef.skills.map((s) => [s.id, +f.elements["lv-" + s.id].value])); if (o.collectionId !== undefined) o.collectionName = dest?.collections.find((c) => c.id === o.collectionId)?.name || ""; return o; };
const readLink = (f) => { const k = f.elements.school.value; return { school: k, canvasUrl: k === "anders" ? f.elements.canvasUrl.value.trim() : SCHOOLS[k][1], ltiPath: f.elements.ltiPath.value.trim() || SCHOOLS[k][2], token: f.elements.token.value }; };
async function submitSetup(f) {
  const s = setup; s.error = "";
  if (s.step === 0) {
    if (!pf?.connected) {
      Object.assign(s, readLink(f)); if (!s.token.trim()) { s.error = "Paste the copied request or token first."; return render(); }
      const b = $("details button", f); b.disabled = true; b.innerHTML = `<span class="spin"></span>Connecting…`;
      try { pf = await api("POST", "/portflow", s); if (!pf.connected) throw new Error(pf.reason); s.token = ""; } catch (x) { pf = null; s.error = x.message; await load(); return render(); }
    }
    stopWait(); s.step = 1; render(); await fetchDest(); if (!s.collectionId) s.collectionId = ""; if (setup?.step === 1) render(); return;
  }
  Object.assign(s, readForm(f));
  if (s.step === 3) { await flush(); await api("POST", "/rondes", { name: s.name, date: s.date, collectionId: s.collectionId, collectionName: s.collectionName || "", targets: s.targets }); setup = null; location.hash = "#/"; await refresh(); return; }
  s.step++; render();
}
function vRound() {
  const r = round();
  return `<div class="page narrow"><div class="stack tight"><h1>Start a new evaluation</h1><p class="muted">You start with an empty folder. ‘${esc(r.name)}’ with ${nowItems().length} ${nowItems().length === 1 ? "item" : "items"} moves to Past evaluations and stays readable there.</p></div>
  <form class="stack" data-form="round" style="gap:20px">${nameDate({ name: "", date: "" })}<div class="field"><b>Portflow collection</b>${pf && !pf.connected ? `<p class="muted">Portflow isn't connected yet. You can choose the collection later.</p>` : collPick("")}</div><div class="field"><b>Which level do you want to show?</b><span class="muted small">Copied from your previous evaluation.</span>${levels(r.targets)}</div><div><button class="btn primary">Start evaluation</button></div></form></div>`;
}

/* ---------- past evaluations ---------- */
// Was this item (or the original it was copied from) already used in a past evaluation?
const usedIn = (i) => { const o = i.copiedFrom && item(i.copiedFrom); return o && o.round !== D.currentId ? round(o.round) : null; };
const itemRow = (i) => `<a class="item" href="#/stuk/${i.id}"><b>${esc(i.title)}</b><span class="row">${D.busy["stuk:" + i.id] ? pill("acc", "Claude is working") : ""}${i.round === D.currentId && usedIn(i) ? pill("acc", "Used before: " + usedIn(i).name) : ""}${i.rating ? pill(i.rating, RATING[i.rating]) : ""}${i.portflow ? pill(i.uploadStale ? "dun" : "ok", i.uploadStale ? "Changed since upload" : "In Portflow") : ""}</span><span class="muted small">${esc([i.skill, i.sideSkill].filter(Boolean).map((s) => skill(s).name).join(" + ") || "No skill yet")}</span></a>`;
const pastRounds = () => D.rounds.filter((r) => r.id !== D.currentId).sort((a, b) => ((b.date || b.createdAt) > (a.date || a.createdAt) ? 1 : -1));
function vArchive() {
  const rs = pastRounds(), many = rs.length > 1;
  const row = (i) => `<div class="arow" data-find="${esc((i.title + " " + i.text + " " + (i.skill ? skill(i.skill).name : "")).toLowerCase())}">${itemRow(i)}${many ? `<select data-ch="move" data-id="${i.id}" aria-label="Evaluation for ${esc(i.title)}">${rs.map((r) => `<option value="${r.id}" ${r.id === i.round ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select>` : ""}</div>`;
  const group = (its, name) => its.length ? `<div class="agroup"><h3 class="muted">${name}</h3><div class="list">${its.map(row).join("")}</div></div>` : "";
  return `<div class="page"><div class="row between"><div class="stack tight"><h1>Past evaluations</h1><p class="muted">See which evidence you used for each evaluation. It is locked; copy an item to keep working on it.</p></div><button class="btn" data-act="pastadd">Add a past evaluation</button></div>
  ${rs.length ? `<input type="search" class="wide" data-in="find" placeholder="Search titles and text" aria-label="Search">` : `<p class="muted">No past evaluations yet. Once you start a new one, you'll find the previous one here.</p>`}
  ${rs.map((r) => { const its = D.items.filter((i) => i.round === r.id), prod = (i) => i.skill && skill(i.skill).kind === "product"; return `<section class="stack panel" data-round><div class="row between"><div><h2>${esc(r.name)}</h2><p class="muted small">${[r.date && day(r.date), `${its.length} ${its.length === 1 ? "item" : "items"}`, r.collectionName].filter(Boolean).map(esc).join(" · ")}</p></div><div class="row"><button class="btn link" data-act="pastedit" data-id="${r.id}">Edit</button>${its.length ? `<button class="btn" data-act="activate" data-id="${r.id}">Reopen</button>` : `<button class="btn link" data-act="pastdel" data-id="${r.id}">Remove</button>`}</div></div>
    ${group(its.filter(prod), "Product skills")}${group(its.filter((i) => !prod(i)), "Social and personal skills")}${its.length ? "" : `<p class="muted">No evidence yet. Pick this evaluation in the list next to an item to move it here.</p>`}</section>`; }).join("")}</div>`;
}
function pastDialog(r) {
  $("#dlg").innerHTML = `<form class="stack" data-form="past" data-id="${r?.id || ""}" style="gap:18px"><h2>${r ? "Edit evaluation" : "Add a past evaluation"}</h2>${nameDate(r || { name: "", date: "" })}<div class="row between"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Save</button></div></form>`; $("#dlg").showModal();
}

/* ---------- skills ---------- */
function vOverview() {
  const h = new Date().getHours(), r = round();
  return `<div class="page"><div class="stack tight"><h1>${h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"}, what are you working on?</h1><p class="muted">${esc([r.name, when(r)].filter(Boolean).join(" · "))}</p></div>
  ${Object.keys(KIND).map((k) => `<section class="stack">${kindHead(k)}<div class="cards">${D.lef.skills.filter((s) => s.kind === k).map(card).join("")}</div></section>`).join("")}</div>`;
}
function card(s) {
  const c = cover(s.id), its = of(s.id), d = D.drafts[s.id], b = D.busy["vragen:" + s.id], n = (x) => c.filter((y) => y.status === x).length;
  const open = its.filter((i) => !i.portflow || i.uploadStale).length, full = its.length && n("ok") === c.length;
  return `<article class="card"><div class="row between" style="flex-wrap:nowrap"><h3>${esc(s.name)}</h3><select data-ch="target" data-skill="${s.id}" aria-label="Target level for ${esc(s.name)}">${[1, 2, 3, 4].map((l) => `<option value="${l}" ${level(s.id) === l ? "selected" : ""}>${LVL[l]}</option>`).join("")}</select></div>
  <div class="meter">${c.map((x) => `<i class="${x.status}"></i>`).join("")}</div><details><summary>${n("ok")} of ${c.length} criteria shown${n("dun") ? `, ${n("dun")} partly shown` : ""}</summary><ul>${c.map((x) => `<li>${pill(x.status, ST[x.status])} ${esc(x.text)}</li>`).join("")}</ul></details>
  ${its.length ? `<div class="chips">${its.map((i) => `<a href="#/stuk/${i.id}"><span>${esc(i.title)}</span>${i.portflow ? (i.uploadStale ? pill("dun", "Changed") : pill("ok", "In Portflow")) : i.openSpots ? pill("dun", `${i.openSpots} open`) : ""}</a>`).join("")}</div>` : ""}
  <div class="foot row"><a class="btn" href="#/vragen/${s.id}">${b ? `<span class="spin"></span>Working…` : d ? "Continue questions" : "Answer questions"}</a>${its.length ? `<button class="btn ${full && open ? "primary" : ""}" data-act="upload" data-skill="${s.id}">${open ? "To Portflow" : "Uploaded"}</button>` : ""}</div></article>`;
}
function vItems() {
  return `<div class="page"><div class="stack tight"><h1>Evidence</h1><p class="muted">${esc(round().name)}</p></div>
  <div class="drop" data-drop="new"><div class="row" style="justify-content:center"><span>Already have a document? Drag it here or</span><label class="btn">choose a file<input type="file" hidden multiple data-ch="import"></label></div><p class="muted small" style="margin-top:6px">PDF, Word, Markdown or code. The original goes to Portflow too.</p></div>
  <div class="list">${nowItems().map((i) => `<div class="arow one">${itemRow(i)}<button class="btn link" data-act="trash" data-id="${i.id}" title="Move to trash" aria-label="Move ${esc(i.title)} to trash">${icon("bin")}</button></div>`).join("") || `<p class="muted item">No evidence for this evaluation yet.</p>`}</div></div>`;
}

/* ---------- questions ---------- */
const isDone = (a) => a?.overgeslagen || a?.antwoord?.trim();
const ctxBox = () => `<label class="field"><b>Your context</b><span class="muted small">Projects, team, role, guild and tools. The more specific, the better the questions.</span><textarea data-in="context" placeholder="E.g. I'm on a team building a web shop and do the backend. In my guild I'm learning about security.">${esc(D.settings.context)}</textarea></label>`;
function vQuestions(id) {
  const s = skill(id); if (!s) return `<div class="page"><p>Unknown skill.</p></div>`;
  const d = D.drafts[id], b = D.busy["vragen:" + id], err = D.errors["vragen:" + id], lv = d?.level || level(id), cov = Object.fromEntries(cover(id).map((c) => [c.id, c.status]));
  let main = err ? `<div class="note bad">${esc(err)}</div>` : "";
  if (b?.kind === "vragen") main += spin(d?.questions.length ? "Claude is reading your answers and writing follow-up questions…" : "Claude is writing questions that fit your work…");
  if (b?.kind === "schrijven") main += spin("Claude is writing your evidence… You can close this page.");
  if (!d?.questions.length) { if (!b) main += `<div class="stack"><p>Claude asks about your own work and turns your answers into evidence. Keywords are enough.</p>${ctxBox()}<div><button class="btn primary" data-act="ask" data-skill="${id}">Create questions</button></div></div>`; }
  else {
    if (lv !== level(id)) main += `<div class="note warn">These questions are for level ${lv}, but your target is now level ${level(id)}. Start over for matching questions.</div>`;
    if (d.focus) main += `<p class="muted">${esc(d.focus)}</p>`;
    main += [...new Set(d.questions.map((q) => q.round))].map((r) => `${d.round > 1 ? `<h2>Part ${r}</h2>` : ""}${d.questions.filter((q) => q.round === r).map((q) => qCard(q, d.answers[q.id] || {}, id)).join("")}`).join("");
    if (d.lastItem && item(d.lastItem) && !b) main += `<div class="note good">Written from these questions: <a href="#/stuk/${d.lastItem}">${esc(item(d.lastItem).title)}</a></div>`;
    main += `<div class="bar row between"><span class="muted small"><span id="qcount">${d.questions.filter((q) => isDone(d.answers[q.id])).length}</span> of ${d.questions.length} answered · <span data-saved>Saved</span></span><span class="row"><button class="btn link" data-act="ask" data-skill="${id}" data-reset="1" ${b ? "disabled" : ""}>Start over</button><button class="btn" data-act="ask" data-skill="${id}" data-follow="1" ${b ? "disabled" : ""}>Ask follow-ups</button><button class="btn primary" data-act="write" data-skill="${id}" ${b ? "disabled" : ""}>Write evidence</button></span></div>`;
  }
  return `<div class="page"><div class="stack tight"><h1>${esc(s.name)}</h1><p class="muted">Questions for level ${lv}</p></div><div class="split"><div class="stack" style="gap:16px">${main}</div><aside class="stack"><h3>The literal criteria</h3><ul class="crit">${crits(id, lv).map((c) => `<li><span class="row between"><span class="mono">${c.id}</span>${pill(cov[c.id] || "mist", ST[cov[c.id] || "mist"])}</span><span class="muted">${esc(c.text)}</span></li>`).join("")}</ul></aside></div></div>`;
}
const qCard = (q, a, sk) => `<article class="panel q ${a.overgeslagen ? "skip" : ""}" data-q="${q.id}" data-skill="${sk}"><div class="row between"><span class="muted small"><span class="mono">${esc(q.criteria.join(", "))}</span> ${esc(q.label)}</span><label class="tick muted"><input type="checkbox" data-in="q" name="overgeslagen" ${a.overgeslagen ? "checked" : ""}>Skip</label></div>
  <p class="qt">${esc(q.vraag)}</p><div class="qbody stack"><p class="muted small">${esc(q.hulp)}</p><textarea data-in="q" name="antwoord" aria-label="Your answer" placeholder="Keywords are fine">${esc(a.antwoord)}</textarea>
  <div class="stack" style="gap:6px"><b class="small">What can you show?</b><div class="choices">${PROOF.map(([v, l]) => `<label><input type="radio" data-in="q" name="bewijsStatus-${q.id}" value="${v}" ${a.bewijsStatus === v ? "checked" : ""}><span>${l}</span></label>`).join("")}</div><input class="wide" type="text" data-in="q" name="bewijs" aria-label="Which proof" placeholder="E.g. Slack message, commit, sprint review, email" value="${esc(a.bewijs)}"></div></div></article>`;


/* ---------- evidence: chat on the left, document on the right ---------- */
// Diff per paragraph, heading or list, so the proposal is shown formatted.
const blocks = (t) => { try { return lexer(t).filter((x) => x.type !== "space").map((x) => x.raw.trim()); } catch { return t.split(/\n{2,}/); } };
function diff(a, b, id) {
  const A = blocks(a), B = blocks(b), n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0, out = ""; const l = (c, t) => (out += `<div class="${c}">${md(t, id)}</div>`);
  while (i < n || j < m) if (i < n && j < m && A[i] === B[j]) { l("", A[i]); i++; j++; } else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) l("del", A[i++]); else l("add", B[j++]);
  return out;
}

/* The editor survives page re-renders, so the cursor and undo history keep working. */
let ed = null; // { id, editor, host, text }
const TOOLS = [["h2", "Heading", (c) => c.toggleHeading({ level: 2 }), ["heading", { level: 2 }]], ["h3", "Subheading", (c) => c.toggleHeading({ level: 3 }), ["heading", { level: 3 }]], ["b", "<b>B</b>", (c) => c.toggleBold(), ["bold"], "Bold"], ["i", "<i>I</i>", (c) => c.toggleItalic(), ["italic"], "Italic"], ["ul", "List", (c) => c.toggleBulletList(), ["bulletList"]], ["ol", "Numbered", (c) => c.toggleOrderedList(), ["orderedList"]], ["q", "Quote", (c) => c.toggleBlockquote(), ["blockquote"]], ["link", "Link", null, ["link"]], ["ref", "Reference", null, ["link", { href: /^evidence:/ }], "Refer to other evidence"]];
const toolbar = () => `<div class="tools" role="toolbar" aria-label="Formatting">${TOOLS.map(([k, t, , , l]) => `<button type="button" data-tool="${k}" ${l ? `aria-label="${l}" title="${l}"` : ""}>${t}</button>`).join("")}</div>`;
const paintTools = (x) => { for (const [k, , , a] of TOOLS) $(`[data-tool=${k}]`)?.setAttribute("aria-pressed", x.isActive(...a)); };
const attUrl = (id, src) => { const n = /^bijlage:(.+)$/.exec(src || "")?.[1]; if (!n) return ""; let v = n; try { v = decodeURIComponent(n); } catch {} return `/bijlage/${e(id)}/${e(v)}`; };
function mountEditor(focused) {
  const slot = $("#edit"); if (!slot) return; const id = cur(), it = item(id), editable = D.busy["stuk:" + id]?.kind !== "chat";
  if (ed && (ed.id !== id || ed.text !== it.text)) { ed.editor.destroy(); ed = null; }
  if (!ed) {
    const host = document.createElement("div"), me = (ed = { id, host, text: it.text });
    me.editor = createEditor({ element: host, markdown: it.text, editable, lang: D.settings.language, imageUrl: (s) => attUrl(id, s), onState: paintTools,
      onChange: (v) => { const x = item(id); if (!x || v === me.text) return; me.text = x.text = v; later(id + "text", () => saveText(id, { text: v })); } });
  }
  slot.append(ed.host); if (ed.editor.isEditable !== editable) ed.editor.setEditable(editable, false); paintTools(ed.editor);
  if (focused && editable) ed.editor.commands.focus(null, { scrollIntoView: false });
}
/* PDF attachments are shown as pages. Like the editor, the viewer survives page re-renders. */
const PDF = /\.pdf$/i;
let pv = null;
const pdfSlot = (it, f) => `<div id="pdf" data-src="file:${esc(f.name)}" data-url="/bijlage/${it.id}/${e(f.name)}?${e(f.addedAt || "")}"></div>`;
function mountPdf() {
  const slot = $("#pdf"); if (!slot) { if (route()[0] !== "stuk") { pv?.destroy(); pv = null; } return; }
  if (pv?.url !== slot.dataset.url) { pv?.destroy(); pv = createPdfView(slot.dataset.url, `/pdfjs/${D.version}/`); }
  slot.append(pv.host);
}
// What the Text tab shows: the name of a PDF, or "" for the text. A new proposal or changed text always comes first, unless you choose otherwise.
function shownPdf(it) {
  const pdfs = it.files.filter((f) => PDF.test(f.name)), pr = it.proposal?.text, c = view.doc;
  if (c?.id === it.id && c.pr === pr && (!c.name || pdfs.some((f) => f.name === c.name))) return c.name;
  return pdfs.length && !pr && (!it.text.trim() || (!it.makePdf && !it.oldFile)) ? pdfs[0].name : "";
}
function docSwitch(it, shown) {
  const pdfs = it.files.filter((f) => PDF.test(f.name)); if (!pdfs.length) return "";
  const b = (name, label) => `<button type="button" data-act="showdoc" data-name="${esc(name)}" aria-pressed="${shown === name}">${esc(label)}</button>`;
  return `<div class="row between"><div class="seg" role="group" aria-label="Show">${pdfs.map((f) => b(f.name, pdfs.length > 1 ? f.name : "PDF")).join("")}${b("", it.proposal && it.round === D.currentId ? "Proposal" : "Text")}</div>${shown ? `<a class="btn" href="/bijlage/${it.id}/${e(shown)}" target="_blank">Open original</a>` : ""}</div>`;
}
document.addEventListener("mousedown", (ev) => { if (ev.target.closest("[data-tool]")) ev.preventDefault(); }); // keep the cursor in the text
document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-tool]"); if (!t || !ed?.editor.isEditable) return; const c = ed.editor.chain().focus();
  if (t.dataset.tool === "ref") return pickRef((i) => insertRef(i));
  if (t.dataset.tool !== "link") return TOOLS.find((x) => x[0] === t.dataset.tool)[2](c).run();
  const v = prompt("Link address (leave empty to remove the link)", ed.editor.getAttributes("link").href || "https://"); if (v === null) return;
  if (!v.trim() || v.trim() === "https://") return c.extendMarkRange("link").unsetLink().run();
  if (!/^(https?:\/\/|mailto:|evidence:)/i.test(v.trim())) return toast("A link starts with https://");
  if (ed.editor.state.selection.empty && !ed.editor.isActive("link")) c.insertContent({ type: "text", text: v.trim(), marks: [{ type: "link", attrs: { href: v.trim() } }] }).run(); else c.extendMarkRange("link").setLink({ href: v.trim() }).run();
});
/* References to other evidence: a link in the text, or a chip with a chat message. */
let refDone = null;
function pickRef(done, cancel) {
  const me = cur(), its = D.items.filter((i) => i.id !== me), now = its.filter((i) => i.round === D.currentId), dlg = $("#dlg"); refDone = done;
  const list = (name, xs) => xs.length ? `<div class="agroup" data-round><h3 class="muted">${esc(name)}</h3>${xs.map((i) => `<button type="button" class="nav" data-act="refpick" data-id="${i.id}" data-find="${esc((i.title + " " + [i.skill, i.sideSkill].filter(Boolean).map((s) => skill(s).name).join(" ")).toLowerCase())}">${icon("doc")}<span>${esc(i.title)}</span></button>`).join("")}</div>` : "";
  dlg.innerHTML = `<div class="stack" style="gap:16px"><div class="row between"><h2>Refer to evidence</h2><button class="btn link" data-act="close">Close</button></div>${its.length ? `<input type="search" class="wide" data-in="find" placeholder="Search by title or skill" aria-label="Search" autofocus>${list(round().name, now)}${pastRounds().map((r) => list(r.name, its.filter((i) => i.round === r.id))).join("")}` : `<p class="muted">There is no other evidence yet.</p>`}</div>`;
  dlg.addEventListener("close", () => { if (refDone === done) { refDone = null; cancel?.(); } }, { once: true }); dlg.showModal();
}
function insertRef(i) {
  if (!ed || ed.id !== cur() || !ed.editor.isEditable) return; const c = ed.editor.chain().focus(), href = "evidence:" + i.id;
  const { $from } = ed.editor.state.selection, gap = /\S$/.test($from.parent.textBetween(0, $from.parentOffset, undefined, " "));
  if (ed.editor.isActive("link")) c.extendMarkRange("link").setLink({ href }).run(); else if (!ed.editor.state.selection.empty) c.setLink({ href }).run();
  else c.insertContent([...(gap ? [{ type: "text", text: " " }] : []), { type: "text", text: i.title, marks: [{ type: "link", attrs: { href } }] }, { type: "text", text: " " }]).run();
}
function addRef(i) { const id = cur(), l = (chatRefs[id] ||= []); if (l.length >= 10) return toast("You can refer to 10 items at a time."); if (!l.some((x) => x.id === i.id)) l.push({ id: i.id, title: i.title }); paintChips(id); $("[name=message]")?.focus(); }
document.addEventListener("click", (ev) => { const a = ev.target.closest('#edit a[href^="evidence:"]'); if (!a || !getSelection().isCollapsed) return; ev.preventDefault(); location.hash = "#/stuk/" + a.getAttribute("href").slice(9); });
/* Files in the chat: images are scaled down in the browser, so phone photos stay fast and within Claude's limits. */
const IMG = /\.(png|jpe?g|webp|gif)$/i;
async function shrink(f) {
  if (!/^image\//.test(f.type) || f.type === "image/gif") return f;
  const bmp = await createImageBitmap(f).catch(() => null); if (!bmp) return f;
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)); if (k === 1 && f.size < 3.5e6 && /png|jpeg|webp/.test(f.type)) return f;
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88)); return b ? new File([b], f.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }) : f;
}
const chatUrl = (id, n) => `/chatbestand/${e(id)}/${e(n)}`;
const chipsHtml = (id) => (chatRefs[id] || []).map((r) => `<span class="fchip">${icon("at")}<span>${esc(r.title)}</span><button type="button" data-act="refdrop" data-id="${r.id}" aria-label="Remove ${esc(r.title)}">${icon("x")}</button></span>`).join("") + (chatFiles[id] || []).map((f) => `<span class="fchip">${f.busy ? `<span class="spin"></span>` : IMG.test(f.name) ? `<img src="${chatUrl(id, f.name)}" alt="">` : icon("doc")}<span>${esc(f.label)}</span>${f.busy ? "" : `<button type="button" data-act="chatdrop" data-name="${esc(f.name)}" aria-label="Remove ${esc(f.label)}">${icon("x")}</button>`}</span>`).join("");
const paintChips = (id) => { if (cur() === id && $("#chips")) $("#chips").innerHTML = chipsHtml(id); };
async function addChatFiles(id, files) {
  const list = (chatFiles[id] ||= []);
  for (const f of files) {
    if (list.length >= 5) { toast("You can send 5 files at a time."); break; }
    const entry = { label: f.name, busy: true }; list.push(entry); paintChips(id);
    try { const g = await shrink(f), r = await api("POST", `/items/${id}/chatbestanden?name=` + e(g.name), null, g); entry.name = r.name; entry.label = r.name; entry.busy = false; }
    catch (x) { list.splice(list.indexOf(entry), 1); if (!x.login) toast(x.message); }
    paintChips(id);
  }
}
const msgRefs = (m) => !m.refs?.length ? "" : `<div class="mfiles">${m.refs.map((r) => `<a class="fchip" href="#/stuk/${r.id}">${icon("at")}<span>${esc(r.title)}</span></a>`).join("")}</div>`;
const msgFiles = (m, it, old) => !m.files?.length ? "" : `<div class="mfiles">${m.files.map((f) => `<figure><a href="${chatUrl(it.id, f.name)}" target="_blank">${IMG.test(f.name) ? `<img src="${chatUrl(it.id, f.name)}" alt="${esc(f.name)}" loading="lazy">` : `<span class="fchip">${icon("doc")}<span>${esc(f.name)}</span></span>`}</a>${old ? "" : `<button class="btn link small" data-act="chatuse" data-name="${esc(f.name)}">Use as evidence</button>`}</figure>`).join("")}</div>`;
/* Comments on selected text. They collect above the message box and go to Claude together. */
const SRC = (s) => (s === "text" ? "" : s === "proposal" ? "Proposal" : s === "chat" ? "Claude's answer" : s === "scan" ? "Assessment" : s.startsWith("file:") ? s.slice(5) : "");
const quoteHtml = (c) => `${SRC(c.source) ? `<small>${esc(SRC(c.source))}</small>` : ""}<q>${esc(c.quote.length > 160 ? c.quote.slice(0, 160) + "…" : c.quote)}</q><span>${esc(c.text)}</span>`;
const msgComments = (m) => !m.comments?.length ? "" : `<div class="mcomments">${m.comments.map((c) => `<div class="cmt">${quoteHtml(c)}</div>`).join("")}</div>`;
const commentsHtml = (id) => (comments[id] || []).map((c) => `<div class="cmt"><div>${quoteHtml(c)}</div><button type="button" data-act="cmtdrop" data-id="${c.id}" aria-label="Remove comment">${icon("x")}</button></div>`).join("");
const paintComments = (id) => { if (cur() === id && $("#cmts")) $("#cmts").innerHTML = commentsHtml(id); };
const bubble = $("#cmt"); let picked = null, pointerDown = false;
function pick() {
  const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed || route()[0] !== "stuk") return null;
  const r = sel.getRangeAt(0), el = r.commonAncestorContainer, box = (el.nodeType === 1 ? el : el.parentElement)?.closest("[data-src]"), id = cur(), it = item(id);
  const quote = sel.toString().trim(); if (!box || !it || it.round !== D.currentId || quote.length < 2) return null;
  const around = (side) => { const x = document.createRange(); x.selectNodeContents(box); side === "before" ? x.setEnd(r.startContainer, r.startOffset) : x.setStart(r.endContainer, r.endOffset); const t = x.toString(); return side === "before" ? t.slice(-80) : t.slice(0, 80); };
  const e1 = box.id === "edit" && ed ? ed.editor.state.selection : null;
  return { id, source: box.dataset.src, quote: quote.slice(0, 3000), before: around("before"), after: around("after"), range: e1 && !e1.empty ? { from: e1.from, to: e1.to } : null, rect: r.getBoundingClientRect() };
}
function place(w, h) { const { rect: q } = picked, below = q.bottom + 8 + h < innerHeight; bubble.style.left = Math.max(10, Math.min(innerWidth - w - 10, q.left + q.width / 2 - w / 2)) + "px"; bubble.style.top = Math.max(10, below ? q.bottom + 8 : Math.max(10, q.top - h - 8)) + "px"; }
const closeBubble = () => { bubble.hidden = true; bubble.innerHTML = ""; picked = null; };
const writing = () => !bubble.hidden && !!$("textarea", bubble);
function offer() {
  if (writing() || pointerDown) return; picked = pick(); if (!picked) return closeBubble();
  bubble.innerHTML = `<button type="button" class="btn primary" data-act="cmtopen">${icon("note")}Comment</button>`; bubble.hidden = false; place(bubble.offsetWidth, bubble.offsetHeight);
}
function saveComment() {
  const text = $("textarea", bubble).value.trim(); if (!text) return $("textarea", bubble).focus();
  const { id, range, rect, ...c } = picked, list = (comments[id] ||= []); if (list.length >= 20) return toast("Send these comments first.");
  c.id = Math.random().toString(36).slice(2); c.text = text; list.push(c);
  if (range && ed?.id === id) markComment(ed.editor, { add: { ...range, id: c.id } });
  closeBubble(); getSelection().removeAllRanges(); paintComments(id); if (matchMedia("(min-width:1001px)").matches) $("[name=message]")?.focus();
}
let offerT; const offerSoon = () => { clearTimeout(offerT); offerT = setTimeout(offer, 180); };
document.addEventListener("selectionchange", offerSoon);
document.addEventListener("pointerdown", (ev) => { pointerDown = true; if (bubble.hidden || bubble.contains(ev.target)) return; if (writing() && $("textarea", bubble).value.trim()) return; closeBubble(); });
for (const n of ["pointerup", "pointercancel"]) document.addEventListener(n, () => { pointerDown = false; offerSoon(); });
document.addEventListener("scroll", () => { if (!bubble.hidden && !writing()) closeBubble(); }, true);
bubble.addEventListener("mousedown", (ev) => { if (ev.target.closest("[data-act=cmtopen]")) ev.preventDefault(); }); // keep the selection
bubble.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); closeBubble(); } if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.target.tagName === "TEXTAREA") { ev.preventDefault(); saveComment(); } });

const TABS = [["edit", "Text"], ["scan", "Assessment"], ["files", "Files"]];
function vItem(id) {
  const it = item(id); if (!it) return `<div class="page"><p>This evidence doesn't exist (anymore). <a href="#/stukken">Go to the list</a></p></div>`;
  const b = D.busy["stuk:" + id], err = D.errors["stuk:" + id], old = it.round !== D.currentId, tab = view.tab, shown = tab === "edit" ? shownPdf(it) : "";
  const opts = (sel, skip) => D.lef.skills.filter((s) => s.id !== skip).map((s) => `<option value="${s.id}" ${s.id === sel ? "selected" : ""}>${esc(s.name)}</option>`).join("");
  const body = (tab === "edit" ? docSwitch(it, shown) : "") + (shown ? pdfSlot(it, it.files.find((f) => f.name === shown)) : it.proposal && !old && tab === "edit" ? `<div class="row between"><h2>Claude's proposal</h2><span class="row"><button class="btn" data-act="reject" ${b ? "disabled" : ""}>Reject</button><button class="btn primary" data-act="accept" ${b ? "disabled" : ""}>Accept</button></span></div><p class="muted small">Green is added, red is removed. Your current text is kept under versions. Not quite right? Ask Claude to adjust it in the chat.</p><div class="diff md" data-src="proposal">${diff(it.text, it.proposal.text, id)}</div>`
    : tab === "edit" ? (old ? `<div class="md" data-src="text">${md(it.text, id) || `<p class="muted">No text yet.</p>`}</div>` : `${toolbar()}<div id="edit" data-src="text"></div>`) : tab === "scan" ? `<div class="stack" data-src="scan">${scanBox(it, b, old)}</div>` : filesBox(it, old));
  return `<div class="work"><section class="talk" data-drop="${old ? "" : "chat"}" aria-label="Chat with Claude"><div class="scroll" id="chat">
    ${it.chat.map((m) => `${msgRefs(m)}${msgFiles(m, it, old)}${msgComments(m)}${m.tekst ? `<div class="msg ${m.van === "ik" ? "ik" : "md"}" ${m.van === "ik" ? "" : `data-src="chat"`}>${m.van === "ik" ? esc(m.tekst) : md(m.tekst, id)}</div>` : ""}`).join("") || (old ? "" : `<div class="stack tight"><h2>Work on it together</h2><p class="muted">Ask for a change, add something, or ask what's missing. Claude can read your other evidence too, for example to check for contradictions, but only changes this one. Claude makes a proposal and you decide whether it goes in.</p></div>`)}
    ${b ? `<p class="muted"><span class="spin"></span>${b.kind === "chat" ? "Claude is working on it…" : "Claude is assessing it…"}</p>` : ""}${err ? `<div class="note bad">${esc(err)}</div>` : ""}</div>
    ${old ? `<div class="composer stack" style="padding:16px"><p>This item belongs to <b>${esc(round(it.round)?.name)}</b> and is locked.</p><div class="row"><button class="btn primary" data-act="copy">Copy to ${esc(round().name)}</button><a class="btn link" href="#/archief">Back</a></div></div>`
    : `<form data-form="chat" class="composer"><div id="cmts">${commentsHtml(id)}</div><div id="chips">${chipsHtml(id)}</div><textarea name="message" data-in="chat" aria-label="Message to Claude" placeholder="${it.proposal ? "Ask Claude to adjust the proposal" : "Ask Claude about this evidence"}">${esc(chatDraft[id])}</textarea><div class="row"><label class="attach" title="Add photos, PDFs or other files"><input type="file" multiple data-ch="chatfiles" aria-label="Add files" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.docx,.md,.txt,.csv,.log,.json,.yml,.yaml,.py,.js,.ts,.tf,.sh,.sql,.java,.cs,.go,.css">${icon("clip")}</label><button type="button" class="attach" data-act="refadd" title="Refer to other evidence (or type @)" aria-label="Refer to other evidence">${icon("at")}</button>${it.improvements.length ? `<button type="button" class="btn link small" data-act="useimp">Discuss improvements</button>` : ""}<button class="send" aria-label="Send" ${b ? "disabled" : ""}>${icon("up")}</button></div></form>`}</section>
  <section class="doc" aria-label="Document"><div class="head"><div class="row" style="flex-wrap:nowrap"><input type="text" class="title-in" data-in="title" value="${esc(it.title)}" aria-label="Title" ${old ? "readonly" : ""}>${it.portflow ? `<a class="btn" href="${esc(it.portflow.url)}" target="_blank" rel="noopener">View in Portflow</a>` : ""}${!old && it.skill && (!it.portflow || it.uploadStale) ? `<button class="btn primary" data-act="upload" data-skill="${it.skill}" data-only="${id}">${it.portflow ? "Upload new version" : "To Portflow"}</button>` : ""}</div>
    <div class="row"><select data-ch="skill" aria-label="Skill" ${old ? "disabled" : ""}><option value="">Let Claude choose the skill</option>${opts(it.skill)}</select><select data-ch="sideSkill" aria-label="Second skill" ${old ? "disabled" : ""}><option value="">No second skill</option>${opts(it.sideSkill, it.skill)}</select>${old ? "" : `<span class="muted small" data-saved style="margin-left:auto">Saved</span>`}</div>
    <div class="tabs" role="tablist">${TABS.map(([k, t]) => `<button role="tab" data-act="tab" data-v="${k}" aria-selected="${tab === k}">${t}</button>`).join("")}</div></div>
    <div class="body" data-keep="doc-${tab}-${esc(shown)}">${!old && usedIn(it) ? `<div class="note small">Already used in ‘${esc(usedIn(it).name)}’.</div>` : ""}${it.note ? `<div class="note warn">${esc(it.note)}</div>` : ""}${it.openSpots && !old ? `<div class="note warn small">${it.openSpots} ${it.openSpots === 1 ? "gap" : "gaps"} left. Fill them in yourself or tell Claude what should go there.</div>` : ""}${it.oldFile && !old ? `<div class="note warn small row between"><span>Your text has changed, but the old file still goes to Portflow.</span><button class="btn" data-act="usepdf">Send the new text as a PDF</button></div>` : ""}${body}</div></section></div>`;
}
function scanBox(it, b, old) {
  const txt = {}; for (const s of D.lef.skills) for (const [l, a] of Object.entries(s.levels)) a.forEach((t, i) => (txt[`${s.id}${l}.${i + 1}`] = t));
  return `${it.rating ? `<div class="row">${it.skill ? `<h2>${esc(skill(it.skill).name)}</h2>` : ""}${pill(it.rating, RATING[it.rating])}</div>${it.sideSkill && it.sideRating ? `<div class="row"><b>${esc(skill(it.sideSkill).name)}</b>${pill(it.sideRating, RATING[it.sideRating])}</div>` : ""}<p>${esc(it.summary)}</p>${it.scanStale && !old ? `<p class="note warn small">You changed the text after this assessment.</p>` : ""}` : `<p class="muted">Not assessed yet. Claude checks against the literal LEF criteria for your target level. It's an aid; your teacher decides.</p>`}
  ${old ? "" : `<label class="tick"><input type="checkbox" data-ch="validated" ${it.validated ? "checked" : ""}><span>I've collected feedback or validation</span></label>${it.validated ? `<input class="wide" type="text" data-in="validatedNote" value="${esc(it.validatedNote)}" placeholder="From whom and when" aria-label="From whom and when">` : ""}<div><button class="btn primary" data-act="scan" ${b ? "disabled" : ""}>${it.rating ? "Assess again" : "Assess"}</button></div>`}
  ${it.improvements.length ? `<div class="stack"><h3>Improvements</h3><ol class="imp">${it.improvements.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}
  ${it.criteria.length ? `<div class="stack"><h3>Criteria</h3><ul class="crit">${it.criteria.map((c) => `<li><span class="row between"><span class="mono">${esc(c.id)}</span>${pill(c.status, ST[c.status])}</span><span>${esc(txt[c.id])}</span><span class="muted small">${esc([c.waar, c.toelichting].filter(Boolean).join(". "))}</span></li>`).join("")}</ul></div>` : ""}`;
}
const fileView = (it, f) => `<div class="row between"><h2>${esc(f.name)}</h2><span class="row"><a class="btn" href="/bijlage/${it.id}/${e(f.name)}" target="_blank">Open original</a><button class="btn" data-act="fileclose">Close</button></span></div>${IMG.test(f.name) ? `<img class="fimg" src="/bijlage/${it.id}/${e(f.name)}" alt="${esc(f.name)}">` : PDF.test(f.name) ? pdfSlot(it, it.files.find((x) => x.name === f.name)) : f.text === null ? spin("Reading the file…") : f.text?.trim() ? `<p class="muted small">This is the text of the file, without its layout. Select something to comment on it.</p><div class="ftext" data-src="file:${esc(f.name)}">${esc(f.text)}</div>` : `<p class="muted">${esc(f.error || "No text can be read from this file. Open the original to view it.")}</p>`}`;
const filesBox = (it, old) => view.file?.id === it.id && it.files.some((f) => f.name === view.file.name) ? fileView(it, view.file) : `<div class="stack" data-drop="${old ? "" : "files"}"><h3>What goes to Portflow</h3>
  <label class="tick"><input type="checkbox" data-ch="makePdf" ${it.makePdf ? "checked" : ""} ${old ? "disabled" : ""}><span>The text as a PDF. <a href="/pdf/${it.id}" target="_blank">View PDF</a></span></label>${!old && !it.makePdf && it.files.length ? `<p class="muted small">Only the attachments are sent now. If you change the text, turn on the PDF and remove the old file.</p>` : ""}
  <ul class="files">${it.files.map((f) => `<li><button type="button" class="fname" data-act="fileopen" data-name="${esc(f.name)}">${esc(f.name)}</button>${old ? "" : `<span class="row">${/\.(png|jpe?g)$/i.test(f.name) ? `<button class="btn link small" data-act="embed" data-name="${esc(f.name)}">Put in text</button>` : ""}<button class="btn link small" data-act="unattach" data-name="${esc(f.name)}">Remove</button></span>`}</li>`).join("")}</ul>
  ${old ? "" : `<div class="drop"><label class="btn">Add attachment<input type="file" multiple hidden data-ch="attach"></label><p class="muted small" style="margin-top:8px">Or drag screenshots, code and other files here.</p></div>`}</div>
  ${it.versions.length && !old ? `<details><summary>Earlier versions of the text (${it.versions.length})</summary><ul class="files" style="padding:0">${it.versions.map((v, i) => `<li><span>${esc(v.note)} <span class="muted">${fmt(v.at)}</span></span><button class="btn link small" data-act="restore" data-n="${i}">Restore</button></li>`).reverse().join("")}</ul></details>` : ""}${old ? "" : `<div><button class="btn link small" data-act="trash">Move to trash</button></div>`}`;

/* ---------- settings ---------- */
function vSettings() {
  const s = D.settings, p = s.portflow, r = round(), t = localStorage.getItem("thema") || "systeem";
  return `<div class="page narrow"><h1>Settings</h1>
  <section class="stack"><h2>Portflow</h2>${!pf ? `<p class="muted"><span class="spin"></span>Checking the connection…</p>` : pf.connected ? `<div class="note good">Connected as ${esc(pf.name)}. ${pf.autoRenew ? "Login is automatic." : `This login works until ${new Date(pf.until).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}. After that, open Portflow in Canvas to continue.`}</div>` : `<div class="note warn">${esc(pf.reason)}</div>`}
  <details ${pf && !pf.connected ? "open" : ""}><summary>${pf?.connected ? "Reconnect" : "Connect"}</summary><form data-form="portflow" class="stack" style="margin-top:14px;gap:18px">${linkFields({ school: schoolOf(p.canvasUrl), canvasUrl: p.canvasUrl, ltiPath: p.ltiPath, error: pf?.reason })}<div><button type="button" class="btn link" data-act="forget">Delete saved login</button></div></form></details></section>
  <section class="stack"><h2>Current evaluation</h2><form data-form="editround" class="stack">${nameDate(r)}<div class="field"><b>Portflow collection</b>${pf?.connected ? collPick(r.collectionId) : `<p class="muted">${r.collectionName ? esc(r.collectionName) : "Choose a collection once Portflow is connected."}</p>`}</div><div><button class="btn">Save evaluation</button></div></form></section>
  <section class="stack"><h2>About you</h2>${ctxBox()}</section>
  <section class="stack"><h2>Claude</h2>${!claude ? `<p class="muted">Checking…</p>` : claude.ok ? `<div class="note good">Logged in with your ${esc(claude.plan)} subscription. No API key is used.</div>` : `<div class="note bad">No subscription login found. ${esc(claude.login || "")} Until then the app blocks every call.</div>`}
  <p class="muted small">Everything counts towards your subscription limits. You can only be charged after that limit if you turned on usage credits on claude.ai.</p>
  <label class="row">Model <select data-ch="model">${[["sonnet", "Sonnet: fast and easy on your limit"], ["opus", "Opus: stronger, uses your limit faster"], ["haiku", "Haiku: fastest"]].map(([v, l]) => `<option value="${v}" ${s.model === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
  <label class="row">Claude writes in <select data-ch="language"><option value="nl" ${s.language !== "en" ? "selected" : ""}>Dutch</option><option value="en" ${s.language === "en" ? "selected" : ""}>English</option></select></label><p class="muted small">For questions, evidence and assessments. The LEF criteria always stay in their original Dutch wording.</p></section>
  <section class="stack"><h2>Appearance</h2><div class="choices">${[["systeem", "Match system"], ["licht", "Light"], ["donker", "Dark"]].map(([v, l]) => `<label><input type="radio" name="thema" data-ch="thema" value="${v}" ${t === v ? "checked" : ""}><span>${l}</span></label>`).join("")}</div></section>${D.hosted ? `<section class="stack"><h2>This device</h2><div><button class="btn" data-act="logout">Log out</button></div></section>` : ""}<p class="muted small">Evydex ${esc(D.version || "")} · <a href="https://github.com/Tijmen-van-Menen/evydex/releases" target="_blank" rel="noopener noreferrer">What's new</a></p></div>`;
}

/* ---------- uploading ---------- */
const zipBtn = (sk) => `<a class="btn" href="/zip/${sk}" download title="All evidence for this skill, to drag into Portflow yourself">Download as zip</a>`;
async function openUpload(sk, only) {
  await flush(); await load(); const dlg = $("#dlg"), s = skill(sk), its = of(sk);
  dlg.innerHTML = `<div class="stack"><h2>${esc(s.name)} to Portflow</h2>${spin("Opening your Portflow…")}<div><button class="btn" data-act="close">Cancel</button></div></div>`; if (!dlg.open) dlg.showModal();
  let t; try { t = await api("GET", "/portflow/doelen"); } catch (err) { if (dlg.open) { const ses = await api("GET", "/portflow/sessie").catch(() => ({})), login = !ses.valid;
    dlg.innerHTML = `<div class="stack" style="gap:16px"><h2>${login ? "Open Portflow first" : "Can't reach Portflow"}</h2>${login ? `<p>${ses.until ? "Your Portflow login has expired. " : ""}Open Portflow in Canvas and the upload continues here by itself.</p><p class="muted small"><span class="spin"></span>Waiting for Portflow… Haven't installed the extension yet? <a href="#/instellingen" data-act="close">Do that in Settings.</a></p>` : `<div class="note bad">${esc(err.message)}</div>`}<div class="row">${login ? `<a class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc(D.settings.portflow.canvasUrl)}">Open Canvas</a>` : `<a class="btn primary" href="#/instellingen" data-act="close">Go to settings</a>`}${zipBtn(sk)}<button class="btn link" data-act="close">Close</button></div></div>`;
    if (login) waitSession(async () => { if (dlg.open) await openUpload(sk, only); }); } return; }
  if (!dlg.open) return;
  dest = t; const p = round(), saved = p.goals[sk], norm = (x) => x.toLowerCase().replace(/[^a-zà-ÿ]/g, ""), isNew = its.some((i) => !i.portflow);
  const gsel = (g) => (saved ? saved.includes(g.id) : norm(g.name).includes(norm(s.name)));
  dlg.innerHTML = `<form class="stack" data-form="upload" data-skill="${sk}" style="gap:16px"><h2>${esc(s.name)} to Portflow</h2>
  <div>${its.map((i) => { const files = [i.makePdf ? "PDF of the text" : null, ...i.files.map((f) => f.name)].filter(Boolean); const on = (only ? i.id === only : !i.portflow || i.uploadStale) && !i.openSpots && !i.oldFile && files.length;
    return `<label class="check"><input type="checkbox" name="item" value="${i.id}" ${on ? "checked" : ""} ${files.length ? "" : "disabled"}><div><b>${esc(i.title)}</b><div class="muted small">${esc(files.join(", ") || "No files")}</div>${i.openSpots ? `<div class="small">${pill("dun", `${i.openSpots} ${i.openSpots === 1 ? "gap" : "gaps"} left in the text`)}</div>` : ""}${i.oldFile ? `<div class="small">${pill("dun", "Your text has changed, but the old file will be sent")}</div>` : ""}<div class="small muted">${i.portflow ? (i.uploadStale ? "Becomes a new version of the existing evidence" : "Already in Portflow, nothing changed") : "Becomes new evidence"}</div><div class="small" data-res="${i.id}"></div></div></label>`; }).join("")}</div>
  ${isNew ? `<label class="field"><b>Collection</b><select name="collection" class="wide"><option value="">No collection</option>${t.collections.map((c) => `<option value="${esc(c.id)}" ${c.id === p.collectionId ? "selected" : ""}>${esc([c.sectie, c.name].filter(Boolean).join(" · "))}</option>`).join("")}</select></label>
  ${t.goals.length ? `<div class="stack" style="gap:4px"><b>Goals</b><div class="goals">${t.goals.map((g) => `<label class="check"><input type="checkbox" name="goal" value="${esc(g.id)}" ${gsel(g) ? "checked" : ""}><div>${esc(g.name)}</div></label>`).join("")}</div></div>` : ""}<p class="muted small">Collection and goals apply to new evidence. The app remembers your choice for this evaluation. Anyone with access to the collection will be able to see the evidence.</p>` : ""}
  <div class="row between"><span class="row"><button type="button" class="btn" data-act="close">Close</button>${zipBtn(sk)}</span><button class="btn primary">Upload to Portflow</button></div></form>`;
}
async function doUpload(f) {
  const ids = $$("[name=item]:checked", f).map((x) => x.value); if (!ids.length) return toast("Select at least one item.");
  const open = ids.filter((i) => item(i).openSpots); if (open.length && !confirm("The selected evidence still has gaps in the text. Upload anyway?")) return;
  const collectionId = f.collection?.value || "", goalIds = $$("[name=goal]:checked", f).map((x) => x.value), btn = $(".primary", f);
  $$("input,select,button.primary", f).forEach((x) => (x.disabled = true));
  if (f.collection) await api("PUT", "/portflow/keuze/" + f.dataset.skill, { collectionId, collectionName: dest?.collections.find((c) => c.id === collectionId)?.name || "", goalIds }).catch(() => {});
  let ok = 0;
  for (const id of ids) { // one at a time; what succeeded stays recorded, even if a later item fails
    const r = $(`[data-res="${id}"]`, f); r.innerHTML = `<span class="spin"></span>Uploading…`; btn.textContent = `Uploading… (${ok + 1} of ${ids.length})`;
    try { const x = await api("POST", `/items/${id}/upload`, { collectionId, goalIds, allowOpen: true }); ok++; r.innerHTML = `${pill("ok", x.kind === "nieuw" ? "Uploaded" : "New version uploaded")} <a href="${esc(x.url)}" target="_blank" rel="noopener">View</a>${x.goalsLinked === 0 ? " The goal wasn't linked; do that in Portflow itself." : ""}`; $(`[name=item][value="${id}"]`, f).checked = false; }
    catch (err) { r.innerHTML = `<span class="pill zwak">Failed</span> ${esc(err.message)}`; }
  }
  btn.textContent = ok === ids.length ? "Done" : `${ok} of ${ids.length} uploaded`; await load(); render();
}

/* ---------- router ---------- */
const route = () => location.hash.replace(/^#\/?/, "").split("/");
let last = "";
function render() {
  const [r, id] = route(), same = last === location.hash, keep = same ? Object.fromEntries($$("[data-keep]").map((x) => [x.dataset.keep, x.scrollTop])) : {}, chatTop = $("#chat")?.scrollTop;
  const act = document.activeElement, inEd = !!act?.closest?.("#edit"), sel = act?.dataset?.in && act.selectionStart != null ? [act.dataset.in, act.name, act.closest("[data-q]")?.dataset.q, act.selectionStart, act.selectionEnd, act.scrollTop] : null;
  if (!D.currentId) $("#app").innerHTML = vSetup();
  else $("#app").innerHTML = shell(r === "vragen" ? vQuestions(id) : r === "stuk" ? vItem(id) : r === "stukken" ? vItems() : r === "archief" ? vArchive() : r === "ronde" ? vRound() : r === "instellingen" ? vSettings() : vOverview(), r, id);
  if (!$("#dlg").open) stopWait(); wantSession();
  mountEditor(same && inEd); mountPdf();
  last = location.hash; for (const x of $$("[data-keep]")) if (keep[x.dataset.keep]) x.scrollTop = keep[x.dataset.keep];
  if ($("#chat")) $("#chat").scrollTop = same && chatTop != null && !view.chatNew ? chatTop : 1e9; view.chatNew = false;
  if (same && sel) { const root = sel[2] ? $(`[data-q="${sel[2]}"]`) : document, el = root && $$(`[data-in="${sel[0]}"]`, root).find((x) => x.name === sel[1]); if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(sel[3], sel[4]); } catch {} el.scrollTop = sel[5]; } }
}
async function refresh() { await load(); render(); }
let timer; // while Claude is working, check every 2 seconds whether something finished
function watch() {
  clearTimeout(timer); if (!Object.keys(D.busy).length) return;
  timer = setTimeout(async () => {
    try { const before = D.busy; if (!(await load())) return watch(); const done = Object.keys(before).filter((k) => !D.busy[k]);
      if (done.length) { view.chatNew = true; const w = done.find((k) => before[k].kind === "schrijven"), sk = w?.split(":")[1]; if (w && !D.errors[w] && route()[0] === "vragen" && route()[1] === sk) { location.hash = "#/stuk/" + D.drafts[sk].lastItem; toast("Your first draft is ready. Read it carefully."); } render(); } } catch {}
    watch();
  }, 2000);
}
const start = async (path, body) => { await flush(); await api("POST", path, body || {}); view.chatNew = true; await refresh(); watch(); };
// The extension can hand over a Portflow login in the address, after the #. Take it out of the address bar right away and ask before using it.
let handover = null;
function takeHandover() {
  const m = location.hash.match(/^#\/connect\/([\w-]+)$/); if (!m) return; history.replaceState(null, "", location.pathname + "#/");
  try { const { token, portfolioId, base } = JSON.parse(atob(m[1].replace(/-/g, "+").replace(/_/g, "/"))); handover = { token, portfolioId, base }; } catch { toast("This login link isn't valid."); }
}
async function askHandover() {
  const h = handover; handover = null; if (!h) return; const { name } = await api("POST", "/portflow/overdracht", h), dlg = $("#dlg");
  dlg.innerHTML = `<form class="stack" data-form="handover" style="gap:16px"><h2>Connect Portflow?</h2><p>Evydex will upload to the portfolio of <b>${esc(name)}</b>. Only continue if that's you.</p><div class="row between"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">Connect</button></div></form>`;
  dlg._handover = h; if (!dlg.open) dlg.showModal();
}
async function go() {
  takeHandover();
  await flush().catch(() => {}); if ($("#dlg").open && !$("#dlg [data-form=upload] :disabled")) $("#dlg").close(); await refresh(); watch(); if (handover) await askHandover().catch((x) => toast(x.message));
  const r = route()[0], here = location.hash; if (!D.currentId || !["instellingen", "ronde"].includes(r)) return;
  // Only check the connection where it's needed; never refresh a form while someone is filling it in.
  pf = null; dest = null; render();
  await Promise.all([r === "instellingen" && api("GET", "/claude").then((x) => (claude = x)).catch(() => (claude = { ok: false })), api("GET", "/portflow").then(async (x) => { if (x.connected) await fetchDest(); pf = x; }).catch((x) => (pf = { connected: false, reason: x.message }))]);
  if (location.hash === here) { const f = $("[data-form=round],[data-form=editround]"), v = f && { name: f.elements.name.value, date: f.elements.date.value, t: r === "ronde" ? readForm(f).targets : null }; await flush().catch(() => {}); render(); const g = $("[data-form=round],[data-form=editround]"); if (g && v) { g.elements.name.value = v.name; g.elements.date.value = v.date; if (v.t) for (const [k, l] of Object.entries(v.t)) g.elements["lv-" + k].value = l; } }
}
// Coming back to this device: pick up what changed elsewhere, but never while something is being typed or a form is open.
let checked = Date.now();
async function catchUp() {
  if (document.visibilityState !== "visible" || Date.now() - checked < 3000 || !D?.currentId || $("#dlg").open || pending.size || $("[data-form=login]") || ["instellingen", "ronde"].includes(route()[0])) return;
  checked = Date.now(); const before = JSON.stringify(D); if (await load() && JSON.stringify(D) !== before) { render(); watch(); }
}
for (const n of ["visibilitychange", "focus"]) addEventListener(n, () => catchUp().catch(() => {}), true);
addEventListener("hashchange", () => go().catch((x) => toast(x.message)));

/* ---------- actions ---------- */
const cur = () => route()[1];
async function patchItem(b) { const id = cur(); Object.assign(item(id), b); if (b.text !== undefined) await saveText(id, b); else await api("PATCH", "/items/" + id, b); }
async function setSettings(b) { Object.assign(D.settings, b); await api("PATCH", "/settings", b); }
async function upload(files, to) { for (const f of files) { if (to === "new") { const it = await api("POST", "/items/bestand?name=" + e(f.name), null, f); if (files.length === 1) { view.tab = "edit"; location.hash = "#/stuk/" + it.id; return; } } else await api("POST", `/items/${to}/bijlagen?name=` + e(f.name), null, f); } await refresh(); }
const acts = {
  ask: async (t) => { const d = D.drafts[t.dataset.skill]; if (t.dataset.reset && !confirm("Your questions and answers for this skill will be replaced. Continue?")) return; await start(`/vragen/${t.dataset.skill}/maken`, { followUp: !!t.dataset.follow && !!d }); },
  write: (t) => start(`/vragen/${t.dataset.skill}/schrijven`),
  scan: () => start(`/items/${cur()}/beoordelen`),
  upload: (t) => openUpload(t.dataset.skill, t.dataset.only),
  close: () => { stopWait(); $("#dlg").close(); },
  new: async () => { const it = await api("POST", "/items", { title: "New evidence" }); view.tab = "edit"; location.hash = "#/stuk/" + it.id; },
  collnew: (t) => { t.parentElement.hidden = true; $("#collform").hidden = false; $("#collname").focus(); },
  collcancel: () => { $("#collform").hidden = true; $("[data-act=collnew]").parentElement.hidden = false; },
  collmake: async (t) => {
    const name = $("#collname").value.trim(), err = $("#collerr"), box = $("#collpick"); err.hidden = true; if (!name) return $("#collname").focus();
    t.disabled = true; t.innerHTML = `<span class="spin"></span>Creating…`;
    let c; try { c = await api("POST", "/portflow/collecties", { name, sectionId: $("#collsection")?.value || "" }); }
    catch (x) { err.textContent = x.message; err.hidden = false; t.disabled = false; t.textContent = "Create in Portflow"; return; }
    // Refresh only this block, so anything else already filled in stays.
    const fresh = await api("GET", "/portflow/doelen").catch(() => null); if (fresh) dest = fresh;
    if (!c.id) c.id = dest.collections.find((x) => x.name === c.name)?.id; if (c.id && !dest.collections.some((x) => x.id === c.id)) dest.collections.unshift({ id: c.id, name: c.name, sectie: "" });
    if (box.isConnected) { box.outerHTML = collPick(c.id); $("#collpick :checked")?.focus(); } toast(`‘${c.name}’ is now in Portflow`);
  },
  menu: () => { $("#side").classList.add("open"); $("#side a").focus(); }, back: (t) => { Object.assign(setup, readForm(t.form)); setup.error = ""; setup.step -= setup.step === 2 && !pf?.connected ? 2 : 1; render(); }, skip: () => { setup.error = ""; setup.step = 2; render(); },
  copy: async () => { const it = await api("POST", `/items/${cur()}/overnemen`); view.tab = "edit"; location.hash = "#/stuk/" + it.id; toast("Copied to this evaluation"); },
  activate: async (t) => { const r = round(t.dataset.id); if (!confirm(`‘${r.name}’: reopen it? ‘${round().name}’ then moves to Past evaluations. Nothing is lost.`)) return; await flush(); await api("POST", `/rondes/${r.id}/activeren`); location.hash = "#/"; await refresh(); },
  pastadd: () => pastDialog(), pastedit: (t) => pastDialog(round(t.dataset.id)),
  pastdel: async (t) => { if (!confirm(`‘${round(t.dataset.id).name}’: remove it? There is no evidence in it.`)) return; await api("DELETE", "/rondes/" + t.dataset.id); await refresh(); },
  tab: async (t) => { await flush(); view.tab = t.dataset.v; render(); },
  showdoc: async (t) => { await flush(); const it = item(cur()); view.doc = { id: it.id, name: t.dataset.name, pr: it.proposal?.text }; render(); },
  accept: async () => { await flush(); await patchItem({ text: item(cur()).proposal.text, proposal: null, versionNote: "Before Claude's proposal" }); await refresh(); toast("Accepted"); },
  reject: async () => { await patchItem({ proposal: null }); await refresh(); },
  cmtopen: () => { if (!picked) return; bubble.innerHTML = `<div class="cmtform"><q>${esc(picked.quote.slice(0, 140))}${picked.quote.length > 140 ? "…" : ""}</q><textarea aria-label="Your comment" placeholder="What should Claude do with this?"></textarea><div class="row between"><button type="button" class="btn link small" data-act="cmtcancel">Cancel</button><button type="button" class="btn primary small" data-act="cmtadd">Add comment</button></div></div>`; place(bubble.offsetWidth, bubble.offsetHeight); $("textarea", bubble).focus(); },
  cmtcancel: closeBubble, cmtadd: saveComment,
  cmtdrop: (t) => { const id = cur(); comments[id] = comments[id].filter((c) => c.id !== t.dataset.id); if (ed?.id === id) markComment(ed.editor, { remove: t.dataset.id }); paintComments(id); },
  fileopen: async (t) => { const id = cur(), name = t.dataset.name; view.file = { id, name, text: null }; render(); if (IMG.test(name) || PDF.test(name)) return; const r = await api("GET", `/items/${id}/bijlagen/${e(name)}/tekst`).catch((x) => ({ text: "", error: x.message })); if (view.file?.id === id && view.file.name === name) { view.file.text = r.text; view.file.error = r.error; render(); } },
  fileclose: () => { view.file = null; render(); },
  chatdrop: async (t) => { const id = cur(), n = t.dataset.name; chatFiles[id] = chatFiles[id].filter((f) => f.name !== n); paintChips(id); await api("DELETE", `/items/${id}/chatbestanden/${e(n)}`); },
  refpick: (t) => { const done = refDone; refDone = null; $("#dlg").close(); done?.(item(t.dataset.id)); },
  refadd: () => pickRef(addRef), refdrop: (t) => { const id = cur(); chatRefs[id] = chatRefs[id].filter((r) => r.id !== t.dataset.id); paintChips(id); },
  chatuse: async (t) => { await flush(); await api("POST", `/items/${cur()}/chatbestanden/${e(t.dataset.name)}/bewijs`); await refresh(); toast("Added under Files. It now goes to Portflow too."); },
  useimp: () => { const el = $("[name=message]"); el.value = chatDraft[cur()] = "Help me work on these improvements. Ask me what you still need to know:\n" + item(cur()).improvements.map((x) => "- " + x).join("\n"); el.focus(); },
  trash: async (t) => { const id = t.dataset.id || cur(); if (!confirm(`Move ‘${item(id).title}’ to the trash? Nothing changes in Portflow.`)) return; if (t.dataset.id) await flush(); else pending.clear(); await api("DELETE", "/items/" + id); if (t.dataset.id) await refresh(); else location.hash = "#/stukken"; toast("Moved to the trash"); },
  unattach: async (t) => { if (!confirm(`Remove ${t.dataset.name} from the app?`)) return; await flush(); await api("DELETE", `/items/${cur()}/bijlagen/${e(t.dataset.name)}`); await refresh(); },
  embed: async (t) => { await flush(); const it = item(cur()); await patchItem({ text: it.text.trimEnd() + `\n\n![Describe what this shows](bijlage:${e(t.dataset.name).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))})\n` }); view.tab = "edit"; view.doc = { id: it.id, name: "", pr: it.proposal?.text }; await refresh(); toast("Image added at the end of your text. Drag it to the right place."); },
  usepdf: async () => { await flush(); await patchItem({ makePdf: true }); view.tab = "files"; await refresh(); toast("The new text will be sent as a PDF. Remove the old file if you no longer need it."); },
  restore: async (t) => { await flush(); const v = await api("GET", `/items/${cur()}/versies/${t.dataset.n}`); await patchItem({ text: v.text, versionNote: "Before restoring" }); await refresh(); toast("Restored"); },
  logout: async () => { await flush(); await api("POST", "/logout"); location.reload(); },
  forget: async () => { if (!confirm("Delete the saved login? Nothing changes in Portflow.")) return; await api("DELETE", "/portflow"); await go(); },
};
const guard = (p) => Promise.resolve(p).catch((x) => { if (!x.login) toast(x.message); });
document.addEventListener("click", (ev) => { if ($("#side")?.classList.contains("open") && (!ev.target.closest("#side") || ev.target.closest("a")) && !ev.target.closest(".menu")) $("#side").classList.remove("open"); });
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") $("#side")?.classList.remove("open"); if (ev.key === "Enter" && ev.target.id === "collname") { ev.preventDefault(); $("[data-act=collmake]").click(); } if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.target.name === "message") { ev.preventDefault(); if (!$(".send").disabled) ev.target.form.requestSubmit(); } });
document.addEventListener("keydown", (ev) => { // @ at the start of a word in the chat
  const t = ev.target; if (ev.key !== "@" || t.name !== "message" || ev.isComposing || /\S$/.test(t.value.slice(0, t.selectionStart))) return;
  ev.preventDefault(); pickRef(addRef, () => { const m = $("[name=message]"); if (!m) return; m.focus(); m.setRangeText("@", m.selectionStart, m.selectionEnd, "end"); chatDraft[cur()] = m.value; });
});
document.addEventListener("click", (ev) => { const t = ev.target.closest("[data-act]"); if (t && !t.disabled) guard((async () => acts[t.dataset.act](t))()); });
document.addEventListener("input", (ev) => {
  const t = ev.target, k = t.dataset.in; if (!k) return; const id = cur();
  if (k === "context") { D.settings.context = t.value; later("context", () => api("PATCH", "/settings", { context: D.settings.context })); }
  else if (k === "find") { const q = t.value.trim().toLowerCase(); $$("[data-find]").forEach((x) => (x.hidden = !x.dataset.find.includes(q))); $$("[data-round]").forEach((x) => (x.hidden = !!q && !$("[data-find]:not([hidden])", x))); }
  else if (k === "canvasurl") { if (/^https:\/\/[^/]+\.[^/]+/.test(t.value)) $("#canvaslink").href = t.value; }
  else if (k === "chat") chatDraft[id] = t.value;
  else if (k === "q") {
    const c = t.closest("[data-q]"), sk = c.dataset.skill, d = D.drafts[sk], q = c.dataset.q, a = (d.answers[q] ||= {}); a[t.name.split("-")[0]] = t.type === "checkbox" ? t.checked : t.value;
    c.classList.toggle("skip", !!a.overgeslagen); $("#qcount").textContent = d.questions.filter((x) => isDone(d.answers[x.id])).length;
    later("q" + q, () => api("PATCH", "/vragen/" + sk, { answers: { [q]: D.drafts[sk].answers[q] } }));
  } else if (["title", "validatedNote"].includes(k)) { const v = t.value; item(id)[k] = v; later(id + k, () => api("PATCH", "/items/" + id, { [k]: v })); }
});
document.addEventListener("change", (ev) => {
  const t = ev.target, k = t.dataset.ch; if (!k) return;
  guard((async () => {
    if (k === "target") { const r = round(); r.targets = { ...r.targets, [t.dataset.skill]: +t.value }; await api("PATCH", "/rondes/" + r.id, { targets: r.targets }); render(); }
    else if (k === "language") await setSettings({ language: t.value });
    else if (k === "thema") { localStorage.setItem("thema", t.value); theme(); }
    else if (k === "school") { $("#otherurl").hidden = t.value !== "anders"; if (t.value !== "anders") $("#canvaslink").href = SCHOOLS[t.value][1]; if (D.currentId) await api("PATCH", "/canvas", { canvasUrl: SCHOOLS[t.value][1] || D.settings.portflow.canvasUrl }); }
    else if (k === "move") { await api("POST", `/items/${t.dataset.id}/verplaatsen`, { round: t.value }); await refresh(); toast(`Moved to ${round(t.value).name}`); }
    else if (k === "model") await setSettings({ model: t.value });
    else if (k === "import") await upload([...t.files], "new");
    else if (k === "chatfiles") { const fs = [...t.files]; t.value = ""; await addChatFiles(cur(), fs); }
    else if (k === "attach") { await flush(); await upload([...t.files], cur()); }
    else { await flush(); await patchItem({ [k]: t.type === "checkbox" ? t.checked : t.value || null }); await refresh(); }
  })());
});
document.addEventListener("submit", (ev) => {
  const f = ev.target, k = f.dataset.form; if (!k) return; ev.preventDefault();
  guard((async () => {
    if (k === "login") {
      const b = $(".primary", f); b.disabled = true;
      try { await api("POST", "/login", { password: f.password.value }); f.remove(); if (D) { await flush().catch(() => {}); } await go(); }
      catch (x) { b.disabled = false; if ($("#loginerr")) { $("#loginerr").textContent = x.message; $("#loginerr").hidden = false; f.password.select(); } }
      return;
    }
    if (k === "handover") { const d = $("#dlg"), h = d._handover; d._handover = null; await api("POST", "/portflow/overdracht", { ...h, confirmed: true }); d.close(); toast("Portflow is connected"); pf = null; await go(); return; }
    if (k === "upload") return doUpload(f);
    if (k === "setup") return submitSetup(f);
    if (k === "round") { await flush(); await api("POST", "/rondes", readForm(f)); location.hash = "#/"; toast("Your new evaluation is ready"); return; }
    if (k === "past") { const v = { name: f.elements.name.value, date: f.elements.date.value }, id = f.dataset.id; await api(id ? "PATCH" : "POST", id ? "/rondes/" + id : "/rondes/eerder", v); $("#dlg").close(); await refresh(); return; }
    if (k === "editround") { await flush(); await api("PATCH", "/rondes/" + D.currentId, readForm(f)); await refresh(); toast("Evaluation saved"); return; }
    if (k === "chat") { const id = cur(), message = f.message.value.trim(); const fs = chatFiles[id] || []; if (fs.some((x) => x.busy)) return toast("Wait until your files are uploaded."); const cs = comments[id] || []; const refs = chatRefs[id] || []; if (!message && !fs.length && !cs.length) return refs.length && toast("Type what Claude should do with this evidence.");  await flush(); await api("POST", `/items/${id}/chat`, { message, files: fs.map((x) => x.name), comments: cs, refs: refs.map((r) => r.id) }); chatRefs[id] = []; chatDraft[id] = ""; chatFiles[id] = []; comments[id] = []; if (ed?.id === id) markComment(ed.editor, { clear: true }); view.chatNew = true; await refresh(); watch(); return; }
    const b = $("details button", f); b.disabled = true; b.textContent = "Connecting…";
    try { pf = await api("POST", "/portflow", readLink(f)); if (pf.connected) await fetchDest(); await refresh(); toast(pf.connected ? "Portflow is connected" : "Not connected yet, see the message"); }
    catch (x) { pf = { connected: false, reason: x.message }; await refresh(); }
  })());
});
document.addEventListener("paste", (ev) => { // screenshots straight from the clipboard
  if (ev.target.name !== "message" || !ev.clipboardData?.files.length) return; ev.preventDefault(); const stamp = new Date().toTimeString().slice(0, 8).replaceAll(":", "-");
  guard(addChatFiles(cur(), [...ev.clipboardData.files].map((f) => (f.name === "image.png" ? new File([f], `screenshot ${stamp}.png`, { type: f.type }) : f))));
});
for (const n of ["dragover", "dragleave", "drop"]) document.addEventListener(n, (ev) => {
  const z = ev.target.closest?.("[data-drop=new],[data-drop=files],[data-drop=chat]"); if (n !== "dragleave" && ev.dataTransfer?.types.includes("Files")) ev.preventDefault(); if (!z) return;
  z.classList.toggle("over", n === "dragover"); if (n === "drop" && ev.dataTransfer.files.length) { const fs = [...ev.dataTransfer.files]; if (z.dataset.drop === "chat") return guard(addChatFiles(cur(), fs)); guard((async () => { await flush(); await upload(fs, z.dataset.drop === "new" ? "new" : cur()); })()); }
});
go().catch((x) => { if (x.login) return; $("#app").innerHTML = `<div class="setup"><div class="note bad">${esc(x.message)}</div></div>`; });
