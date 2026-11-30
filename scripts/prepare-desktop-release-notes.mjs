import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readReleaseVersion } from "./prepare-desktop-release.mjs";

const RELEASE_COMMIT_PATTERN = /^(?:chore\(release\):|release:|merge pull request\b)/i;
const CONVENTIONAL_PREFIX = /^(?:feat|fix|chore|refactor|perf|docs|style|test|build|ci)(?:\([^)]+\))?:\s*/i;

export function formatCommitSummary(subject) {
  const cleaned = subject
    .trim()
    .replace(CONVENTIONAL_PREFIX, "")
    .replace(/\s*\(#\d+\)\s*$/, "")
    .trim();
  return cleaned;
}

export function resolveReleaseNotes({ version, releaseFileContent, commitSubjects = [] }) {
  const fileNotes = typeof releaseFileContent === "string" ? releaseFileContent.trim() : "";
  if (fileNotes) return fileNotes;

  const lines = [];
  const seen = new Set();
  for (const rawSubject of commitSubjects) {
    const trimmed = String(rawSubject || "").trim();
    if (!trimmed || RELEASE_COMMIT_PATTERN.test(trimmed)) continue;
    const summary = formatCommitSummary(trimmed);
    if (!summary || seen.has(summary)) continue;
    seen.add(summary);
    lines.push(`- ${summary}`);
  }

  if (lines.length) {
    return `Tern ${version} 변경 사항입니다.\n\n${lines.join("\n")}`;
  }
  return `Tern ${version} 업데이트입니다.`;
}

function readReleaseFile(version) {
  const candidates = [`docs/releases/v${version}.md`, `docs/releases/tern-v${version}.md`];
  for (const file of candidates) {
    if (existsSync(file)) return readFileSync(file, "utf8");
  }
  return "";
}

function readCommitsSincePreviousTag(version) {
  try {
    const tags = execFileSync("git", ["tag", "--list", "tern-v*", "--sort=-v:refname"], { encoding: "utf8" })
      .split(/\r?\n/)
      .map((tag) => tag.trim())
      .filter((tag) => tag && tag !== `tern-v${version}`);
    const range = tags[0] ? `${tags[0]}..HEAD` : "-n10";
    const args = tags[0] ? ["log", range, "--pretty=format:%s"] : ["log", "-n", "10", "--pretty=format:%s"];
    return execFileSync("git", args, { encoding: "utf8" }).split(/\r?\n/);
  } catch {
    return [];
  }
}

function main() {
  const version = readReleaseVersion();
  const body = resolveReleaseNotes({
    version,
    releaseFileContent: readReleaseFile(version),
    commitSubjects: readCommitsSincePreviousTag(version),
  });

  if (process.argv.includes("--github-output")) {
    const outputFile = process.env.GITHUB_OUTPUT;
    if (!outputFile) throw new Error("GITHUB_OUTPUT is not set.");
    const delimiter = `EOF_TERN_RELEASE_NOTES_${process.pid}`;
    appendFileSync(outputFile, `body<<${delimiter}\n${body}\n${delimiter}\n`);
    return;
  }

  console.log(body);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
