#!/usr/bin/env node
// Test only: pretends to be the Claude Code CLI.
import { readFileSync, existsSync } from "node:fs";
if (process.argv[2] === "auth") { console.log(JSON.stringify(existsSync(process.env.HOME + "/api-login") ? { loggedIn: true, authMethod: "console", apiProvider: "firstParty" } : { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", subscriptionType: "pro" })); process.exit(); }
const bad = Object.keys(process.env).filter((k) => /^ANTHROPIC_/.test(k)); if (bad.length) { console.error("API variables leaked: " + bad); process.exit(1); }
const s = JSON.parse(process.argv[process.argv.indexOf("--json-schema") + 1]).properties, stdin = readFileSync(0, "utf8"), stream = process.argv.includes("stream-json");
const content = stream ? JSON.parse(stdin).message.content : [], prompt = stream ? content.at(-1).text : stdin;
const said = prompt.split("# Message from the student")[1] || "";
const out = s.vragen ? { focus: "Focus", vragen: [1, 2, 3].map((n) => ({ vraag: "Question " + n, hulp: "h", label: "l", criteria: ["rf2.1"] })) }
  : s.titel ? { titel: "My reflection", document: "## Situation\n\n" + (prompt.includes("answer-one") ? "answer-one" : "LOST") + "\n\n[AANVULLEN: date]" }
  : s.antwoord && prompt.includes("your pending proposal") ? (said.includes("just a question") ? { antwoord: "Answer", document: null } : said.includes("undo all") ? { antwoord: "Undone", document: prompt.match(/<data kind="current text">\n([\s\S]*?)\n<\/data>/)[1] } : { antwoord: "Adjusted", document: prompt.match(/<data kind="your pending proposal">\n([\s\S]*?)\n<\/data>/)[1] + "\n\nTweaked." })
  : s.antwoord && said.includes("read the others") ? { antwoord: [...prompt.matchAll(/<data kind="other evidence ([^"]+)">\nTitle: (.*)\n\n([\s\S]*?)\n<\/data>/g)].map((m) => m[2] + "=" + m[3]).join("|") + (prompt.includes("← the student refers") ? " asked" : ""), document: "Only this one." }
  : s.antwoord ? stream || prompt.includes("# Files in the chat") || prompt.includes("# Comments on selected text") ? { antwoord: "Saw " + content.filter((c) => c.source).map((c) => c.type + ":" + c.source.media_type).join(",") + (prompt.includes("note from file") ? " text" : "") + (prompt.includes("# Comments on selected text") ? " comments" : ""), document: null } : { antwoord: "Done", document: "## Situation\n\nComplete story." }
  : { oordeel: "sterk", samenvatting: "Good", criteria: [{ id: "rf2.1", status: "ok", waar: "Situation", toelichting: "" }, { id: "xx9.9", status: "ok", waar: "", toelichting: "" }], verbeterpunten: [] };
if (stream) console.log(JSON.stringify({ type: "system" }));
console.log(JSON.stringify({ type: "result", is_error: false, structured_output: out }));
