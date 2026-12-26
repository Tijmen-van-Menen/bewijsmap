#!/usr/bin/env node
// Alleen voor de test: doet alsof het de Claude Code CLI is.
import { readFileSync, existsSync } from "node:fs";
if (process.argv[2] === "auth") { console.log(JSON.stringify(existsSync(process.env.HOME + "/api-login") ? { loggedIn: true, authMethod: "console", apiProvider: "firstParty" } : { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", subscriptionType: "pro" })); process.exit(); }
const bad = Object.keys(process.env).filter((k) => /^ANTHROPIC_/.test(k)); if (bad.length) { console.error("API-variabelen lekken: " + bad); process.exit(1); }
const s = JSON.parse(process.argv[process.argv.indexOf("--json-schema") + 1]).properties, prompt = readFileSync(0, "utf8");
const out = s.vragen ? { focus: "Focus", vragen: [1, 2, 3].map((n) => ({ vraag: "Vraag " + n, hulp: "h", label: "l", criteria: ["rf2.1"] })) }
  : s.titel ? { titel: "Mijn reflectie", document: "## Situatie\n\n" + (prompt.includes("antwoord-een") ? "antwoord-een" : "KWIJT") + "\n\n[AANVULLEN: datum]" }
  : s.antwoord ? { antwoord: "Gedaan", document: "## Situatie\n\nCompleet verhaal." }
  : { oordeel: "sterk", samenvatting: "Goed", criteria: [{ id: "rf2.1", status: "ok", waar: "Situatie", toelichting: "" }, { id: "xx9.9", status: "ok", waar: "", toelichting: "" }], verbeterpunten: [] };
console.log(JSON.stringify({ is_error: false, structured_output: out }));
