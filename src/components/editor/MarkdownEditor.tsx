import { TextareaHTMLAttributes, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { Bold, CheckSquare, Code2, Italic, Link, List, ListOrdered, Quote, Strikethrough } from "lucide-react";
import { SmartTextarea } from "./SmartTextarea";
import type { RichAction } from "./RichMarkdownEditor";

type MarkdownEditorProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  textareaClassName?: string;
  positionKey?: string;
  formatRef?: Ref<{ action: (action: RichAction) => void }>;
};

type ToolbarAction =
  | "bold"
  | "italic"
  | "strike"
  | "bullet"
  | "number"
  | "check"
  | "quote"
  | "code"
  | "codeBlock"
  | "hr"
  | "h1"
  | "h2"
  | "link";

const actions: Array<{ id: ToolbarAction; label: string; icon: typeof Bold }> = [
  { id: "bold", label: "굵게", icon: Bold },
  { id: "italic", label: "기울임", icon: Italic },
  { id: "strike", label: "취소선", icon: Strikethrough },
  { id: "bullet", label: "글머리", icon: List },
  { id: "number", label: "번호 목록", icon: ListOrdered },
  { id: "check", label: "체크리스트", icon: CheckSquare },
  { id: "quote", label: "인용", icon: Quote },
  { id: "code", label: "코드", icon: Code2 },
  { id: "link", label: "링크", icon: Link },
];

const linePrefix: Partial<Record<ToolbarAction, string>> = {
  h1: "# ",
  h2: "## ",
  bullet: "- ",
  number: "1. ",
  check: "- [ ] ",
  quote: "> ",
};

const wrapSelection = (action: ToolbarAction, selected: string) => {
  if (action === "bold") return `**${selected || "굵은 글씨"}**`;
  if (action === "italic") return `_${selected || "기울임"}_`;
  if (action === "strike") return `~~${selected || "취소선"}~~`;
  if (action === "code") return `\`${selected || "code"}\``;
  if (action === "codeBlock") return `\n\`\`\`\n${selected}\n\`\`\`\n`;
  if (action === "hr") return "\n---\n";
  if (action === "link") return `[${selected || "링크 텍스트"}](https://)`;
  return selected;
};

const rawPositions = new Map<string, { value: string; start: number; end: number; scroll: number }>();
export function MarkdownEditor({ value, onChange, label, className = "", textareaClassName = "", positionKey, formatRef, ...props }: MarkdownEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node || !positionKey) return;
    const previous = rawPositions.get(positionKey);
    if (previous?.value === node.value) { node.setSelectionRange(previous.start, previous.end); node.scrollTop = previous.scroll; }
    const capture = () => { rawPositions.delete(positionKey); rawPositions.set(positionKey, { value: node.value, start: node.selectionStart, end: node.selectionEnd, scroll: node.scrollTop }); if (rawPositions.size > 30) rawPositions.delete(rawPositions.keys().next().value!); };
    node.addEventListener("input", capture); node.addEventListener("select", capture); node.addEventListener("scroll", capture);
    return () => { capture(); node.removeEventListener("input", capture); node.removeEventListener("select", capture); node.removeEventListener("scroll", capture); };
  }, [positionKey]);

  const applyAction = (action: ToolbarAction) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end);
    const prefix = linePrefix[action];
    const nextText = prefix
      ? selected
          .split("\n")
          .map((line) => `${prefix}${line}`)
          .join("\n")
      : wrapSelection(action, selected);
    const nextValue = `${value.slice(0, start)}${nextText}${value.slice(end)}`;
    onChange(nextValue);
    window.requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + nextText.length, start + nextText.length);
    });
  };
  useImperativeHandle(formatRef, () => ({
    action: (action) => applyAction(action === "ordered" ? "number" : action === "task" ? "check" : action),
  }));

  return (
    <div className={className}>
      {label ? <p className="mb-1 text-xs font-semibold text-ink-400">{label}</p> : null}
      <div className="rounded-lg border border-ink-700 bg-ink-950/55 focus-within:border-accent-500 focus-within:ring-2 focus-within:ring-accent-500/25">
        {!formatRef ? <div className="flex flex-wrap gap-1 border-b border-ink-800 px-2 py-1.5">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.id}
                type="button"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-400 transition hover:bg-ink-800 hover:text-ink-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40"
                onClick={() => applyAction(action.id)}
                aria-label={action.label}
                title={action.label}
              >
                <Icon size={14} />
              </button>
            );
          })}
        </div> : null}
        <SmartTextarea
          ref={textareaRef}
          className={`min-h-20 w-full resize-y rounded-b-lg bg-transparent px-3 py-2 text-sm leading-6 text-ink-100 outline-none placeholder:text-ink-500 ${textareaClassName}`}
          value={value}
          onChange={onChange}
          {...props}
        />
      </div>
    </div>
  );
}
