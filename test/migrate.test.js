// Data from before evaluations existed goes to the archive and the app then starts empty.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("old data goes to the archive", async () => {
  const d = mkdtempSync(join(tmpdir(), "bewijsmap-m-")); process.env.BEWIJSMAP_DATA = d;
  for (const x of ["items", "vragen"]) mkdirSync(join(d, x));
  writeFileSync(join(d, "settings.json"), JSON.stringify({ targets: { rf: 2 }, context: "hi" }));
  writeFileSync(join(d, "items", "abcdef1.json"), JSON.stringify({ id: "abcdef1", title: "Old", text: "t", criteria: [], files: [], versions: [], chat: [], improvements: [], createdAt: "2026-11-01" }));
  writeFileSync(join(d, "vragen", "rf.json"), JSON.stringify({ questions: [], answers: {} }));
  const S = await import("../lib/store.js"); S.migrate(); S.migrate();
  const r = S.getRounds(); assert.equal(r.currentId, null); assert.equal(r.rounds.length, 1); assert.equal(S.getItem("abcdef1").round, r.rounds[0].id); assert.equal(S.getItem("abcdef1").text, "t");
  assert.equal(r.rounds[0].targets.rf, 2); assert.equal(S.getSettings().context, "hi");
  S.activateRound(r.rounds[0].id); assert.ok(S.getDraft("rf"));
  rmSync(d, { recursive: true });
});
