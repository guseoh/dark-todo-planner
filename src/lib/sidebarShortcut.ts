/** App-local shortcut. Text editors retain their native Ctrl+B formatting. */
export function isSidebarToggleShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "repeat" | "isComposing" | "defaultPrevented">, editing: boolean): boolean {
  return !editing && !event.defaultPrevented && !event.isComposing && !event.repeat
    && event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "b";
}

/** Right planning sidebar uses a different chord from the left navigation. */
export function isRightSidebarToggleShortcut(event: Parameters<typeof isSidebarToggleShortcut>[0], editing: boolean): boolean {
  return !editing && !event.defaultPrevented && !event.isComposing && !event.repeat
    && event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "b";
}
