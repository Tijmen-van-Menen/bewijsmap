// End-to-end: echte app + echte portflow-mcp, met nagebootste Canvas, Portflow en Claude.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import JSZip from "jszip";
import { startMock, CANVAS, JWT } from "./mock.mjs";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, statSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const home = mkdtempSync(join(tmpdir(), "bewijsmap-")), root = resolve(import.meta.dirname, "..");
let mock, base, log, app, url;

before(async () => {
  ({ mock, base, log } = await startMock());
  app = spawn(process.execPath, ["server.js"], { cwd: root, env: { PATH: process.env.PATH, HOME: home, BEWIJSMAP_DATA: join(home, "data"), PORT: String(20000 + Math.floor(Math.random() * 30000)), BEWIJSMAP_CLAUDE_BIN: join(root, "test/fake-claude.mjs"), ANTHROPIC_API_KEY: "mag-niet-gebruikt-worden", PORTFLOW_BASE_URL: base, NODE_OPTIONS: `--import=file://${join(root, "test/shim.mjs")}?mock=${base}` } });
  app.stderr.pipe(process.stderr);
  url = await new Promise((res, rej) => { app.stdout.on("data", (d) => { const m = String(d).match(/http:\S+/); if (m) res(m[0]); }); app.on("exit", () => rej(new Error("app stopte"))); });
});
after(() => { app?.kill(); mock?.close(); mock?.closeAllConnections(); rmSync(home, { recursive: true, force: true }); });

const call = async (m, p, b, raw) => { const r = await fetch(url + "/api" + p, { method: m, headers: m === "GET" ? {} : { "X-Bewijsmap": "1", ...(raw ? {} : { "Content-Type": "application/json" }) }, body: raw || (b ? JSON.stringify(b) : undefined) }); return { status: r.status, v: await r.json() }; };
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, JSON.stringify(r.v)); return r.v; };
const idle = async () => { for (let i = 0; i < 100; i++) { const s = await ok("GET", "/state"); if (!Object.keys(s.busy).length) return s; await new Promise((r) => setTimeout(r, 50)); } throw new Error("blijft bezig"); };
let id;

test("andere websites kunnen de app niet gebruiken", async () => {
  assert.equal((await fetch(url + "/api/items", { method: "POST" })).status, 403);
  assert.equal((await fetch(url + "/api/items", { method: "POST", headers: { "X-Bewijsmap": "1", Origin: "https://kwaad.nl" } })).status, 403);
  const st = await new Promise((r) => request(url + "/api/state", { headers: { Host: "kwaad.nl" } }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(st, 403);
});
test("vragenronde → document → voorstel → beoordeling", async () => {
  assert.equal((await ok("GET", "/state")).currentId, null, "de app begint leeg");
  assert.equal((await call("POST", "/items", {})).status, 409);
  assert.equal((await call("POST", "/rondes", { name: " " })).status, 400);
  await ok("POST", "/rondes", { name: "Evaluatie 1", date: "2027-02-01", targets: { rf: 2 } });
  await ok("POST", "/vragen/rf/maken", {}); let s = await idle(); assert.equal(s.drafts.rf.questions.length, 3);
  assert.equal((await call("POST", "/vragen/rf/schrijven", {})).status, 400);
  await Promise.all([1, 2, 3].map((n) => ok("PATCH", "/vragen/rf", { answers: { [`r1q${n}`]: { antwoord: n === 1 ? "antwoord-een" : "iets" } } })));
  await ok("POST", "/vragen/rf/maken", { followUp: true }); s = await idle();
  assert.equal(s.drafts.rf.questions.length, 6); assert.equal(s.drafts.rf.answers.r1q1.antwoord, "antwoord-een");
  await ok("POST", "/vragen/rf/schrijven", {}); s = await idle(); id = s.drafts.rf.lastItem;
  assert.match(s.items[0].text, /antwoord-een/); assert.equal(s.items[0].openSpots, 1);
  assert.equal((await call("POST", `/items/${id}/upload`, {})).status, 400, "open plekken worden niet stil geüpload");
  await ok("POST", `/items/${id}/chat`, { message: "vul aan" }); s = await idle();
  assert.match(s.items[0].text, /antwoord-een/, "voorstel overschrijft de tekst niet"); assert.equal(s.items[0].chat.length, 2);
  await ok("PATCH", `/items/${id}`, { text: s.items[0].proposal.text, proposal: null, versionNote: "x" });
  assert.match((await ok("GET", `/items/${id}/versies/0`)).text, /antwoord-een/);
  await ok("POST", `/items/${id}/beoordelen`); s = await idle();
  assert.equal(s.items[0].rating, "sterk"); assert.deepEqual(s.items[0].criteria.map((c) => c.id), ["rf2.1"]);
});
test("Portflow koppelen vindt zelf de link", async () => {
  assert.equal((await ok("GET", "/portflow")).connected, false);
  assert.equal((await call("POST", "/portflow", { canvasUrl: base, token: "1234~" + "b".repeat(40) })).status, 400);
  const r = await ok("POST", "/portflow", { canvasUrl: base, token: CANVAS });
  assert.deepEqual(r, { connected: true, name: "Test Student", valid: true, autoRenew: true });
  await ok("PUT", "/portflow/keuze/rf", { collectionId: "10", collectionName: "Evaluatie", goalIds: ["20"] });
  assert.equal((await ok("GET", "/state")).rounds[0].collectionId, "10");
  assert.equal((await ok("GET", "/state")).settings.portflow.ltiPath, "/accounts/1/external_tools/99?launch_type=global_navigation&x=1");
  assert.equal(statSync(join(home, ".canvas-token")).mode & 0o777, 0o600);
  assert.ok(!readFileSync(join(home, "data/settings.json"), "utf8").includes(CANVAS));
  const t = await ok("GET", "/portflow/doelen"); assert.equal(t.collections[0].sectie, "Semester 5"); assert.equal(t.goals.length, 2);
});
test("nieuwe collectie aanmaken", async () => {
  assert.equal((await call("POST", "/portflow/collecties", { name: " " })).status, 400);
  assert.equal((await call("POST", "/portflow/collecties", { name: "Weiger" })).status, 502);
  const c = await ok("POST", "/portflow/collecties", { name: "Semester 4", sectionId: "1" }); assert.ok(c.id);
  assert.equal(log.collections.at(-1).section_id, 1);
  const t = await ok("GET", "/portflow/doelen"); assert.equal(t.collections.find((x) => x.id === c.id).sectie, "Semester 5"); assert.deepEqual(t.sections, [{ id: "1", name: "Semester 5" }]);
});
test("uploaden: nieuw bewijs, mislukking, daarna een nieuwe versie", async () => {
  await ok("POST", `/items/${id}/bijlagen?name=${encodeURIComponent("../../schérm.png")}`, null, Buffer.from("png"));
  log.failNext = true; assert.equal((await call("POST", `/items/${id}/upload`, { collectionId: "10", goalIds: ["20"] })).status, 502);
  assert.equal((await ok("GET", "/state")).items[0].portflow, undefined);
  const r = await ok("POST", `/items/${id}/upload`, { collectionId: "10", goalIds: ["20"] }); assert.equal(r.kind, "nieuw");
  const sent = log.evidence[0]; assert.deepEqual(sent.collection_ids, [10]); assert.deepEqual(sent.goal_ids, [20]);
  assert.deepEqual(sent.files.map((f) => f.file_name), ["Mijn reflectie.pdf", "schérm.png"]);
  assert.equal(log.blobs[sent.files[0].signed_id].subarray(0, 5).toString(), "%PDF-");
  assert.equal((await ok("GET", "/state")).items[0].uploadStale, false);
  await ok("PATCH", `/items/${id}`, { text: "Aangepast" }); assert.equal((await ok("GET", "/state")).items[0].uploadStale, true);
  assert.equal((await ok("POST", `/items/${id}/upload`, {})).kind, "versie"); assert.equal(log.evidence.length, 1); assert.equal(log.versions.length, 1);
});
test("zonder abonnementslogin wordt Claude niet aangeroepen", async () => {
  writeFileSync(join(home, "api-login"), ""); assert.equal((await ok("GET", "/claude")).ok, false);
  await ok("POST", `/items/${id}/beoordelen`); assert.match((await idle()).errors["stuk:" + id], /API-kosten/);
  rmSync(join(home, "api-login"));
});
test("nieuwe ronde: oude stukken blijven bewaard en liggen vast", async () => {
  const before = await ok("GET", "/state"), eerste = before.currentId;
  await ok("POST", "/rondes", { name: "Evaluatie 2", collectionId: "11", targets: { rf: 3 } });
  let s = await ok("GET", "/state"); const oud = s.items.find((i) => i.id === id);
  assert.equal(s.items.filter((i) => i.round === s.currentId).length, 0); assert.deepEqual(s.drafts, {});
  assert.equal(oud.round, eerste); assert.ok(oud.portflow); assert.ok(s.rounds[0].closedAt); assert.equal(s.rounds[0].targets.rf, 2);
  for (const [m, p, b] of [["PATCH", "", { text: "x" }], ["DELETE", ""], ["POST", "/chat", { message: "x" }], ["POST", "/beoordelen"], ["POST", "/upload", {}], ["DELETE", "/bijlagen/" + encodeURIComponent("schérm.png")]]) assert.equal((await call(m, `/items/${id}${p}`, b)).status, 409, m + p);
  const c = await ok("POST", `/items/${id}/overnemen`); assert.notEqual(c.id, id); assert.equal(c.portflow, undefined); assert.equal(c.text, "Aangepast");
  assert.equal((await ok("POST", `/items/${id}/overnemen`)).id, c.id, "geen dubbele kopie");
  assert.equal((await fetch(`${url}/bijlage/${c.id}/${encodeURIComponent("schérm.png")}`)).status, 200);
  await ok("PATCH", `/items/${c.id}`, { makePdf: false }); assert.equal((await ok("PATCH", `/items/${c.id}`, { text: "Nieuwer" })).oldFile, true); assert.equal((await ok("PATCH", `/items/${c.id}`, { makePdf: true })).oldFile, false);
  await ok("DELETE", `/items/${c.id}/bijlagen/${encodeURIComponent("schérm.png")}`); assert.equal((await fetch(`${url}/bijlage/${id}/${encodeURIComponent("schérm.png")}`)).status, 200, "origineel blijft");
  await ok("POST", `/rondes/${eerste}/activeren`); s = await ok("GET", "/state"); assert.equal(s.currentId, eerste); assert.ok(s.drafts.rf); await ok("PATCH", `/items/${id}`, { title: "Kan weer" });
});
test("eerdere evaluaties: toevoegen, indelen en leeg verwijderen", async () => {
  let s = await ok("GET", "/state"); const arch = s.rounds.find((r) => r.id !== s.currentId), stuk = s.items.find((i) => i.round === arch.id), nu = s.items.find((i) => i.round === s.currentId);
  const n = await ok("POST", "/rondes/eerder", { name: "Eerste", date: "2026-11-09" }); assert.equal((await ok("GET", "/state")).currentId, s.currentId);
  assert.equal((await ok("POST", `/items/${stuk.id}/verplaatsen`, { round: n.id })).round, n.id);
  assert.equal((await call("POST", `/items/${nu.id}/verplaatsen`, { round: n.id })).status, 409); assert.equal((await call("POST", `/items/${stuk.id}/verplaatsen`, { round: s.currentId })).status, 409); assert.equal((await call("POST", `/items/${stuk.id}/verplaatsen`, { round: "x" })).status, 404);
  assert.equal((await call("DELETE", "/rondes/" + n.id)).status, 409); assert.equal((await call("DELETE", "/rondes/" + s.currentId)).status, 409);
  await ok("POST", `/items/${stuk.id}/verplaatsen`, { round: arch.id }); await ok("DELETE", "/rondes/" + n.id); assert.ok(!(await ok("GET", "/state")).rounds.some((r) => r.id === n.id));
});
test("extensie: alleen jouw eigen download kan koppelen", async () => {
  await ok("DELETE", "/portflow"); assert.equal((await ok("GET", "/portflow/sessie")).valid, false);
  assert.equal((await fetch(url + "/bewijsmap-extensie.zip", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  const zip = await JSZip.loadAsync(await (await fetch(url + "/bewijsmap-extensie.zip")).arrayBuffer()), cfg = await zip.file("bewijsmap-extensie/instelling.js").async("string");
  assert.ok(cfg.includes(url)); const sleutel = cfg.match(/SLEUTEL = "(\w+)"/)[1];
  const post = (b, Origin = "chrome-extension://abc") => fetch(url + "/api/portflow/sessie", { method: "POST", headers: { "Content-Type": "application/json", "X-Bewijsmap": "1", Origin }, body: JSON.stringify({ token: JWT, portfolioId: 55, base: "https://portfolio.drieam.app", sleutel, ...b }) }).then((r) => r.status);
  assert.equal(await post({ sleutel: "fout" }), 403); assert.equal(await post({}, "https://kwaad.nl"), 403); assert.equal(await post({ base: "https://drieam.app.kwaad.nl" }), 400); assert.equal(await post({ token: "x" }), 400);
  assert.equal((await ok("GET", "/portflow/sessie")).valid, false);
  assert.equal(await post({}), 200); const st = await ok("GET", "/portflow"); assert.equal(st.connected, true); assert.equal(st.autoRenew, false); assert.ok(st.until > Date.now());
});
test("zip als vangnet", async () => {
  const zip = await JSZip.loadAsync(await (await fetch(url + "/zip/rf")).arrayBuffer()), names = Object.keys(zip.files);
  assert.ok(names.includes("Kan weer/Kan weer.pdf") && names.includes("Kan weer/schérm.png"), names.join());
});
test("tokens wissen", async () => { await ok("DELETE", "/portflow"); assert.equal(existsSync(join(home, ".canvas-token")), false); });
