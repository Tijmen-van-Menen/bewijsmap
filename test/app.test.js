// End to end: the real app and the real portflow-mcp, with a mock Canvas, Portflow and Claude.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import JSZip from "jszip";
import { startMock, CANVAS, JWT } from "./mock.mjs";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, statSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const home = mkdtempSync(join(tmpdir(), "evydex-")), root = resolve(import.meta.dirname, "..");
let mock, base, log, app, url;

before(async () => {
  ({ mock, base, log } = await startMock());
  app = spawn(process.execPath, ["server.js"], { cwd: root, env: { PATH: process.env.PATH, HOME: home, EVYDEX_DATA: join(home, "data"), PORT: String(20000 + Math.floor(Math.random() * 30000)), EVYDEX_CLAUDE_BIN: join(root, "test/fake-claude.mjs"), ANTHROPIC_API_KEY: "must-not-be-used", PORTFLOW_BASE_URL: base, NODE_OPTIONS: `--import=file://${join(root, "test/shim.mjs")}?mock=${base}` } });
  app.stderr.pipe(process.stderr);
  url = await new Promise((res, rej) => { app.stdout.on("data", (d) => { const m = String(d).match(/http:\S+/); if (m) res(m[0]); }); app.on("exit", () => rej(new Error("app stopped"))); });
});
after(() => { app?.kill(); mock?.close(); mock?.closeAllConnections(); rmSync(home, { recursive: true, force: true }); });

const call = async (m, p, b, raw) => { const r = await fetch(url + "/api" + p, { method: m, headers: m === "GET" ? {} : { "X-Evydex": "1", ...(raw ? {} : { "Content-Type": "application/json" }) }, body: raw || (b ? JSON.stringify(b) : undefined) }); return { status: r.status, v: await r.json() }; };
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, JSON.stringify(r.v)); return r.v; };
const idle = async () => { for (let i = 0; i < 100; i++) { const s = await ok("GET", "/state"); if (!Object.keys(s.busy).length) return s; await new Promise((r) => setTimeout(r, 50)); } throw new Error("stays busy"); };
let id;

test("other websites cannot use the app", async () => {
  assert.equal((await fetch(url + "/api/items", { method: "POST" })).status, 403);
  assert.equal((await fetch(url + "/api/items", { method: "POST", headers: { "X-Evydex": "1", Origin: "https://evil.example" } })).status, 403);
  const st = await new Promise((r) => request(url + "/api/state", { headers: { Host: "evil.example" } }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(st, 403);
});
test("questions → document → proposal → assessment", async () => {
  assert.equal((await ok("GET", "/state")).currentId, null, "the app starts empty");
  assert.equal((await call("POST", "/items", {})).status, 409);
  assert.equal((await call("POST", "/rondes", { name: " " })).status, 400);
  await ok("POST", "/rondes", { name: "Evaluation 1", date: "2027-02-01", targets: { rf: 2 } });
  await ok("POST", "/vragen/rf/maken", {}); let s = await idle(); assert.equal(s.drafts.rf.questions.length, 3);
  assert.equal((await call("POST", "/vragen/rf/schrijven", {})).status, 400);
  await Promise.all([1, 2, 3].map((n) => ok("PATCH", "/vragen/rf", { answers: { [`r1q${n}`]: { antwoord: n === 1 ? "answer-one" : "something" } } })));
  await ok("POST", "/vragen/rf/maken", { followUp: true }); s = await idle();
  assert.equal(s.drafts.rf.questions.length, 6); assert.equal(s.drafts.rf.answers.r1q1.antwoord, "answer-one");
  await ok("POST", "/vragen/rf/schrijven", {}); s = await idle(); id = s.drafts.rf.lastItem;
  assert.match(s.items[0].text, /answer-one/); assert.equal(s.items[0].openSpots, 1);
  assert.equal((await call("POST", `/items/${id}/upload`, {})).status, 400, "gaps are never uploaded silently");
  await ok("POST", `/items/${id}/chat`, { message: "add to it" }); s = await idle();
  assert.match(s.items[0].text, /answer-one/, "a proposal does not overwrite the text"); assert.equal(s.items[0].chat.length, 2);
  await ok("PATCH", `/items/${id}`, { text: s.items[0].proposal.text, proposal: null, versionNote: "x" });
  assert.match((await ok("GET", `/items/${id}/versies/0`)).text, /answer-one/);
  await ok("POST", `/items/${id}/beoordelen`); s = await idle();
  assert.equal(s.items[0].rating, "sterk"); assert.deepEqual(s.items[0].criteria.map((c) => c.id), ["rf2.1"]);
});
test("connecting to Portflow finds the link by itself", async () => {
  assert.equal((await ok("GET", "/portflow")).connected, false);
  assert.equal((await call("POST", "/portflow", { canvasUrl: base, token: "1234~" + "b".repeat(40) })).status, 400);
  const r = await ok("POST", "/portflow", { canvasUrl: base, token: CANVAS });
  assert.deepEqual(r, { connected: true, name: "Test Student", valid: true, autoRenew: true });
  await ok("PUT", "/portflow/keuze/rf", { collectionId: "10", collectionName: "Evaluation", goalIds: ["20"] });
  assert.equal((await ok("GET", "/state")).rounds[0].collectionId, "10");
  assert.equal((await ok("GET", "/state")).settings.portflow.ltiPath, "/accounts/1/external_tools/99?launch_type=global_navigation&x=1");
  assert.equal(statSync(join(home, ".canvas-token")).mode & 0o777, 0o600);
  assert.ok(!readFileSync(join(home, "data/settings.json"), "utf8").includes(CANVAS));
  const t = await ok("GET", "/portflow/doelen"); assert.equal(t.collections[0].sectie, "Semester 5"); assert.equal(t.goals.length, 2);
});
test("creating a new collection", async () => {
  assert.equal((await call("POST", "/portflow/collecties", { name: " " })).status, 400);
  assert.equal((await call("POST", "/portflow/collecties", { name: "Reject" })).status, 502);
  const c = await ok("POST", "/portflow/collecties", { name: "Semester 4", sectionId: "1" }); assert.ok(c.id);
  assert.equal(log.collections.at(-1).section_id, 1);
  const t = await ok("GET", "/portflow/doelen"); assert.equal(t.collections.find((x) => x.id === c.id).sectie, "Semester 5"); assert.deepEqual(t.sections, [{ id: "1", name: "Semester 5" }]);
});
test("uploading: new evidence, a failure, then a new version", async () => {
  await ok("POST", `/items/${id}/bijlagen?name=${encodeURIComponent("../../schérm.png")}`, null, Buffer.from("png"));
  log.failNext = true; assert.equal((await call("POST", `/items/${id}/upload`, { collectionId: "10", goalIds: ["20"] })).status, 502);
  assert.equal((await ok("GET", "/state")).items[0].portflow, undefined);
  const r = await ok("POST", `/items/${id}/upload`, { collectionId: "10", goalIds: ["20"] }); assert.equal(r.kind, "nieuw");
  const sent = log.evidence[0]; assert.deepEqual(sent.collection_ids, [10]); assert.deepEqual(sent.goal_ids, [20]);
  assert.deepEqual(sent.files.map((f) => f.file_name), ["My reflection.pdf", "schérm.png"]);
  assert.equal(log.blobs[sent.files[0].signed_id].subarray(0, 5).toString(), "%PDF-");
  assert.equal((await ok("GET", "/state")).items[0].uploadStale, false);
  await ok("PATCH", `/items/${id}`, { text: "Changed" }); assert.equal((await ok("GET", "/state")).items[0].uploadStale, true);
  assert.equal((await ok("POST", `/items/${id}/upload`, {})).kind, "versie"); assert.equal(log.evidence.length, 1); assert.equal(log.versions.length, 1);
});
test("Claude is not called without a subscription login", async () => {
  writeFileSync(join(home, "api-login"), ""); assert.equal((await ok("GET", "/claude")).ok, false);
  await ok("POST", `/items/${id}/beoordelen`); assert.match((await idle()).errors["stuk:" + id], /API costs/);
  rmSync(join(home, "api-login"));
});
test("files in the chat reach Claude, and only become evidence when asked", async () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"), up = (n, b) => call("POST", `/items/${id}/chatbestanden?name=${encodeURIComponent(n)}`, null, b);
  assert.equal((await up("x.exe", Buffer.from("MZ"))).status, 400); assert.equal((await up("fake.png", Buffer.from("no image"))).status, 400); assert.equal((await up("empty.png", Buffer.alloc(0))).status, 400);
  const img = (await up("../whiteboard.png", PNG)).v.name, pdf = (await up("f.pdf", Buffer.from("%PDF-1.4 x"))).v.name, txt = (await up("n.txt", Buffer.from("note from file"))).v.name, gone = (await up("whiteboard.png", PNG)).v.name;
  assert.equal(img, "whiteboard.png"); assert.equal(gone, "whiteboard (2).png"); await ok("DELETE", `/items/${id}/chatbestanden/${encodeURIComponent(gone)}`);
  assert.equal((await call("POST", `/items/${id}/chat`, { message: "x", files: [gone] })).status, 404); assert.equal((await call("POST", `/items/${id}/chat`, { message: " " })).status, 400);
  const before = (await ok("GET", "/state")).items.find((i) => i.id === id);
  await ok("POST", `/items/${id}/chat`, { files: [img, pdf, txt] }); let it = (await idle()).items.find((i) => i.id === id);
  assert.equal(it.chat.at(-1).tekst, "Saw image:image/png,document:application/pdf text"); assert.equal(it.chat.at(-2).files.length, 3); assert.equal(it.files.length, before.files.length, "not an attachment by itself"); assert.equal(it.uploadStale, before.uploadStale);
  await ok("POST", `/items/${id}/chat`, { message: "and that photo?" }); it = (await idle()).items.find((i) => i.id === id); assert.match(it.chat.at(-1).tekst, /image\/png/, "earlier files stay visible in a follow-up");
  assert.equal((await call("DELETE", `/items/${id}/chatbestanden/${img}`)).status, 409); assert.equal((await fetch(`${url}/chatbestand/${id}/${img}`)).headers.get("content-type"), "image/png");
  assert.ok((await ok("POST", `/items/${id}/chatbestanden/${img}/bewijs`)).files.some((f) => f.name === img)); await ok("DELETE", `/items/${id}/bijlagen/${img}`);
});
test("comments on selected text go along with the message", async () => {
  assert.equal((await call("POST", `/items/${id}/chat`, { comments: [{ source: "text", quote: "x", text: " " }] })).status, 400);
  await ok("POST", `/items/${id}/chat`, { comments: [{ source: "text", quote: "Changed", before: "", after: "", text: "shorter", junk: 1 }] }); const it = (await idle()).items.find((i) => i.id === id);
  assert.match(it.chat.at(-1).tekst, /comments/); assert.deepEqual(it.chat.at(-2).comments, [{ source: "text", quote: "Changed", before: "", after: "", text: "shorter" }]);
  await ok("POST", `/items/${id}/bijlagen?name=notes.txt`, null, Buffer.from("line in file")); assert.equal((await ok("GET", `/items/${id}/bijlagen/notes.txt/tekst`)).text, "line in file"); await ok("DELETE", `/items/${id}/bijlagen/notes.txt`);
});
test("a pending proposal can be refined in the chat", async () => {
  const get = async () => (await idle()).items.find((i) => i.id === id), say = async (message) => { await ok("POST", `/items/${id}/chat`, { message }); return get(); }, text = "Own text.";
  await ok("POST", "/items", { title: "P", text, skill: "rf" }); const p = (await idle()).items.find((i) => i.title === "P"), keep = id; id = p.id;
  assert.equal((await say("change it")).proposal.text, "## Situation\n\nComplete story.");
  let it = await say("a bit more"); assert.match(it.proposal.text, /Complete story\.\n\nTweaked\.$/); assert.equal(it.text, text, "the evidence itself stays untouched");
  it = await say("just a question"); assert.match(it.proposal.text, /Tweaked/, "an answer without a document keeps the proposal");
  it = await say("undo all"); assert.equal(it.proposal, null); await ok("DELETE", "/items/" + id); id = keep;
});
test("Claude reads the other evidence, but only changes the open item", async () => {
  const mk = async (b) => { await ok("POST", "/items", b); return (await ok("GET", "/state")).items.find((i) => i.title === b.title); };
  const b = await mk({ title: "Other B", text: "B text", skill: "rf" }), a = await mk({ title: "Own A", text: `See [Other B](evidence:${b.id}).`, skill: "rf" });
  assert.equal((await call("POST", `/items/${a.id}/chat`, { message: "x", refs: ["00000000-none"] })).status, 404);
  await ok("POST", `/items/${a.id}/chat`, { message: "read the others", refs: [b.id, a.id] }); const s = await idle(), now = s.items.find((i) => i.id === a.id), nb = s.items.find((i) => i.id === b.id);
  assert.match(now.chat.at(-1).tekst, /^Other B=B text/); assert.match(now.chat.at(-1).tekst, / asked$/); assert.doesNotMatch(now.chat.at(-1).tekst, /Own A=/); assert.deepEqual(now.chat.at(-2).refs, [{ id: b.id, title: "Other B" }]);
  assert.equal(now.proposal.text, "Only this one."); assert.deepEqual([nb.text, nb.proposal, nb.updatedAt], ["B text", undefined, b.updatedAt]);
  // In the PDF a reference links to Portflow as soon as the other item is there; until then it is plain text.
  const links = async () => { const { getDocumentProxy } = await import("unpdf"), d = await getDocumentProxy(new Uint8Array(await (await fetch(`${url}/pdf/${a.id}`)).arrayBuffer())); return (await (await d.getPage(1)).getAnnotations()).map((x) => x.url).filter((x, i, l) => l.indexOf(x) === i); };
  const before = log.evidence.length; assert.deepEqual(await links(), []); await ok("POST", `/items/${a.id}/upload`, {}); await ok("POST", `/items/${b.id}/upload`, {});
  const st = await ok("GET", "/state"); assert.deepEqual(await links(), [st.items.find((i) => i.id === b.id).portflow.url]); assert.equal(st.items.find((i) => i.id === a.id).uploadStale, true, "a new version gets the link"); assert.equal(st.items.find((i) => i.id === b.id).uploadStale, false);
  log.evidence.length = before; for (const i of [a, b]) await ok("DELETE", "/items/" + i.id);
});
test("new evaluation: old evidence is kept and locked", async () => {
  const before = await ok("GET", "/state"), eerste = before.currentId;
  await ok("POST", "/rondes", { name: "Evaluation 2", collectionId: "11", targets: { rf: 3 } });
  let s = await ok("GET", "/state"); const oud = s.items.find((i) => i.id === id);
  assert.equal(s.items.filter((i) => i.round === s.currentId).length, 0); assert.deepEqual(s.drafts, {});
  assert.equal(oud.round, eerste); assert.ok(oud.portflow); assert.ok(s.rounds[0].closedAt); assert.equal(s.rounds[0].targets.rf, 2);
  for (const [m, p, b] of [["PATCH", "", { text: "x" }], ["DELETE", ""], ["POST", "/chat", { message: "x" }], ["POST", "/beoordelen"], ["POST", "/upload", {}], ["DELETE", "/bijlagen/" + encodeURIComponent("schérm.png")]]) assert.equal((await call(m, `/items/${id}${p}`, b)).status, 409, m + p);
  const c = await ok("POST", `/items/${id}/overnemen`); assert.notEqual(c.id, id); assert.equal(c.portflow, undefined); assert.equal(c.text, "Changed");
  assert.equal((await ok("POST", `/items/${id}/overnemen`)).id, c.id, "no duplicate copy");
  assert.equal((await fetch(`${url}/bijlage/${c.id}/${encodeURIComponent("schérm.png")}`)).status, 200);
  await ok("PATCH", `/items/${c.id}`, { makePdf: false }); assert.equal((await ok("PATCH", `/items/${c.id}`, { text: "Newer" })).oldFile, true); assert.equal((await ok("PATCH", `/items/${c.id}`, { makePdf: true })).oldFile, false);
  await ok("DELETE", `/items/${c.id}/bijlagen/${encodeURIComponent("schérm.png")}`); assert.equal((await fetch(`${url}/bijlage/${id}/${encodeURIComponent("schérm.png")}`)).status, 200, "the original stays");
  await ok("POST", `/rondes/${eerste}/activeren`); s = await ok("GET", "/state"); assert.equal(s.currentId, eerste); assert.ok(s.drafts.rf); await ok("PATCH", `/items/${id}`, { title: "Editable again" });
});
test("past evaluations: add, sort and remove when empty", async () => {
  let s = await ok("GET", "/state"); const arch = s.rounds.find((r) => r.id !== s.currentId), stuk = s.items.find((i) => i.round === arch.id), nu = s.items.find((i) => i.round === s.currentId);
  const n = await ok("POST", "/rondes/eerder", { name: "First", date: "2026-11-09" }); assert.equal((await ok("GET", "/state")).currentId, s.currentId);
  assert.equal((await ok("POST", `/items/${stuk.id}/verplaatsen`, { round: n.id })).round, n.id);
  assert.equal((await call("POST", `/items/${nu.id}/verplaatsen`, { round: n.id })).status, 409); assert.equal((await call("POST", `/items/${stuk.id}/verplaatsen`, { round: s.currentId })).status, 409); assert.equal((await call("POST", `/items/${stuk.id}/verplaatsen`, { round: "x" })).status, 404);
  assert.equal((await call("DELETE", "/rondes/" + n.id)).status, 409); assert.equal((await call("DELETE", "/rondes/" + s.currentId)).status, 409);
  await ok("POST", `/items/${stuk.id}/verplaatsen`, { round: arch.id }); await ok("DELETE", "/rondes/" + n.id); assert.ok(!(await ok("GET", "/state")).rounds.some((r) => r.id === n.id));
});
test("extension: only your own download can connect", async () => {
  await ok("DELETE", "/portflow"); assert.equal((await ok("GET", "/portflow/sessie")).valid, false);
  assert.equal((await fetch(url + "/evydex-extension.zip", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  const zip = await JSZip.loadAsync(await (await fetch(url + "/evydex-extension.zip")).arrayBuffer()), cfg = await zip.file("evydex-extension/config.js").async("string");
  assert.ok(cfg.includes(url)); const sleutel = cfg.match(/KEY = "(\w+)"/)[1];
  const post = (b, Origin = "chrome-extension://abc") => fetch(url + "/api/portflow/sessie", { method: "POST", headers: { "Content-Type": "application/json", "X-Evydex": "1", Origin }, body: JSON.stringify({ token: JWT, portfolioId: 55, base: "https://portfolio.drieam.app", sleutel, ...b }) }).then((r) => r.status);
  assert.equal(await post({ sleutel: "wrong" }), 403); assert.equal(await post({}, "https://evil.example"), 403); assert.equal(await post({ base: "https://drieam.app.evil.example" }), 400); assert.equal(await post({ token: "x" }), 400);
  assert.equal((await ok("GET", "/portflow/sessie")).valid, false);
  assert.equal(await post({}), 200); const st = await ok("GET", "/portflow"); assert.equal(st.connected, true); assert.equal(st.autoRenew, false); assert.ok(st.until > Date.now());
});
test("an extension installed under the former name still connects", async () => {
  const zip = await JSZip.loadAsync(await (await fetch(url + "/evydex-extension.zip")).arrayBuffer()), sleutel = (await zip.file("evydex-extension/config.js").async("string")).match(/KEY = "(\w+)"/)[1];
  const r = await fetch(url + "/api/portflow/sessie", { method: "POST", headers: { "Content-Type": "application/json", "X-Bewijsmap": "1", Origin: "chrome-extension://old" }, body: JSON.stringify({ token: JWT, portfolioId: 55, base: "https://portfolio.drieam.app", sleutel }) });
  assert.equal(r.status, 200);
});
test("handing over a login through a tab asks who it is first", async () => {
  await ok("DELETE", "/portflow"); const h = { token: JWT, portfolioId: 55, base: "https://portfolio.drieam.app" };
  assert.deepEqual(await ok("POST", "/portflow/overdracht", h), { name: "Test Student" }); assert.equal((await ok("GET", "/portflow/sessie")).valid, false);
  assert.equal((await call("POST", "/portflow/overdracht", { ...h, base: "https://evil.example", confirmed: true })).status, 400);
  await ok("POST", "/portflow/overdracht", { ...h, confirmed: true }); assert.equal((await ok("GET", "/portflow")).connected, true);
});
test("zip as a fallback", async () => {
  const zip = await JSZip.loadAsync(await (await fetch(url + "/zip/rf")).arrayBuffer()), names = Object.keys(zip.files);
  assert.ok(names.includes("Editable again/Editable again.pdf") && names.includes("Editable again/schérm.png"), names.join());
});
test("the PDF viewer is served from the app itself", async () => {
  for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs", "openjpeg_nowasm_fallback.js"]) { const r = await fetch(`${url}/pdfjs/1.0.0/${f}`); assert.equal(r.status, 200, f); assert.match(r.headers.get("content-type"), /javascript/); await r.arrayBuffer(); }
  assert.match(await (await fetch(url + "/pdfjs/1.0.0/LiberationSans-Regular.ttf")).headers.get("content-type"), /octet-stream/);
  for (const f of ["..%2f..%2fserver.js", ".hidden", "missing.js"]) assert.equal((await fetch(`${url}/pdfjs/1.0.0/${f}`)).status, 404, f);
});
test("deleting tokens", async () => { await ok("DELETE", "/portflow"); assert.equal(existsSync(join(home, ".canvas-token")), false); });
