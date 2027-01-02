// Rich text editor (TipTap). Storage stays markdown. Build: npm run build → public/editor.js
import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const OPEN = /\[(AANVULLEN|BEWIJS OPHALEN|TO ADD|PROOF NEEDED)\b[^\]]*\]/g;
// Highlight gaps while typing; this doesn't change the text itself.
const OpenSpots = Extension.create({
  name: "openSpots",
  addProseMirrorPlugins: () => [new Plugin({ props: { decorations(state) {
    const found = [];
    state.doc.descendants((n, pos) => {
      if (!n.isTextblock) return;
      const text = n.textBetween(0, n.content.size, undefined, "\ufffc");
      for (const m of text.matchAll(OPEN)) found.push(Decoration.inline(pos + 1 + m.index, pos + 1 + m.index + m[0].length, { class: "open-spot" }));
      return false;
    });
    return DecorationSet.create(state.doc, found);
  } } })],
});
// Passages with a comment that hasn't been sent yet. Only shown on screen, and they move along while you type.
const commentKey = new PluginKey("comments");
const Comments = Extension.create({
  name: "comments",
  addProseMirrorPlugins: () => [new Plugin({
    key: commentKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        set = set.map(tr.mapping, tr.doc); const m = tr.getMeta(commentKey); if (!m) return set;
        if (m.add) return set.add(tr.doc, [Decoration.inline(m.add.from, m.add.to, { class: "commented" }, { id: m.add.id })]);
        return m.clear ? DecorationSet.empty : set.remove(set.find(undefined, undefined, (x) => x.id === m.remove));
      },
    },
    props: { decorations: (state) => commentKey.getState(state) },
  })],
});
export const markComment = (editor, change) => { if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(commentKey, change).setMeta("addToHistory", false)); };

// The markdown writer escapes brackets; for our gap markers that must be undone, or the app won't recognise them.
// &lt; and &amp; also become plain characters again where that can't form HTML. Code is left alone.
const clean = (s) => s.replace(/\\\[(AANVULLEN|BEWIJS OPHALEN|TO ADD|PROOF NEEDED)\b([\s\S]*?)\\?\]/g, (_, k, r) => `[${k}${r.replace(/\\([[\]_*~`])/g, "$1")}]`)
  .replace(/&nbsp;/g, " ").replace(/&lt;(?![a-z/!?])/gi, "<").replace(/(?<=\S.*)&gt;/g, ">").replace(/&amp;(?!#?\w+;)/g, "&");
export const tidy = (s) => s.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((x, i) => (i % 2 ? x : clean(x).replace(/\n{3,}/g, "\n\n"))).join("").trimEnd();

export function createEditor({ lang = "nl", element, markdown, editable, imageUrl, onChange, onState }) {
  const Img = Image.extend({ renderHTML({ HTMLAttributes: a }) { return ["img", { alt: a.alt || "", title: a.title, src: imageUrl(a.src) }]; } });
  const editor = new Editor({
    element, editable, content: markdown, contentType: "markdown", injectCSS: false,
    extensions: [StarterKit.configure({ link: { openOnClick: false, protocols: ["evidence"] }, underline: false, heading: { levels: [1, 2, 3, 4] } }), Img, TableKit.configure({ table: { resizable: false } }), TaskList, TaskItem.configure({ nested: true }), Markdown, OpenSpots, Comments, Placeholder.configure({ placeholder: "Write here yourself, or ask Claude to start" })],
    editorProps: { attributes: { class: "md", "aria-label": "Text", role: "textbox", "aria-multiline": "true", spellcheck: "true", lang } },
    onUpdate: ({ editor }) => onChange(tidy(editor.getMarkdown())),
    onTransaction: ({ editor }) => onState?.(editor),
  });
  return editor;
}
