import { describe, expect, it } from "vitest";
import { isSidebarToggleShortcut, isRightSidebarToggleShortcut } from "./sidebarShortcut";

const event = { key: "b", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, defaultPrevented: false };
describe("sidebar shortcut", () => {
  it("toggles on Ctrl+B outside an editor", () => {
    expect(isSidebarToggleShortcut(event, false)).toBe(true);
    expect(isSidebarToggleShortcut({ ...event, key: "B" }, false)).toBe(true);
  });
  it("preserves editor formatting, IME composition and other shortcuts", () => {
    expect(isSidebarToggleShortcut(event, true)).toBe(false);
    for (const patch of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }, { defaultPrevented: true }, { key: "k" }]) {
      expect(isSidebarToggleShortcut({ ...event, ...patch }, false)).toBe(false);
    }
  });
});

describe("right planning sidebar shortcut", () => {
  it("uses Ctrl+Shift+B only and leaves the left shortcut separate", () => {
    expect(isRightSidebarToggleShortcut(event, false)).toBe(false);
    expect(isRightSidebarToggleShortcut({ ...event, shiftKey: true }, false)).toBe(true);
    expect(isSidebarToggleShortcut({ ...event, shiftKey: true }, false)).toBe(false);
  });
  it("does not interrupt editor input, IME or other modifiers", () => {
    const right = { ...event, shiftKey: true };
    expect(isRightSidebarToggleShortcut(right, true)).toBe(false);
    for (const patch of [{ ctrlKey: false }, { altKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }, { defaultPrevented: true }, { key: "k" }]) {
      expect(isRightSidebarToggleShortcut({ ...right, ...patch }, false)).toBe(false);
    }
  });
});
