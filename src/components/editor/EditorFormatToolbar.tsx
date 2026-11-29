import { useState, type ReactNode } from "react";
import type { ActiveFormatState, RichAction } from "./RichMarkdownEditor";

const controls: Array<[RichAction, string, string]> = [
  ["h1", "H1", "제목 H1"], ["h2", "H2", "제목 H2"], ["bullet", "• 목록", "글머리 목록"],
  ["ordered", "1. 목록", "번호 목록"], ["task", "☑ 체크", "체크리스트"], ["quote", "인용", "인용"],
  ["bold", "B", "굵게"], ["italic", "I", "기울임"], ["strike", "S", "취소선"],
  ["code", "</>", "인라인 코드"], ["codeBlock", "코드 블록", "코드 블록"], ["hr", "―", "구분선"], ["link", "링크", "링크"],
];

export function EditorFormatToolbar({ onAction, active, children }: {
  onAction: (action: RichAction) => void; active?: ActiveFormatState; children?: ReactNode;
}) {
  return <div role="group" aria-label="문서 서식" className="flex min-w-0 shrink-0 items-center gap-1 overflow-x-auto border-b border-ui-divider px-2 py-1.5">
    {controls.map(([action, text, label]) => <button key={action} type="button"
      className="ui-button ui-button--ghost ui-button--sm shrink-0 px-2 text-xs aria-pressed:bg-ui-selected"
      aria-label={label} title={label} aria-pressed={action !== "hr" ? active?.[action] : undefined}
      onMouseDown={(event) => event.preventDefault()} onClick={() => onAction(action)}>{text}</button>)}
    {children}
  </div>;
}

export function useEditorWidth() {
  const key = "dark-todo-planner:editor-wide";
  const [wide, setWide] = useState(() => {
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  });
  const toggleWidth = () => {
    try { localStorage.setItem(key, wide ? "0" : "1"); } catch { /* Optional preference. */ }
    setWide(!wide);
  };
  return { width: wide ? "wide" : "reading", toggleWidth };
}
