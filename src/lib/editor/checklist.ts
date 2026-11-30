export function uncheckedChecklistTitles(markdown: string): string[] {
  let fence: string | undefined;
  const titles: string[] = [];
  for (const line of markdown.split("\n")) {
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && line.trim() === marker[1]) fence = undefined;
      continue;
    }
    const title = !fence ? line.match(/^\s*[-+*]\s+\[ \]\s+(.+)$/)?.[1]?.trim() : undefined;
    if (title) titles.push(title);
  }
  return titles;
}
