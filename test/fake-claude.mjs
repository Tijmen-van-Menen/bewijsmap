#!/usr/bin/env node
// Test only: pretends to be the Claude Code CLI.
import { readFileSync, existsSync } from "node:fs";
if (process.argv[2] === "auth") { console.log(JSON.stringify(existsSync(process.env.HOME + "/api-login") ? { loggedIn: true, authMethod: "console", apiProvider: "firstParty" } : { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", subscriptionType: "pro" })); process.exit(); }
const bad = Object.keys(process.env).filter((k) => /^ANTHROPIC_/.test(k)); if (bad.length) { console.error("API variables leaked: " + bad); process.exit(1); }
const s = JSON.parse(process.argv[process.argv.indexOf("--json-schema") + 1]).properties, prompt = readFileSync(0, "utf8");
const out = s.vragen ? { focus: "Focus", vragen: [1, 2, 3].map((n) => ({ vraag: "Question " + n, hulp: "h", label: "l", criteria: ["rf2.1"] })) }
  : s.titel ? { titel: "My reflection", document: "## Situation\n\n" + (prompt.includes("answer-one") ? "answer-one" : "LOST") + "\n\n[AANVULLEN: date]" }
  : s.antwoord ? { antwoord: "Done", document: "## Situation\n\nComplete story." }
  : { oordeel: "sterk", samenvatting: "Good", criteria: [{ id: "rf2.1", status: "ok", waar: "Situation", toelichting: "" }, { id: "xx9.9", status: "ok", waar: "", toelichting: "" }], verbeterpunten: [] };
console.log(JSON.stringify({ is_error: false, structured_output: out }));
