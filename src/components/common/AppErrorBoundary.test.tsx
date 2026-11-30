import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppErrorBoundary } from "./AppErrorBoundary";

describe("AppErrorBoundary", () => {
  it("renders children normally when there is no error", () => {
    const html = renderToStaticMarkup(
      <AppErrorBoundary>
        <div>정상 화면</div>
      </AppErrorBoundary>,
    );
    expect(html).toContain("정상 화면");
    expect(html).not.toContain("화면을 표시하는 중 문제가 발생했습니다.");
  });

  it("derives error state and renders recovery controls instead of a blank screen", () => {
    const derived = AppErrorBoundary.getDerivedStateFromError(new Error("Cannot read properties of undefined (reading 'localeCompare')"));
    expect(derived.error?.message).toContain("localeCompare");

    const boundary = new AppErrorBoundary({ children: <div>정상 화면</div> });
    boundary.state = derived;
    const html = renderToStaticMarkup(boundary.render() as JSX.Element);
    expect(html).toContain("화면을 표시하는 중 문제가 발생했습니다.");
    expect(html).toContain("localeCompare");
    expect(html).toContain("다시 시도");
    expect(html).toContain("새로고침");
  });
});
