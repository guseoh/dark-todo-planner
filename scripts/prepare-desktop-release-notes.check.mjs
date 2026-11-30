import assert from "node:assert/strict";
import test from "node:test";
import { formatCommitSummary, resolveReleaseNotes } from "./prepare-desktop-release-notes.mjs";

test("prefers explicit per-version release notes file when present", () => {
  const notes = resolveReleaseNotes({
    version: "0.5.7",
    releaseFileContent: "### Tern 0.5.7\n\n- 버튼 규격 통일\n- 낙서장 날짜 구분선 개선\n",
    commitSubjects: ["feat: ignored fallback"],
  });
  assert.equal(notes, "### Tern 0.5.7\n\n- 버튼 규격 통일\n- 낙서장 날짜 구분선 개선");
});

test("builds clean release notes from recent commits without legacy v0.2.0 boilerplate", () => {
  const notes = resolveReleaseNotes({
    version: "0.5.7",
    releaseFileContent: "",
    commitSubjects: [
      "chore(release): explicitly bump Tern to 0.5.7",
      "fix: refine button styles and list toggles (#196)",
      "feat: insert scratchpad date divider with cursor inside section (#196)",
      "fix: refine button styles and list toggles (#196)",
    ],
  });
  assert.match(notes, /^Tern 0\.5\.7 변경 사항입니다\./);
  assert.match(notes, /- refine button styles and list toggles/);
  assert.match(notes, /- insert scratchpad date divider with cursor inside section/);
  assert.doesNotMatch(notes, /v0\.2\.0/);
  assert.doesNotMatch(notes, /chore\(release\)/);
});

test("falls back cleanly when no commit subjects are available", () => {
  assert.equal(
    resolveReleaseNotes({ version: "0.5.7", releaseFileContent: "  ", commitSubjects: [] }),
    "Tern 0.5.7 업데이트입니다.",
  );
  assert.equal(formatCommitSummary("fix(ui): clean spacing (#195)"), "clean spacing");
});
