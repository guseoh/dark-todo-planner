import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { RichScratchpadEditor, type RichScratchpadHandle, type RichAction } from "../components/editor/RichScratchpadEditor";
import { MarkdownPreview } from "../components/editor/MarkdownPreview";
import { SmartTextarea } from "../components/editor/SmartTextarea";
import { EditorFormatToolbar, useEditorWidth } from "../components/editor/EditorFormatToolbar";
import type { ActiveFormatState } from "../components/editor/RichMarkdownEditor";
import { formatKoreanDate, todayKey } from "../lib/date";
import { uncheckedChecklistTitles } from "../lib/editor/checklist";
import { Modal } from "../components/common/Modal";
import type { Memo, MemoInput } from "../types/memo";
import type { Todo, TodoInput } from "../types/todo";
import { requiresRawScratchpadEditing } from "../lib/scratchpadEditorSafety";
import { ApiError, api, jsonBody } from "../lib/api/client";
import { markDraftRecovery, registerRecoveryDraft } from "../lib/desktopSafety";
import { buildSourceDateDivider, formatScratchpadDateHeading, SCRATCHPAD_DRAFT_KEY, isScratchpadRecoveryNeeded, parseScratchpadDraft, type ScratchpadDraft } from "../lib/scratchpadDraft";

type ScratchpadResponse = {
  scratchpad: {
    content: string;
    updatedAt: string | null;
  };
};

type SaveState = "loading" | "saved" | "dirty" | "saving" | "error";
type EditSnapshot = { content: string; start: number; end: number };
type ScratchpadMenu = "memo" | "todo" | "more";

const AUTOSAVE_DELAY_MS = 700;
const SAVE_RETRY_DELAYS = [3000, 10000, 30000];
const MIN_ZOOM = 80;
const MAX_ZOOM = 160;
const ZOOM_STEP = 10;
const ZOOM_STORAGE_KEY = "dark-todo-planner:scratchpad-zoom";
const WRAP_STORAGE_KEY = "dark-todo-planner:scratchpad-wrap";

const readZoom = () => {
  if (typeof window === "undefined") return 100;
  const value = Number(localStorage.getItem(ZOOM_STORAGE_KEY));
  return Number.isFinite(value) && value >= MIN_ZOOM && value <= MAX_ZOOM ? value : 100;
};

const readWrap = () => typeof window === "undefined" || localStorage.getItem(WRAP_STORAGE_KEY) !== "false";
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function ScratchpadPage({ onCreateMemo, onOpenMemo, onAddTodo, onDeleteTodos }: {
  onCreateMemo?: (input: MemoInput) => Promise<Memo | undefined> | Memo | undefined;
  onOpenMemo?: (id: string) => void;
  onAddTodo?: (input: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  onDeleteTodos?: (ids: string[]) => Promise<boolean>;
} = {}) {
  const { width, toggleWidth } = useEditorWidth();
  const [activeFormat, setActiveFormat] = useState<ActiveFormatState>();
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const richEditorRef = useRef<RichScratchpadHandle | null>(null);
  const [sourceMode, setSourceMode] = useState(false);
  const [sourcePreview, setSourcePreview] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuBarRef = useRef<HTMLDivElement | null>(null);
  const historyRef = useRef<EditSnapshot[]>([{ content: "", start: 0, end: 0 }]);
  const historyIndexRef = useRef(0);
  const lastTypingAt = useRef(0);
  const loadedRef = useRef(false);
  const recoveryPendingRef = useRef(false);
  const contentRef = useRef("");
  const savedRef = useRef("");
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [recoveryDraft, setRecoveryDraft] = useState<ScratchpadDraft | null>(null);
  const [showDraftComparison, setShowDraftComparison] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [retryable, setRetryable] = useState(false);
  const retries = useRef({ value: "", count: 0 });
  const [localDraftError, setLocalDraftError] = useState(false);
  const [error, setError] = useState("");
  const [wrap, setWrap] = useState(readWrap);
  const [zoom, setZoom] = useState(readZoom);
  const [selectionStart, setSelectionStart] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const [findResult, setFindResult] = useState({ total: 0, currentIndex: -1 });
  const [replaceText, setReplaceText] = useState("");
  const [openMenu, setOpenMenu] = useState<ScratchpadMenu | null>(null);
  const [memoCopy, setMemoCopy] = useState<{ content: string; title: string; clearAfter: boolean } | null>(null);
  const [memoBusy, setMemoBusy] = useState(false);
  const memoBusyRef = useRef(false);
  const [memoError, setMemoError] = useState("");
  const [checklistTodos, setChecklistTodos] = useState<string[] | null>(null);
  const [creatingTodos, setCreatingTodos] = useState(false);
  const [todoResult, setTodoResult] = useState<{ message: string; ids: string[] } | null>(null);

  const resetHistory = useCallback((value: string) => {
    historyRef.current = [{ content: value, start: 0, end: 0 }];
    historyIndexRef.current = 0;
    lastTypingAt.current = 0;
  }, []);

  const applyContent = useCallback((next: string, recordHistory = true, typing = false) => {
    // Tiptap may initialize before GET resolves: never replace a recoverable draft with an empty editor.
    if (!loadedRef.current || recoveryPendingRef.current) return;
    contentRef.current = next;
    setContent(next);
    if (loadedRef.current && next !== savedRef.current) setSaveState("dirty");
    try {
      localStorage.setItem(SCRATCHPAD_DRAFT_KEY, JSON.stringify({ content: next, savedAt: Date.now() }));
      markDraftRecovery(SCRATCHPAD_DRAFT_KEY, true);
      setLocalDraftError(false);
    } catch { markDraftRecovery(SCRATCHPAD_DRAFT_KEY, false); setLocalDraftError(true); }
    setRecoveryDraft(null);
    if (!recordHistory) return;
    const current = historyRef.current[historyIndexRef.current];
    if (current.content === next) return;
    const editor = editorRef.current;
    const snapshot = { content: next, start: editor?.selectionStart ?? 0, end: editor?.selectionEnd ?? 0 };
    const now = Date.now();
    const nextHistory = historyRef.current.slice(0, historyIndexRef.current + 1);
    if (typing && lastTypingAt.current && now - lastTypingAt.current < 400 && nextHistory.length > 1) nextHistory[nextHistory.length - 1] = snapshot;
    else nextHistory.push(snapshot);
    lastTypingAt.current = typing ? now : 0;
    if (nextHistory.length > 80) nextHistory.shift();
    historyRef.current = nextHistory;
    historyIndexRef.current = nextHistory.length - 1;
  }, []);

  const restoreSelection = useCallback((start: number, end = start) => {
    window.requestAnimationFrame(() => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();
      editor.setSelectionRange(start, end);
      setSelectionStart(start);
      const current = historyRef.current[historyIndexRef.current];
      if (current.content === editor.value) Object.assign(current, { start, end });
    });
  }, []);

  const loadScratchpad = useCallback(async () => {
    setSaveState("loading");
    try {
      const result = await api<ScratchpadResponse>("/api/scratchpad");
      const next = result.scratchpad.content || "";
      const storedDraft = (() => {
        try { return parseScratchpadDraft(localStorage.getItem(SCRATCHPAD_DRAFT_KEY)); }
        catch { return null; }
      })();
      contentRef.current = next;
      savedRef.current = next;
      setContent(next);
      setSourceMode(requiresRawScratchpadEditing(next));
      setSourcePreview(false);
      setSavedContent(next);
      setUpdatedAt(result.scratchpad.updatedAt);
      const recovered = isScratchpadRecoveryNeeded(storedDraft, next) ? storedDraft : null;
      recoveryPendingRef.current = Boolean(recovered);
      setRecoveryDraft(recovered);
      if (storedDraft && storedDraft.content === next) {
        try { localStorage.removeItem(SCRATCHPAD_DRAFT_KEY); } catch { /* no-op */ }
      }
      resetHistory(next);
      loadedRef.current = true;
      setSaveState("saved");
      setError("");
    } catch (err) {
      setSaveState("error");
      setError(err instanceof Error ? err.message : "낙서장을 불러오지 못했습니다.");
    }
  }, [resetHistory]);

  const saveNow = useCallback(async (value = contentRef.current): Promise<boolean> => {
    if (!loadedRef.current) return false;
    // Queue requests to ensure a slower older response can never overwrite newer edits.
    const pending = saveQueueRef.current.then(async () => {
      if (value !== contentRef.current) return false;
      if (value === savedRef.current) {
        setSaveState("saved");
        return true;
      }
      setSaveState("saving");
      try {
        const result = await api<ScratchpadResponse>("/api/scratchpad", {
          method: "PUT", ...jsonBody({ content: value }),
        });
        savedRef.current = result.scratchpad.content;
        setSavedContent(result.scratchpad.content);
        setUpdatedAt(result.scratchpad.updatedAt);
        const latestSaved = contentRef.current === result.scratchpad.content;
        setSaveState(latestSaved ? "saved" : "dirty");
        setError("");
        setRetryable(false);
        if (latestSaved) {
          try { localStorage.removeItem(SCRATCHPAD_DRAFT_KEY); } catch { /* no-op */ }
          markDraftRecovery(SCRATCHPAD_DRAFT_KEY, true);
        }
        return true;
      } catch (err) {
        setSaveState("error");
        setRetryable(!(err instanceof ApiError) || err.status >= 500);
        setError(err instanceof Error ? err.message : "낙서장을 저장하지 못했습니다.");
        return false;
      }
    });
    saveQueueRef.current = pending.then(() => undefined, () => undefined);
    return pending;
  }, []);

  useEffect(() => { void loadScratchpad(); }, [loadScratchpad]);
  useEffect(() => {
    const flush = () => {
      if (!loadedRef.current || recoveryPendingRef.current || contentRef.current === savedRef.current) return true;
      try {
        localStorage.setItem(SCRATCHPAD_DRAFT_KEY, JSON.stringify({ content: contentRef.current, savedAt: Date.now() }));
        markDraftRecovery(SCRATCHPAD_DRAFT_KEY, true);
        return true;
      } catch { markDraftRecovery(SCRATCHPAD_DRAFT_KEY, false); return false; }
    };
    const unregister = registerRecoveryDraft(flush);
    return () => { flush(); unregister(); };
  }, []);
  useEffect(() => {
    const retry = () => {
      if (loadedRef.current && !recoveryPendingRef.current && contentRef.current !== savedRef.current) void saveNow();
    };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [saveNow]);

  useEffect(() => {
    if (!loadedRef.current || content === savedContent) return;
    setSaveState("dirty");
    const timer = window.setTimeout(() => { void saveNow(content); }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [content, saveNow, savedContent]);

  useEffect(() => {
    if (saveState !== "error" || !retryable || !loadedRef.current || recoveryPendingRef.current || content === savedContent) return;
    if (retries.current.value !== content) retries.current = { value: content, count: 0 };
    const delay = SAVE_RETRY_DELAYS[retries.current.count];
    if (delay === undefined) return;
    const timer = window.setTimeout(() => { retries.current.count++; void saveNow(content); }, delay);
    return () => window.clearTimeout(timer);
  }, [content, retryable, saveNow, savedContent, saveState]);

  useEffect(() => {
    try { localStorage.setItem(ZOOM_STORAGE_KEY, String(zoom)); } catch { /* optional preference */ }
  }, [zoom]);

  useEffect(() => {
    try { localStorage.setItem(WRAP_STORAGE_KEY, String(wrap)); } catch { /* optional preference */ }
  }, [wrap]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (content === savedContent) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [content, savedContent]);

  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!menuBarRef.current?.contains(event.target as Node)) setOpenMenu(null);
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  const selection = () => {
    const editor = editorRef.current;
    if (!editor) return { start: 0, end: 0, text: "" };
    return { start: editor.selectionStart, end: editor.selectionEnd, text: content.slice(editor.selectionStart, editor.selectionEnd) };
  };

  const prepareMemo = (selected: boolean, clearAfter = false) => {
    if (!loadedRef.current || recoveryPendingRef.current || !onCreateMemo) return;
    const value = selected ? (sourceMode ? selection().text : richEditorRef.current?.selectedMarkdown() ?? "") : contentRef.current;
    setOpenMenu(null);
    if (!value.trim()) { setMemoError(selected ? "먼저 복사할 내용을 선택하세요." : "낙서장이 비어 있습니다."); return; }
    setMemoError("");
    setMemoCopy({ content: value, title: "", clearAfter });
  };
  const createMemoCopy = async () => {
    if (!memoCopy || !onCreateMemo || memoBusyRef.current) return;
    memoBusyRef.current = true; setMemoBusy(true); setMemoError("");
    try {
      const result = await onCreateMemo({ title: memoCopy.title.trim() || undefined, content: memoCopy.content });
      if (!result) throw new Error("메모를 저장하지 못했습니다.");
      setMemoCopy(null);
      if (memoCopy.clearAfter) {
        clearDocument();
        if (!await saveNow("")) return;
      }
      onOpenMemo?.(result.id);
    } catch (cause) { setMemoError(cause instanceof Error ? cause.message : "메모를 저장하지 못했습니다."); }
    finally { memoBusyRef.current = false; setMemoBusy(false); }
  };

  const createTodos = async (inputs: Array<{ title: string; memo?: string }>) => {
    if (!onAddTodo || creatingTodos || !inputs.length) return;
    setCreatingTodos(true);
    const date = todayKey();
    const ids: string[] = [];
    try {
      for (const input of inputs) {
        const todo = await onAddTodo({ ...input, title: input.title.slice(0, 200), date });
        if (todo) ids.push(todo.id);
      }
    } catch {
      // Keep the IDs of any items created before the failure available for undo.
    } finally {
      setCreatingTodos(false);
      setChecklistTodos(null);
      setTodoResult({ message: `${ids.length}/${inputs.length}개 할 일을 추가했습니다.`, ids });
    }
  };

  const createTodoFromSelection = () => {
    const selected = sourceMode ? selection().text : (richEditorRef.current?.selectedText() ?? "");
    const [title, ...body] = selected.trim().split("\n");
    if (!title) { setTodoResult({ message: "먼저 할 일로 만들 내용을 선택하세요.", ids: [] }); return; }
    void createTodos([{ title, memo: body.join("\n").trim().slice(0, 5000) || undefined }]);
  };

  const replaceSelection = (before: string, after = before, fallback = "텍스트") => {
    if (sourcePreview) setSourcePreview(false);
    if (!sourceMode && richEditorRef.current) {
      const action: RichAction = before === "**" ? "bold" : before === "_" ? "italic" : before === "~~" ? "strike" : before === "[" ? "link" : "code";
      richEditorRef.current.action(action);
      return;
    }
    const { start, end, text } = selection();
    const chosen = text || fallback;
    const next = `${content.slice(0, start)}${before}${chosen}${after}${content.slice(end)}`;
    applyContent(next);
    restoreSelection(start + before.length, start + before.length + chosen.length);
  };

  const prefixSelectedLines = (prefix: string) => {
    if (sourcePreview) setSourcePreview(false);
    if (!sourceMode && richEditorRef.current) {
      const action: RichAction = prefix === "# " ? "h1" : prefix === "## " ? "h2" : prefix === "1. " ? "ordered" : prefix === "- [ ] " ? "task" : prefix === "> " ? "quote" : "bullet";
      richEditorRef.current.action(action);
      return;
    }
    const editor = editorRef.current;
    if (!editor) return;
    const start = content.lastIndexOf("\n", Math.max(0, editor.selectionStart - 1)) + 1;
    const lineEndIndex = content.indexOf("\n", editor.selectionEnd);
    const end = lineEndIndex === -1 ? content.length : lineEndIndex;
    const segment = content.slice(start, end);
    const lines = segment.split("\n");
    const shouldRemove = lines.every((line) => !line.trim() || line.startsWith(prefix));
    const changed = lines.map((line) => {
      if (!line.trim()) return line;
      return shouldRemove && line.startsWith(prefix) ? line.slice(prefix.length) : `${prefix}${line}`;
    }).join("\n");
    const next = `${content.slice(0, start)}${changed}${content.slice(end)}`;
    applyContent(next);
    restoreSelection(start, start + changed.length);
  };

  const formatSelection = (action: RichAction) => {
    if (!sourceMode) { richEditorRef.current?.action(action); return; }
    const prefixes = { h1: "# ", h2: "## ", bullet: "- ", ordered: "1. ", task: "- [ ] ", quote: "> " } as const;
    if (action in prefixes) { prefixSelectedLines(prefixes[action as keyof typeof prefixes]); return; }
    switch (action) {
      case "bold": replaceSelection("**"); break;
      case "italic": replaceSelection("_"); break;
      case "strike": replaceSelection("~~"); break;
      case "code": replaceSelection("`"); break;
      case "codeBlock": replaceSelection("\n```\n", "\n```\n", ""); break;
      case "hr": replaceSelection("\n---\n", "", ""); break;
      case "link": replaceSelection("[", "](https://)", "링크"); break;
    }
  };

  const insertDateDivider = () => {
    const date = todayKey();
    if (!sourceMode) {
      richEditorRef.current?.insertDateSection(formatScratchpadDateHeading(date));
      return;
    }
    const { start } = selection();
    const { nextContent, nextCursor } = buildSourceDateDivider(content, start, date);
    applyContent(nextContent);
    restoreSelection(nextCursor);
  };

  const undo = () => {
    if (!sourceMode) { richEditorRef.current?.undo(); return; }
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current -= 1;
    const next = historyRef.current[historyIndexRef.current];
    lastTypingAt.current = 0;
    applyContent(next.content, false);
    restoreSelection(next.start, next.end);
  };

  const redo = () => {
    if (!sourceMode) { richEditorRef.current?.redo(); return; }
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    historyIndexRef.current += 1;
    const next = historyRef.current[historyIndexRef.current];
    lastTypingAt.current = 0;
    applyContent(next.content, false);
    restoreSelection(next.start, next.end);
  };

  const stepFind = (direction?: "next" | "prev", keepFocus = true) => {
    const keyword = findText.trim();
    const blank = { total: 0, currentIndex: -1 };
    if (!sourceMode) {
      const editor = richEditorRef.current;
      setFindResult((direction ? editor?.findStep(keyword, direction, keepFocus) : editor?.findMatches(keyword)) ?? blank);
      return;
    }
    const editor = editorRef.current;
    if (!keyword || !editor) { setFindResult(blank); return; }
    const matches = [...content.matchAll(new RegExp(escapeRegExp(keyword), "gi"))].map((match) => match.index ?? 0);
    if (!matches.length) { setFindResult(blank); return; }
    let currentIndex = matches.indexOf(editor.selectionStart);
    if (direction) {
      const next = direction === "next"
        ? matches.findIndex((start) => start >= editor.selectionEnd)
        : matches.filter((start) => start + keyword.length <= editor.selectionStart).length - 1;
      currentIndex = next >= 0 ? next : direction === "next" ? 0 : matches.length - 1;
      const start = matches[currentIndex];
      if (keepFocus) editor.setSelectionRange(start, start + keyword.length);
      else restoreSelection(start, start + keyword.length);
      setSelectionStart(start);
    }
    setFindResult({ total: matches.length, currentIndex });
  };
  const stepFindRef = useRef(stepFind);
  stepFindRef.current = stepFind;
  useEffect(() => { if (findOpen) stepFindRef.current(); }, [findOpen, findText, sourceMode, content]);
  const findNext = () => stepFind("next");
  const closeFind = () => {
    setFindOpen(false);
    setReplaceOpen(false);
    if (sourceMode) editorRef.current?.focus();
    else richEditorRef.current?.focus();
  };

  const replaceOne = () => {
    const keyword = findText.trim();
    if (!keyword) return;
    if (!sourceMode) { if (!richEditorRef.current?.replaceOne(keyword, replaceText)) findNext(); return; }
    const { start, end, text } = selection();
    if (text.toLocaleLowerCase("ko") !== keyword.toLocaleLowerCase("ko")) {
      findNext();
      return;
    }
    const next = `${content.slice(0, start)}${replaceText}${content.slice(end)}`;
    applyContent(next);
    restoreSelection(start, start + replaceText.length);
  };

  const replaceAll = () => {
    const keyword = findText.trim();
    if (!keyword) return;
    if (!sourceMode) { richEditorRef.current?.replaceAll(keyword, replaceText); return; }
    const regex = new RegExp(escapeRegExp(keyword), "gi");
    const next = content.replace(regex, replaceText);
    if (next === content) return;
    applyContent(next);
    restoreSelection(0);
  };

  const clearDocument = () => {
    setConfirmClear(false);
    applyContent("");
    setSourceMode(false);
    restoreSelection(0);
  };
  const newDocument = () => { if (content.trim()) setConfirmClear(true); };

  const restoreDraft = (draft: ScratchpadDraft) => {
    recoveryPendingRef.current = false;
    applyContent(draft.content);
    setSourceMode(requiresRawScratchpadEditing(draft.content));
    resetHistory(draft.content);
    setShowDraftComparison(false);
  };
  const discardDraft = () => {
    recoveryPendingRef.current = false;
    setRecoveryDraft(null);
    setShowDraftComparison(false);
    try { localStorage.removeItem(SCRATCHPAD_DRAFT_KEY); } catch { /* no-op */ }
  };

  const openTextFile = async (file?: File) => {
    if (!file) return;
    const text = await file.text();
    applyContent(text);
    setSourceMode(requiresRawScratchpadEditing(text));
    restoreSelection(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const downloadText = () => {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `scratchpad-${new Date().toISOString().slice(0, 10)}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement | HTMLDivElement>) => {
    const command = event.ctrlKey || event.metaKey;
    if (!command) return;
    const key = event.key.toLowerCase();
    if (key === "d" && event.shiftKey) {
      event.preventDefault();
      insertDateDivider();
    } else if (key === "s") {
      event.preventDefault();
      void saveNow(content);
    } else if (key === "f") {
      event.preventDefault();
      setFindOpen(true);
      setReplaceOpen(false);
    } else if (key === "h") {
      event.preventDefault();
      setFindOpen(true);
      setReplaceOpen(true);
    } else if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      undo();
    } else if (key === "y" || (key === "z" && event.shiftKey)) {
      event.preventDefault();
      redo();
    } else if (key === "0") {
      event.preventDefault();
      setZoom(100);
    } else if (key === "+" || key === "=") {
      event.preventDefault();
      setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP));
    } else if (key === "-") {
      event.preventDefault();
      setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP));
    }
  };

  const cursor = useMemo(() => {
    const before = content.slice(0, selectionStart);
    const lines = before.split("\n");
    return { line: lines.length, column: (lines[lines.length - 1]?.length || 0) + 1 };
  }, [content, selectionStart]);

  const saveLabel = saveState === "loading" ? "불러오는 중" : saveState === "saving" ? "저장 중..." : saveState === "dirty" ? "저장 대기" : saveState === "error" ? "저장 오류" : "저장됨";
  const lastSavedLabel = updatedAt ? new Date(updatedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "";

  const menuButtonClass = "ui-button ui-button--ghost ui-button--sm px-2.5 text-xs font-medium text-ui-secondary hover:text-ui-text";
  const menuItemClass = "w-full rounded-md px-2.5 py-1.5 text-left text-xs text-ui-secondary hover:bg-ui-hover hover:text-ui-text";
  const menuPanelClass = "absolute right-0 top-full z-40 mt-1 w-48 rounded-lg border border-ui-divider bg-ui-elevated p-1 shadow-xl";
  const editingUnavailable = !loadedRef.current || Boolean(recoveryDraft);
  const toggleMenu = (menu: ScratchpadMenu) => setOpenMenu((current) => current === menu ? null : menu);
  const closeMenuAndRun = (action: () => void) => {
    setOpenMenu(null);
    if (sourcePreview) setSourcePreview(false);
    action();
  };

  return (
    <section aria-label="낙서장" data-editor-width={width} className="scratchpad-workspace mx-auto flex min-h-[calc(100vh-6.5rem)] w-full flex-col overflow-hidden bg-ui-canvas">
      <header className="scratchpad-heading flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-ui-divider px-3 py-2">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold text-ui-text">낙서장</h1>
          <span role="status" className="text-xs text-ui-muted">{saveLabel}{saveState === "saved" && lastSavedLabel ? ` · ${lastSavedLabel}` : ""}</span>
        </div>
        <div ref={menuBarRef} className="flex flex-wrap items-center gap-1">
          <button type="button" className={menuButtonClass} title="Ctrl+F" onClick={() => { setFindOpen(true); setReplaceOpen(false); setSourcePreview(false); }}>찾기</button>
          {onCreateMemo ? <div className="relative">
            <button type="button" className={menuButtonClass} aria-expanded={openMenu === "memo"} onClick={() => toggleMenu("memo")}>메모로 보내기</button>
            {openMenu === "memo" ? <div className={menuPanelClass}>
              <button type="button" className={menuItemClass} disabled={editingUnavailable} onMouseDown={(event) => event.preventDefault()} onClick={() => prepareMemo(true)}>선택 영역</button>
              <button type="button" className={menuItemClass} disabled={editingUnavailable || !content.trim()} onClick={() => prepareMemo(false)}>전체</button>
            </div> : null}
          </div> : null}
          {onAddTodo ? <div className="relative">
            <button type="button" className={menuButtonClass} aria-expanded={openMenu === "todo"} disabled={editingUnavailable || creatingTodos} onClick={() => toggleMenu("todo")}>Todo로</button>
            {openMenu === "todo" ? <div className={menuPanelClass}>
              <button type="button" className={menuItemClass} onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpenMenu(null); createTodoFromSelection(); }}>선택 영역</button>
              <button type="button" className={menuItemClass} onClick={() => {
                setOpenMenu(null);
                const titles = uncheckedChecklistTitles(content);
                if (titles.length) setChecklistTodos(titles);
                else setTodoResult({ message: "미완료 체크리스트 항목이 없습니다.", ids: [] });
              }}>체크리스트</button>
            </div> : null}
          </div> : null}
          <button type="button" className={menuButtonClass} disabled={sourceMode && requiresRawScratchpadEditing(content)}
            aria-pressed={sourceMode} onClick={() => { setSourcePreview(false); setSourceMode((mode) => !mode); }}>{sourceMode ? "시각 편집" : "원본"}</button>
          {sourceMode ? <button type="button" className={menuButtonClass} aria-pressed={sourcePreview} onClick={() => setSourcePreview((open) => !open)}>
            {sourcePreview ? "원본 편집" : "서식 미리보기"}
          </button> : null}
          <div className="relative">
            <button type="button" className={menuButtonClass} aria-expanded={openMenu === "more"} onClick={() => toggleMenu("more")}>⋯ 더보기</button>
            {openMenu === "more" ? <div className={menuPanelClass}>
              <button type="button" className={menuItemClass} disabled={editingUnavailable} onClick={() => closeMenuAndRun(newDocument)}>새 문서</button>
              <button type="button" className={menuItemClass} disabled={editingUnavailable} onClick={() => closeMenuAndRun(() => fileInputRef.current?.click())}>Markdown / 텍스트 열기</button>
              <button type="button" className={menuItemClass} onClick={() => closeMenuAndRun(downloadText)}>Markdown 다운로드</button>
              <button type="button" className={menuItemClass} disabled={editingUnavailable} onClick={() => closeMenuAndRun(() => { void saveNow(content); })}>지금 저장</button>
              <button type="button" className={menuItemClass} onClick={() => closeMenuAndRun(() => { setFindOpen(true); setReplaceOpen(true); })}>찾기 및 바꾸기</button>
              <button type="button" className={menuItemClass} onClick={() => closeMenuAndRun(() => setWrap((value) => !value))}>자동 줄 바꿈 {wrap ? "✓" : ""}</button>
              <button type="button" className={menuItemClass} onClick={() => closeMenuAndRun(toggleWidth)}>전체 폭 {width === "wide" ? "✓" : ""}</button>
            </div> : null}
          </div>
        </div>
      </header>
      {!sourcePreview ? <EditorFormatToolbar onAction={(action) => { if (!editingUnavailable) formatSelection(action); }} active={sourceMode ? undefined : activeFormat}>
        <button type="button" className="ui-button ui-button--secondary ui-button--sm shrink-0" disabled={editingUnavailable} onClick={insertDateDivider} title="Ctrl+Shift+D">날짜 구분선</button>
      </EditorFormatToolbar> : null}

      {findOpen ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-ui-divider bg-transparent px-3 py-3"
          onKeyDown={(event) => { if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.stopPropagation(); closeFind(); } }}>
          <input autoFocus className="field min-h-8 w-48 py-1 text-xs" value={findText} onChange={(event) => setFindText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); stepFind(event.shiftKey ? "prev" : "next"); } }} placeholder="찾을 내용" aria-label="찾을 내용" />
          {replaceOpen ? <input className="field min-h-8 w-48 py-1 text-xs" value={replaceText} onChange={(event) => setReplaceText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); replaceOne(); } }} placeholder="바꿀 내용" aria-label="바꿀 내용" /> : null}
          {findText.trim() ? <span className="text-xs text-ui-muted" role="status">{findResult.total ? `${Math.max(0, findResult.currentIndex + 1)} / ${findResult.total}` : "결과 없음"}</span> : null}
          <button type="button" className="btn-secondary min-h-8 px-2 py-1 text-xs" onClick={() => stepFind("prev")}>이전 찾기</button>
          <button type="button" className="btn-secondary min-h-8 px-2 py-1 text-xs" onClick={findNext}>다음 찾기</button>
          {replaceOpen ? <button type="button" className="btn-secondary min-h-8 px-2 py-1 text-xs" onClick={replaceOne}>바꾸기</button> : null}
          {replaceOpen ? <button type="button" className="btn-secondary min-h-8 px-2 py-1 text-xs" onClick={replaceAll}>모두 바꾸기</button> : null}
          <button type="button" className="ml-auto min-h-8 rounded px-2 text-xs text-ink-500 hover:bg-ink-800 hover:text-ink-200" onClick={closeFind}>닫기</button>
        </div>
      ) : null}

      {recoveryDraft ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-warning/30 bg-warning/[0.06] px-3 py-2.5" role="status">
          <p className="text-xs text-ink-200">서버 내용과 다른 브라우저 임시 초안이 있습니다. 내용을 비교한 뒤 복원할 수 있습니다.</p>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary text-xs" onClick={() => setShowDraftComparison(true)}>초안 비교</button>
          </div>
        </div>
      ) : null}
      {localDraftError ? <p role="alert" className="shrink-0 border-b border-danger/30 px-3 py-2 text-xs text-danger">브라우저 임시 저장이 불가능합니다. 서버에 저장되기 전에는 페이지를 닫지 마세요.</p> : null}
      {memoError && !memoCopy ? <p role="alert" className="px-3 py-2 text-xs text-danger">{memoError}</p> : null}
      {error ? <div role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-danger/30 bg-danger/[0.08] px-3 py-2 text-xs text-danger"><span>저장 또는 불러오기 실패: {error}</span><button type="button" className="btn-secondary text-xs" onClick={() => void (loadedRef.current ? saveNow() : loadScratchpad())}>{loadedRef.current ? "저장 재시도" : "불러오기 재시도"}</button></div> : null}
      {todoResult ? <div role="status" className="flex items-center gap-2 border-b border-ui-divider px-3 py-2 text-xs">
        <span>{todoResult.message}</span>
        {todoResult.ids.length && onDeleteTodos ? <button type="button" className="btn-secondary text-xs" disabled={creatingTodos} onClick={async () => {
          setCreatingTodos(true);
          try {
            if (await onDeleteTodos(todoResult.ids)) setTodoResult({ message: "추가한 할 일을 휴지통으로 이동했습니다.", ids: [] });
          } finally { setCreatingTodos(false); }
        }}>실행 취소</button> : null}
      </div> : null}

      {sourceMode && requiresRawScratchpadEditing(content) ? (
        <div className="scratchpad-compat-notice" role="note">
          표·HTML 등 원본 보존이 필요한 내용이 있어 안전한 Markdown 원본 편집을 사용합니다.
          제목과 목록은 <strong>서식 미리보기</strong>에서 확인할 수 있으며, 원본은 변환하지 않습니다.
        </div>
      ) : null}
      {sourceMode && sourcePreview ? (
        <div className="scratchpad-source-preview min-h-0 flex-1 overflow-auto px-4 py-5 sm:px-8"
          role="region" aria-label="낙서장 Markdown 서식 미리보기">
          <MarkdownPreview value={content} className="scratchpad-rendered-preview mx-auto w-full break-words" />
        </div>
      ) : sourceMode ? <SmartTextarea
        ref={editorRef}
        value={content}
        onChange={(value) => applyContent(value, true, true)}
        onKeyDown={handleEditorKeyDown}
        onSelect={(event) => {
          const { value, selectionStart: start, selectionEnd: end } = event.currentTarget;
          setSelectionStart(start);
          const current = historyRef.current[historyIndexRef.current];
          if (current.content === value) Object.assign(current, { start, end });
        }}
        onClick={(event) => setSelectionStart(event.currentTarget.selectionStart)}
        spellCheck={false}
        wrap={wrap ? "soft" : "off"}
        disabled={Boolean(recoveryDraft) || saveState === "loading" || (!loadedRef.current && saveState === "error")}
        className="editor-source-width w-full min-h-0 flex-1 resize-none border-0 bg-ui-canvas px-4 py-5 font-mono leading-7 text-ui-text sm:px-8 outline-none selection:bg-accent-500/35 disabled:opacity-60"
        style={{ fontSize: `${Math.round(16 * zoom / 100)}px`, whiteSpace: wrap ? "pre-wrap" : "pre" }}
        aria-label="낙서장 편집기"
      /> : <RichScratchpadEditor ref={richEditorRef} positionKey="scratchpad" onActiveFormatChange={setActiveFormat} markdown={content} onChange={applyContent} readOnly={Boolean(recoveryDraft) || saveState === "loading" || (!loadedRef.current && saveState === "error")} zoom={zoom} wrap={wrap} onShortcut={handleEditorKeyDown} /> }

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-ui-divider bg-ui-canvas px-3 py-1.5 text-[11px] tabular-nums text-ui-muted">
        <div className="flex min-w-0 items-center gap-3">
          <span className={saveState === "error" ? "text-danger" : saveState === "saved" ? "text-ui-muted" : "text-warning"}>{saveLabel}</span>
          {sourceMode && !sourcePreview ? <span className="hidden sm:inline">줄 {cursor.line}, 열 {cursor.column}</span> : null}
          <span className="hidden md:inline">단어 {(content.trim().match(/\S+/g)?.length ?? 0).toLocaleString()}개 · {content.length.toLocaleString()}자</span>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <button type="button" aria-label="축소" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP))}>−</button>
          <button type="button" aria-label="확대율 100%로 초기화" onClick={() => setZoom(100)}>{zoom}%</button>
          <button type="button" aria-label="확대" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP))}>+</button>
          <button type="button" aria-pressed={wrap} onClick={() => setWrap((value) => !value)}>줄 바꿈</button>
          <button type="button" aria-pressed={width === "wide"} onClick={toggleWidth}>{width === "wide" ? "전체 폭" : "가독 폭"}</button>
        </div>
      </div>

      <input ref={fileInputRef} type="file" className="hidden" accept=".txt,.md,text/plain,text/markdown" onChange={(event) => void openTextFile(event.target.files?.[0])} />
      {checklistTodos ? <Modal title="체크리스트를 할 일로 만들기" description={`미완료 항목 ${checklistTodos.length}개를 오늘 할 일로 추가합니다.`} onClose={() => { if (!creatingTodos) setChecklistTodos(null); }}>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={creatingTodos} onClick={() => setChecklistTodos(null)}>취소</button>
          <button type="button" className="btn-primary" disabled={creatingTodos} onClick={() => void createTodos(checklistTodos.map((title) => ({ title })))}>오늘에 추가</button>
        </div>
      </Modal> : null}
      {showDraftComparison && recoveryDraft ? <Modal title="낙서장 초안 비교" size="lg" onClose={() => setShowDraftComparison(false)}>
        <div className="grid gap-3 md:grid-cols-2">
          <section><h3 className="mb-2 text-sm font-semibold">서버 저장본 · {savedContent.length}자 {lastSavedLabel}</h3><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-ui-divider p-2 text-xs">{savedContent}</pre></section>
          <section><h3 className="mb-2 text-sm font-semibold">로컬 초안 · {recoveryDraft.content.length}자 {new Date(recoveryDraft.savedAt).toLocaleTimeString("ko-KR")}</h3><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-ui-divider p-2 text-xs">{recoveryDraft.content}</pre></section>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={discardDraft}>초안 버리기</button>
          <button type="button" className="btn-primary" onClick={() => restoreDraft(recoveryDraft)}>초안 복원</button>
        </div>
      </Modal> : null}
      {confirmClear ? <Modal title="낙서장 비우기" description="낙서장을 비우면 빈 내용이 서버에 자동 저장됩니다." onClose={() => setConfirmClear(false)}>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => setConfirmClear(false)}>취소</button>
          <button type="button" className="btn-secondary text-danger" onClick={clearDocument}>그냥 비우기</button>
          {onCreateMemo ? <button type="button" className="btn-primary" onClick={() => { setConfirmClear(false); prepareMemo(false, true); }}>메모로 보관 후 비우기</button> : null}
        </div>
      </Modal> : null}
      {memoCopy ? <Modal title="낙서장을 메모로 복사" onClose={memoBusy ? () => undefined : () => { setMemoCopy(null); setMemoError(""); }}>
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); void createMemoCopy(); }}>
          <input className="field" aria-label="메모 제목" placeholder="메모 제목 (선택)" maxLength={120} value={memoCopy.title} onChange={event => setMemoCopy(current => current ? { ...current, title: event.target.value } : current)} disabled={memoBusy} />
          <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words border border-ui-divider p-3 text-xs">{memoCopy.content}</pre>
          {memoError ? <p role="alert" className="text-xs text-danger">{memoError}</p> : null}
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={memoBusy} onClick={() => { setMemoCopy(null); setMemoError(""); }}>취소</button><button type="submit" className="btn-primary" disabled={memoBusy}>{memoBusy ? "저장 중…" : "메모 저장"}</button></div>
        </form>
      </Modal> : null}
    </section>
  );
}
