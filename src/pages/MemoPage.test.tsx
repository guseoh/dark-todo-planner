import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { IconPicker } from "../components/common/IconPicker";
import { OfflineSyncIndicator } from "../components/common/OfflineSyncIndicator";
import { Sidebar } from "../components/layout/Sidebar";
import { CategoryTodoGroup } from "../components/todo/CategoryTodoGroup";
import { AllTodosPage } from "./AllTodosPage";
import { MemoPage } from "./MemoPage";
import { ScratchpadPage } from "./ScratchpadPage";
import type { Memo } from "../types/memo";
import type { Todo } from "../types/todo";

const sampleMemo: Memo = {
  id: "memo-1",
  title: "생각",
  content: "메모 본문",
  color: "#8b5cf6",
  icon: "✅",
  pinned: false,
  todoIds: [],
  projectIds: [],
  createdAt: "2026-11-30T00:00:00.000Z",
  updatedAt: "2026-11-30T00:00:00.000Z",
};

const noop = () => undefined;

describe("UI layout regressions", () => {
  beforeAll(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    });
    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    });
  });

  it("renders IconPicker in compact mode for inline document headers while keeping the full picker intact", () => {
    const compactHtml = renderToStaticMarkup(
      <IconPicker compact value="✅" onChange={noop} color="#8b5cf6" name="생각" triggerLabel="메모 아이콘 변경" />,
    );
    expect(compactHtml).toContain('aria-label="메모 아이콘 변경"');
    expect(compactHtml).not.toContain("아이콘 직접 입력");
    expect(compactHtml).not.toContain("Noticon에서 원하는 이모지나 아이콘");

    const fullHtml = renderToStaticMarkup(<IconPicker value="✅" onChange={noop} color="#8b5cf6" name="카테고리" />);
    expect(fullHtml).toContain("아이콘 선택");
    expect(fullHtml).toContain("아이콘 직접 입력");
  });

  it("places the memo icon trigger beside the title and groups color, pin, width, and source controls together", () => {
    localStorage.setItem("dark-todo-planner:workspace-tabs:memo:v1", JSON.stringify({ opened: ["memo-1"], activeId: "memo-1", closed: [] }));
    try {
      const html = renderToStaticMarkup(
        <MemoPage
          memos={[sampleMemo]}
          todos={[]}
          projects={[]}
          onAdd={async () => sampleMemo}
          onUpdate={async () => sampleMemo}
          onUpdateLinks={async () => undefined}
          onDelete={async () => undefined}
          onTogglePin={async () => undefined}
          onAddTodo={async () => undefined}
        />,
      );
      const iconPos = html.indexOf('aria-label="메모 아이콘 변경"');
      const titlePos = html.indexOf('placeholder="메모 제목"');
      expect(iconPos).toBeGreaterThan(-1);
      expect(titlePos).toBeGreaterThan(iconPos);
      expect(html).not.toContain('<div class="memo-rich-toolbar">');
      expect(html).not.toContain("아이콘 직접 입력");
      expect(html).toContain('aria-label="메모 색상 선택"');
      expect(html).toContain(">전체 폭</button>");
      expect(html).toContain(">원본</button>");
    } finally {
      localStorage.removeItem("dark-todo-planner:workspace-tabs:memo:v1");
    }
  });

  it("keeps the sidebar sticky without a conflicting relative class and lowers the AllTodos filter bar z-index", () => {
    const sidebarHtml = renderToStaticMarkup(<Sidebar activeView="all" onChangeView={noop} onSearch={noop} />);
    expect(sidebarHtml).toContain('<aside class="sticky top-14 ');
    expect(sidebarHtml).not.toContain('<aside class="relative sticky');

    const allTodosHtml = renderToStaticMarkup(
      <AllTodosPage
        allTodos={[]}
        filterTodos={() => []}
        projects={[]}
        duplicateTodoIds={new Set()}
        onToggle={noop}
        onDelete={noop}
        onDeleteMany={async () => true}
        onBulkUpdate={async () => true}
        onUpdate={noop}
        onUnarchive={noop}
        onAddTodo={async () => undefined}
        onAddCategory={noop}
        onUpdateCategory={noop}
        onDeleteCategory={noop}
      />,
    );
    expect(allTodosHtml).toContain("relative z-10 border-b border-ui-divider bg-ui-canvas py-2 lg:sticky lg:top-14");
    expect(allTodosHtml).not.toContain("relative z-20 border-b border-ui-divider");
  });

  it("uses unified list fold toggles, lifts the offline sync banner above the status bar, and omits scratchpad sample text", () => {
    const todos: Todo[] = Array.from({ length: 7 }, (_, idx) => ({
      id: `todo-${idx}`,
      title: `작업 ${idx}`,
      date: "2026-11-30",
      planningState: "SCHEDULED",
      workflowStatus: "TODO",
      priority: "MEDIUM",
      completed: false,
      archived: false,
      createdAt: "2026-11-30T00:00:00.000Z",
      updatedAt: "2026-11-30T00:00:00.000Z",
    }));
    const groupHtml = renderToStaticMarkup(
      <CategoryTodoGroup
        group={{ category: null, todos, totalCount: todos.length, completedCount: 0, completionRate: 0 }}
        collapsed={false}
        onToggleCollapse={noop}
        onStartEditCategory={noop}
        onDeleteCategory={noop}
        onAddTodo={async () => undefined}
        onToggle={noop}
        onDelete={noop}
        onEditTodo={noop}
      />,
    );
    expect(groupHtml).toContain('class="list-fold-toggle"');
    expect(groupHtml).toContain("+2개 더보기");

    const prevNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { onLine: false });
    try {
      const syncHtml = renderToStaticMarkup(<OfflineSyncIndicator />);
      expect(syncHtml).toContain("lg:bottom-12");
      expect(syncHtml).not.toContain("lg:bottom-4");
    } finally {
      vi.stubGlobal("navigator", prevNavigator);
    }

    const scratchHtml = renderToStaticMarkup(<ScratchpadPage />);
    expect(scratchHtml).not.toContain("아무 내용이나 바로 작성하세요");
  });
});
