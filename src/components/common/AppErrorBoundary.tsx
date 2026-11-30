import { Component, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

type AppErrorBoundaryProps = {
  children: ReactNode;
  onReset?: () => void;
};

type AppErrorBoundaryState = {
  error: Error | null;
};

/** Prevents an uncaught render error from unmounting the root window or desktop quit handlers. */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  private handleRetry = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  private handleReload = () => {
    window.location.reload();
  };

  private handleQuit = () => {
    void invoke("desktop_quit").catch(() => {});
  };

  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error.message.trim();
    return (
      <main className="flex min-h-screen items-center justify-center bg-ui-canvas p-6 text-ui-text" role="alert">
        <section className="w-full max-w-md border border-ui-divider bg-ui-elevated p-5 shadow-xl">
          <h1 className="text-base font-semibold text-ui-text">화면을 표시하는 중 문제가 발생했습니다.</h1>
          <p className="mt-2 text-sm text-ui-secondary">
            일시적인 상태 오류로 화면을 다시 불러와야 합니다. 다시 시도하거나 앱을 새로고침해 주세요.
          </p>
          {message ? (
            <p className="mt-3 break-words border border-ui-divider bg-ui-surface px-3 py-2 text-xs text-danger">
              {message}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={this.handleRetry}>다시 시도</button>
            <button type="button" className="btn-secondary" onClick={this.handleReload}>새로고침</button>
            {isTauri() ? (
              <button type="button" className="btn-secondary" onClick={this.handleQuit}>앱 종료</button>
            ) : null}
          </div>
        </section>
      </main>
    );
  }
}
