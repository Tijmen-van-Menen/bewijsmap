// Claude through the Claude Code CLI with your own subscription login. No API key involved:
// environment variables that would switch Claude Code to API billing are removed, and before every
// call we check that the login really is a claude.ai subscription.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA, UserError, getSettings } from "./store.js";

const BIN = process.env.EVYDEX_CLAUDE_BIN || "claude";
const TIMEOUT = 8 * 60_000;
const LOGIN = `Log in with: ${process.env.IN_DOCKER ? "docker compose exec app claude auth login" : "claude auth login"} (choose your claude.ai account).`;
export const MODELS = ["sonnet", "opus", "haiku"];

export function cleanEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => k === "CLAUDE_CONFIG_DIR" || !/^(ANTHROPIC_|CLAUDE|APP_PASSWORD$|AWS_BEARER_TOKEN_BEDROCK)/.test(k)));
}
function run(args, input, timeout) {
  return new Promise((res, rej) => {
    const cwd = join(DATA, "claude-werkmap"); mkdirSync(cwd, { recursive: true }); // empty folder: no CLAUDE.md or project settings
    const p = spawn(BIN, args, { cwd, env: cleanEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "", late = false;
    const t = setTimeout(() => { late = true; p.kill("SIGTERM"); }, timeout);
    p.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    p.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    p.on("error", (e) => { clearTimeout(t); rej(new UserError(e.code === "ENOENT" ? "Claude Code was not found. Install it and log in with `claude`." : e.message, 502)); });
    p.on("close", (code) => { clearTimeout(t); late ? rej(new UserError("Claude took too long. Try again.", 504)) : res({ code, out, err }); });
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

// At most two calls at a time, so you don't burn through your limit at once.
let active = 0; const waiting = [];
async function slot(fn) {
  if (active >= 2) await new Promise((r) => waiting.push(r)); else active++;
  try { return await fn(); } finally { const next = waiting.shift(); next ? next() : active--; }
}

// media: image and PDF blocks. Those need the streaming JSON format; plain text prompts don't.
export const ask = ({ system, prompt, schema, media = [] }) => slot(async () => {
  const st = await status();
  if (!st.ok) { cached = null; throw new UserError(st.loggedIn
    ? `Claude Code isn't using a subscription login. The call was blocked to prevent API costs. ${LOGIN}`
    : `You're not logged in to Claude Code. ${LOGIN}`, 401); }
  const m = getSettings().model;
  const { out, err } = await run(["-p", "--model", MODELS.includes(m) ? m : "sonnet", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--no-session-persistence", ...(media.length ? ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"] : ["--output-format", "json"]), "--json-schema", JSON.stringify(schema), "--system-prompt", system],
    media.length ? JSON.stringify({ type: "user", message: { role: "user", content: [...media, { type: "text", text: prompt }] } }) + "\n" : prompt, TIMEOUT);
  let r; try { r = media.length ? out.trim().split("\n").map((l) => JSON.parse(l)).findLast((x) => x.type === "result") : JSON.parse(out); if (!r) throw 0; } catch { throw new UserError("Claude gave an unreadable answer. " + err.slice(0, 200), 502); }
  if (r.is_error || !r.structured_output) {
    const msg = String(r.result || r.subtype || "");
    if (media.length && (r.api_error_status === 400 || r.api_error_status === 413 || /could not process|password|too long|too large/i.test(msg))) throw new UserError("Claude couldn't read one of the files. It may be damaged, protected with a password, or too long. " + msg.slice(0, 150), 422);
    if (r.api_error_status === 429 || /limit/i.test(msg)) throw new UserError("You've reached your subscription limit. " + msg.slice(0, 200), 429);
    if (r.api_error_status === 401) { cached = null; throw new UserError(`Your Claude login has expired. ${LOGIN}`, 401); }
    throw new UserError("Claude couldn't finish this. " + msg.slice(0, 200), 502);
  }
  return r.structured_output;
});
