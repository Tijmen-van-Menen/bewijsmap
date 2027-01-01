// Turns files from the chat into something Claude can look at: images and PDFs as they are, other documents as text.
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { UserError, chatFilePath } from "./store.js";
import { extract } from "./extract.js";

export const MAX_CHAT_FILES = 5;
const MB = 1024 * 1024, MAX_IMAGE = 4.5 * MB, MAX_PDF = 15 * MB, MAX_OTHER = 15 * MB, MAX_TOTAL = 20 * MB, MAX_TEXT = 60_000;
const READABLE = [".docx", ".md", ".markdown", ".txt", ".csv", ".log", ".py", ".js", ".ts", ".tf", ".yml", ".yaml", ".json", ".sh", ".css", ".go", ".java", ".cs", ".sql"];

// Look at the contents, not the file name.
export function sniff(b) {
  const s = b.subarray(0, 12).toString("latin1");
  if (s.startsWith("\x89PNG")) return "image/png";
  if (s.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (s.startsWith("GIF8")) return "image/gif";
  if (s.startsWith("RIFF") && s.slice(8) === "WEBP") return "image/webp";
  if (s.startsWith("%PDF-")) return "application/pdf";
  return null;
}
export async function checkChatFile(name, b) {
  if (!b.length) throw new UserError("The file is empty.");
  const type = sniff(b), ext = extname(name).toLowerCase();
  if (type?.startsWith("image/")) { if (b.length > MAX_IMAGE) throw new UserError("This image is too large (max. 4.5 MB)."); }
  else if (type) { if (b.length > MAX_PDF) throw new UserError("This PDF is too large (max. 15 MB)."); }
  else if (!READABLE.includes(ext)) throw new UserError(`Claude can't read ${ext || "this type of"} files here. Use an image (PNG, JPG, WebP, GIF), PDF, Word, text or code.`);
  else if (b.length > MAX_OTHER) throw new UserError("This file is too large (max. 15 MB).");
  else await readText(name, b);
}
const readText = async (name, b) => ([".csv", ".log"].includes(extname(name).toLowerCase()) ? b.toString("utf8") : (await extract(name, b)).text);

// The files of this message plus the most recent earlier ones, so "that photo" keeps working in follow-up messages.
export async function loadChatFiles(id, names, history) {
  const earlier = history.slice(-10).reverse().flatMap((m) => m.files || []).map((f) => f.name).filter((n) => !names.includes(n));
  const blocks = [], texts = [], used = []; let total = 0;
  for (const name of [...names, ...earlier].slice(0, MAX_CHAT_FILES + 1)) {
    let b; try { b = readFileSync(chatFilePath(id, name)); } catch { continue; }
    if (total + b.length > MAX_TOTAL) { if (names.includes(name)) throw new UserError("These files are too large together (max. 20 MB)."); continue; }
    total += b.length; const type = sniff(b), isNew = names.includes(name);
    if (type) blocks.push({ type: "text", text: `File "${name}":` }, { type: type === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: type, data: b.toString("base64") } });
    else texts.push({ name, text: (await readText(name, b)).slice(0, MAX_TEXT) });
    used.push({ name, isNew });
  }
  return { blocks, texts, used };
}
