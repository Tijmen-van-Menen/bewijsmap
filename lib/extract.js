// Haalt leesbare tekst uit een geüpload bestand, zodat Claude het kan beoordelen.
import { extname } from "node:path";
import { UserError } from "./store.js";
const TEXT = [".md", ".markdown", ".txt"];
const CODE = [".py", ".js", ".ts", ".tf", ".yml", ".yaml", ".json", ".sh", ".css", ".go", ".java", ".cs", ".sql"];
export async function extract(name, buf) {
  const ext = extname(name).toLowerCase();
  if (!buf.length) throw new UserError("Het bestand is leeg.");
  if (TEXT.includes(ext)) return { text: buf.toString("utf8"), isText: true };
  if (CODE.includes(ext)) return { text: "```" + ext.slice(1) + "\n" + buf.toString("utf8") + "\n```", isText: false };
  try {
    if (ext === ".docx") { const { default: m } = await import("mammoth"); return { text: (await m.extractRawText({ buffer: buf })).value.replace(/\n{3,}/g, "\n\n").trim(), isText: false }; }
    if (ext === ".pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: false });
      return { text: text.map((t, i) => `--- pagina ${i + 1} ---\n${t.trim() || "(geen tekst: afbeelding of diagram)"}`).join("\n\n"), isText: false };
    }
  } catch (e) { throw new UserError(`Kan ${name} niet uitlezen: ${e.message}`); }
  return { text: "", isText: false, note: "Uit dit bestandstype kan geen tekst gehaald worden. Beschrijf in de tekst wat erin staat, dan kan Claude meekijken." };
}
