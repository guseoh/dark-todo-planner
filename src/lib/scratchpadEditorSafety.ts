/**
 * Tiptap Markdown is currently beta. Keep unsupported legacy structures in
 * a literal source editor rather than rewriting them on the next save.
 * This deliberately errs toward protecting the user's original bytes.
 */
export function requiresRawScratchpadEditing(value: string): boolean {
  const stripped = value
    .replace(/^[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]{0,3}\1[ \t]*$|(?![\s\S]))/gm, (code) => code.replace(/[^\n]/g, " "))
    .replace(/(`+)[^\n]*?\1(?!`)/g, (code) => " ".repeat(code.length));
  const lines = stripped.split("\n");
  return lines.some((line, index) => isMarkdownTableStart(line, lines[index + 1] ?? ""))
    || /(?:^|\n)[ \t]*\$\$|(?:^|\n)---[ \t]*\n\w[^\n]*:\s|<\/?(?:div|span|table|tr|td|th|img|br|hr|details|summary|iframe|style|script|a|p|ul|ol|li|sup|sub|kbd|mark|video|audio)(?=[\s/>])|!\[[^\]]*\]\([^)]*\)|^\s*\[[^\]]+\]:\s*\S+/m.test(stripped);
}
export function markdownTableCells(line: string) {
  return line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

export function isMarkdownTableStart(header: string, delimiter: string) {
  if (!header.includes("|") || !delimiter.includes("|")) return false;
  const columns = markdownTableCells(delimiter);
  return markdownTableCells(header).length === columns.length && columns.every((cell) => /^:?-+:?$/.test(cell));
}
