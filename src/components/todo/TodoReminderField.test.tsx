import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DesktopReminderState } from "../../lib/todoReminder";
import { TodoReminderField } from "./TodoReminderField";

const render = (at: string, desktop: DesktopReminderState, unavailable = "", loading = false) => renderToStaticMarkup(
  <TodoReminderField inputRef={createRef()} draft={{ at, delivery: "DESKTOP" }} onChange={() => undefined} desktop={desktop}
    discordConfigured={false} loading={loading} unavailable={unavailable} status="" error="" />);

describe("reminder field", () => {
  it("stays a single input until a time is set", () => {
    const html = render("", "off");
    expect(html).not.toContain("알림 전달 방식");
    expect(html).not.toContain("이 PC에서 켜기");
  });
  it("offers to turn Windows notifications on right there when they are off", () => {
    expect(render("2027-01-05T15:00", "off")).toContain("이 PC에서 켜기");
    expect(render("2027-01-05T15:00", "on")).not.toContain("이 PC에서 켜기");
  });
  it("cannot be edited before the saved reminder is known or when the Todo is done", () => {
    expect(render("", "on", "", true)).toMatch(/<input[^>]*disabled/);
    expect(render("", "on", "완료한 할 일")).toMatch(/<input[^>]*disabled/);
  });
});
