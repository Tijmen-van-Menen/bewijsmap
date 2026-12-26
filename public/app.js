import { Marked, lexer } from "/marked.js";
import { createEditor } from "/editor.js";
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const RATING = { sterk: "Sterk", oke: "Oké", zwak: "Zwak", niet_bruikbaar: "Past niet" };
const ST = { ok: "aangetoond", dun: "niet volledig", mist: "nog open" };
const KIND = { product: "Productvaardigheden", sociaal: "Sociale vaardigheden", persoon: "Persoonsvormende vaardigheden" };
const PROOF = [["heb", "Heb ik al"], ["ophalen", "Kan ik ophalen"], ["geen", "Heb ik niet"]];
const LVL = { 1: "Niveau 1", 2: "Niveau 2", 3: "Niveau 3", 4: "Niveau 4" };
const SCHOOLS = { hu: ["Hogeschool Utrecht", "https://canvas.hu.nl", ""], fontys: ["Fontys ICT", "https://fontysict.instructure.com", "/accounts/1/external_tools/23360?launch_type=global_navigation"], anders: ["Andere school", "", ""] };
let D = null, view = { tab: "edit" }, chatDraft = {}, pf = null, claude = null, dest = null, setup = null;
const ICON = { plus: "M12 5v14M5 12h14", home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z", doc: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6", box: "M3 5h18v4H3zM5 9v11h14V9M10 13h4", gear: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5", up: "M12 19V5M6 11l6-6 6 6", menu: "M4 7h16M4 12h16M4 17h16" };
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
const e = encodeURIComponent;

async function api(method, path, body, raw) {
  const r = await fetch("/api" + path, { method, headers: { ...(method === "GET" ? {} : { "X-Bewijsmap": "1" }), ...(raw ? { "Content-Type": "application/octet-stream" } : body ? { "Content-Type": "application/json" } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) })
    .catch(() => { throw new Error("De app reageert niet. Draait `npm start` nog?"); });
  const v = await r.json().catch(() => ({})); if (!r.ok) throw new Error(v.error || "Er ging iets mis"); return v;
}
let tt; const toast = (m) => { $("#toast").textContent = m; clearTimeout(tt); tt = setTimeout(() => ($("#toast").textContent = ""), 4500); };
const load = async () => { D = await api("GET", "/state"); if (!D.rounds) throw new Error("Er draait nog een oude versie van de app, waarschijnlijk in een ander terminalvenster. Stop die daar met Ctrl+C en start de app daarna opnieuw."); };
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
const fmt = (d) => new Date(d).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function md(text, id) {
  const m = new Marked({ renderer: {
    html: (t) => esc(t.text),
    link(t) { const x = this.parser.parseInline(t.tokens); return /^(https?:|mailto:)/i.test(t.href) ? `<a href="${esc(t.href)}" target="_blank" rel="noopener noreferrer">${x}</a>` : x; },
    image: (t) => { const n = /^bijlage:(.+)$/.exec(t.href)?.[1]; if (!n) return `<em>[afbeelding: ${esc(t.text)}]</em>`; let name = n; try { name = decodeURIComponent(n); } catch {} return `<img src="/bijlage/${e(id)}/${e(name)}" alt="${esc(t.text)}">`; },
  } });
  return m.parse(text || "").replace(/\[(AANVULLEN|BEWIJS OPHALEN)\b[^\]<]*\]/g, "<mark>$&</mark>");
}

/* ---------- opslaan tijdens typen ---------- */
const pending = new Map();
function later(key, fn, ms = 700) { clearTimeout(pending.get(key)?.t); saved("Opslaan…"); pending.set(key, { fn, t: setTimeout(() => flush(key).catch(() => {}), ms) }); }
const saved = (t) => $$("[data-saved]").forEach((x) => (x.textContent = t));
async function flush(key) {
  for (const k of key ? [key] : [...pending.keys()]) {
    const p = pending.get(k); if (!p) continue; clearTimeout(p.t); pending.delete(k);
    try { await p.fn(); if (!pending.size) saved("Opgeslagen"); } catch (err) { if (!pending.has(k)) pending.set(k, { fn: p.fn }); saved("Niet opgeslagen"); toast("Opslaan lukte niet: " + err.message); throw err; }
  }
}
addEventListener("beforeunload", (ev) => { if (pending.size) { flush().catch(() => {}); ev.preventDefault(); } });


/* ---------- thema ---------- */
const dark = matchMedia("(prefers-color-scheme: dark)");
const theme = () => { const t = localStorage.getItem("thema") || "systeem"; document.documentElement.dataset.theme = t === "donker" || (t === "systeem" && dark.matches) ? "dark" : "light"; };
theme(); dark.addEventListener("change", theme);

/* ---------- raamwerk ---------- */
const day = (d) => new Date(d + "T00:00").toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const daysTo = (d) => Math.round((new Date(d + "T00:00") - new Date(new Date().toLocaleDateString("sv") + "T00:00")) / 864e5);
const when = (r) => { if (!r.date) return ""; const n = daysTo(r.date); return n > 1 ? `Nog ${n} dagen tot je evaluatie` : n === 1 ? "Morgen is je evaluatie" : n === 0 ? "Vandaag is je evaluatie" : `Evaluatie was op ${day(r.date)}`; };
function shell(body, r, id) {
  const nav = (h, k, ic, t) => `<a class="nav ${r === k ? "on" : ""}" href="#/${h}">${icon(ic)}${t}</a>`;
  return `<div class="shell"><nav class="side" id="side" aria-label="Menu"><a class="brand" href="#/">Bewijsmap</a>
  <button class="nav new" data-act="new">${icon("plus")}Nieuw bewijsstuk</button>${nav("", "", "home", "Vaardigheden")}${nav("stukken", "stukken", "doc", "Bewijsstukken")}${nav("archief", "archief", "box", "Eerdere evaluaties")}
  <div class="lab">${esc(round().name)}</div><div class="recents" data-keep="recents">${nowItems().map((i) => `<a href="#/stuk/${i.id}" class="${id === i.id ? "on" : ""}" title="${esc(i.title)}">${esc(i.title)}</a>`).join("") || `<p class="muted small" style="padding:4px 10px">Nog geen stukken</p>`}</div>
  <div class="bottom">${nav("ronde", "ronde", "plus", "Nieuwe evaluatie starten")}${nav("instellingen", "instellingen", "gear", "Instellingen")}</div></nav>
  <div class="main" data-keep="main"><button class="menu" data-act="menu" aria-label="Menu openen">${icon("menu")}Bewijsmap</button>${body}</div></div>`;
}

/* ---------- startmenu ---------- */
const schoolOf = (u) => Object.keys(SCHOOLS).find((k) => SCHOOLS[k][1] === u) || "anders";
function newSetup() { const last = D.rounds.at(-1); return { step: 0, school: schoolOf(D.settings.portflow.canvasUrl), canvasUrl: D.settings.portflow.canvasUrl, ltiPath: D.settings.portflow.ltiPath, token: "", error: "", name: "", date: "", collectionId: "", targets: { ...(last?.targets || {}) } }; }
const canvasOf = (f) => (/^https?:/.test(f.canvasUrl) ? f.canvasUrl : "https://canvas.hu.nl");
const linkFields = (f) => `<div class="field"><b>Op welke school zit je?</b><div class="choices">${Object.entries(SCHOOLS).map(([k, [n]]) => `<label><input type="radio" name="school" value="${k}" data-ch="school" ${f.school === k ? "checked" : ""}><span>${n}</span></label>`).join("")}</div></div>
  <label class="field" ${f.school === "anders" ? "" : "hidden"} id="otherurl"><b>Canvas-adres van je school</b><input class="wide" type="text" name="canvasUrl" data-in="canvasurl" placeholder="https://canvas.jouwschool.nl" value="${esc(f.canvasUrl)}"></label>
  <div class="stack"><b style="font-weight:500">Eén keer: zet de koppeling in Chrome of Edge</b><ol class="steps"><li><a href="/bewijsmap-extensie.zip" download>Download de extensie</a> en pak de zip uit op een vaste plek, bijvoorbeeld in Documenten.</li><li>Ga in je browser naar <code>chrome://extensions</code> en zet rechtsboven <b>Ontwikkelaarsmodus</b> aan. In Edge is dat <code>edge://extensions</code>.</li><li>Klik op <b>Uitgepakte extensie laden</b> en kies de map <code>bewijsmap-extensie</code>.</li></ol></div>
  <div class="stack"><b style="font-weight:500">Daarna: open Portflow</b><p class="muted small">Log in bij Canvas zoals altijd en klik op Portflow. Deze pagina gaat vanzelf verder. Een login werkt 8 uur; daarna open je Portflow gewoon opnieuw.</p><div class="row"><a class="btn primary" id="canvaslink" target="_blank" rel="noopener noreferrer" href="${esc(canvasOf(f))}">Open Canvas</a><span class="muted small"><span class="spin"></span>Wachten op Portflow…</span></div></div>
  <details ${f.token || f.ltiPath ? "open" : ""}><summary>Liever zonder extensie?</summary><div class="stack" style="margin-top:12px"><div class="field"><b>Gekopieerd verzoek of toegangstoken</b><span class="muted small">Open Portflow, druk op F12, kies Netwerk en filter op <code>api/v1</code>. Klik iets aan in Portflow, klik met rechts op een verzoek waar <code>portfolios</code> in staat, kies Kopiëren → ‘Als cURL kopiëren’ en plak het hier. Werkt 8 uur. Laat je school Canvas-tokens toe, dan mag dat hier ook.</span><input class="wide" type="password" name="token" autocomplete="off" aria-label="Verzoek of token" value="${esc(f.token || "")}"></div>
  <label class="field"><b>Link naar Portflow</b><span class="muted small">Alleen nodig bij een Canvas-token, als de app de link niet zelf vindt.</span><input class="wide" type="text" name="ltiPath" value="${esc(f.ltiPath)}"></label><div><button class="btn">Hiermee koppelen</button></div></div></details>`;
// Wacht tot de extensie een (nieuwe) login heeft doorgegeven.
let waitT; function waitSession(fn) { clearTimeout(waitT); const tick = async () => { const s = await api("GET", "/portflow/sessie").catch(() => ({})); if (s.valid) return guard(fn()); waitT = setTimeout(tick, 2000); }; waitT = setTimeout(tick, 1500); }
const stopWait = () => clearTimeout(waitT);
async function sessionArrived() { // startmenu of instellingen staat open en de login is binnen
  if (!D.currentId ? setup?.step !== 0 : route()[0] !== "instellingen") return;
  if (!D.currentId) { const f = $("[data-form=setup]"); if (f?.elements.school) Object.assign(setup, readLink(f), { token: "" }); }
  const x = await api("GET", "/portflow"); await flush().catch(() => {}); await fetchDest(); pf = x; if (!D.currentId) { if (x.connected) setup.step = 1; else setup.error = x.reason; } render(); if (x.connected) toast("Portflow is gekoppeld");
}
const wantSession = () => { const open = !D.currentId ? setup?.step === 0 && !pf?.connected : route()[0] === "instellingen" && pf && !pf.connected; if (open) waitSession(sessionArrived); };
const collPick = (sel) => `<div class="stack" id="collpick">${!dest ? `<p class="muted"><span class="spin"></span>Je collecties ophalen…</p>` : dest.error ? `<div class="note bad">${esc(dest.error)}</div>` : `<div class="pick">${dest.collections.map((c) => `<label><input type="radio" name="collectionId" value="${esc(c.id)}" ${c.id === sel ? "checked" : ""}><span><b>${esc(c.name)}</b>${c.sectie ? `<br><span class="muted small">${esc(c.sectie)}</span>` : ""}</span></label>`).join("")}<label><input type="radio" name="collectionId" value="" ${sel ? "" : "checked"}><span>Later kiezen</span></label></div>
  <div><button type="button" class="btn" data-act="collnew">${icon("plus")}Nieuwe collectie</button></div>
  <div class="panel stack" id="collform" hidden><label class="field"><b>Naam van de collectie</b><input class="wide" type="text" id="collname" maxlength="200" autocomplete="off" placeholder="Bijv. Semester 4 Open Projecten"></label>
    ${dest.sections?.length ? `<label class="field"><b>Onder</b><select id="collsection">${dest.sections.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}<option value="">Geen sectie</option></select></label>` : ""}
    <div class="note bad" id="collerr" role="alert" hidden></div><div class="row"><button type="button" class="btn primary" data-act="collmake">Aanmaken in Portflow</button><button type="button" class="btn link" data-act="collcancel">Annuleren</button></div></div>`}</div>`;
const kindHead = (k, tag = "h2") => `<div><${tag}>${KIND[k]}</${tag}>${k === "product" ? `<p class="muted small">Deze worden beoordeeld in je gilde.</p>` : ""}</div>`;
const levels = (t) => Object.keys(KIND).map((k) => `<div class="lvgroup">${kindHead(k, "h3")}<div class="levels">${D.lef.skills.filter((s) => s.kind === k).map((s) => `<label><span>${esc(s.name)}</span><select name="lv-${s.id}">${[1, 2, 3, 4].map((l) => `<option value="${l}" ${(+t[s.id] || 1) === l ? "selected" : ""}>${LVL[l]}</option>`).join("")}</select></label>`).join("")}</div></div>`).join("");
const nameDate = (f) => `<label class="field"><b>Naam van de evaluatie</b><input class="wide" type="text" name="name" required maxlength="80" placeholder="Bijv. Evaluatie 3" value="${esc(f.name)}"></label><label class="field"><b>Datum</b><span class="muted small">Mag je leeg laten.</span><span><input type="date" name="date" value="${esc(f.date)}"></span></label>`;
function vSetup() {
  setup ||= newSetup(); const f = setup, err = f.error ? `<div class="note bad" role="alert">${esc(f.error)}</div>` : "";
  const steps = [
    () => `<div class="stack tight"><h1>Welkom bij Bewijsmap</h1><p class="muted">Eerst koppelen we je Portflow, zodat je bewijsstukken straks met één knop op de goede plek staan.</p></div>${err}${pf?.connected ? `<div class="note good">Gekoppeld als ${esc(pf.name)}.</div>` : linkFields(f)}<div class="row between"><button type="button" class="btn link" data-act="skip">Later koppelen</button>${pf?.connected ? `<button class="btn primary">Verder</button>` : ""}</div>`,
    () => `<div class="stack tight"><h1>Waar moet je bewijs heen?</h1><p class="muted">Kies de collectie in Portflow voor deze evaluatie. Bij elke nieuwe evaluatie kun je een andere kiezen.</p></div>${err}${collPick(f.collectionId)}<div class="row between"><button type="button" class="btn link" data-act="back">Terug</button><button class="btn primary" ${dest ? "" : "disabled"}>Verder</button></div>`,
    () => `<div class="stack tight"><h1>Je evaluatie</h1><p class="muted">Elke evaluatie heeft een eigen map. De vorige blijven bewaard bij ‘Eerdere evaluaties’.</p></div>${err}${nameDate(f)}<div class="field"><b>Welk niveau wil je aantonen?</b>${levels(f.targets)}</div><div class="row between"><button type="button" class="btn link" data-act="back">Terug</button><button class="btn primary">Verder</button></div>`,
    () => `<div class="stack tight"><h1>Vertel kort over jezelf</h1><p class="muted">Claude gebruikt dit om vragen te stellen die bij jouw werk passen.</p></div>${err}${ctxBox()}<div class="row between"><button type="button" class="btn link" data-act="back">Terug</button><button class="btn primary">Aan de slag</button></div>`,
  ];
  return `<div class="setup"><div><form class="stack" data-form="setup"><div class="dots" role="img" aria-label="Stap ${f.step + 1} van 4">${steps.map((_, i) => `<i class="${i <= f.step ? "on" : ""}"></i>`).join("")}</div>${steps[f.step]()}</form></div></div>`;
}
const fetchDest = async () => { dest = null; dest = await api("GET", "/portflow/doelen").catch((x) => ({ collections: [], goals: [], error: x.message })); };
const readForm = (f) => { const o = {}; for (const k of ["name", "date", "collectionId"]) if (f.elements[k]) o[k] = f.elements[k].value; if (f.elements["lv-oc"]) o.targets = Object.fromEntries(D.lef.skills.map((s) => [s.id, +f.elements["lv-" + s.id].value])); if (o.collectionId !== undefined) o.collectionName = dest?.collections.find((c) => c.id === o.collectionId)?.name || ""; return o; };
const readLink = (f) => { const k = f.elements.school.value; return { school: k, canvasUrl: k === "anders" ? f.elements.canvasUrl.value.trim() : SCHOOLS[k][1], ltiPath: f.elements.ltiPath.value.trim() || SCHOOLS[k][2], token: f.elements.token.value }; };
async function submitSetup(f) {
  const s = setup; s.error = "";
  if (s.step === 0) {
    if (!pf?.connected) {
      Object.assign(s, readLink(f)); if (!s.token.trim()) { s.error = "Plak eerst het gekopieerde verzoek of token."; return render(); }
      const b = $("details button", f); b.disabled = true; b.innerHTML = `<span class="spin"></span>Koppelen…`;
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
  return `<div class="page narrow"><div class="stack tight"><h1>Nieuwe evaluatie starten</h1><p class="muted">Je begint met een lege map. ‘${esc(r.name)}’ met ${nowItems().length} ${nowItems().length === 1 ? "bewijsstuk" : "bewijsstukken"} gaat naar Eerdere evaluaties en blijft daar te lezen.</p></div>
  <form class="stack" data-form="round" style="gap:20px">${nameDate({ name: "", date: "" })}<div class="field"><b>Collectie in Portflow</b>${pf && !pf.connected ? `<p class="muted">Portflow is nog niet gekoppeld. Je kunt de collectie later kiezen.</p>` : collPick("")}</div><div class="field"><b>Welk niveau wil je aantonen?</b><span class="muted small">Overgenomen van je vorige evaluatie.</span>${levels(r.targets)}</div><div><button class="btn primary">Evaluatie starten</button></div></form></div>`;
}

/* ---------- eerdere rondes ---------- */
// Is dit stuk (of het origineel ervan) al bij een eerdere evaluatie gebruikt?
const usedIn = (i) => { const o = i.copiedFrom && item(i.copiedFrom); return o && o.round !== D.currentId ? round(o.round) : null; };
const itemRow = (i) => `<a class="item" href="#/stuk/${i.id}"><b>${esc(i.title)}</b><span class="row">${D.busy["stuk:" + i.id] ? pill("acc", "Claude is bezig") : ""}${i.round === D.currentId && usedIn(i) ? pill("acc", "Eerder gebruikt: " + usedIn(i).name) : ""}${i.rating ? pill(i.rating, RATING[i.rating]) : ""}${i.portflow ? pill(i.uploadStale ? "dun" : "ok", i.uploadStale ? "Gewijzigd na upload" : "In Portflow") : ""}</span><span class="muted small">${esc([i.skill, i.sideSkill].filter(Boolean).map((s) => skill(s).name).join(" + ") || "Nog geen vaardigheid")}</span></a>`;
const pastRounds = () => D.rounds.filter((r) => r.id !== D.currentId).sort((a, b) => ((b.date || b.createdAt) > (a.date || a.createdAt) ? 1 : -1));
function vArchive() {
  const rs = pastRounds(), many = rs.length > 1;
  const row = (i) => `<div class="arow" data-find="${esc((i.title + " " + i.text + " " + (i.skill ? skill(i.skill).name : "")).toLowerCase())}">${itemRow(i)}${many ? `<select data-ch="move" data-id="${i.id}" aria-label="Evaluatie van ${esc(i.title)}">${rs.map((r) => `<option value="${r.id}" ${r.id === i.round ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select>` : ""}</div>`;
  const group = (its, name) => its.length ? `<div class="agroup"><h3 class="muted">${name}</h3><div class="list">${its.map(row).join("")}</div></div>` : "";
  return `<div class="page"><div class="row between"><div class="stack tight"><h1>Eerdere evaluaties</h1><p class="muted">Per evaluatie zie je welke bewijsstukken je hebt gebruikt. Ze liggen vast; neem er een over om ermee verder te gaan.</p></div><button class="btn" data-act="pastadd">Eerdere evaluatie toevoegen</button></div>
  ${rs.length ? `<input type="search" class="wide" data-in="find" placeholder="Zoek in titels en teksten" aria-label="Zoeken">` : `<p class="muted">Nog geen eerdere evaluaties. Zodra je een nieuwe start, vind je de vorige hier terug.</p>`}
  ${rs.map((r) => { const its = D.items.filter((i) => i.round === r.id), prod = (i) => i.skill && skill(i.skill).kind === "product"; return `<section class="stack panel" data-round><div class="row between"><div><h2>${esc(r.name)}</h2><p class="muted small">${[r.date && day(r.date), `${its.length} ${its.length === 1 ? "bewijsstuk" : "bewijsstukken"}`, r.collectionName].filter(Boolean).map(esc).join(" · ")}</p></div><div class="row"><button class="btn link" data-act="pastedit" data-id="${r.id}">Wijzigen</button>${its.length ? `<button class="btn" data-act="activate" data-id="${r.id}">Weer openen</button>` : `<button class="btn link" data-act="pastdel" data-id="${r.id}">Verwijderen</button>`}</div></div>
    ${group(its.filter(prod), "Productvaardigheden")}${group(its.filter((i) => !prod(i)), "Sociale en persoonsvormende vaardigheden")}${its.length ? "" : `<p class="muted">Nog geen bewijsstukken. Kies bij een stuk hieronder of hierboven deze evaluatie om het hierheen te verplaatsen.</p>`}</section>`; }).join("")}</div>`;
}
function pastDialog(r) {
  $("#dlg").innerHTML = `<form class="stack" data-form="past" data-id="${r?.id || ""}" style="gap:18px"><h2>${r ? "Evaluatie wijzigen" : "Eerdere evaluatie toevoegen"}</h2>${nameDate(r || { name: "", date: "" })}<div class="row between"><button type="button" class="btn" data-act="close">Annuleren</button><button class="btn primary">Opslaan</button></div></form>`; $("#dlg").showModal();
}

/* ---------- vaardigheden ---------- */
function vOverview() {
  const h = new Date().getHours(), r = round();
  return `<div class="page"><div class="stack tight"><h1>${h < 6 ? "Goedenacht" : h < 12 ? "Goedemorgen" : h < 18 ? "Goedemiddag" : "Goedenavond"}, waar werk je aan?</h1><p class="muted">${esc([r.name, when(r)].filter(Boolean).join(" · "))}</p></div>
  ${Object.keys(KIND).map((k) => `<section class="stack">${kindHead(k)}<div class="cards">${D.lef.skills.filter((s) => s.kind === k).map(card).join("")}</div></section>`).join("")}</div>`;
}
function card(s) {
  const c = cover(s.id), its = of(s.id), d = D.drafts[s.id], b = D.busy["vragen:" + s.id], n = (x) => c.filter((y) => y.status === x).length;
  const open = its.filter((i) => !i.portflow || i.uploadStale).length, full = its.length && n("ok") === c.length;
  return `<article class="card"><div class="row between" style="flex-wrap:nowrap"><h3>${esc(s.name)}</h3><select data-ch="target" data-skill="${s.id}" aria-label="Doelniveau ${esc(s.name)}">${[1, 2, 3, 4].map((l) => `<option value="${l}" ${level(s.id) === l ? "selected" : ""}>${LVL[l]}</option>`).join("")}</select></div>
  <div class="meter">${c.map((x) => `<i class="${x.status}"></i>`).join("")}</div><details><summary>${n("ok")} van ${c.length} criteria aangetoond${n("dun") ? `, ${n("dun")} niet volledig` : ""}</summary><ul>${c.map((x) => `<li>${pill(x.status, ST[x.status])} ${esc(x.text)}</li>`).join("")}</ul></details>
  ${its.length ? `<div class="chips">${its.map((i) => `<a href="#/stuk/${i.id}"><span>${esc(i.title)}</span>${i.portflow ? (i.uploadStale ? pill("dun", "Gewijzigd") : pill("ok", "In Portflow")) : i.openSpots ? pill("dun", `${i.openSpots} open`) : ""}</a>`).join("")}</div>` : ""}
  <div class="foot row"><a class="btn" href="#/vragen/${s.id}">${b ? `<span class="spin"></span>Bezig…` : d ? "Verder met vragen" : "Vragenronde"}</a>${its.length ? `<button class="btn ${full && open ? "primary" : ""}" data-act="upload" data-skill="${s.id}">${open ? "Naar Portflow" : "Geüpload"}</button>` : ""}</div></article>`;
}
function vItems() {
  return `<div class="page"><div class="stack tight"><h1>Bewijsstukken</h1><p class="muted">${esc(round().name)}</p></div>
  <div class="drop" data-drop="new"><div class="row" style="justify-content:center"><span>Heb je al een document? Sleep het hierheen of</span><label class="btn">kies een bestand<input type="file" hidden multiple data-ch="import"></label></div><p class="muted small" style="margin-top:6px">PDF, Word, Markdown of code. Het origineel gaat mee naar Portflow.</p></div>
  <div class="list">${nowItems().map(itemRow).join("") || `<p class="muted item">Nog geen bewijsstukken voor deze evaluatie.</p>`}</div></div>`;
}

/* ---------- vragenronde ---------- */
const isDone = (a) => a?.overgeslagen || a?.antwoord?.trim();
const ctxBox = () => `<label class="field"><b>Jouw context</b><span class="muted small">Projecten, team, rol, gilde en tools. Hoe concreter, hoe beter de vragen.</span><textarea data-in="context" placeholder="Bijv. Ik zit in een team dat een webshop bouwt en doe de backend. In mijn gilde leer ik over security.">${esc(D.settings.context)}</textarea></label>`;
function vQuestions(id) {
  const s = skill(id); if (!s) return `<div class="page"><p>Onbekende vaardigheid.</p></div>`;
  const d = D.drafts[id], b = D.busy["vragen:" + id], err = D.errors["vragen:" + id], lv = d?.level || level(id), cov = Object.fromEntries(cover(id).map((c) => [c.id, c.status]));
  let main = err ? `<div class="note bad">${esc(err)}</div>` : "";
  if (b?.kind === "vragen") main += spin(d?.questions.length ? "Claude leest je antwoorden en bedenkt vervolgvragen…" : "Claude bedenkt vragen die bij jouw werk passen…");
  if (b?.kind === "schrijven") main += spin("Claude schrijft je bewijsstuk… Je mag deze pagina sluiten.");
  if (!d?.questions.length) { if (!b) main += `<div class="stack"><p>Claude stelt je vragen over je eigen werk en schrijft daar een bewijsstuk van. Steekwoorden zijn genoeg.</p>${ctxBox()}<div><button class="btn primary" data-act="ask" data-skill="${id}">Vragen laten maken</button></div></div>`; }
  else {
    if (lv !== level(id)) main += `<div class="note warn">Deze vragen horen bij niveau ${lv}, maar je doel is nu niveau ${level(id)}. Begin opnieuw voor passende vragen.</div>`;
    if (d.focus) main += `<p class="muted">${esc(d.focus)}</p>`;
    main += [...new Set(d.questions.map((q) => q.round))].map((r) => `${d.round > 1 ? `<h2>Deel ${r}</h2>` : ""}${d.questions.filter((q) => q.round === r).map((q) => qCard(q, d.answers[q.id] || {}, id)).join("")}`).join("");
    if (d.lastItem && item(d.lastItem) && !b) main += `<div class="note good">Geschreven op basis van deze vragen: <a href="#/stuk/${d.lastItem}">${esc(item(d.lastItem).title)}</a></div>`;
    main += `<div class="bar row between"><span class="muted small"><span id="qcount">${d.questions.filter((q) => isDone(d.answers[q.id])).length}</span> van ${d.questions.length} ingevuld · <span data-saved>Opgeslagen</span></span><span class="row"><button class="btn link" data-act="ask" data-skill="${id}" data-reset="1" ${b ? "disabled" : ""}>Opnieuw beginnen</button><button class="btn" data-act="ask" data-skill="${id}" data-follow="1" ${b ? "disabled" : ""}>Doorvragen</button><button class="btn primary" data-act="write" data-skill="${id}" ${b ? "disabled" : ""}>Bewijsstuk schrijven</button></span></div>`;
  }
  return `<div class="page"><div class="stack tight"><h1>${esc(s.name)}</h1><p class="muted">Vragenronde voor niveau ${lv}</p></div><div class="split"><div class="stack" style="gap:16px">${main}</div><aside class="stack"><h3>De letterlijke criteria</h3><ul class="crit">${crits(id, lv).map((c) => `<li><span class="row between"><span class="mono">${c.id}</span>${pill(cov[c.id] || "mist", ST[cov[c.id] || "mist"])}</span><span class="muted">${esc(c.text)}</span></li>`).join("")}</ul></aside></div></div>`;
}
const qCard = (q, a, sk) => `<article class="panel q ${a.overgeslagen ? "skip" : ""}" data-q="${q.id}" data-skill="${sk}"><div class="row between"><span class="muted small"><span class="mono">${esc(q.criteria.join(", "))}</span> ${esc(q.label)}</span><label class="tick muted"><input type="checkbox" data-in="q" name="overgeslagen" ${a.overgeslagen ? "checked" : ""}>Sla over</label></div>
  <p class="qt">${esc(q.vraag)}</p><div class="qbody stack"><p class="muted small">${esc(q.hulp)}</p><textarea data-in="q" name="antwoord" aria-label="Je antwoord" placeholder="Steekwoorden zijn prima">${esc(a.antwoord)}</textarea>
  <div class="stack" style="gap:6px"><b class="small">Wat kun je laten zien?</b><div class="choices">${PROOF.map(([v, l]) => `<label><input type="radio" data-in="q" name="bewijsStatus-${q.id}" value="${v}" ${a.bewijsStatus === v ? "checked" : ""}><span>${l}</span></label>`).join("")}</div><input class="wide" type="text" data-in="q" name="bewijs" aria-label="Welk bewijs" placeholder="Bijv. Slack-bericht, commit, sprintreview, mail" value="${esc(a.bewijs)}"></div></div></article>`;


/* ---------- bewijsstuk: gesprek links, document rechts ---------- */
// Verschil per alinea, kop of lijst, zodat het voorstel opgemaakt in beeld komt.
const blocks = (t) => { try { return lexer(t).filter((x) => x.type !== "space").map((x) => x.raw.trim()); } catch { return t.split(/\n{2,}/); } };
function diff(a, b, id) {
  const A = blocks(a), B = blocks(b), n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0, out = ""; const l = (c, t) => (out += `<div class="${c}">${md(t, id)}</div>`);
  while (i < n || j < m) if (i < n && j < m && A[i] === B[j]) { l("", A[i]); i++; j++; } else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) l("del", A[i++]); else l("add", B[j++]);
  return out;
}

/* De editor blijft bestaan als de pagina zich ververst, zodat cursor en ongedaan maken blijven werken. */
let ed = null; // { id, editor, host, text }
const TOOLS = [["h2", "Kop", (c) => c.toggleHeading({ level: 2 }), ["heading", { level: 2 }]], ["h3", "Subkop", (c) => c.toggleHeading({ level: 3 }), ["heading", { level: 3 }]], ["b", "<b>B</b>", (c) => c.toggleBold(), ["bold"], "Vet"], ["i", "<i>I</i>", (c) => c.toggleItalic(), ["italic"], "Cursief"], ["ul", "Lijst", (c) => c.toggleBulletList(), ["bulletList"]], ["ol", "Nummers", (c) => c.toggleOrderedList(), ["orderedList"]], ["q", "Citaat", (c) => c.toggleBlockquote(), ["blockquote"]], ["link", "Link", null, ["link"]]];
const toolbar = () => `<div class="tools" role="toolbar" aria-label="Opmaak">${TOOLS.map(([k, t, , , l]) => `<button type="button" data-tool="${k}" ${l ? `aria-label="${l}" title="${l}"` : ""}>${t}</button>`).join("")}</div>`;
const paintTools = (x) => { for (const [k, , , a] of TOOLS) $(`[data-tool=${k}]`)?.setAttribute("aria-pressed", x.isActive(...a)); };
const attUrl = (id, src) => { const n = /^bijlage:(.+)$/.exec(src || "")?.[1]; if (!n) return ""; let v = n; try { v = decodeURIComponent(n); } catch {} return `/bijlage/${e(id)}/${e(v)}`; };
function mountEditor(focused) {
  const slot = $("#edit"); if (!slot) return; const id = cur(), it = item(id), editable = D.busy["stuk:" + id]?.kind !== "chat";
  if (ed && (ed.id !== id || ed.text !== it.text)) { ed.editor.destroy(); ed = null; }
  if (!ed) {
    const host = document.createElement("div"), me = (ed = { id, host, text: it.text });
    me.editor = createEditor({ element: host, markdown: it.text, editable, imageUrl: (s) => attUrl(id, s), onState: paintTools,
      onChange: (v) => { const x = item(id); if (!x || v === me.text) return; me.text = x.text = v; later(id + "text", () => api("PATCH", "/items/" + id, { text: v })); } });
  }
  slot.append(ed.host); if (ed.editor.isEditable !== editable) ed.editor.setEditable(editable, false); paintTools(ed.editor);
  if (focused && editable) ed.editor.commands.focus(null, { scrollIntoView: false });
}
document.addEventListener("mousedown", (ev) => { if (ev.target.closest("[data-tool]")) ev.preventDefault(); }); // cursor in de tekst houden
document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-tool]"); if (!t || !ed?.editor.isEditable) return; const c = ed.editor.chain().focus();
  if (t.dataset.tool !== "link") return TOOLS.find((x) => x[0] === t.dataset.tool)[2](c).run();
  const v = prompt("Adres van de link (leeg laten om de link te verwijderen)", ed.editor.getAttributes("link").href || "https://"); if (v === null) return;
  if (!v.trim() || v.trim() === "https://") return c.extendMarkRange("link").unsetLink().run();
  if (!/^(https?:\/\/|mailto:)/i.test(v.trim())) return toast("Een link begint met https://");
  if (ed.editor.state.selection.empty && !ed.editor.isActive("link")) c.insertContent({ type: "text", text: v.trim(), marks: [{ type: "link", attrs: { href: v.trim() } }] }).run(); else c.extendMarkRange("link").setLink({ href: v.trim() }).run();
});
const TABS = [["edit", "Tekst"], ["scan", "Beoordeling"], ["files", "Bestanden"]];
function vItem(id) {
  const it = item(id); if (!it) return `<div class="page"><p>Dit bewijsstuk bestaat niet (meer). <a href="#/stukken">Naar de lijst</a></p></div>`;
  const b = D.busy["stuk:" + id], err = D.errors["stuk:" + id], old = it.round !== D.currentId, tab = view.tab;
  const opts = (sel, skip) => D.lef.skills.filter((s) => s.id !== skip).map((s) => `<option value="${s.id}" ${s.id === sel ? "selected" : ""}>${esc(s.name)}</option>`).join("");
  const body = it.proposal && !old && tab === "edit" ? `<div class="row between"><h2>Voorstel van Claude</h2><span class="row"><button class="btn" data-act="reject">Niet overnemen</button><button class="btn primary" data-act="accept">Overnemen</button></span></div><p class="muted small">Groen komt erbij, rood gaat eruit. Je huidige tekst blijft bewaard bij de versies.</p><div class="diff md">${diff(it.text, it.proposal.text, id)}</div>`
    : tab === "edit" ? (old ? `<div class="md">${md(it.text, id) || `<p class="muted">Nog geen tekst.</p>`}</div>` : `${toolbar()}<div id="edit"></div>`) : tab === "scan" ? scanBox(it, b, old) : filesBox(it, old);
  return `<div class="work"><section class="talk" aria-label="Gesprek met Claude"><div class="scroll" id="chat">
    ${it.chat.map((m) => `<div class="msg ${m.van === "ik" ? "ik" : "md"}">${m.van === "ik" ? esc(m.tekst) : md(m.tekst, id)}</div>`).join("") || (old ? "" : `<div class="stack tight"><h2>Werk het samen uit</h2><p class="muted">Vraag om een aanpassing, vul iets aan, of vraag wat er nog mist. Claude doet een voorstel en jij bepaalt of het erin komt.</p></div>`)}
    ${b ? `<p class="muted"><span class="spin"></span>${b.kind === "chat" ? "Claude werkt eraan…" : "Claude beoordeelt het stuk…"}</p>` : ""}${err ? `<div class="note bad">${esc(err)}</div>` : ""}</div>
    ${old ? `<div class="composer stack" style="padding:16px"><p>Dit stuk hoort bij <b>${esc(round(it.round)?.name)}</b> en ligt vast.</p><div class="row"><button class="btn primary" data-act="copy">Overnemen naar ${esc(round().name)}</button><a class="btn link" href="#/archief">Terug</a></div></div>`
    : `<form data-form="chat" class="composer"><textarea name="message" data-in="chat" aria-label="Bericht aan Claude" placeholder="Vraag Claude iets over dit stuk">${esc(chatDraft[id])}</textarea><div class="row">${it.improvements.length ? `<button type="button" class="btn link small" data-act="useimp">Verbeterpunten bespreken</button>` : ""}<button class="send" aria-label="Versturen" ${b || it.proposal ? "disabled" : ""}>${icon("up")}</button></div></form>`}</section>
  <section class="doc" aria-label="Document"><div class="head"><div class="row" style="flex-wrap:nowrap"><input type="text" class="title-in" data-in="title" value="${esc(it.title)}" aria-label="Titel" ${old ? "readonly" : ""}>${it.portflow ? `<a class="btn" href="${esc(it.portflow.url)}" target="_blank" rel="noopener">Bekijk in Portflow</a>` : ""}${!old && it.skill && (!it.portflow || it.uploadStale) ? `<button class="btn primary" data-act="upload" data-skill="${it.skill}" data-only="${id}">${it.portflow ? "Nieuwe versie uploaden" : "Naar Portflow"}</button>` : ""}</div>
    <div class="row"><select data-ch="skill" aria-label="Vaardigheid" ${old ? "disabled" : ""}><option value="">Laat Claude de vaardigheid kiezen</option>${opts(it.skill)}</select><select data-ch="sideSkill" aria-label="Tweede vaardigheid" ${old ? "disabled" : ""}><option value="">Geen tweede vaardigheid</option>${opts(it.sideSkill, it.skill)}</select>${old ? "" : `<span class="muted small" data-saved style="margin-left:auto">Opgeslagen</span>`}</div>
    <div class="tabs" role="tablist">${TABS.map(([k, t]) => `<button role="tab" data-act="tab" data-v="${k}" aria-selected="${tab === k}">${t}</button>`).join("")}</div></div>
    <div class="body" data-keep="doc-${tab}">${!old && usedIn(it) ? `<div class="note small">Dit stuk is al gebruikt bij ‘${esc(usedIn(it).name)}’.</div>` : ""}${it.note ? `<div class="note warn">${esc(it.note)}</div>` : ""}${it.openSpots && !old ? `<div class="note warn small">Nog ${it.openSpots} ${it.openSpots === 1 ? "open plek" : "open plekken"}. Vul ze zelf in of vertel Claude wat er moet staan.</div>` : ""}${it.oldFile && !old ? `<div class="note warn small row between"><span>Je tekst is gewijzigd, maar naar Portflow gaat nog het oude bestand.</span><button class="btn" data-act="usepdf">Nieuwe tekst als PDF meesturen</button></div>` : ""}${body}</div></section></div>`;
}
function scanBox(it, b, old) {
  const txt = {}; for (const s of D.lef.skills) for (const [l, a] of Object.entries(s.levels)) a.forEach((t, i) => (txt[`${s.id}${l}.${i + 1}`] = t));
  return `${it.rating ? `<div class="row">${it.skill ? `<h2>${esc(skill(it.skill).name)}</h2>` : ""}${pill(it.rating, RATING[it.rating])}</div>${it.sideSkill && it.sideRating ? `<div class="row"><b>${esc(skill(it.sideSkill).name)}</b>${pill(it.sideRating, RATING[it.sideRating])}</div>` : ""}<p>${esc(it.summary)}</p>${it.scanStale && !old ? `<p class="note warn small">Je hebt de tekst aangepast na deze beoordeling.</p>` : ""}` : `<p class="muted">Nog niet beoordeeld. Claude toetst op de letterlijke LEF-criteria van je doelniveau. Het is een hulpmiddel, je docent beslist.</p>`}
  ${old ? "" : `<label class="tick"><input type="checkbox" data-ch="validated" ${it.validated ? "checked" : ""}><span>Feedback of validatie is opgehaald</span></label>${it.validated ? `<input class="wide" type="text" data-in="validatedNote" value="${esc(it.validatedNote)}" placeholder="Van wie en wanneer" aria-label="Van wie en wanneer">` : ""}<div><button class="btn primary" data-act="scan" ${b ? "disabled" : ""}>${it.rating ? "Opnieuw beoordelen" : "Laat beoordelen"}</button></div>`}
  ${it.improvements.length ? `<div class="stack"><h3>Verbeterpunten</h3><ol class="imp">${it.improvements.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}
  ${it.criteria.length ? `<div class="stack"><h3>Criteria</h3><ul class="crit">${it.criteria.map((c) => `<li><span class="row between"><span class="mono">${esc(c.id)}</span>${pill(c.status, ST[c.status])}</span><span>${esc(txt[c.id])}</span><span class="muted small">${esc([c.waar, c.toelichting].filter(Boolean).join(". "))}</span></li>`).join("")}</ul></div>` : ""}`;
}
const filesBox = (it, old) => `<div class="stack" data-drop="${old ? "" : "files"}"><h3>Dit gaat naar Portflow</h3>
  <label class="tick"><input type="checkbox" data-ch="makePdf" ${it.makePdf ? "checked" : ""} ${old ? "disabled" : ""}><span>De tekst als PDF. <a href="/pdf/${it.id}" target="_blank">PDF bekijken</a></span></label>${!old && !it.makePdf && it.files.length ? `<p class="muted small">Nu gaan alleen de bijlagen mee. Pas je de tekst aan, zet de PDF dan aan en verwijder het oude bestand.</p>` : ""}
  <ul class="files">${it.files.map((f) => `<li><a href="/bijlage/${it.id}/${e(f.name)}" target="_blank">${esc(f.name)}</a>${old ? "" : `<span class="row">${/\.(png|jpe?g)$/i.test(f.name) ? `<button class="btn link small" data-act="embed" data-name="${esc(f.name)}">In tekst zetten</button>` : ""}<button class="btn link small" data-act="unattach" data-name="${esc(f.name)}">Verwijderen</button></span>`}</li>`).join("")}</ul>
  ${old ? "" : `<div class="drop"><label class="btn">Bijlage toevoegen<input type="file" multiple hidden data-ch="attach"></label><p class="muted small" style="margin-top:8px">Of sleep screenshots, code en andere bestanden hierheen.</p></div>`}</div>
  ${it.versions.length && !old ? `<details><summary>Eerdere versies van de tekst (${it.versions.length})</summary><ul class="files" style="padding:0">${it.versions.map((v, i) => `<li><span>${esc(v.note)} <span class="muted">${fmt(v.at)}</span></span><button class="btn link small" data-act="restore" data-n="${i}">Terugzetten</button></li>`).reverse().join("")}</ul></details>` : ""}${old ? "" : `<div><button class="btn link small" data-act="trash">Bewijsstuk naar de prullenbak</button></div>`}`;

/* ---------- instellingen ---------- */
function vSettings() {
  const s = D.settings, p = s.portflow, r = round(), t = localStorage.getItem("thema") || "systeem";
  return `<div class="page narrow"><h1>Instellingen</h1>
  <section class="stack"><h2>Portflow</h2>${!pf ? `<p class="muted"><span class="spin"></span>Verbinding controleren…</p>` : pf.connected ? `<div class="note good">Gekoppeld als ${esc(pf.name)}. ${pf.autoRenew ? "Inloggen gaat automatisch." : `Deze login werkt tot ${new Date(pf.until).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}. Open daarna Portflow in Canvas om door te gaan.`}</div>` : `<div class="note warn">${esc(pf.reason)}</div>`}
  <details ${pf && !pf.connected ? "open" : ""}><summary>${pf?.connected ? "Opnieuw koppelen" : "Koppelen"}</summary><form data-form="portflow" class="stack" style="margin-top:14px;gap:18px">${linkFields({ school: schoolOf(p.canvasUrl), canvasUrl: p.canvasUrl, ltiPath: p.ltiPath, error: pf?.reason })}<div><button type="button" class="btn link" data-act="forget">Opgeslagen login wissen</button></div></form></details></section>
  <section class="stack"><h2>Huidige evaluatie</h2><form data-form="editround" class="stack">${nameDate(r)}<div class="field"><b>Collectie in Portflow</b>${pf?.connected ? collPick(r.collectionId) : `<p class="muted">${r.collectionName ? esc(r.collectionName) : "Kies een collectie zodra Portflow gekoppeld is."}</p>`}</div><div><button class="btn">Evaluatie opslaan</button></div></form></section>
  <section class="stack"><h2>Over jou</h2>${ctxBox()}</section>
  <section class="stack"><h2>Claude</h2>${!claude ? `<p class="muted">Controleren…</p>` : claude.ok ? `<div class="note good">Ingelogd met je ${esc(claude.plan)}-abonnement. Er wordt geen API-key gebruikt.</div>` : `<div class="note bad">Geen abonnementslogin gevonden. ${esc(claude.login || "")} Tot die tijd blokkeert de app elke aanroep.</div>`}
  <p class="muted small">Alles telt mee voor de limiet van je abonnement. Alleen als je op claude.ai usage credits hebt aangezet, kan er na die limiet iets in rekening worden gebracht.</p>
  <label class="row">Model <select data-ch="model">${[["sonnet", "Sonnet: snel en zuinig met je limiet"], ["opus", "Opus: sterker, gaat sneller door je limiet"], ["haiku", "Haiku: snelst"]].map(([v, l]) => `<option value="${v}" ${s.model === v ? "selected" : ""}>${l}</option>`).join("")}</select></label></section>
  <section class="stack"><h2>Weergave</h2><div class="choices">${[["systeem", "Zoals systeem"], ["licht", "Licht"], ["donker", "Donker"]].map(([v, l]) => `<label><input type="radio" name="thema" data-ch="thema" value="${v}" ${t === v ? "checked" : ""}><span>${l}</span></label>`).join("")}</div></section></div>`;
}

/* ---------- uploaden ---------- */
const zipBtn = (sk) => `<a class="btn" href="/zip/${sk}" download title="Alle stukken van deze vaardigheid, om zelf in Portflow te slepen">Download als zip</a>`;
async function openUpload(sk, only) {
  await flush(); await load(); const dlg = $("#dlg"), s = skill(sk), its = of(sk);
  dlg.innerHTML = `<div class="stack"><h2>${esc(s.name)} naar Portflow</h2>${spin("Je Portflow openen…")}<div><button class="btn" data-act="close">Annuleren</button></div></div>`; if (!dlg.open) dlg.showModal();
  let t; try { t = await api("GET", "/portflow/doelen"); } catch (err) { if (dlg.open) { const ses = await api("GET", "/portflow/sessie").catch(() => ({})), login = !ses.valid;
    dlg.innerHTML = `<div class="stack" style="gap:16px"><h2>${login ? "Open even Portflow" : "Portflow is niet bereikbaar"}</h2>${login ? `<p>${ses.until ? "Je Portflow-login is verlopen. " : ""}Open Portflow in Canvas, dan gaat het uploaden hier vanzelf verder.</p><p class="muted small"><span class="spin"></span>Wachten op Portflow… Nog geen extensie geïnstalleerd? <a href="#/instellingen" data-act="close">Dat doe je bij Instellingen.</a></p>` : `<div class="note bad">${esc(err.message)}</div>`}<div class="row">${login ? `<a class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc(D.settings.portflow.canvasUrl)}">Open Canvas</a>` : `<a class="btn primary" href="#/instellingen" data-act="close">Naar instellingen</a>`}${zipBtn(sk)}<button class="btn link" data-act="close">Sluiten</button></div></div>`;
    if (login) waitSession(async () => { if (dlg.open) await openUpload(sk, only); }); } return; }
  if (!dlg.open) return;
  dest = t; const p = round(), saved = p.goals[sk], norm = (x) => x.toLowerCase().replace(/[^a-zà-ÿ]/g, ""), isNew = its.some((i) => !i.portflow);
  const gsel = (g) => (saved ? saved.includes(g.id) : norm(g.name).includes(norm(s.name)));
  dlg.innerHTML = `<form class="stack" data-form="upload" data-skill="${sk}" style="gap:16px"><h2>${esc(s.name)} naar Portflow</h2>
  <div>${its.map((i) => { const files = [i.makePdf ? "PDF van de tekst" : null, ...i.files.map((f) => f.name)].filter(Boolean); const on = (only ? i.id === only : !i.portflow || i.uploadStale) && !i.openSpots && !i.oldFile && files.length;
    return `<label class="check"><input type="checkbox" name="item" value="${i.id}" ${on ? "checked" : ""} ${files.length ? "" : "disabled"}><div><b>${esc(i.title)}</b><div class="muted small">${esc(files.join(", ") || "Geen bestanden")}</div>${i.openSpots ? `<div class="small">${pill("dun", `Nog ${i.openSpots} open ${i.openSpots === 1 ? "plek" : "plekken"} in de tekst`)}</div>` : ""}${i.oldFile ? `<div class="small">${pill("dun", "Je tekst is gewijzigd, maar het oude bestand gaat mee")}</div>` : ""}<div class="small muted">${i.portflow ? (i.uploadStale ? "Wordt een nieuwe versie van het bestaande bewijs" : "Staat al in Portflow, niets gewijzigd") : "Wordt nieuw bewijs"}</div><div class="small" data-res="${i.id}"></div></div></label>`; }).join("")}</div>
  ${isNew ? `<label class="field"><b>Collectie</b><select name="collection" class="wide"><option value="">Geen collectie</option>${t.collections.map((c) => `<option value="${esc(c.id)}" ${c.id === p.collectionId ? "selected" : ""}>${esc([c.sectie, c.name].filter(Boolean).join(" · "))}</option>`).join("")}</select></label>
  ${t.goals.length ? `<div class="stack" style="gap:4px"><b>Doelen</b><div class="goals">${t.goals.map((g) => `<label class="check"><input type="checkbox" name="goal" value="${esc(g.id)}" ${gsel(g) ? "checked" : ""}><div>${esc(g.name)}</div></label>`).join("")}</div></div>` : ""}<p class="muted small">Collectie en doelen gelden voor nieuw bewijs. De app onthoudt je keuze voor deze evaluatie. Wie toegang heeft tot de collectie kan het bewijs daarna zien.</p>` : ""}
  <div class="row between"><span class="row"><button type="button" class="btn" data-act="close">Sluiten</button>${zipBtn(sk)}</span><button class="btn primary">Uploaden naar Portflow</button></div></form>`;
}
async function doUpload(f) {
  const ids = $$("[name=item]:checked", f).map((x) => x.value); if (!ids.length) return toast("Vink minstens één stuk aan.");
  const open = ids.filter((i) => item(i).openSpots); if (open.length && !confirm("In de gekozen stukken staan nog open plekken ([AANVULLEN] of [BEWIJS OPHALEN]). Toch uploaden?")) return;
  const collectionId = f.collection?.value || "", goalIds = $$("[name=goal]:checked", f).map((x) => x.value), btn = $(".primary", f);
  $$("input,select,button.primary", f).forEach((x) => (x.disabled = true));
  if (f.collection) await api("PUT", "/portflow/keuze/" + f.dataset.skill, { collectionId, collectionName: dest?.collections.find((c) => c.id === collectionId)?.name || "", goalIds }).catch(() => {});
  let ok = 0;
  for (const id of ids) { // één voor één; wat gelukt is blijft vastgelegd, ook als een volgend stuk misgaat
    const r = $(`[data-res="${id}"]`, f); r.innerHTML = `<span class="spin"></span>Uploaden…`; btn.textContent = `Uploaden… (${ok + 1} van ${ids.length})`;
    try { const x = await api("POST", `/items/${id}/upload`, { collectionId, goalIds, allowOpen: true }); ok++; r.innerHTML = `${pill("ok", x.kind === "nieuw" ? "Geüpload" : "Nieuwe versie geüpload")} <a href="${esc(x.url)}" target="_blank" rel="noopener">Bekijken</a>${x.goalsLinked === 0 ? " Het doel is niet gekoppeld, doe dat in Portflow zelf." : ""}`; $(`[name=item][value="${id}"]`, f).checked = false; }
    catch (err) { r.innerHTML = `<span class="pill zwak">Mislukt</span> ${esc(err.message)}`; }
  }
  btn.textContent = ok === ids.length ? "Klaar" : `${ok} van ${ids.length} gelukt`; await load(); render();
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
  mountEditor(same && inEd);
  last = location.hash; for (const x of $$("[data-keep]")) if (keep[x.dataset.keep]) x.scrollTop = keep[x.dataset.keep];
  if ($("#chat")) $("#chat").scrollTop = same && chatTop != null && !view.chatNew ? chatTop : 1e9; view.chatNew = false;
  if (same && sel) { const root = sel[2] ? $(`[data-q="${sel[2]}"]`) : document, el = root && $$(`[data-in="${sel[0]}"]`, root).find((x) => x.name === sel[1]); if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(sel[3], sel[4]); } catch {} el.scrollTop = sel[5]; } }
}
async function refresh() { await load(); render(); }
let timer; // zolang Claude bezig is elke 2 seconden kijken of er iets klaar is
function watch() {
  clearTimeout(timer); if (!Object.keys(D.busy).length) return;
  timer = setTimeout(async () => {
    try { const before = D.busy; await flush(); await load(); const done = Object.keys(before).filter((k) => !D.busy[k]);
      if (done.length) { view.chatNew = true; const w = done.find((k) => before[k].kind === "schrijven"), sk = w?.split(":")[1]; if (w && !D.errors[w] && route()[0] === "vragen" && route()[1] === sk) { location.hash = "#/stuk/" + D.drafts[sk].lastItem; toast("Je eerste versie staat klaar. Lees hem goed na."); } render(); } } catch {}
    watch();
  }, 2000);
}
const start = async (path, body) => { await flush(); await api("POST", path, body || {}); view.chatNew = true; await refresh(); watch(); };
async function go() {
  await flush().catch(() => {}); if ($("#dlg").open && !$("#dlg [data-form=upload] :disabled")) $("#dlg").close(); await refresh(); watch();
  const r = route()[0], here = location.hash; if (!D.currentId || !["instellingen", "ronde"].includes(r)) return;
  // Verbinding pas controleren waar dat nodig is; formulieren niet onder je handen verversen.
  pf = null; dest = null; render();
  await Promise.all([r === "instellingen" && api("GET", "/claude").then((x) => (claude = x)).catch(() => (claude = { ok: false })), api("GET", "/portflow").then(async (x) => { if (x.connected) await fetchDest(); pf = x; }).catch((x) => (pf = { connected: false, reason: x.message }))]);
  if (location.hash === here) { const f = $("[data-form=round],[data-form=editround]"), v = f && { name: f.elements.name.value, date: f.elements.date.value, t: r === "ronde" ? readForm(f).targets : null }; await flush().catch(() => {}); render(); const g = $("[data-form=round],[data-form=editround]"); if (g && v) { g.elements.name.value = v.name; g.elements.date.value = v.date; if (v.t) for (const [k, l] of Object.entries(v.t)) g.elements["lv-" + k].value = l; } }
}
addEventListener("hashchange", () => go().catch((x) => toast(x.message)));

/* ---------- acties ---------- */
const cur = () => route()[1];
async function patchItem(b) { const id = cur(); Object.assign(item(id), b); await api("PATCH", "/items/" + id, b); }
async function setSettings(b) { Object.assign(D.settings, b); await api("PATCH", "/settings", b); }
async function upload(files, to) { for (const f of files) { if (to === "new") { const it = await api("POST", "/items/bestand?name=" + e(f.name), null, f); if (files.length === 1) { location.hash = "#/stuk/" + it.id; return; } } else await api("POST", `/items/${to}/bijlagen?name=` + e(f.name), null, f); } await refresh(); }
const acts = {
  ask: async (t) => { const d = D.drafts[t.dataset.skill]; if (t.dataset.reset && !confirm("Je vragen en antwoorden van deze vaardigheid worden vervangen. Doorgaan?")) return; await start(`/vragen/${t.dataset.skill}/maken`, { followUp: !!t.dataset.follow && !!d }); },
  write: (t) => start(`/vragen/${t.dataset.skill}/schrijven`),
  scan: () => start(`/items/${cur()}/beoordelen`),
  upload: (t) => openUpload(t.dataset.skill, t.dataset.only),
  close: () => { stopWait(); $("#dlg").close(); },
  new: async () => { const it = await api("POST", "/items", { title: "Nieuw bewijsstuk" }); view.tab = "edit"; location.hash = "#/stuk/" + it.id; },
  collnew: (t) => { t.parentElement.hidden = true; $("#collform").hidden = false; $("#collname").focus(); },
  collcancel: () => { $("#collform").hidden = true; $("[data-act=collnew]").parentElement.hidden = false; },
  collmake: async (t) => {
    const name = $("#collname").value.trim(), err = $("#collerr"), box = $("#collpick"); err.hidden = true; if (!name) return $("#collname").focus();
    t.disabled = true; t.innerHTML = `<span class="spin"></span>Aanmaken…`;
    let c; try { c = await api("POST", "/portflow/collecties", { name, sectionId: $("#collsection")?.value || "" }); }
    catch (x) { err.textContent = x.message; err.hidden = false; t.disabled = false; t.textContent = "Aanmaken in Portflow"; return; }
    // Alleen dit blok verversen, zodat wat je verder al invulde blijft staan.
    const fresh = await api("GET", "/portflow/doelen").catch(() => null); if (fresh) dest = fresh;
    if (!c.id) c.id = dest.collections.find((x) => x.name === c.name)?.id; if (c.id && !dest.collections.some((x) => x.id === c.id)) dest.collections.unshift({ id: c.id, name: c.name, sectie: "" });
    if (box.isConnected) { box.outerHTML = collPick(c.id); $("#collpick :checked")?.focus(); } toast(`‘${c.name}’ staat in Portflow`);
  },
  menu: () => { $("#side").classList.add("open"); $("#side a").focus(); }, back: (t) => { Object.assign(setup, readForm(t.form)); setup.error = ""; setup.step -= setup.step === 2 && !pf?.connected ? 2 : 1; render(); }, skip: () => { setup.error = ""; setup.step = 2; render(); },
  copy: async () => { const it = await api("POST", `/items/${cur()}/overnemen`); view.tab = "edit"; location.hash = "#/stuk/" + it.id; toast("Overgenomen naar deze evaluatie"); },
  activate: async (t) => { const r = round(t.dataset.id); if (!confirm(`‘${r.name}’ weer openen? ‘${round().name}’ gaat dan naar Eerdere evaluaties. Er gaat niets verloren.`)) return; await flush(); await api("POST", `/rondes/${r.id}/activeren`); location.hash = "#/"; await refresh(); },
  pastadd: () => pastDialog(), pastedit: (t) => pastDialog(round(t.dataset.id)),
  pastdel: async (t) => { if (!confirm(`‘${round(t.dataset.id).name}’ verwijderen? Er zitten geen bewijsstukken in.`)) return; await api("DELETE", "/rondes/" + t.dataset.id); await refresh(); },
  tab: async (t) => { await flush(); view.tab = t.dataset.v; render(); },
  accept: async () => { await flush(); await patchItem({ text: item(cur()).proposal.text, proposal: null, versionNote: "Vóór voorstel van Claude" }); await refresh(); toast("Overgenomen"); },
  reject: async () => { await patchItem({ proposal: null }); await refresh(); },
  useimp: () => { const el = $("[name=message]"); el.value = chatDraft[cur()] = "Help me deze verbeterpunten te verwerken. Vraag me wat je nog moet weten:\n" + item(cur()).improvements.map((x) => "- " + x).join("\n"); el.focus(); },
  trash: async () => { if (!confirm("Dit bewijsstuk naar de prullenbak? In Portflow verandert er niets.")) return; pending.clear(); await api("DELETE", "/items/" + cur()); location.hash = "#/stukken"; },
  unattach: async (t) => { if (!confirm(`${t.dataset.name} verwijderen uit de app?`)) return; await flush(); await api("DELETE", `/items/${cur()}/bijlagen/${e(t.dataset.name)}`); await refresh(); },
  embed: async (t) => { await flush(); const it = item(cur()); await patchItem({ text: it.text.trimEnd() + `\n\n![Beschrijf wat hier te zien is](bijlage:${e(t.dataset.name).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))})\n` }); view.tab = "edit"; await refresh(); toast("Afbeelding onderaan je tekst gezet. Sleep hem naar de goede plek."); },
  usepdf: async () => { await flush(); await patchItem({ makePdf: true }); view.tab = "files"; await refresh(); toast("De nieuwe tekst gaat als PDF mee. Verwijder het oude bestand als dat niet meer nodig is."); },
  restore: async (t) => { await flush(); const v = await api("GET", `/items/${cur()}/versies/${t.dataset.n}`); await patchItem({ text: v.text, versionNote: "Vóór terugzetten" }); await refresh(); toast("Teruggezet"); },
  forget: async () => { if (!confirm("De opgeslagen login van deze computer wissen? In Portflow verandert er niets.")) return; await api("DELETE", "/portflow"); await go(); },
};
const guard = (p) => Promise.resolve(p).catch((x) => { toast(x.message); });
document.addEventListener("click", (ev) => { if ($("#side")?.classList.contains("open") && (!ev.target.closest("#side") || ev.target.closest("a")) && !ev.target.closest(".menu")) $("#side").classList.remove("open"); });
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") $("#side")?.classList.remove("open"); if (ev.key === "Enter" && ev.target.id === "collname") { ev.preventDefault(); $("[data-act=collmake]").click(); } if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.target.name === "message") { ev.preventDefault(); if (!$(".send").disabled) ev.target.form.requestSubmit(); } });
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
    else if (k === "thema") { localStorage.setItem("thema", t.value); theme(); }
    else if (k === "school") { $("#otherurl").hidden = t.value !== "anders"; if (t.value !== "anders") $("#canvaslink").href = SCHOOLS[t.value][1]; if (D.currentId) await api("PATCH", "/canvas", { canvasUrl: SCHOOLS[t.value][1] || D.settings.portflow.canvasUrl }); }
    else if (k === "move") { await api("POST", `/items/${t.dataset.id}/verplaatsen`, { round: t.value }); await refresh(); toast(`Verplaatst naar ${round(t.value).name}`); }
    else if (k === "model") await setSettings({ model: t.value });
    else if (k === "import") await upload([...t.files], "new");
    else if (k === "attach") { await flush(); await upload([...t.files], cur()); }
    else { await flush(); await patchItem({ [k]: t.type === "checkbox" ? t.checked : t.value || null }); await refresh(); }
  })());
});
document.addEventListener("submit", (ev) => {
  const f = ev.target, k = f.dataset.form; if (!k) return; ev.preventDefault();
  guard((async () => {
    if (k === "upload") return doUpload(f);
    if (k === "setup") return submitSetup(f);
    if (k === "round") { await flush(); await api("POST", "/rondes", readForm(f)); location.hash = "#/"; toast("Je nieuwe evaluatie staat klaar"); return; }
    if (k === "past") { const v = { name: f.elements.name.value, date: f.elements.date.value }, id = f.dataset.id; await api(id ? "PATCH" : "POST", id ? "/rondes/" + id : "/rondes/eerder", v); $("#dlg").close(); await refresh(); return; }
    if (k === "editround") { await flush(); await api("PATCH", "/rondes/" + D.currentId, readForm(f)); await refresh(); toast("Evaluatie opgeslagen"); return; }
    if (k === "chat") { const id = cur(), message = f.message.value.trim(); if (!message) return; await flush(); await api("POST", `/items/${id}/chat`, { message }); chatDraft[id] = ""; view.chatNew = true; await refresh(); watch(); return; }
    const b = $("details button", f); b.disabled = true; b.textContent = "Koppelen…";
    try { pf = await api("POST", "/portflow", readLink(f)); if (pf.connected) await fetchDest(); await refresh(); toast(pf.connected ? "Portflow is gekoppeld" : "Nog niet gelukt, zie de melding"); }
    catch (x) { pf = { connected: false, reason: x.message }; await refresh(); }
  })());
});
for (const n of ["dragover", "dragleave", "drop"]) document.addEventListener(n, (ev) => {
  const z = ev.target.closest?.("[data-drop=new],[data-drop=files]"); if (n !== "dragleave" && ev.dataTransfer?.types.includes("Files")) ev.preventDefault(); if (!z) return;
  z.classList.toggle("over", n === "dragover"); if (n === "drop" && ev.dataTransfer.files.length) { const fs = [...ev.dataTransfer.files]; guard((async () => { await flush(); await upload(fs, z.dataset.drop === "new" ? "new" : cur()); })()); }
});
go().catch((x) => { $("#app").innerHTML = `<div class="setup"><div class="note bad">${esc(x.message)}</div></div>`; });
