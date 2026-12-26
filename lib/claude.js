// Claude via de Claude Code CLI met je eigen abonnementslogin. Er komt geen API-key aan te pas:
// omgevingsvariabelen die Claude Code naar API-facturering sturen worden weggehaald, en vóór elke
// aanroep wordt gecontroleerd dat de login echt een claude.ai-abonnement is.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA, UserError, getSettings } from "./store.js";

const BIN = process.env.BEWIJSMAP_CLAUDE_BIN || "claude";
const TIMEOUT = 8 * 60_000;
const LOGIN = `Log in met: ${process.env.IN_DOCKER ? "docker compose exec app claude auth login" : "claude auth login"} (kies je claude.ai-account).`;
export const MODELS = ["sonnet", "opus", "haiku"];

export function cleanEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => k === "CLAUDE_CONFIG_DIR" || !/^(ANTHROPIC_|CLAUDE|AWS_BEARER_TOKEN_BEDROCK)/.test(k)));
}
function run(args, input, timeout) {
  return new Promise((res, rej) => {
    const cwd = join(DATA, "claude-werkmap"); mkdirSync(cwd, { recursive: true }); // lege map: geen CLAUDE.md of projectinstellingen
    const p = spawn(BIN, args, { cwd, env: cleanEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "", late = false;
    const t = setTimeout(() => { late = true; p.kill("SIGTERM"); }, timeout);
    p.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    p.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    p.on("error", (e) => { clearTimeout(t); rej(new UserError(e.code === "ENOENT" ? "Claude Code is niet gevonden. Installeer het en log in met `claude`." : e.message, 502)); });
    p.on("close", (code) => { clearTimeout(t); late ? rej(new UserError("Claude deed er te lang over. Probeer het opnieuw.", 504)) : res({ code, out, err }); });
    p.stdin.on("error", () => {}); p.stdin.end(input || "");
  });
}

let cached = null;
export async function status(force = false) {
  if (!force && cached && Date.now() - cached.at < 60_000) return cached.v;
  const { out } = await run(["auth", "status"], "", 20_000);
  let a = {}; try { a = JSON.parse(out); } catch {}
  const v = { login: LOGIN, ok: !!a.loggedIn && a.authMethod === "claude.ai" && a.apiProvider === "firstParty" && !!a.subscriptionType, loggedIn: !!a.loggedIn, plan: a.subscriptionType || null };
  cached = { at: Date.now(), v };
  return v;
}

// Maximaal twee aanroepen tegelijk, zodat je limiet niet in één klap opgaat.
let active = 0; const waiting = [];
async function slot(fn) {
  if (active >= 2) await new Promise((r) => waiting.push(r)); else active++;
  try { return await fn(); } finally { const next = waiting.shift(); next ? next() : active--; }
}

export const ask = ({ system, prompt, schema }) => slot(async () => {
  const st = await status();
  if (!st.ok) { cached = null; throw new UserError(st.loggedIn
    ? `Claude Code gebruikt nu geen abonnementslogin. Om API-kosten te voorkomen is de aanroep geblokkeerd. ${LOGIN}`
    : `Je bent niet ingelogd bij Claude Code. ${LOGIN}`, 401); }
  const m = getSettings().model;
  const { out, err } = await run(["-p", "--model", MODELS.includes(m) ? m : "sonnet", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--no-session-persistence", "--output-format", "json", "--json-schema", JSON.stringify(schema), "--system-prompt", system], prompt, TIMEOUT);
  let r; try { r = JSON.parse(out); } catch { throw new UserError("Claude gaf geen leesbaar antwoord. " + err.slice(0, 200), 502); }
  if (r.is_error || !r.structured_output) {
    const msg = String(r.result || r.subtype || "");
    if (r.api_error_status === 429 || /limit/i.test(msg)) throw new UserError("Je abonnementslimiet is bereikt. " + msg.slice(0, 200), 429);
    if (r.api_error_status === 401) { cached = null; throw new UserError(`Je Claude-login is verlopen. ${LOGIN}`, 401); }
    throw new UserError("Claude kon dit niet afronden. " + msg.slice(0, 200), 502);
  }
  return r.structured_output;
});
