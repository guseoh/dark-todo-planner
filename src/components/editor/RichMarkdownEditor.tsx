import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { openExternalLink } from "../../lib/externalUrl";
import { StarterKit } from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Markdown } from "@tiptap/markdown";
import type { Editor } from "@tiptap/core";

export type RichAction = "h1" | "h2" | "bullet" | "ordered" | "task" | "quote" | "bold" | "italic" | "strike" | "code" | "codeBlock" | "hr" | "link";

export type ActiveFormatState = Record<Exclude<RichAction, "hr">, boolean> & { linkHref?: string };

export type RichMarkdownHandle = {
  focus: () => void;
  selectAll: () => void;
  selectedText: () => string;
  selectedMarkdown: () => string;
  insertMarkdown: (markdown: string) => void;
  insertDateSection: (headingText: string) => void;
  action: (action: RichAction) => void;
  undo: () => void;
  redo: () => void;
  findNext: (query: string) => boolean;
  findStep: (query: string, direction: "next" | "prev", keepFocus?: boolean) => { total: number; currentIndex: number };
  findMatches: (query: string) => { total: number; currentIndex: number };
  replaceOne: (query: string, value: string) => boolean;
  replaceAll: (query: string, value: string) => number;
};

// Keep immutable Tiptap extension configurations stable across editor instances.
// Rebuilding these on every memo selection adds avoidable work to the main thread.
const markdownExtensions = [
  StarterKit.configure({ link: { openOnClick: false, autolink: false } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Markdown,
];

type Match = { from: number; to: number };
type EditorPosition = Match & { markdown: string; scrollTop: number };
const positions = new Map<string, EditorPosition>();
function rememberPosition(key: string, position: EditorPosition) {
  positions.delete(key);
  positions.set(key, position);
  if (positions.size > 30) positions.delete(positions.keys().next().value!);
}
const locate = (editor: Editor, query: string): Match[] => {
  if (!query) return [];
  const matches: Match[] = [];
  const needle = query.toLocaleLowerCase("ko");
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const text = node.text.toLocaleLowerCase("ko");
    let offset = 0;
    while ((offset = text.indexOf(needle, offset)) >= 0) {
      matches.push({ from: pos + offset, to: pos + offset + query.length });
      offset += Math.max(query.length, 1);
    }
  });
  return matches;
};

export const RichMarkdownEditor = forwardRef<RichMarkdownHandle, {
  markdown: string;
  onChange: (markdown: string) => void;
  readOnly?: boolean;
  zoom?: number;
  wrap?: boolean;
  onShortcut?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  variant?: "memo" | "scratchpad";
  onActiveFormatChange?: (state: ActiveFormatState) => void;
  positionKey?: string;
}>(function RichMarkdownEditor({ markdown, onChange, readOnly = false, zoom = 100, wrap = true, onShortcut, variant = "scratchpad", positionKey, onActiveFormatChange }, ref) {
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [linkError, setLinkError] = useState("");
  const onChangeRef = useRef(onChange);
  const lastEmittedRef = useRef<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const positionRef = useRef<EditorPosition | null>(positionKey ? positions.get(positionKey) ?? null : null);
  onChangeRef.current = onChange;
  const editor = useEditor({
    extensions: markdownExtensions,
    content: markdown,
    contentType: "markdown",
    editable: !readOnly,
    immediatelyRender: false,
    editorProps: {
      handleDOMEvents: {
        click: (view, event) => {
          if (!view.editable || event.ctrlKey || event.metaKey) openExternalLink(event);
          return event.defaultPrevented;
        },
      },
      attributes: {
        role: "textbox", "aria-label": variant === "memo" ? "메모 시각 편집기" : "낙서장 편집기",
        "aria-multiline": "true", spellcheck: "false",
        class: "scratchpad-prosemirror outline-none",
      },
    },
    onUpdate: ({ editor: changed }) => {
      const next = changed.getMarkdown();
      lastEmittedRef.current = next;
      onChangeRef.current(next);
    },
  });

  useEffect(() => {
    if (!editor) return;
    // Do not reset selection when React echoes the last editor update.
    if (markdown === lastEmittedRef.current) return;
    if (markdown !== editor.getMarkdown()) {
      editor.commands.setContent(markdown, { contentType: "markdown", emitUpdate: false });
    }
  }, [editor, markdown]);
  useEffect(() => { editor?.setEditable(!readOnly); }, [editor, readOnly]);

  // Position is session-local and bounded. Never restore offsets into changed content.
  useEffect(() => {
    if (!editor || !positionKey) return;
    const node = containerRef.current;
    const saved = positionRef.current;
    const frame = window.requestAnimationFrame(() => {
      if (saved && saved.markdown === editor.getMarkdown() && !editor.isDestroyed) {
        const max = editor.state.doc.content.size;
        if (saved.from >= 0 && saved.to <= max && saved.from <= saved.to) {
          editor.commands.setTextSelection({ from: saved.from, to: saved.to });
          if (node) node.scrollTop = saved.scrollTop;
        }
      }
    });
    let currentMarkdown = editor.getMarkdown();
    const capture = () => {
      if (editor.isDestroyed) return;
      const { from, to } = editor.state.selection;
      const position = { from, to, markdown: currentMarkdown, scrollTop: node?.scrollTop ?? 0 };
      positionRef.current = position;
      rememberPosition(positionKey, position);
    };
    const update = () => { currentMarkdown = editor.getMarkdown(); capture(); };
    editor.on("update", update);
    editor.on("selectionUpdate", capture);
    node?.addEventListener("scroll", capture, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      editor.off("update", update);
      editor.off("selectionUpdate", capture);
      node?.removeEventListener("scroll", capture);
    };
  }, [editor, positionKey]);

  useEffect(() => {
    if (!editor || !onActiveFormatChange) return;
    let previous = "";
    const notify = () => {
      const state: ActiveFormatState = {
        h1: editor.isActive("heading", { level: 1 }), h2: editor.isActive("heading", { level: 2 }),
        bullet: editor.isActive("bulletList"), ordered: editor.isActive("orderedList"), task: editor.isActive("taskList"),
        quote: editor.isActive("blockquote"), bold: editor.isActive("bold"), italic: editor.isActive("italic"),
        strike: editor.isActive("strike"), code: editor.isActive("code"), codeBlock: editor.isActive("codeBlock"),
        link: editor.isActive("link"), linkHref: editor.getAttributes("link").href,
      };
      const signature = JSON.stringify(state);
      if (signature !== previous) { previous = signature; onActiveFormatChange(state); }
    };
    notify();
    editor.on("transaction", notify);
    return () => { editor.off("transaction", notify); };
  }, [editor, onActiveFormatChange]);

  useImperativeHandle(ref, () => {
    const selectedText = () => editor ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, "\n") : "";
    const find = (query: string, direction?: "next" | "prev", keepFocus = false) => {
      if (!editor) return { total: 0, currentIndex: -1 };
      const matches = locate(editor, query);
      if (!matches.length) return { total: 0, currentIndex: -1 };
      const { from, to } = editor.state.selection;
      if (!direction) return { total: matches.length, currentIndex: matches.findIndex((match) => match.from === from && match.to === to) };
      const found = direction === "next" ? matches.findIndex((match) => match.from >= to) : matches.filter((match) => match.to <= from).length - 1;
      const currentIndex = found >= 0 ? found : direction === "next" ? 0 : matches.length - 1;
      const chain = editor.chain();
      if (!keepFocus) chain.focus();
      chain.setTextSelection(matches[currentIndex]).scrollIntoView().run();
      return { total: matches.length, currentIndex };
    };
    return {
    focus: () => { editor?.commands.focus(); },
    selectAll: () => { editor?.chain().focus().selectAll().run(); },
    selectedText,
    selectedMarkdown: () => {
      if (!editor || editor.state.selection.empty) return "";
      try {
        return editor.markdown?.serialize({ type: "doc", content: editor.state.selection.content().content.toJSON() }) || selectedText();
      } catch { return selectedText(); }
    },
    insertMarkdown: (markdown) => {
      const content = editor?.markdown?.parse(markdown).content;
      if (content?.length) editor?.chain().focus().insertContent(content).run();
    },
    insertDateSection: (headingText) => {
      if (!editor) return;
      const { from } = editor.state.selection;
      editor
        .chain()
        .focus()
        .insertContent([
          { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: headingText }] },
          { type: "paragraph" },
          { type: "horizontalRule" },
        ])
        .run();
      const doc = editor.state.doc;
      let targetPos: number | null = null;
      doc.nodesBetween(from, doc.content.size, (node, pos) => {
        if (node.type.name === "horizontalRule" && targetPos === null) {
          const before = pos > 0 ? doc.resolve(pos).nodeBefore : null;
          if (before?.type.name === "paragraph" && before.content.size === 0) {
            targetPos = pos - 1;
          }
          return false;
        }
        return true;
      });
      if (targetPos !== null) {
        editor.commands.setTextSelection(targetPos);
      }
    },
    action: (action) => {
      if (!editor) return;
      const chain = editor.chain().focus(undefined, { scrollIntoView: false });
      switch (action) {
        case "h1": chain.toggleHeading({ level: 1 }).run(); break;
        case "h2": chain.toggleHeading({ level: 2 }).run(); break;
        case "bullet": chain.toggleBulletList().run(); break;
        case "ordered": chain.toggleOrderedList().run(); break;
        case "task": chain.toggleTaskList().run(); break;
        case "quote": chain.toggleBlockquote().run(); break;
        case "bold": chain.toggleBold().run(); break;
        case "italic": chain.toggleItalic().run(); break;
        case "strike": chain.toggleStrike().run(); break;
        case "code": chain.toggleCode().run(); break;
        case "codeBlock": chain.toggleCodeBlock().run(); break;
        case "hr": chain.setHorizontalRule().run(); break;
        case "link": {
          setLinkError("");
          setLinkDraft(editor.getAttributes("link").href ?? "");
          break;
        }
      }
    },
    undo: () => { editor?.chain().focus().undo().run(); },
    redo: () => { editor?.chain().focus().redo().run(); },
    findNext: (query) => find(query, "next").total > 0,
    findStep: find,
    findMatches: (query) => find(query),
    replaceOne: (query, value) => {
      if (!editor || !query) return false;
      const { from, to } = editor.state.selection;
      const selected = editor.state.doc.textBetween(from, to);
      if (selected.toLocaleLowerCase("ko") !== query.toLocaleLowerCase("ko")) return false;
      const transaction = editor.state.tr.insertText(value, from, to);
      editor.view.dispatch(transaction);
      editor.commands.focus();
      return true;
    },
    replaceAll: (query, value) => {
      if (!editor || !query) return 0;
      const matches = locate(editor, query);
      if (!matches.length) return 0;
      const transaction = editor.state.tr;
      for (const match of matches.reverse()) transaction.insertText(value, match.from, match.to);
      editor.view.dispatch(transaction);
      return matches.length;
    },
    };
  }, [editor]);

  const closeLink = () => {
    setLinkDraft(null);
    editor?.commands.focus();
  };
  const applyLink = () => {
    const raw = linkDraft?.trim() ?? "";
    try {
      if (!raw) throw new Error();
      const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error();
      editor?.chain().focus().extendMarkRange("link").setLink({ href: url.href }).run();
      closeLink();
    } catch { setLinkError("올바른 HTTP 또는 HTTPS 링크를 입력해 주세요."); }
  };

  return (
    <div ref={containerRef} className={`scratchpad-rich rich-markdown-editor rich-markdown-editor--${variant} min-h-0 overflow-auto bg-ui-canvas text-ui-text ${variant === "memo" ? "px-3 py-3" : "flex-1 px-4 py-5 sm:px-8"}`}
      onKeyDown={onShortcut} style={{ fontSize: String(16 * zoom / 100) + "px", overflowWrap: wrap ? "anywhere" : "normal" }}>
      {linkDraft !== null && !readOnly ? <div role="group" aria-label="링크 편집" className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-ui-divider bg-ui-surface p-2"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") { event.stopPropagation(); closeLink(); }
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) { event.preventDefault(); applyLink(); }
        }}>
        <input className="field min-w-32 flex-1" type="text" value={linkDraft} autoFocus aria-label="링크 주소" onChange={(event) => { setLinkDraft(event.target.value); setLinkError(""); }} />
        <button className="btn-primary" type="button" onClick={applyLink}>적용</button>
        {editor?.isActive("link") ? <button className="btn-secondary" type="button" onClick={() => { editor.chain().focus().extendMarkRange("link").unsetLink().run(); closeLink(); }}>링크 해제</button> : null}
        <button className="btn-secondary" type="button" onClick={closeLink}>취소</button>
        {linkError ? <p role="alert" className="basis-full text-xs text-danger">{linkError}</p> : null}
      </div> : null}
      <EditorContent editor={editor} />
    </div>
  );
});
