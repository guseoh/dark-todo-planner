import { useState } from "react";
import type { Snapshot } from "../../lib/api/snapshot";
import { todayKey } from "../../lib/date";
import type { Memo } from "../../types/memo";
import type { Todo } from "../../types/todo";
import type { Project } from "../../types/project";

function cachedRows<T>(snapshot: Snapshot, path: string, key: string): T[] {
  const response = snapshot.data[path] as Record<string, unknown> | undefined;
  return Array.isArray(response?.[key]) ? response[key] as T[] : [];
}

export function OfflinePlannerView({ snapshot, onRetry }: { snapshot: Snapshot; onRetry: () => void }) {
  const [section, setSection] = useState<"today" | "todos" | "memo" | "projects">("today");
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLocaleLowerCase("ko");
  const matches = (value: string | undefined) => !query || Boolean(value?.toLocaleLowerCase("ko").includes(query));
  const todos = cachedRows<Todo>(snapshot, "/api/todos?archived=all&limit=100", "todos");
  const memos = cachedRows<Memo>(snapshot, "/api/memos?limit=100", "memos");
  const projects = cachedRows<Project>(snapshot, "/api/projects?archived=all&limit=100", "projects");
  const today = todayKey();
  return <main className="mx-auto max-w-4xl space-y-4 px-4 py-5 text-ui-text">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-ui-divider pb-3">
      <div><h1 className="text-xl font-bold">Tern</h1><p role="status" className="text-sm text-warning">오프라인 · 읽기 전용</p></div>
      <button className="btn-secondary" type="button" onClick={onRetry}>연결 다시 확인</button>
    </header>
    <p className="text-xs text-ui-muted">마지막 저장 {new Date(snapshot.savedAt).toLocaleString("ko-KR")}</p>
    <nav aria-label="오프라인 탐색" className="flex flex-wrap gap-2">
      {([["today", "오늘"], ["todos", "할 일"], ["memo", "메모"], ["projects", "프로젝트"]] as const).map(([id, label]) =>
        <button className="btn-secondary aria-pressed:bg-ui-selected" type="button" key={id} aria-pressed={section === id} onClick={() => setSection(id)}>{label}</button>)}
    </nav>
    <input className="field" type="search" aria-label="오프라인 문서 검색" placeholder="저장된 항목 검색" value={filter} onChange={(event) => setFilter(event.target.value)} />
    <div className="space-y-2">
      {section === "today" || section === "todos" ? todos.filter((todo) => !todo.archived && matches(todo.title)
        && (section !== "today" || todo.date === today)).map((todo) => <details key={todo.id} className="app-card p-3">
        <summary className={todo.completed ? "cursor-pointer line-through" : "cursor-pointer"}>{todo.title}</summary>
        {todo.memo ? <p className="mt-2 whitespace-pre-wrap text-sm text-ui-secondary">{todo.memo}</p> : null}
      </details>) : null}
      {section === "memo" ? memos.filter((memo) => matches(`${memo.title ?? ""} ${memo.content}`)).map((memo) => <details key={memo.id} className="app-card p-3">
        <summary className="cursor-pointer">{memo.title || memo.content.split("\n")[0]?.slice(0, 80) || "제목 없는 메모"}</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words text-sm text-ui-secondary">{memo.content}</pre>
      </details>) : null}
      {section === "projects" ? projects.filter((project) => matches(project.name)).map((project) => <details key={project.id} className="app-card p-3">
        <summary className="cursor-pointer">{project.name}</summary>
        {project.description ? <p className="mt-2 whitespace-pre-wrap text-sm text-ui-secondary">{project.description}</p> : null}
      </details>) : null}
    </div>
  </main>;
}
