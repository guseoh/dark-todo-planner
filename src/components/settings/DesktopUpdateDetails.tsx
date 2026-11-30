import type { UpdateProgress, UpdateState } from "../../lib/desktopUpdater";

export function DesktopUpdateDetails({ state, progress, installing }: {
  state: UpdateState | null; progress: UpdateProgress | null; installing: boolean;
}) {
  return <>
    {state?.releaseNotes ? <details className="mt-2 text-xs text-ui-secondary">
      <summary className="cursor-pointer font-semibold">릴리스 노트{state.publishedAt ? ` · ${state.publishedAt.slice(0, 10)}` : ""}</summary>
      <p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words">{state.releaseNotes}</p>
    </details> : null}
    {installing ? <progress className="mt-2 w-full" aria-label="업데이트 다운로드 진행률"
      max={progress?.total || undefined} value={progress?.total ? Math.min(progress.downloaded, progress.total) : undefined} /> : null}
  </>;
}
