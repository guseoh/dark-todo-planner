import { IconPicker } from "../components/common/IconPicker";
import { IconRenderer } from "../components/common/IconRenderer";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { WorkspaceTabs } from "../components/layout/WorkspaceTabs";
import { useWorkspaceTabs } from "../hooks/useWorkspaceTabs";
import { Ellipsis, FolderKanban, Link2, ListPlus, PanelLeft, Pencil, Pin, PinOff, Plus, Save, Search, Trash2, X } from "lucide-react";
import { EmptyState } from "../components/common/EmptyState";
import { PageHeader } from "../components/common/PageHeader";
import { Button } from "../components/ui/Button";
import { SelectField } from "../components/ui/SelectField";
import { MarkdownEditor } from "../components/editor/MarkdownEditor";
import { MarkdownPreview } from "../components/editor/MarkdownPreview";
import { EditorFormatToolbar, useEditorWidth } from "../components/editor/EditorFormatToolbar";
import { RichMarkdownEditor, type ActiveFormatState, type RichMarkdownHandle } from "../components/editor/RichMarkdownEditor";
import { Modal } from "../components/common/Modal";
import { planningStateLabels } from "../lib/todoLabels";
import { uncheckedChecklistTitles } from "../lib/editor/checklist";
import { requiresRawScratchpadEditing } from "../lib/scratchpadEditorSafety";
import { markDraftRecovery, registerRecoveryDraft } from "../lib/desktopSafety";
import { formatKoreanDate, todayKey } from "../lib/date";
import type { Memo, MemoInput, MemoLinksInput } from "../types/memo";
import type { Project } from "../types/project";
import type { Todo, TodoInput } from "../types/todo";

/* Keep stored legacy colors intact. All newly chosen colors are selectable. */
const memoColors = [
  { label: "중립", value: "#64748b" },
  { label: "파랑", value: "#3b82f6" },
  { label: "보라", value: "#8b5cf6" },
  { label: "초록", value: "#10b981" },
  { label: "노랑", value: "#f59e0b" },
  { label: "분홍", value: "#ec4899" },
  { label: "빨강", value: "#ef4444" },
] as const;
const DRAFT_PREFIX = "dark-todo-planner:memo-draft:";
const safeMemoColor = (color?: string | null) =>
  typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? color : memoColors[0].value;
// Earlier muted palettes remain stored unchanged. Increase their contrast only at render time.
const legacyDisplayColors: Record<string, string> = {
  "#202023": "#3b82f6", "#303034": "#8b5cf6", "#47474c": "#10b981",
  "#1e293b": "#3b82f6", "#3730a3": "#8b5cf6",
};
const memoDisplayColor = (color?: string | null) =>
  legacyDisplayColors[(color || "").toLowerCase()] ?? safeMemoColor(color);
const memoAccentStyle = (color?: string | null): CSSProperties =>
  ({ "--memo-accent": memoDisplayColor(color) }) as CSSProperties;
// Existing unknown but valid colors are not normalized or silently replaced when editing.
const resolveMemoColor = (color?: string | null) => safeMemoColor(color);

type MemoDraft = { title: string; content: string; color: string; icon?: string; pinned: boolean; todoIds?: string[]; projectIds?: string[]; createdMemoId?: string; createId?: string; savedAt: number };

const readDraft = (key: string, initial?: Memo): MemoDraft | null => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as MemoDraft;
    if (!draft || typeof draft.savedAt !== "number") return null;
    // A partial server save can be newer than a still-needed draft.
    if (initial && draft.title === (initial.title ?? "") && draft.content === initial.content && draft.color === resolveMemoColor(initial.color) && (draft.icon ?? initial.icon ?? "") === (initial.icon ?? "") && draft.pinned === initial.pinned && JSON.stringify(draft.todoIds ?? []) === JSON.stringify(initial.todoIds ?? []) && JSON.stringify(draft.projectIds ?? []) === JSON.stringify(initial.projectIds ?? [])) return null;
    return draft;
  } catch {
    return null;
  }
};

const memoDisplayTitle = (memo: Memo) =>
  memo.title || memo.content.split("\n").find((line) => line.trim())?.replace(/^[-#>*\s]+/, "").slice(0, 28) || "제목 없음";

const toggleId = (ids: string[], id: string) => ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];

type MemoFormProps = {
  initial?: Memo;
  submitLabel: string;
  onSubmit: (input: MemoInput) => Memo | undefined | Promise<Memo | undefined>;
  onSaved?: (memo: Memo) => void;
  onSaveLinks: (id: string, input: MemoLinksInput) => unknown | Promise<unknown>;
  onRetryCreatedMemo: (id: string, input: MemoInput) => Memo | undefined | Promise<Memo | undefined>;
  todos: Todo[];
  projects: Project[];
  onCancel?: () => void;
  large?: boolean;
  inline?: boolean;
  onColorPreview?: (memoId: string, color: string) => void;
  onDirtyChange?: (memoId: string, dirty: boolean) => void;
  onOpenTodo?: (id: string) => void;
  onOpenProject?: (id: string) => void;
  onAddTodo: (input: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  onDeleteMemo?: (id: string) => void;
  onChecklist?: (memo: Memo, titles: string[]) => void;
  draftKey: string;
};

function MemoForm({ initial, submitLabel, onSubmit, onSaveLinks, onRetryCreatedMemo, todos, projects, onCancel, onSaved, large = false, inline = false, onColorPreview, onDirtyChange, onOpenTodo, onOpenProject, onAddTodo, onDeleteMemo, onChecklist, draftKey }: MemoFormProps) {
  const initialDraft = useMemo(() => readDraft(draftKey, initial), [draftKey, initial]);
  const [title, setTitle] = useState(initialDraft?.title ?? initial?.title ?? "");
  const [content, setContent] = useState(initialDraft?.content ?? initial?.content ?? "");
  const [color, setColor] = useState(resolveMemoColor(initialDraft?.color ?? initial?.color));
  const [memoIcon, setMemoIcon] = useState(initialDraft?.icon ?? initial?.icon ?? "");
  // Keep the document header and list color in sync with the unsaved form color.
  useEffect(() => {
    onColorPreview?.(initial?.id ?? "new", color);
  }, [initial?.id, color, onColorPreview]);
  const [pinned, setPinned] = useState(initialDraft?.pinned ?? initial?.pinned ?? false);
  const [todoIds, setTodoIds] = useState<string[]>(initialDraft?.todoIds ?? initial?.todoIds ?? []);
  const [projectIds, setProjectIds] = useState<string[]>(initialDraft?.projectIds ?? initial?.projectIds ?? []);
  const createdMemoIdRef = useRef(initialDraft?.createdMemoId || "");
  const createIdRef = useRef(initialDraft?.createId);
  const [linkQuery, setLinkQuery] = useState("");
  const [error, setError] = useState("");
  const [draftSavedAt, setDraftSavedAt] = useState(initialDraft?.savedAt || 0);
  const [draftError, setDraftError] = useState("");
  const draftVersionRef = useRef(0);
  const lastDraftRef = useRef<MemoDraft | null>(null);
  const baselineSignatureRef = useRef(initialDraft ? "" : JSON.stringify({ title, content, color, icon: memoIcon, pinned, todoIds, projectIds }));
  const mountedRef = useRef(true);
  const [savedAt, setSavedAt] = useState(0);
  const changedSinceSaveRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const richEditorRef = useRef<RichMarkdownHandle | null>(null);
  const rawEditorRef = useRef<Pick<RichMarkdownHandle, "action"> | null>(null);
  const [activeFormat, setActiveFormat] = useState<ActiveFormatState>();
  const { width, toggleWidth } = useEditorWidth();
  const [documentNotice, setDocumentNotice] = useState("");
  const [convertingTodo, setConvertingTodo] = useState(false);
  const [sourceMode, setSourceMode] = useState(
    () => requiresRawScratchpadEditing(initialDraft?.content ?? initial?.content ?? ""),
  );
  // Render advanced Markdown as read-only on open; switch to raw source to edit.
  // Never attempt a lossy round-trip of tables, HTML, or math through Tiptap.
  const [sourcePreview, setSourcePreview] = useState(
    () => requiresRawScratchpadEditing(initialDraft?.content ?? initial?.content ?? ""),
  );
  const requiresSource = requiresRawScratchpadEditing(content);
  const showSource = sourceMode || requiresSource;
  const submittingRef = useRef(false);
  const normalizedLinkQuery = linkQuery.trim().toLocaleLowerCase("ko-KR");
  const visibleTodos = useMemo(() => todos.filter((todo) => !todo.archived && (!normalizedLinkQuery || todo.title.toLocaleLowerCase("ko-KR").includes(normalizedLinkQuery))), [todos, normalizedLinkQuery]);
  const visibleProjects = useMemo(() => projects.filter((project) => !normalizedLinkQuery || project.name.toLocaleLowerCase("ko-KR").includes(normalizedLinkQuery)), [projects, normalizedLinkQuery]);

  // An untouched document is not a pending draft. Save rapid unsaved changes
  // synchronously on note switch, even before the debounce interval expires.
  const currentSignature = JSON.stringify({ title, content, color, icon: memoIcon, pinned, todoIds, projectIds });
  changedSinceSaveRef.current = currentSignature !== baselineSignatureRef.current;
  const isDirty = changedSinceSaveRef.current || isSubmitting;
  useEffect(() => { onDirtyChange?.(initial?.id ?? "__new_memo__", isDirty); }, [initial?.id, isDirty, onDirtyChange]);
  lastDraftRef.current = { title, content, color, icon: memoIcon, pinned, todoIds, projectIds,
    createdMemoId: createdMemoIdRef.current || undefined, createId: createIdRef.current, savedAt: Date.now() };
  useEffect(() => {
    mountedRef.current = true;
    const flush = () => {
      if (!changedSinceSaveRef.current || !lastDraftRef.current) return true;
      try {
        localStorage.setItem(draftKey, JSON.stringify({
          ...lastDraftRef.current, createdMemoId: createdMemoIdRef.current || undefined,
          createId: createIdRef.current, savedAt: Date.now(),
        }));
        markDraftRecovery(draftKey, true);
        return true;
      } catch { markDraftRecovery(draftKey, false); return false; }
    };
    const unregister = registerRecoveryDraft(flush);
    return () => { mountedRef.current = false; flush(); unregister(); };
  }, [draftKey]);

  useEffect(() => {
    const version = ++draftVersionRef.current;
    if (!changedSinceSaveRef.current) return undefined;
    const timer = window.setTimeout(() => {
      if (version !== draftVersionRef.current) return;
      const draft: MemoDraft = {
        title, content, color, icon: memoIcon, pinned, todoIds, projectIds,
        createdMemoId: createdMemoIdRef.current || undefined, createId: createIdRef.current, savedAt: Date.now(),
      };
      try {
        localStorage.setItem(draftKey, JSON.stringify(draft));
        markDraftRecovery(draftKey, true);
        setDraftSavedAt(draft.savedAt);
        setDraftError("");
      } catch {
        markDraftRecovery(draftKey, false);
        setDraftError("로컬 초안을 저장하지 못했습니다. 서버 저장 전에는 창을 닫지 마세요.");
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [color, content, draftKey, memoIcon, pinned, title, todoIds, projectIds]);

  const submit = async () => {
    if (submittingRef.current) return;

    const contentValue = content.trim();
    if (!contentValue) { setError("메모 내용을 입력해주세요."); return; }

    submittingRef.current = true;
    setIsSubmitting(true);
    setError("");
    if (!initial && !createdMemoIdRef.current) createIdRef.current ??= crypto.randomUUID();
    const signature = currentSignature;
    const snapshot: MemoDraft = {
      title, content, color, icon: memoIcon, pinned, todoIds, projectIds,
      createdMemoId: createdMemoIdRef.current || undefined, createId: createIdRef.current, savedAt: Date.now(),
    };
    // Write a synchronous recovery snapshot before any network request.
    draftVersionRef.current += 1;
    try {
      localStorage.setItem(draftKey, JSON.stringify(snapshot));
      setDraftSavedAt(snapshot.savedAt);
    } catch { setDraftError("로컬 초안을 저장하지 못했습니다. 서버 저장 실패 시 창을 닫지 마세요."); }
    try {
      const input: MemoInput = { title: title.trim() || undefined, content: contentValue, color, icon: memoIcon, pinned };
      let saved = !initial && createdMemoIdRef.current
        ? await onRetryCreatedMemo(createdMemoIdRef.current, input)
        : await onSubmit({ ...input, createId: initial ? undefined : createIdRef.current });
      if (!initial && saved && !createdMemoIdRef.current && (
        saved.content !== input.content || (saved.title ?? "") !== (input.title ?? "") ||
        resolveMemoColor(saved.color) !== color || (saved.icon ?? "") !== memoIcon || saved.pinned !== pinned
      )) saved = await onRetryCreatedMemo(saved.id, input);
      if (!saved) { setError("메모를 저장하지 못했습니다. 내용을 유지했으니 다시 시도하세요."); return; }
      if (!initial) {
        createdMemoIdRef.current = saved.id;
      }
      if (JSON.stringify([todoIds, projectIds]) !== JSON.stringify([saved.todoIds, saved.projectIds])) {
        await onSaveLinks(saved.id, { todoIds, projectIds });
      }
      if (!mountedRef.current) return;
      baselineSignatureRef.current = signature;
      if (currentSignatureRef.current !== signature) return;
      changedSinceSaveRef.current = false;
      draftVersionRef.current += 1;
      try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
      markDraftRecovery(draftKey, true);
      setDraftSavedAt(0);
      setError("");
      setSavedAt(Date.now());
      onSaved?.(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "메모 또는 연결 항목 저장에 실패했습니다. 내용을 유지했습니다.");
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };
  const currentSignatureRef = useRef(currentSignature);
  currentSignatureRef.current = currentSignature;
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    if (!changedSinceSaveRef.current || !content.trim() || isSubmitting || error) return;
    const timer = window.setTimeout(() => void submitRef.current(), initial ? 800 : 1200);
    return () => window.clearTimeout(timer);
  }, [content, currentSignature, error, initial?.id, isSubmitting]);
  useEffect(() => {
    if (!initial || submittingRef.current || changedSinceSaveRef.current || !lastDraftRef.current) return;
    if (JSON.stringify([todoIds, projectIds]) === JSON.stringify([initial.todoIds, initial.projectIds])) return;
    const draft = lastDraftRef.current;
    baselineSignatureRef.current = JSON.stringify({
      title: draft.title, content: draft.content, color: draft.color, icon: draft.icon,
      pinned: draft.pinned, todoIds: initial.todoIds, projectIds: initial.projectIds,
    });
    setTodoIds(initial.todoIds);
    setProjectIds(initial.projectIds);
  }, [initial, projectIds, todoIds]);

  const createTodo = async () => {
    if (convertingTodo || !content.trim()) return;
    setConvertingTodo(true);
    try {
      const saved = await onAddTodo({
        title: (title.trim() || content.trim().split("\n")[0]).slice(0, 200), memo: content.slice(0, 5000), date: todayKey(),
      });
      if (saved) setTodoIds((current) => Array.from(new Set([...current, saved.id])));
      setDocumentNotice(saved ? "오늘 할 일을 만들었습니다." : "할 일을 만들지 못했습니다.");
    } catch { setDocumentNotice("할 일을 만들지 못했습니다."); }
    finally { setConvertingTodo(false); }
  };
  const checklistTitles = uncheckedChecklistTitles(content);

  return (
    <form onSubmit={(event) => { event.preventDefault(); void submit(); }} className={inline ? "memo-document-form" : "space-y-3"}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          void submit();
        }
      }}>
      <div className="flex min-w-0 items-center gap-2.5">
        <IconPicker compact value={memoIcon} onChange={setMemoIcon} color={memoDisplayColor(color)} name={title || "메모"} triggerLabel={memoIcon ? "메모 아이콘 변경" : "메모 아이콘 추가"} />
        <label className="memo-document-title-label flex-1"><span className="sr-only">제목</span><input className="memo-document-title-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="메모 제목" autoFocus={!initial} /></label>
        <span className="shrink-0 text-xs text-ui-muted" role="status">{isSubmitting ? "저장 중…" : error ? "저장 오류" : isDirty ? "저장 대기" : "저장됨"}</span>
        <details className="relative shrink-0">
          <summary className="ui-icon-button list-none" aria-label="문서 작업"><Ellipsis size={17} /></summary>
          <div className="absolute right-0 top-full z-20 grid min-w-44 gap-1 rounded border border-ui-divider bg-ui-elevated p-2 shadow-xl">
            <button className="btn-secondary text-xs" type="button" disabled={convertingTodo || !content.trim()} onClick={() => void createTodo()}>할 일로 만들기</button>
            {initial && checklistTitles.length ? <button className="btn-secondary text-xs" type="button" disabled={isDirty} onClick={() => onChecklist?.(initial, checklistTitles)}>체크리스트 {checklistTitles.length}개를 할 일로</button> : null}
            <button className="btn-secondary text-xs" type="button" onClick={() => {
              void navigator.clipboard.writeText(content).then(() => setDocumentNotice("Markdown을 복사했습니다."), () => setDocumentNotice("Markdown을 복사하지 못했습니다."));
            }}>Markdown 복사</button>
            <button className="btn-secondary text-xs" type="button" onClick={() => (showSource ? rawEditorRef : richEditorRef).current?.action("hr")}>구분선 삽입</button>
            <button className="btn-secondary text-xs" type="button" aria-pressed={width === "wide"} onClick={toggleWidth}>전체 폭 전환</button>
            {initial && onDeleteMemo ? <button className="btn-secondary text-xs text-danger" type="button" disabled={isSubmitting} onClick={() => onDeleteMemo(initial.id)}>삭제</button> : null}
          </div>
        </details>
      </div>
      {documentNotice ? <p role="status" className="text-xs text-ui-muted">{documentNotice}</p> : null}
      <div className={inline ? "memo-document-metadata border-b border-ui-divider pb-2" : "flex flex-wrap items-center justify-between gap-2 border-b border-ui-divider pb-2"}>
        <div role="group" aria-label="메모 색상 선택" className="memo-color-picker flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-ui-muted">색상</span>
          {memoColors.map((item) => (
            <button key={item.value} type="button" aria-label={item.label}
              aria-pressed={color.toLowerCase() === item.value.toLowerCase()}
              title={item.label} disabled={isSubmitting} onClick={() => setColor(item.value)}
              className="memo-color-swatch" style={{ backgroundColor: item.value }} />
          ))}
          {!memoColors.some((item) => item.value.toLowerCase() === color.toLowerCase()) ? (
            <button type="button" className="memo-color-swatch" style={{ backgroundColor: memoDisplayColor(color) }}
              aria-label="기존 메모 색상" aria-pressed={true} title="기존 메모 색상 유지" />
          ) : null}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <label className="flex min-h-8 cursor-pointer items-center gap-1.5 rounded px-2 text-xs font-medium text-ink-300 hover:bg-ui-hover">
            <input type="checkbox" checked={pinned} disabled={isSubmitting} onChange={(event) => setPinned(event.target.checked)} className="h-3.5 w-3.5 accent-accent-500" />
            고정
          </label>
          <button type="button" className="memo-rich-toolbar__source" onClick={toggleWidth} aria-pressed={width === "wide"}>전체 폭</button>
          {showSource ? <button type="button" className="memo-rich-toolbar__source" onClick={() => setSourcePreview((value) => !value)}
            aria-label={sourcePreview ? "Markdown 원본 편집" : "Markdown 서식 미리보기"}>{sourcePreview ? "원본 편집" : "서식 미리보기"}</button> : null}
          {!requiresSource ? <button type="button" className="memo-rich-toolbar__source" aria-pressed={showSource}
            title="Markdown 원본과 Tiptap 편집 전환"
            onClick={() => { setSourcePreview(false); setSourceMode((value) => !value); }}>
            {showSource ? "시각 편집" : "원본"}
          </button> : null}
        </div>
      </div>

      <section aria-label="메모 내용" data-editor-width={width} className={inline ? "memo-edit-section memo-edit-section--inline space-y-2" : "memo-edit-section space-y-2"}>
        {!(showSource && sourcePreview) ? <EditorFormatToolbar active={showSource ? undefined : activeFormat}
          onAction={(action) => (showSource ? rawEditorRef : richEditorRef).current?.action(action)} /> : null}
        {requiresSource ? (
          <p className="memo-rich-compat" role="note">표·HTML·수식 등의 원본 보존을 위해 Markdown으로 편집합니다.</p>
        ) : null}
        {showSource && sourcePreview ? (
          <div className="memo-advanced-preview" aria-label="메모 Markdown 서식 미리보기">
            <MarkdownPreview value={content} />
          </div>
        ) : showSource ? (
          <MarkdownEditor positionKey={draftKey} formatRef={rawEditorRef} className="editor-source-width" value={content} onChange={setContent} placeholder="- 떠오른 생각을 적어두세요"
            textareaClassName={large ? "min-h-[300px] max-h-[55vh]" : "min-h-36"} />
        ) : (
          <RichMarkdownEditor ref={richEditorRef} variant="memo" positionKey={draftKey} markdown={content} onChange={setContent} onActiveFormatChange={setActiveFormat} />
        )}
      </section>

      {todoIds.length || projectIds.length ? <div className="flex flex-wrap gap-2" aria-label="연결된 항목">
        {todoIds.map((id) => <span key={id} className="inline-flex items-center gap-1 rounded border border-ui-divider px-2 py-1 text-xs">
          <button type="button" disabled={!onOpenTodo} onClick={() => onOpenTodo?.(id)}>{todos.find((todo) => todo.id === id)?.title ?? "할 일"}</button>
          <button type="button" aria-label="할 일 연결 해제" onClick={() => setTodoIds((values) => values.filter((value) => value !== id))}><X size={12} /></button>
        </span>)}
        {projectIds.map((id) => <span key={id} className="inline-flex items-center gap-1 rounded border border-ui-divider px-2 py-1 text-xs">
          <button type="button" disabled={!onOpenProject} onClick={() => onOpenProject?.(id)}>{projects.find((project) => project.id === id)?.name ?? "프로젝트"}</button>
          <button type="button" aria-label="프로젝트 연결 해제" onClick={() => setProjectIds((values) => values.filter((value) => value !== id))}><X size={12} /></button>
        </span>)}
      </div> : null}
      <details className="border-t border-ui-divider py-3">
        <summary className="cursor-pointer list-none text-xs font-bold text-ink-300">
          <span className="inline-flex items-center gap-2"><Link2 size={14} className="text-accent-300" />연결 추가</span>
        </summary>
        <div className="mt-3 space-y-2">
          <input className="field" value={linkQuery} onChange={(event) => setLinkQuery(event.target.value)} placeholder="연결할 Todo 또는 프로젝트 검색" />
          <div className="grid gap-2 md:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[11px] font-bold text-ink-500">Todo</p>
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-md bg-ink-950/45 p-1.5">
                {visibleTodos.length ? visibleTodos.map((todo) => (
                  <label key={todo.id} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs text-ink-300 hover:bg-ink-800/70">
                    <input type="checkbox" checked={todoIds.includes(todo.id)} disabled={isSubmitting} onChange={() => setTodoIds((current) => toggleId(current, todo.id))} className="mt-0.5 h-4 w-4 accent-accent-500" />
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink-200">{todo.title}</span><span className="text-ink-500">{todo.date === "9999-12-31" ? planningStateLabels[todo.planningState] : todo.date}</span></span>
                  </label>
                )) : <p className="px-2 py-3 text-center text-xs text-ink-600">연결할 Todo가 없습니다.</p>}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-[11px] font-bold text-ink-500">프로젝트</p>
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-md bg-ink-950/45 p-1.5">
                {visibleProjects.length ? visibleProjects.map((project) => (
                  <label key={project.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs text-ink-300 hover:bg-ink-800/70">
                    <input type="checkbox" checked={projectIds.includes(project.id)} disabled={isSubmitting} onChange={() => setProjectIds((current) => toggleId(current, project.id))} className="h-4 w-4 accent-accent-500" />
                    <span className="min-w-0 flex-1 truncate font-semibold text-ink-200">{project.name}{project.archived ? " · 보관됨" : ""}</span>
                  </label>
                )) : <p className="px-2 py-3 text-center text-xs text-ink-600">연결할 프로젝트가 없습니다.</p>}
              </div>
            </div>
          </div>
        </div>
      </details>

      <div className="flex min-h-5 flex-wrap items-center justify-between gap-3" aria-live="polite">
        {error ? <p role="alert" className="text-xs text-danger">{error}</p> : <span />}
        {draftError ? <p role="alert" className="text-xs text-danger">{draftError}</p> : null}
        {draftSavedAt && !draftError && changedSinceSaveRef.current ? <p className="text-xs text-ink-400">로컬 초안 저장 · 서버 저장 대기</p> : null}
        {savedAt && !changedSinceSaveRef.current ? <p className="text-xs text-ink-400">저장됨 · {new Date(savedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}</p> : null}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-ink-700/60 pt-3">
        {onCancel ? <button type="button" className="btn-secondary" onClick={onCancel} disabled={isSubmitting}><X size={15} />취소</button> : null}
        <button type="submit" className="btn-primary" disabled={isSubmitting} aria-busy={isSubmitting}>{initial ? <Save size={15} /> : <Plus size={15} />}{isSubmitting ? "저장 중..." : submitLabel}</button>
      </div>
    </form>
  );
}

/** Scan-friendly excerpt; the full original Markdown is available in the reading pane. */
const memoExcerpt = (markdown: string) => markdown
  .replace(/```[\s\S]*?```/g, " [코드 블록] ")
  .replace(/!\[[^\]]*\]\([^)]+\)/g, "[이미지]")
  .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
  .replace(/(?:^|\n)\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+|>\s+)/g, " ")
  .replace(/[`*_~]/g, "")
  .replace(/\s+/g, " ")
  .trim();

const MemoCard = memo(function MemoCard({ memo, selected, colorPreview, onSelect, onDelete, onTogglePin, onEdit, onCreateTodo, onCreateChecklistTodos }: {
  memo: Memo;
  selected: boolean;
  colorPreview?: string;
  onSelect: (memo: Memo) => void;
  onDelete: (id: string) => unknown | Promise<unknown>;
  onTogglePin: (id: string) => unknown | Promise<unknown>;
  onEdit: (memo: Memo) => void;
  onCreateTodo: (memo: Memo) => void | Promise<void>;
  onCreateChecklistTodos: (memo: Memo, titles: string[]) => void | Promise<void>;
}) {
  const displayTitle = memoDisplayTitle(memo);
  const checklistTitles = uncheckedChecklistTitles(memo.content);
  const menuRef = useRef<HTMLDetailsElement | null>(null);
  const closeActions = () => { if (menuRef.current) menuRef.current.open = false; };
  const confirmDelete = () => {
    closeActions();
    void onDelete(memo.id);
  };
  return (
    <article className="memo-note group min-w-0" data-selected={selected ? "true" : "false"} style={memoAccentStyle(colorPreview ?? memo.color)}>
      <div className="memo-note__body">
        <div className="memo-note__top">
          <button type="button" className="memo-note__title-button" onClick={() => onSelect(memo)}
            aria-label={`${displayTitle} 열기`} aria-pressed={selected}>
            <span className="memo-note__title-line">
              {memo.icon ? <IconRenderer icon={memo.icon} color={memoDisplayColor(colorPreview ?? memo.color)} name={displayTitle} className="h-5 w-5 border-0 bg-transparent" /> : null}
              {memo.pinned ? <Pin size={14} className="memo-note__pin" aria-label="고정된 메모" /> : null}
              <h3 className="memo-note__title" title={displayTitle}>{displayTitle}</h3>
            </span>
            <span className="memo-note__date">{formatKoreanDate(memo.updatedAt, "yyyy.MM.dd 수정")}</span>
          </button>
          <details ref={menuRef} className="memo-actions"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeActions();
                menuRef.current?.querySelector<HTMLElement>("summary")?.focus();
              }
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) closeActions();
            }}>
            <summary className="memo-actions__trigger" title="메모 작업" aria-label={`${displayTitle} 메모 더보기`}>
              <Ellipsis size={17} aria-hidden="true" />
            </summary>
            <div className="memo-actions__panel" role="group" aria-label={`${displayTitle} 메모 작업`}>
              <button type="button" onClick={() => { closeActions(); onEdit(memo); }}>
                <Pencil size={15} aria-hidden="true" />수정
              </button>
              <button type="button" onClick={() => { closeActions(); void onTogglePin(memo.id); }}>
                {memo.pinned ? <PinOff size={15} aria-hidden="true" /> : <Pin size={15} aria-hidden="true" />}
                {memo.pinned ? "고정 해제" : "메모 고정"}
              </button>
              <button type="button" onClick={() => { closeActions(); void onCreateTodo(memo); }}>
                <ListPlus size={15} aria-hidden="true" />Todo로 만들기
              </button>
              <div className="memo-actions__separator" role="separator" />
              <button type="button" className="memo-actions__danger" onClick={confirmDelete}>
                <Trash2 size={15} aria-hidden="true" />삭제
              </button>
            </div>
          </details>
        </div>
        <div className="memo-note__preview" onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("a")) return;
          onSelect(memo);
        }} title="메모 열기">
          <p className="memo-note__excerpt text-[13px] leading-[1.65] text-ui-secondary">{memoExcerpt(memo.content)}</p>
        </div>
        {memo.todoIds.length || memo.projectIds.length ? (
          <div className="memo-note__links">
            {memo.todoIds.length ? <span><ListPlus size={12} aria-hidden="true" />Todo {memo.todoIds.length}</span> : null}
            {memo.projectIds.length ? <span><FolderKanban size={12} aria-hidden="true" />프로젝트 {memo.projectIds.length}</span> : null}
          </div>
        ) : null}
        {checklistTitles.length ? (
          <button type="button" className="memo-note__checklist-action" onClick={() => void onCreateChecklistTodos(memo, checklistTitles)}>
            <ListPlus size={13} aria-hidden="true" />체크리스트 {checklistTitles.length}개를 Todo로
          </button>
        ) : null}
      </div>
    </article>
  );
});

export function MemoPage({ memos, todos, projects, focusedMemoId, onSearchTargetOpened, onAdd, onUpdate, onUpdateLinks, onDelete, onTogglePin, onAddTodo, onOpenTodo, onOpenProject }: {
  memos: Memo[];
  todos: Todo[];
  projects: Project[];
  focusedMemoId?: string | null;
  onSearchTargetOpened?: () => void;
  onAdd: (input: MemoInput) => Memo | undefined | Promise<Memo | undefined>;
  onUpdate: (id: string, input: MemoInput) => Memo | undefined | Promise<Memo | undefined>;
  onUpdateLinks: (id: string, input: MemoLinksInput) => unknown | Promise<unknown>;
  onDelete: (id: string) => unknown | Promise<unknown>;
  onTogglePin: (id: string) => unknown | Promise<unknown>;
  onAddTodo: (input: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  onOpenTodo?: (id: string) => void;
  onOpenProject?: (id: string) => void;
}) {
  const NEW_MEMO = "__new_memo__";
  const { opened, activeId, closed, open: openTab, close: closeTab, showList, reopen, replace } = useWorkspaceTabs("memo");
  const creating = activeId === NEW_MEMO;
  const availableIds = [...memos.map((memo) => memo.id), NEW_MEMO];
  const [colorPreviews, setColorPreviews] = useState<Record<string, string>>({});
  const [dirtyTabs, setDirtyTabs] = useState<ReadonlySet<string>>(new Set());
  const [split, setSplit] = useState(() => {
    try { return localStorage.getItem("dark-todo-planner:memo-split") === "1"; } catch { return false; }
  });
  const listScrollTop = useRef(0);
  const attachList = useCallback((node: HTMLElement | null) => { if (node) node.scrollTop = listScrollTop.current; }, []);
  const [sort, setSort] = useState<"updated" | "title" | "created">("updated");
  const [filterColor, setFilterColor] = useState("");
  const [filterProject, setFilterProject] = useState("");
  const [checklist, setChecklist] = useState<{ memo: Memo; titles: string[] } | null>(null);
  const [converting, setConverting] = useState(false);
  const updateDirty = useCallback((id: string, dirty: boolean) => {
    setDirtyTabs((current) => {
      if (current.has(id) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const closeMemoTab = (id: string) => {
    closeTab(id);
    setColorPreviews((current) => {
      const next = { ...current };
      delete next[id === NEW_MEMO ? "new" : id];
      return next;
    });
  };
  const openedMemos = opened.flatMap((id) => {
    if (id === NEW_MEMO) return [{ id, title: "새 메모", color: memoDisplayColor(colorPreviews.new), icon: undefined, dirty: dirtyTabs.has(id) }];
    const memo = memos.find((item) => item.id === id);
    return memo ? [{ id, title: memoDisplayTitle(memo), color: memoDisplayColor(colorPreviews[id] ?? memo.color), icon: memo.icon, dirty: dirtyTabs.has(id) }] : [];
  });
  const handleColorPreview = useCallback((id: string, nextColor: string) => {
    setColorPreviews((current) => current[id] === nextColor
      ? current : { ...current, [id]: nextColor });
  }, []);
  const [searchQuery, setSearchQuery] = useState("");
  const [memoView, setMemoView] = useState<"all" | "pinned" | "linked">("all");
  useEffect(() => {
    if (!focusedMemoId) return;
    if (focusedMemoId === NEW_MEMO) { openTab(NEW_MEMO); onSearchTargetOpened?.(); return; }
    const memo = memos.find((item) => item.id === focusedMemoId);
    if (memo) {
      openTab(memo.id);
      onSearchTargetOpened?.();
    }
  }, [focusedMemoId, memos, onSearchTargetOpened, openTab]);
  const [conversionMessage, setConversionMessage] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const showSaved = (memo: Memo) => {
    // The server response now owns the saved color. Do not retain an older draft override.
    setColorPreviews((current) => {
      if (!("new" in current) && !(memo.id in current)) return current;
      const next = { ...current };
      delete next.new;
      delete next[memo.id];
      return next;
    });
    if (creating) { replace(NEW_MEMO, memo.id); updateDirty(NEW_MEMO, false); }
    setSaveMessage("메모를 서버에 저장했습니다.");
  };
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase("ko-KR");
  const todosById = useMemo(() => new Map(todos.map((todo) => [todo.id, todo.title])), [todos]);
  const projectsById = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects]);
  const filteredMemos = useMemo(() => memos.filter((memo) => {
    if (filterColor && resolveMemoColor(memo.color).toLowerCase() !== filterColor) return false;
    if (filterProject && !memo.projectIds.includes(filterProject)) return false;
    if (memoView === "pinned" && !memo.pinned) return false;
    if (memoView === "linked" && !memo.todoIds.length && !memo.projectIds.length) return false;
    if (!normalizedQuery) return true;
    const linkedNames = [...memo.todoIds.map((id) => todosById.get(id) || ""), ...memo.projectIds.map((id) => projectsById.get(id) || "")];
    return [memo.title || "", memo.content, ...linkedNames].join("\n").toLocaleLowerCase("ko-KR").includes(normalizedQuery);
  }).sort((left, right) => sort === "title" ? memoDisplayTitle(left).localeCompare(memoDisplayTitle(right), "ko")
    : sort === "created" ? right.createdAt.localeCompare(left.createdAt) : right.updatedAt.localeCompare(left.updatedAt)),
  [memos, memoView, normalizedQuery, todosById, projectsById, filterColor, filterProject, sort]);
  const pinnedMemos = filteredMemos.filter((memo) => memo.pinned);
  const normalMemos = filteredMemos.filter((memo) => !memo.pinned);
  // Filtering the list does not change an explicitly opened document.
  const selectedMemo = memos.find((memo) => memo.id === activeId) ?? null;
  // Let the selected row update immediately. Reconstructing a Tiptap document
  // may be expensive for long Markdown; defer that work without editing a stale note.
  const deferredMemo = useDeferredValue(selectedMemo);
  const switchingMemo = !creating && selectedMemo?.id !== deferredMemo?.id;
  const selectMemo = useCallback((memo: Memo) => openTab(memo.id), [openTab]);

  useEffect(() => {
    if (!conversionMessage) return undefined;
    const timer = window.setTimeout(() => setConversionMessage(""), 3500);
    return () => window.clearTimeout(timer);
  }, [conversionMessage]);

  const createTodoFromMemo = useCallback(async (memo: Memo) => {
    const title = memoDisplayTitle(memo);
    const todo = await onAddTodo({ title, memo: memo.content, date: todayKey() });
    if (todo) await onUpdateLinks(memo.id, { todoIds: Array.from(new Set([...memo.todoIds, todo.id])), projectIds: memo.projectIds });
    setConversionMessage(todo ? `“${title}” Todo를 만들고 메모와 연결했습니다.` : "Todo를 만들지 못했습니다.");
  }, [onAddTodo, onUpdateLinks]);

  const createChecklistTodos = useCallback(async (memo: Memo, titles: string[]) => {
    if (!titles.length) return;
    const createdIds: string[] = [];
    for (const title of titles) {
      const todo = await onAddTodo({ title, memo: memo.title ? `원본 메모: ${memo.title}` : "메모 체크리스트에서 생성", date: todayKey() });
      if (todo) createdIds.push(todo.id);
    }
    if (createdIds.length) await onUpdateLinks(memo.id, { todoIds: Array.from(new Set([...memo.todoIds, ...createdIds])), projectIds: memo.projectIds });
    setConversionMessage(`${createdIds.length}/${titles.length}개 Todo를 만들고 메모와 연결했습니다.`);
  }, [onAddTodo, onUpdateLinks]);

  const renderCard = (note: Memo) => <MemoCard key={note.id} memo={note}
    selected={!creating && selectedMemo?.id === note.id} colorPreview={colorPreviews[note.id]}
    onSelect={selectMemo} onDelete={onDelete} onTogglePin={onTogglePin} onEdit={selectMemo}
    onCreateTodo={createTodoFromMemo} onCreateChecklistTodos={(memo, titles) => setChecklist({ memo, titles })} />;
  const hasEditor = creating || Boolean(selectedMemo);
  const editorCallbacks = {
    onOpenTodo, onOpenProject, onDirtyChange: updateDirty, onColorPreview: handleColorPreview, onSaved: showSaved, onAddTodo,
    onDeleteMemo: (id: string) => { void onDelete(id); closeMemoTab(id); },
    onChecklist: (memo: Memo, titles: string[]) => setChecklist({ memo, titles }),
  };

  return (
    <div className="page-shell memo-page memo-page--workspace">
      <PageHeader title="메모"
        meta={`전체 ${memos.length}개`}
        actions={<><button className="btn-secondary hidden xl:inline-flex" type="button" aria-pressed={split} onClick={() => {
          try { localStorage.setItem("dark-todo-planner:memo-split", split ? "0" : "1"); } catch { /* Optional preference. */ }
          setSplit(!split);
        }}><PanelLeft size={15} />목록 패널</button><Button variant="secondary" className="memo-action-button" onClick={() => openTab(NEW_MEMO)}><Plus size={16} aria-hidden="true" />새 메모</Button></>}
      />
      {conversionMessage ? <div className="rounded-md border border-success/30 bg-success/10 px-3 py-2 text-xs font-semibold text-success" role="status">{conversionMessage}</div> : null}
      <WorkspaceTabs label="메모 작업 탭" items={openedMemos} activeId={activeId}
        onList={showList} onSelect={openTab} onClose={closeMemoTab}
        onReopen={() => reopen(availableIds)} canReopen={closed.some((id) => availableIds.includes(id))} />
      <div className={`memo-workspace memo-workspace--editor memo-workspace--tabs ${split && hasEditor ? "memo-workspace--split" : ""}`}>
        {!hasEditor || split ? <section ref={attachList} onScroll={(event) => { listScrollTop.current = event.currentTarget.scrollTop; }}
          className={`memo-collections ${hasEditor ? "max-xl:hidden" : ""}`} aria-label="메모 목록">
          <div className="memo-list-heading">
            <span>내 메모</span>
            <span>{filteredMemos.length}개</span>
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <SelectField className="min-h-8 w-auto py-1 text-xs" aria-label="메모 정렬" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
              <option value="updated">최근 수정순</option><option value="title">제목순</option><option value="created">생성일순</option>
            </SelectField>
            <SelectField className="min-h-8 w-auto max-w-44 py-1 text-xs" aria-label="메모 프로젝트 필터" value={filterProject} onChange={(event) => setFilterProject(event.target.value)}>
              <option value="">모든 프로젝트</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </SelectField>
            <div className="flex items-center gap-1" role="group" aria-label="메모 색상 필터">
              {memoColors.map(({ label, value }) => <button type="button" key={value} title={label} aria-label={`${label} 메모만 보기`}
                aria-pressed={filterColor === value} className="h-4 w-4 rounded-full aria-pressed:ring-2 aria-pressed:ring-ui-focus"
                style={{ backgroundColor: value }} onClick={() => setFilterColor((current) => current === value ? "" : value)} />)}
            </div>
          </div>
          <div className="page-toolbar memo-toolbar">
            <label className="memo-search relative min-w-0 flex-1">
              <span className="sr-only">메모 검색</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
              <input type="search" className="field memo-search__input pl-9 pr-10" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="메모 검색" aria-label="메모 검색" />
              {searchQuery ? <button type="button" className="memo-search__clear" onClick={() => setSearchQuery("")} title="검색어 지우기" aria-label="메모 검색어 지우기"><X size={15} /></button> : null}
            </label>
            <div className="page-tabs memo-tabs" role="group" aria-label="메모 보기 필터">
              {([
                { id: "all", label: "전체" },
                { id: "pinned", label: "고정" },
                { id: "linked", label: "연결됨" },
              ] as const).map((tab) => (
                <button type="button" key={tab.id} className="page-tab memo-filter-tab" aria-pressed={memoView === tab.id} onClick={() => setMemoView(tab.id)}>{tab.label}</button>
              ))}
            </div>
          </div>
          {filteredMemos.length ? (
            <>
              {pinnedMemos.length ? <section className="memo-section"><div className="memo-section__heading"><h3>고정 메모</h3><span>{pinnedMemos.length}개</span></div><div className="memo-note-grid">{pinnedMemos.map(renderCard)}</div></section> : null}
              {normalMemos.length ? <section className="memo-section"><div className="memo-section__heading"><h3>일반 메모</h3><span>{normalMemos.length}개</span></div><div className="memo-note-grid">{normalMemos.map(renderCard)}</div></section> : null}
            </>
          ) : (
            <div className="memo-list-empty"><EmptyState title={memos.length ? "검색 결과가 없습니다." : "아직 메모가 없습니다."} description={memos.length ? "검색어나 필터를 변경해 보세요." : "상단의 새 메모 버튼으로 시작할 수 있습니다."} /></div>
          )}
        </section> : null}
        {hasEditor ? <aside className="memo-document-pane" onKeyDown={(event) => {
          if (activeId && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "w" && !event.nativeEvent.isComposing) {
            event.preventDefault(); closeMemoTab(activeId);
          }
        }}
          style={creating ? memoAccentStyle(colorPreviews.new) : memoAccentStyle(selectedMemo ? (colorPreviews[selectedMemo.id] ?? selectedMemo.color) : undefined)}
          aria-label="메모 편집기" aria-busy={switchingMemo}>
          {creating ? (
            <>
              <MemoForm key="new" inline {...editorCallbacks} draftKey={`${DRAFT_PREFIX}new`} submitLabel="메모 저장" todos={todos} projects={projects} onSaveLinks={onUpdateLinks} onRetryCreatedMemo={onUpdate} onSubmit={onAdd} onCancel={() => closeMemoTab(NEW_MEMO)} />
            </>
          ) : switchingMemo ? (
            <div className="memo-document-loading" role="status" aria-live="polite">메모를 여는 중…</div>
          ) : selectedMemo ? (
            <>
              <MemoForm key={selectedMemo.id} inline initial={selectedMemo} {...editorCallbacks} draftKey={`${DRAFT_PREFIX}${selectedMemo.id}`} submitLabel="저장" large todos={todos} projects={projects} onSaveLinks={onUpdateLinks} onRetryCreatedMemo={onUpdate} onSubmit={(input) => onUpdate(selectedMemo.id, input)} />
            </>
          ) : (
            <div className="memo-document-empty">
              <Pencil size={22} aria-hidden="true" />
              <h2>메모를 선택하거나 새로 작성하세요.</h2>
              <p>선택한 메모를 이 자리에서 바로 편집할 수 있습니다.</p>
              <p>상단의 새 메모 버튼으로 시작할 수 있습니다.</p>
            </div>
          )}
        </aside> : null}
      </div>
      <p role="status" className="sr-only">{saveMessage}</p>
      {checklist ? <Modal title="체크리스트를 할 일로 만들기" description={`미완료 항목 ${checklist.titles.length}개를 오늘 할 일로 추가합니다.`} onClose={() => { if (!converting) setChecklist(null); }}>
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" type="button" disabled={converting} onClick={() => setChecklist(null)}>취소</button>
          <button className="btn-primary" type="button" disabled={converting} onClick={async () => {
            setConverting(true);
            try { await createChecklistTodos(checklist.memo, checklist.titles); }
            catch { setConversionMessage("일부 할 일 또는 메모 연결을 저장하지 못했습니다."); }
            finally { setConverting(false); setChecklist(null); }
          }}>오늘에 추가</button>
        </div>
      </Modal> : null}
    </div>
  );
}
