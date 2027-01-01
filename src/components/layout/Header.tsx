import { AlertCircle, CalendarCheck2, Github, LogOut, PanelTop, Plus, Search, UserRound } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { useDismissibleDetails } from "../../hooks/useDismissibleDetails";
import { openExternalLink } from "../../lib/externalUrl";
import { Button } from "../ui/Button";
import { HeaderTimer } from "../timer/HeaderTimer";

const REPOSITORY_URL = "https://github.com/guseoh/dark-todo-planner";

type HeaderProps = {
  storageStatus?: "server" | "offline";
  onLogout: () => Promise<void>;
  onQuickAdd?: () => void;
  onSearch?: () => void;
  onOpenMini?: () => void;
  activeView?: string;
  reminders?: ReactNode;
};

export function Header({ storageStatus = "server", onLogout, onQuickAdd, onSearch, onOpenMini, activeView, reminders }: HeaderProps) {
  const accountMenuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(accountMenuRef, activeView);
  const closeAccountMenu = () => { if (accountMenuRef.current) accountMenuRef.current.open = false; };
  const showQuickAdd = Boolean(onQuickAdd) && activeView !== "today";
  return (
    <header className="app-topbar sticky top-0 z-40 border-b border-ui-divider bg-ui-canvas/95 backdrop-blur-md">
      <div className="flex h-14 w-full items-center justify-between gap-3 px-4 sm:px-5 lg:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex items-center gap-2.5 sm:hidden">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-ui-selected text-ui-text">
              <CalendarCheck2 size={17} />
            </div>
            <h1 className="truncate text-base font-bold tracking-tight text-ink-100">Tern</h1>
          </div>
          <HeaderTimer activeView={activeView} />
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          {storageStatus === "offline" ? (
            <div role="status" title="서버 연결 오류" className="flex items-center gap-1.5 rounded-md border border-danger/35 bg-danger/10 px-2.5 py-1 text-xs font-medium text-danger">
              <AlertCircle size={14} aria-hidden="true" />
              <span className="sr-only md:not-sr-only">오프라인 대기</span>
            </div>
          ) : null}
          {reminders}
          {onOpenMini ? <button type="button" className="ui-icon-button ui-icon-button--neutral h-8 w-8" onClick={onOpenMini} aria-label="미니 창 열기" title="미니 창 열기"><PanelTop size={15} /></button> : null}
          {onSearch ? (
            <Button variant="secondary" onClick={onSearch} className="app-search-button" title="검색 및 명령 (Ctrl+K)" aria-label="검색 및 명령">
              <Search size={15} aria-hidden="true" />
              <span className="hidden sm:inline">검색</span>
              <kbd className="hidden xl:inline">Ctrl K</kbd>
            </Button>
          ) : null}
          {showQuickAdd ? (
            <Button variant="secondary" className="app-quick-add-button" onClick={onQuickAdd} title="빠른 Todo 추가 (Ctrl+Shift+K)" aria-label="빠른 추가">
              <Plus size={15} aria-hidden="true" />
              <span className="hidden sm:inline">빠른 추가</span>
            </Button>
          ) : null}
          <details ref={accountMenuRef} className="relative">
            <summary className="ui-icon-button ui-icon-button--neutral h-8 w-8 list-none cursor-pointer" aria-label="계정 메뉴" title="계정 메뉴"><UserRound size={16} /></summary>
            <div className="absolute right-0 top-full z-50 mt-2 min-w-44 rounded-lg border border-ui-divider bg-ui-elevated p-1.5 shadow-xl">
              <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" onAuxClick={openExternalLink}
                className="ui-button ui-button--ghost w-full justify-start px-3 text-left text-xs" title="GitHub 저장소 열기" onClick={(event) => { openExternalLink(event); closeAccountMenu(); }}>
                <Github size={15} />GitHub 저장소
              </a>
              <button type="button" onClick={() => { closeAccountMenu(); void onLogout(); }} className="ui-button ui-button--ghost w-full justify-start px-3 text-left text-xs">
                <LogOut size={15} />로그아웃
              </button>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
