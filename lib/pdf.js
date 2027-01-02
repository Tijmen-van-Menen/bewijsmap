// Markdown → tidy PDF, without a browser or LaTeX.
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { marked } from "marked";
import { filePath, findItem } from "./store.js";
const require = createRequire(import.meta.url);
const PdfPrinter = require("pdfmake");
const vfsMod = require("pdfmake/build/vfs_fonts.js");
const vfs = vfsMod.pdfMake?.vfs || vfsMod.vfs || vfsMod.default || vfsMod;
const font = (f) => Buffer.from(vfs[f], "base64");
const printer = new PdfPrinter({ Roboto: { normal: font("Roboto-Regular.ttf"), bold: font("Roboto-Medium.ttf"), italics: font("Roboto-Italic.ttf"), bolditalics: font("Roboto-MediumItalic.ttf") } });

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
// Roboto lacks a few common characters; without a substitute they become empty boxes.
const SUB = { "→": "->", "←": "<-", "⇒": "=>", "✓": "v", "✔": "v", "✅": "[x]", "❌": "[ ]", "≠": "!=" };
const txt = (s) => String(s ?? "").replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ENT[e]).replace(/[→←⇒✓✔✅❌≠]/g, (c) => SUB[c]).replace(/<br\s*\/?>/gi, "\n");
const safeUrl = (u) => (/^(https?:|mailto:)/i.test(u) ? u : undefined);

function inline(tokens = [], st = {}) {
  return tokens.flatMap((t) => {
    switch (t.type) {
      case "strong": return inline(t.tokens, { ...st, bold: true });
      case "em": return inline(t.tokens, { ...st, italics: true });
      case "del": return inline(t.tokens, { ...st, decoration: "lineThrough" });
      case "codespan": return [{ ...st, text: txt(t.text), background: "#eef0ec", fontSize: 9.5 }];
      case "link": { // a reference to other evidence becomes a link to Portflow, once that evidence is there
        const ref = /^evidence:(.+)$/.exec(t.href)?.[1], u = safeUrl(ref ? findItem(ref)?.portflow?.url : t.href);
        return inline(t.tokens, u ? { ...st, link: u, color: "#2c5a4c", decoration: "underline" } : ref ? { ...st, italics: true } : st);
      }
      case "br": return [{ text: "\n" }];
      case "image": return [{ ...st, text: `[image: ${txt(t.text)}]`, italics: true }];
      default: return t.tokens ? inline(t.tokens, st) : [{ ...st, text: txt(t.text ?? t.raw) }];
    }
  });
}
function image(t, id) {
  const caption = { text: txt(t.text), style: "caption" };
  const name = /^bijlage:(.+)$/.exec(t.href)?.[1];
  if (name) try {
    const p = filePath(id, decodeURIComponent(name)), b = existsSync(p) && readFileSync(p);
    const mime = b[0] === 0x89 && b[1] === 0x50 ? "png" : b[0] === 0xff && b[1] === 0xd8 ? "jpeg" : null;
    if (mime) return { stack: [{ image: `data:image/${mime};base64,${b.toString("base64")}`, fit: [480, 420] }, caption], margin: [0, 4, 0, 10], unbreakable: true };
  } catch {}
  return { text: `[image not included: ${txt(t.text || name || t.href)}]`, italics: true, color: "#a63a2e", margin: [0, 0, 0, 8] };
}
function blocks(tokens, id) {
  return tokens.flatMap((t) => {
    switch (t.type) {
      case "space": case "def": return [];
      case "heading": return [{ text: inline(t.tokens), style: `h${Math.min(t.depth, 4)}`, headlineLevel: 1 }];
      case "paragraph": case "text": {
        const out = []; let run = [];
        const flush = () => { if (run.some((r) => String(r.text).trim())) out.push({ text: run, margin: [0, 0, 0, t.type === "text" ? 2 : 8] }); run = []; };
        for (const k of t.tokens || [{ type: "text", text: t.text }]) if (k.type === "image") { flush(); out.push(image(k, id)); } else run.push(...inline([k]));
        flush(); return out;
      }
      case "list": {
        const items = t.items.map((i) => ({ stack: [...(i.task ? [{ text: i.checked ? "[x]" : "[ ]" }] : []), ...blocks(i.tokens.filter((x) => x.type !== "checkbox"), id)] }));
        return [t.ordered ? { ol: items, start: t.start || 1, margin: [0, 0, 0, 8] } : { ul: items, margin: [0, 0, 0, 8] }];
      }
      case "blockquote": return [{ table: { widths: ["*"], body: [[{ stack: blocks(t.tokens, id), border: [true, false, false, false], margin: [6, 2, 0, 0] }]] },
        layout: { vLineWidth: () => 2, vLineColor: () => "#2c5a4c", hLineWidth: () => 0 }, color: "#5a675f", margin: [0, 0, 0, 8] }];
      case "code": return [{ table: { widths: ["*"], body: [[{ text: txt(t.text), fontSize: 9, preserveLeadingSpaces: true, margin: [4, 4, 4, 4] }]] },
        layout: { hLineWidth: () => 0, vLineWidth: () => 0, fillColor: () => "#eef0ec" }, margin: [0, 0, 0, 10] }];
      case "table": return [{ table: { headerRows: 1, widths: t.header.map(() => "*"), body: [t.header.map((c) => ({ text: inline(c.tokens), bold: true, fillColor: "#e3e7e1" })), ...t.rows.map((r) => r.map((c) => ({ text: inline(c.tokens) })))] },
        layout: { hLineColor: () => "#cdd4cb", vLineColor: () => "#cdd4cb", hLineWidth: () => 0.5, vLineWidth: () => 0.5 }, fontSize: 9.5, margin: [0, 2, 0, 10] }];
      case "hr": return [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: 483, y2: 0, lineWidth: 0.5, lineColor: "#cdd4cb" }], margin: [0, 6, 0, 10] }];
      default: return t.text?.trim() ? [{ text: txt(t.text), margin: [0, 0, 0, 8] }] : [];
    }
  });
}
export function toPdf(item, subtitle) {
  const doc = printer.createPdfKitDocument({
    info: { title: item.title }, pageMargins: [56, 56, 56, 60], defaultStyle: { font: "Roboto", fontSize: 10.5, lineHeight: 1.3 },
    styles: { titel: { fontSize: 21, bold: true, lineHeight: 1.1 }, sub: { fontSize: 10, color: "#5a675f", margin: [0, 4, 0, 18] }, h1: { fontSize: 16, bold: true, margin: [0, 10, 0, 5] },
      h2: { fontSize: 14, bold: true, margin: [0, 10, 0, 4] }, h3: { fontSize: 12, bold: true, margin: [0, 6, 0, 3] }, h4: { fontSize: 10.5, bold: true, margin: [0, 4, 0, 2] }, caption: { fontSize: 9, color: "#5a675f", margin: [0, 3, 0, 0] } },
    pageBreakBefore: (n, next) => n.headlineLevel === 1 && next.length === 0,
    footer: (p, n) => ({ text: `${p} / ${n}`, alignment: "center", fontSize: 8.5, color: "#5a675f", margin: [0, 20, 0, 0] }),
    content: [{ text: txt(item.title), style: "titel" }, { text: subtitle, style: "sub" }, ...blocks(marked.lexer(item.text), item.id)],
  });
  return new Promise((res, rej) => { const parts = []; doc.on("data", (d) => parts.push(d)).on("end", () => res(Buffer.concat(parts))).on("error", rej); doc.end(); });
}
