// Gets readable text out of an uploaded file, so Claude can assess it.
import { extname } from "node:path";
import { UserError } from "./store.js";
const TEXT = [".md", ".markdown", ".txt"];
const CODE = [".py", ".js", ".ts", ".tf", ".yml", ".yaml", ".json", ".sh", ".css", ".go", ".java", ".cs", ".sql"];
export async function extract(name, buf) {
  const ext = extname(name).toLowerCase();
  if (!buf.length) throw new UserError("The file is empty.");
  if (TEXT.includes(ext)) return { text: buf.toString("utf8"), isText: true };
  if (CODE.includes(ext)) return { text: "```" + ext.slice(1) + "\n" + buf.toString("utf8") + "\n```", isText: false };
  try {
    if (ext === ".docx") { const { default: m } = await import("mammoth"); return { text: (await m.extractRawText({ buffer: buf })).value.replace(/\n{3,}/g, "\n\n").trim(), isText: false }; }
    if (ext === ".pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: false });
      return { text: text.map((t, i) => `--- page ${i + 1} ---\n${t.trim() || "(no text: image or diagram)"}`).join("\n\n"), isText: false };
    }
  } catch (e) { throw new UserError(`Can't read ${name}: ${e.message}`); }
  return { text: "", isText: false, note: "No text can be extracted from this file type. Describe its contents in the text so Claude can follow along." };
}
