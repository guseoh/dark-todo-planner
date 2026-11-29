import { invoke, isTauri } from "@tauri-apps/api/core";

export async function openExternalUrl(raw: string): Promise<boolean> {
  try {
    if (/[\u0000-\u001f\u007f-\u009f]/u.test(raw)) return false;
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) return false;
    if (isTauri()) await invoke("desktop_open_external_url", { url: url.href });
    else window.open(url.href, "_blank", "noopener,noreferrer");
    return true;
  } catch {
    return false;
  }
}

export function openExternalLink(event: { target: EventTarget | null; button?: number; preventDefault(): void }) {
  if (event.button !== undefined && event.button > 1) return;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link) return;
  event.preventDefault();
  void openExternalUrl(link.getAttribute("href") ?? "");
}
