// Shows a PDF as real pages, with selectable text so you can comment on it. Works on phones too, where browsers can't embed PDFs.
let lib; // pdf.js is large, so it is only loaded when a PDF is opened
const load = (base) => (lib ||= import(base + "pdf.min.mjs").then((m) => { m.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs"; return m; }).catch((x) => { lib = null; throw x; }));

export function createPdfView(url, base) {
  const host = document.createElement("div"); host.className = "pdf"; host.innerHTML = `<p class="muted"><span class="spin"></span>Opening the PDF…</p>`;
  const pages = new Map(); let task, seen, sized, timer, width = 0, closed = false;
  const clear = (p) => { p.run?.cancel(); p.text?.cancel(); p.run = p.text = null; p.job = {}; };
  async function draw(el) {
    const p = pages.get(el); clear(p); const job = p.job;
    const page = await p.doc.getPage(p.n); if (job !== p.job || closed) return;
    const one = page.getViewport({ scale: 1 }); el.style.aspectRatio = `${one.width} / ${one.height}`;
    const scale = el.clientWidth / one.width; if (!scale) return;
    const viewport = page.getViewport({ scale }), sharp = Math.min(devicePixelRatio || 1, 2), canvas = document.createElement("canvas"), text = document.createElement("div");
    canvas.width = Math.round(viewport.width * sharp); canvas.height = Math.round(viewport.height * sharp);
    p.run = page.render({ canvas, viewport, transform: sharp === 1 ? null : [sharp, 0, 0, sharp, 0, 0] }); await p.run.promise; if (job !== p.job) return;
    text.className = "textLayer"; text.style.setProperty("--total-scale-factor", scale); el.replaceChildren(canvas, text);
    p.text = new p.lib.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport }); await p.text.render();
  }
  const show = (el) => draw(el).catch((x) => { if (!/Cancel|Abort/.test(x?.name)) { console.error(x); el.textContent = "This page can't be shown."; } });
  (async () => {
    const m = await load(base); if (closed) return;
    task = m.getDocument({ url, useWasm: false, wasmUrl: new URL(base, location.href).href, standardFontDataUrl: new URL(base, location.href).href });
    const doc = await task.promise, first = (await doc.getPage(1)).getViewport({ scale: 1 }); if (closed) return;
    host.replaceChildren(...Array.from({ length: doc.numPages }, (_, i) => { const el = document.createElement("div"); el.className = "pdfpage"; el.setAttribute("role", "group"); el.setAttribute("aria-label", `Page ${i + 1} of ${doc.numPages}`); el.style.aspectRatio = `${first.width} / ${first.height}`; pages.set(el, { n: i + 1, doc, lib: m, job: {} }); return el; }));
    // Only pages near the screen are drawn; the others are released, so long documents don't fill the memory.
    seen = new IntersectionObserver((list) => { for (const { target: el, isIntersecting: on } of list) { const p = pages.get(el); if (on === !!p.on) continue; p.on = on; if (on) show(el); else { clear(p); el.replaceChildren(); } } }, { rootMargin: "800px", scrollMargin: "800px" });
    sized = new ResizeObserver(() => { const w = host.clientWidth; if (!w || w === width) return; const again = width; width = w; if (again) { clearTimeout(timer); timer = setTimeout(() => { for (const [el, p] of pages) if (p.on) show(el); }, 150); } });
    for (const el of pages.keys()) seen.observe(el); sized.observe(host);
  })().catch((x) => { if (closed) return; console.error(x); host.innerHTML = `<p class="note warn">${x?.name === "PasswordException" ? "This PDF has a password, so it can't be shown here." : "This PDF can't be shown here."} Use ‘Open original’ to view it.</p>`; });
  return { url, host, destroy() { closed = true; clearTimeout(timer); seen?.disconnect(); sized?.disconnect(); for (const p of pages.values()) clear(p); task?.destroy(); } };
}
