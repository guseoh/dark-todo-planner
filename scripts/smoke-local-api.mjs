import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const baseUrl = new URL(process.env.SMOKE_BASE_URL || "http://127.0.0.1:8787");
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(baseUrl.hostname) || !["http:", "https:"].includes(baseUrl.protocol)) {
  throw new Error("Local API smoke must never target Preview/Production or a non-loopback host.");
}
if (!process.env.SMOKE_USERNAME || !process.env.SMOKE_PASSWORD) throw new Error("Missing isolated smoke credentials.");
let cookie = "";
const url = (path) => new URL(path, baseUrl).toString();
const request = async (path, method = "GET", body) => {
  const headers = { Origin: baseUrl.origin, ...(cookie ? { Cookie: cookie } : {}) };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(url(path), { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
  const text = await response.text();
  let data = {};
  if (text) {
    try { data = JSON.parse(text); } catch { throw new Error(`Non-JSON response for ${method} ${path}: HTTP ${response.status}`); }
  }
  return { response, data };
};
const expectStatus = (result, status, description) => {
  assert.equal(result.response.status, status, `${description}: expected HTTP ${status}, got ${result.response.status}: ${JSON.stringify(result.data).slice(0, 220)}`);
  return result.data;
};

// Local Worker startup and D1 migrations can take some seconds.
let ready = false;
for (let attempt = 0; attempt < 50; attempt += 1) {
  try {
    const health = await request("/api/health");
    if (health.response.ok && health.data.status === "ok" && health.data.database === "connected") {
      ready = true;
      break;
    }
  } catch { /* Worker not listening yet. */ }
  await sleep(1000);
}
assert.ok(ready, "Local Worker did not become healthy. Check wrangler dev and local D1 migrations.");

for (const path of ["/", "/app.webmanifest", "/assets/missing.js"]) {
  expectStatus(await request(path), 404, `API-only Worker must not serve a web frontend: ${path}`);
}
expectStatus(await request("/api/todos"), 401, "Unauthorized Todo list");
expectStatus(await request("/api/discord-report/preview"), 401, "Unauthenticated report preview");
expectStatus(await request("/api/discord-report/test", "POST"), 401, "Unauthenticated report test");
const anonymousBoot = await request("/api/bootstrap?date=2026-10-08");
assert.deepEqual(anonymousBoot.data.data ?? {}, {}, "Bootstrap must not return data without a session.");
const login = await request("/api/auth/login", "POST", { username: process.env.SMOKE_USERNAME, password: process.env.SMOKE_PASSWORD });
expectStatus(login, 200, "Sign-in");
cookie = login.response.headers.get("set-cookie")?.split(";")[0] || "";
assert.ok(cookie.startsWith("__Host-dtp_session="), "Secure session cookie is missing.");

const id = randomUUID();
const today = "2026-10-08";
const input = { title: "Local E2E " + id.slice(0, 8), date: today, planningState: "SCHEDULED", workflowStatus: "TODO", priority: "MEDIUM" };
let created = false;
try {
  const inserted = expectStatus(await request(`/api/offline/todos/${id}`, "PUT", input), 201, "Idempotent UUID Todo create");
  assert.equal(inserted.todo.id, id);
  created = true;

  const repeated = expectStatus(await request(`/api/offline/todos/${id}`, "PUT", input), 200, "Duplicate UUID create replay");
  assert.equal(repeated.todo.id, id);

  const memoCreateId = randomUUID();
  expectStatus(await request("/api/memos", "POST", { createId: memoCreateId, content: "Recovered draft" }), 201, "Create Memo with stable draft ID");
  const memoReplay = expectStatus(await request("/api/memos", "POST", { createId: memoCreateId, content: "Stale replay" }), 200, "Replay Memo creation");
  assert.equal(memoReplay.memo.id, memoCreateId);
  assert.equal(memoReplay.memo.content, "Recovered draft");
  expectStatus(await request(`/api/memos/${memoCreateId}`, "DELETE"), 200, "Remove replay test Memo");

  const defaultCategory = expectStatus(await request("/api/categories", "POST", { name: "Phase 2 category" }), 201, "Create default category").category;
  const explicitCategory = expectStatus(await request("/api/categories", "POST", { name: "Phase 2 override" }), 201, "Create override category").category;
  expectStatus(await request("/api/projects", "POST", { name: "Invalid default", defaultCategoryId: randomUUID() }), 400, "Reject invalid project default");
  const entityProject = expectStatus(await request("/api/projects", "POST", { name: "Phase 2 project", defaultCategoryId: defaultCategory.id, icon: "lucide:Folder" }), 201, "Create project with category and icon").project;
  assert.equal(entityProject.defaultCategoryId, defaultCategory.id);
  assert.equal(entityProject.icon, "lucide:Folder");
  const inherited = expectStatus(await request("/api/todos", "POST", { ...input, title: "Inherited category", projectId: entityProject.id }), 201, "Inherit project default in ordinary create").todo;
  assert.equal(inherited.categoryId, defaultCategory.id);
  const offlineId = randomUUID();
  const offlineInherited = expectStatus(await request("/api/offline/todos/" + offlineId, "PUT", { ...input, title: "Offline inherited", projectId: entityProject.id }), 201, "Inherit default in offline create").todo;
  assert.equal(offlineInherited.categoryId, defaultCategory.id);
  const overridden = expectStatus(await request("/api/todos", "POST", { ...input, title: "Explicit category", projectId: entityProject.id, categoryId: explicitCategory.id }), 201, "Explicit category wins").todo;
  assert.equal(overridden.categoryId, explicitCategory.id);
  const routineList = expectStatus(await request("/api/routines", "POST", { name: "Integrated QA routine", autoRunDays: [1, 3, 5], items: [
    { title: "Routine inherited default", projectId: entityProject.id, estimateMinutes: 25 },
    { title: "Routine explicit category", projectId: entityProject.id, categoryId: explicitCategory.id },
  ] }), 201, "Create routine with category overrides").routines;
  const routineId = routineList.find(routine => routine.name === "Integrated QA routine").id;
  assert.deepEqual(routineList.find(routine => routine.id === routineId).autoRunDays, [1, 3, 5]);
  assert.equal(routineList.find(routine => routine.id === routineId).items[0].estimateMinutes, 25);
  // Repeat rules: an app released before them edits the routine without losing the stored rule, and a backup keeps both.
  const findRoutine = (data) => data.routines.find(routine => routine.id === routineId);
  const routineEdit = { name: "Integrated QA routine", autoRunDays: [1, 3, 5], items: [
    { title: "Routine inherited default", projectId: entityProject.id, estimateMinutes: 25 },
    { title: "Routine explicit category", projectId: entityProject.id, categoryId: explicitCategory.id },
  ] };
  expectStatus(await request("/api/routines/" + routineId, "PUT", { ...routineEdit, repeatKind: "MONTHLY" }), 400, "Monthly routine needs a day");
  const biweekly = findRoutine(expectStatus(await request("/api/routines/" + routineId, "PUT", { ...routineEdit, repeatKind: "BIWEEKLY", repeatAnchor: "2026-10-05" }), 200, "Save biweekly routine"));
  assert.deepEqual([biweekly.repeatKind, biweekly.repeatAnchor, biweekly.paused], ["BIWEEKLY", "2026-10-05", false]);
  assert.match(biweekly.nextRunDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(findRoutine(expectStatus(await request("/api/routines/" + routineId, "PUT", routineEdit), 200, "Older app edits routine")).repeatKind, "BIWEEKLY");
  const pausedRoutine = findRoutine(expectStatus(await request("/api/routines/" + routineId + "/paused", "PUT", { paused: true }), 200, "Pause routine"));
  assert.deepEqual([pausedRoutine.paused, pausedRoutine.nextRunDate], [true, null]);
  expectStatus(await request("/api/routines/" + randomUUID() + "/paused", "PUT", { paused: true }), 404, "Pause unknown routine");
  expectStatus(await request("/api/routines/" + routineId + "/run", "POST", { targetDate: today }), 201, "Run routine with project category");
  expectStatus(await request("/api/routines/" + routineId + "/run", "POST", { targetDate: today }), 409, "Reject duplicate routine run");
  const routineTodos = expectStatus(await request("/api/todos?projectId=" + entityProject.id + "&limit=100"), 200, "Read routine Todos").todos;
  assert.equal(routineTodos.find(todo => todo.title === "Routine inherited default").categoryId, defaultCategory.id);
  assert.equal(routineTodos.find(todo => todo.title === "Routine explicit category").categoryId, explicitCategory.id);
  const estimated = routineTodos.find(todo => todo.title === "Routine inherited default");
  assert.equal(estimated.estimateMinutes, 25, "Routine estimate must reach the Todo");
  const estimatePath = `/api/todos/${estimated.id}`;
  const estimateBody = { title: "Renamed by older app", date: today, projectId: entityProject.id, categoryId: defaultCategory.id };
  assert.equal(expectStatus(await request(estimatePath, "PUT", estimateBody), 200, "Older app update without estimate").todo.estimateMinutes, 25);
  assert.equal(expectStatus(await request(estimatePath, "PUT", { ...estimateBody, estimateMinutes: 90 }), 200, "Change estimate").todo.estimateMinutes, 90);
  for (const estimateMinutes of [0, 1441, 1.5]) expectStatus(await request(estimatePath, "PUT", { ...estimateBody, estimateMinutes }), 400, "Reject invalid estimate");
  expectStatus(await request("/api/todos/bulk-copy", "POST", { ids: [estimated.id], date: "2026-10-09" }), 200, "Copy estimated Todo");
  const copies = expectStatus(await request("/api/todos?date=2026-10-09&limit=100"), 200, "Read copied Todo").todos;
  assert.equal(copies.find(todo => todo.title === estimateBody.title).estimateMinutes, 90);
  const estimateExport = expectStatus(await request("/api/backup/export"), 200, "Export estimated Todo");
  assert.equal(estimateExport.todos.find(todo => todo.id === estimated.id).estimateMinutes, 90);
  assert.equal(expectStatus(await request(estimatePath, "PUT", { ...estimateBody, estimateMinutes: null }), 200, "Clear estimate").todo.estimateMinutes, undefined);
  const offlineEstimateId = randomUUID();
  assert.equal(expectStatus(await request("/api/offline/todos/" + offlineEstimateId, "PUT", { ...input, title: "Offline estimate", estimateMinutes: 45 }), 201, "Offline create with estimate").todo.estimateMinutes, 45);
  const entityMemo = expectStatus(await request("/api/memos", "POST", { title: "Phase 2 memo", content: "memo icon", color: "#6366f1", icon: "lucide:BookOpen" }), 201, "Create memo icon").memo;
  assert.equal(entityMemo.icon, "lucide:BookOpen");
  expectStatus(await request("/api/memos/" + entityMemo.id, "PUT", { content: "legacy update" }), 200, "Legacy memo update preserves icon");
  expectStatus(await request("/api/projects/" + entityProject.id, "PUT", { name: entityProject.name, status: "ACTIVE" }), 200, "Legacy project update preserves default and icon");
  // Destructive import must reject incomplete v13 JSON before touching any row.
  const reportSettings = expectStatus(await request("/api/planner-settings", "PUT", { reminderTodayEnabled: true, reminderSendMinute: 1205, reminderSendEmpty: true }), 200, "Save Discord report schedule").plannerSettings;
  assert.equal(reportSettings.reminderSendMinute, 1205);
  assert.equal(reportSettings.reminderSendEmpty, true);
  const legacySettings = expectStatus(await request("/api/planner-settings", "PUT", { reminderTodayEnabled: true }), 200, "Legacy settings update").plannerSettings;
  assert.equal(legacySettings.reminderSendMinute, 1205);
  assert.equal(legacySettings.reminderSendEmpty, true);
  expectStatus(await request("/api/planner-settings", "PUT", { reminderSendMinute: 1201 }), 400, "Reject invalid Discord schedule");
  const report = expectStatus(await request("/api/discord-report/preview"), 200, "Preview report without webhook");
  assert.equal(report.configured, false);
  assert.equal(report.wouldSend, true);
  assert.equal(report.payload.embeds.length, 1);
  assert.deepEqual(report.payload.allowed_mentions, { parse: [] });
  expectStatus(await request("/api/discord-report/test", "POST"), 409, "Never send without webhook");
  const exportData = expectStatus(await request("/api/backup/export"), 200, "Export full local JSON");
  assert.equal(exportData.version, 13);
  assert.ok(Array.isArray(exportData.goals) && Array.isArray(exportData.routineRuns));
  const beforeRejectedImport = expectStatus(await request(`/api/todos/${id}`), 200, "Read Todo before rejected import").todo;
  const invalidExport = { ...exportData };
  delete invalidExport.goals;
  expectStatus(await request("/api/backup/import", "POST", invalidExport), 400, "Reject incomplete version 13 backup");
  expectStatus(await request("/api/backup/import", "POST", { ...exportData, todos: [{ id }] }), 400, "Reject invalid Todo record");
  expectStatus(await request("/api/backup/import", "POST", { ...exportData, version: 12 }), 400, "Reject legacy replacement");
  assert.equal(expectStatus(await request(`/api/todos/${id}`), 200, "Verify failed import did not change D1").todo.title, beforeRejectedImport.title);

  const update = { ...input, title: "Edited local Todo", referenceUrl: "https://example.com/reference", referenceLabel: "Reference" };
  const updated = expectStatus(await request(`/api/todos/${id}`, "PUT", update), 200, "Todo and reference link update");
  assert.equal(updated.todo.title, update.title);
  assert.equal(updated.todo.referenceUrl, update.referenceUrl);

  const complete = expectStatus(await request(`/api/todos/${id}/completion`, "PUT", { completed: true }), 200, "Todo completion");
  assert.equal(complete.todo.completed, true);
  assert.equal(expectStatus(await request(`/api/todos/${id}`), 200, "Fetch updated Todo").todo.completed, true);

  const moved = expectStatus(await request(`/api/todos/${id}/trash`, "POST"), 200, "Move Todo to trash");
  assert.ok(moved.trashId, "Trash ID missing");
  expectStatus(await request(`/api/todos/${id}`), 404, "Todo absent after trash");
  const preview = expectStatus(await request(`/api/trash/todos/${moved.trashId}/preview`), 200, "Trash restore preview");
  assert.equal(preview.preview.restorable, true, "Newly trashed Todo should be restorable");

  const restored = expectStatus(await request(`/api/trash/todos/${moved.trashId}/restore`, "POST"), 200, "Restore Todo");
  assert.equal(restored.todoId, id);
  assert.equal(expectStatus(await request(`/api/todos/${id}`), 200, "Restored Todo").todo.title, update.title);
  const reminderAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  expectStatus(await request(`/api/todos/${inherited.id}/reminder`, "PUT", { remindAt: reminderAt }), 200, "Schedule a future reminder before backup");
  // Only the disposable local D1 can execute a valid destructive restore test.
  const validExport = expectStatus(await request("/api/backup/export"), 200, "Export local pre-restore snapshot");
  const { todoReminders, ...legacyExport } = validExport;
  assert.equal(todoReminders.find(reminder => reminder.todoId === inherited.id)?.remindAt, reminderAt);
  expectStatus(await request("/api/backup/import", "POST", legacyExport), 409, "Reject a legacy restore that would erase reminders");
  const imported = expectStatus(await request("/api/backup/import", "POST", validExport), 200, "Restore locally exported backup");
  assert.equal(imported.ok, true);
  const restoredAfterImport = expectStatus(await request(`/api/todos/${id}`), 200, "Verify real local JSON round trip").todo;
  assert.equal(restoredAfterImport.title, update.title);
  assert.equal(restoredAfterImport.referenceUrl, update.referenceUrl);
  const restoredEntities = expectStatus(await request("/api/backup/export"), 200, "Verify Phase 2 backup round trip");
  assert.deepEqual(restoredEntities.todoReminders, todoReminders);
  const additionalTodos = Array.from({ length: 101 }, (_, index) => ({
    ...input, id: randomUUID(), title: `Backup batch ${index}`, referenceUrl: "https://example.com/backup",
  }));
  expectStatus(await request("/api/backup/import", "POST", {
    ...restoredEntities, todos: [...restoredEntities.todos, ...additionalTodos],
  }), 200, "Restore over 100 Todos and preserve reminders in one D1 transaction");
  const largeRestore = expectStatus(await request("/api/backup/export"), 200, "Read back the large restore");
  assert.equal(largeRestore.todos.find(todo => todo.id === additionalTodos.at(-1).id)?.referenceUrl, "https://example.com/backup");
  assert.deepEqual(largeRestore.todoReminders, todoReminders);
  const largeBootstrap = expectStatus(await request("/api/bootstrap?date=" + today), 200, "Bootstrap more than one Todo page").data;
  assert.ok(largeBootstrap["/api/todos?archived=all&limit=100"].todos.some(todo => todo.id === additionalTodos.at(-1).id));
  const bulkTrash = expectStatus(await request("/api/todos/bulk-trash", "POST", { ids: additionalTodos.slice(0, 50).map(todo => todo.id) }), 200, "Batch trash 50 Todos");
  assert.equal(bulkTrash.trashed, 50);
  expectStatus(await request("/api/backup/import", "POST", restoredEntities), 200, "Return the isolated database to the smoke fixture");
  const savedTemplate = { id: randomUUID(), title: "Synced template", memo: "", priority: "MEDIUM" };
  const templateWrite = expectStatus(await request(`/api/task-templates/${savedTemplate.id}`, "PUT", savedTemplate), 200, "Sync a todo template");
  assert.ok(templateWrite.items.some(item => item.id === savedTemplate.id));
  expectStatus(await request(`/api/task-templates/${savedTemplate.id}`, "DELETE"), 200, "Remove the synced todo template");

  const soon = new Date(Date.now() + 1500).toISOString();
  expectStatus(await request(`/api/todos/${inherited.id}/reminder`, "PUT", { remindAt: soon, deliveryMode: "DESKTOP" }), 200, "Schedule a Windows reminder");
  expectStatus(await request(`/api/todos/${overridden.id}/reminder`, "PUT", { remindAt: soon, deliveryMode: "DISCORD" }), 200, "Schedule a Discord reminder");
  const passedIds = async (label) => expectStatus(await request("/api/reminders/passed"), 200, label).reminders.map(reminder => reminder.todoId);
  assert.deepEqual(await passedIds("Future reminders have not passed"), []);
  await new Promise(resolve => setTimeout(resolve, 2000));
  assert.deepEqual(await passedIds("Windows reminder passed, Discord still has time to deliver"), [inherited.id]);
  expectStatus(await request(`/api/todos/${inherited.id}/reminder`, "PUT", { remindAt: null }), 200, "Remove the passed reminder");
  assert.deepEqual(await passedIds("Removed reminder is not listed"), []);

  const calendar = expectStatus(await request("/api/calendar/feed", "POST", { includeTimeEntries: false }), 201, "Create a private calendar link");
  const calendarPath = new URL(calendar.url).pathname;
  const icsFeed = await fetch(url(calendarPath), { signal: AbortSignal.timeout(10000) });
  assert.equal(icsFeed.status, 200);
  assert.match(await icsFeed.text(), /^BEGIN:VCALENDAR/);
  expectStatus(await request("/api/calendar/feed", "DELETE"), 200, "Revoke the private calendar link");
  const revokedFeed = await fetch(url(calendarPath), { signal: AbortSignal.timeout(10000) });
  assert.equal(revokedFeed.status, 404);
  assert.equal(restoredEntities.plannerSettings[0].reminderSendMinute, 1205);
  const restoredRoutine = restoredEntities.routineTemplates.find(routine => routine.id === routineId);
  assert.deepEqual([restoredRoutine.repeatKind, restoredRoutine.repeatAnchor, Boolean(restoredRoutine.paused)], ["BIWEEKLY", "2026-10-05", true], "Backup must keep repeat rules");
  assert.equal(Boolean(restoredEntities.plannerSettings[0].reminderSendEmpty), true);
  assert.equal(restoredEntities.projects.find(project => project.id === entityProject.id)?.defaultCategoryId, defaultCategory.id);
  assert.equal(restoredEntities.projects.find(project => project.id === entityProject.id)?.icon, "lucide:Folder");
  assert.equal(restoredEntities.memos.find(memo => memo.id === entityMemo.id)?.icon, "lucide:BookOpen");
  assert.equal(restoredEntities.todos.find(todo => todo.id === inherited.id)?.categoryId, defaultCategory.id);
  assert.equal(restoredEntities.todos.find(todo => todo.id === overridden.id)?.categoryId, explicitCategory.id);
  expectStatus(await request("/api/projects/" + entityProject.id, "PUT", { name: entityProject.name, status: "ACTIVE", defaultCategoryId: null }), 200, "Clear project default");
  assert.equal(expectStatus(await request("/api/todos/" + inherited.id), 200, "Existing Todo unchanged").todo.categoryId, defaultCategory.id);
  expectStatus(await request("/api/projects/" + entityProject.id, "PUT", { name: entityProject.name, status: "ACTIVE", defaultCategoryId: defaultCategory.id }), 200, "Set project default again");
  expectStatus(await request("/api/categories/" + defaultCategory.id, "DELETE"), 200, "Delete default category");
  const projectsAfterDelete = expectStatus(await request("/api/projects"), 200, "Project default cleared by FK").projects;
  assert.equal(projectsAfterDelete.find(project => project.id === entityProject.id)?.defaultCategoryId, undefined);
  expectStatus(await request("/api/memos/" + entityMemo.id, "PUT", { content: "clear icon", icon: "" }), 200, "Clear memo icon");
  assert.equal(expectStatus(await request("/api/memos/" + entityMemo.id), 200, "Read cleared memo icon").memo.icon, undefined);

  // Force a database error in the LATE routine phase of an otherwise valid
  // v13 restore. Every prior Todo/extension write must be rolled back too.
  const beforeAtomicFailure = expectStatus(await request("/api/backup/export"), 200, "Backup before induced D1 error");
  const modifiedTitle = "THIS MUST NEVER COMMIT";
  const doomed = {
    ...beforeAtomicFailure,
    todos: beforeAtomicFailure.todos.map((todo) => todo.id === id ? { ...todo, title: modifiedTitle } : todo),
    routineTemplates: [
      ...beforeAtomicFailure.routineTemplates,
      { id: randomUUID(), name: "__ATOMIC_RESTORE_FAIL__", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    ],
  };
  expectStatus(await request("/api/backup/import", "POST", doomed), 500, "Late SQL error rolls back entire JSON import");
  const afterAtomicFailure = expectStatus(await request(`/api/todos/${id}`), 200, "Read Todo after failed transaction").todo;
  assert.equal(afterAtomicFailure.title, update.title, "Earlier core writes must be rolled back after late routine insert failure");
  assert.equal(afterAtomicFailure.referenceUrl, update.referenceUrl);
  const afterBackup = expectStatus(await request("/api/backup/export"), 200, "Backup after induced rollback");
  assert.deepEqual(afterBackup.routineTemplates, beforeAtomicFailure.routineTemplates, "Late routine phase must leave no partially changed routines");

  const planPath = "/api/daily-plans/" + today;
  const focus = expectStatus(await request(planPath, "PUT", { topTodoIds: [id] }), 200, "Persist Today focus");
  assert.deepEqual(focus.dailyPlan.topTodoIds, [id]);
  const { dailyPlans } = expectStatus(await request("/api/daily-plans?date=" + today), 200, "Reload Today focus");
  assert.deepEqual(dailyPlans[0].topTodoIds, [id]);
  expectStatus(await request(planPath, "PUT", { topTodoIds: [] }), 200, "Clear Today focus");

  const blockDate = "2099-11-13";
  const blockInput = { title: "Local time block", todoId: id, date: blockDate, startTime: "09:00", endTime: "10:00", scheduleTodo: true };
  expectStatus(await request("/api/time-blocks", "POST", { ...blockInput, endTime: "08:30" }), 400, "Reject reversed time block");
  assert.equal(expectStatus(await request("/api/todos/" + id), 200, "Check date after rejected time block").todo.date, today);
  const { timeBlock } = expectStatus(await request("/api/time-blocks", "POST", blockInput), 201, "Save time block and schedule Todo");
  assert.equal(expectStatus(await request("/api/todos/" + id), 200, "Check date after saving time block").todo.date, blockDate);
  const { timeBlocks } = expectStatus(await request("/api/time-blocks?date=" + blockDate), 200, "Reload time block");
  assert.ok(timeBlocks.some((block) => block.id === timeBlock.id));
  expectStatus(await request("/api/time-blocks/" + timeBlock.id, "DELETE"), 200, "Remove isolated time block");

  // Time tracking: one running timer, accidental taps are dropped, and entries split at 03:00 KST.
  expectStatus(await request("/api/timer/start", "POST", { todoId: id }), 200, "Start timer");
  assert.equal(expectStatus(await request("/api/timer"), 200, "Read running timer").activeTimer.todoId, id);
  assert.equal(expectStatus(await request("/api/timer/stop", "POST"), 200, "Stop timer immediately").discarded, true, "Sub-30s timers are discarded.");
  assert.equal(expectStatus(await request("/api/timer"), 200, "Timer cleared after stop").activeTimer, null);
  // Timers can run on a whole category or project; starting another target switches instead of running two.
  const timerCategory = expectStatus(await request("/api/categories", "POST", { name: "Local timer category" }), 201, "Create category for timer").category;
  const timerProject = expectStatus(await request("/api/projects", "POST", { name: "Local timer project", status: "ACTIVE" }), 201, "Create project for timer").project;
  expectStatus(await request("/api/timer/start", "POST", {}), 400, "Reject a timer without a target");
  expectStatus(await request("/api/timer/start", "POST", { categoryId: randomUUID() }), 404, "Unknown category cannot be measured");
  expectStatus(await request("/api/timer/start", "POST", { projectId: randomUUID() }), 404, "Unknown project cannot be measured");
  const categoryTimer = expectStatus(await request("/api/timer/start", "POST", { categoryId: timerCategory.id }), 200, "Start category timer").activeTimer;
  assert.equal(categoryTimer.categoryId, timerCategory.id);
  assert.equal(categoryTimer.todoId, undefined);
  assert.equal(categoryTimer.todoTitle, "Local timer category");
  const repeatedStart = expectStatus(await request("/api/timer/start", "POST", { categoryId: timerCategory.id }), 200, "Restarting the running category is idempotent").activeTimer;
  assert.equal(repeatedStart.startedAt, categoryTimer.startedAt, "Same target keeps the original start time.");
  const projectTimer = expectStatus(await request("/api/timer/start", "POST", { projectId: timerProject.id, categoryId: timerCategory.id }), 200, "Switch to project timer");
  assert.equal(projectTimer.switchedFrom?.categoryId, timerCategory.id);
  assert.equal(projectTimer.activeTimer.projectId, timerProject.id);
  assert.equal(projectTimer.activeTimer.categoryId, timerCategory.id);
  assert.equal(expectStatus(await request("/api/timer/stop", "POST"), 200, "Stop project timer").discarded, true);
  expectStatus(await request("/api/projects/" + timerProject.id, "DELETE"), 200, "Remove timer project");

  // Time away from the PC: the measurement ends in the past and may resume on the same target.
  const awayTimer = expectStatus(await request("/api/timer/start", "POST", { categoryId: timerCategory.id }), 200, "Start timer before leaving").activeTimer;
  const at = (offset) => new Date(Date.parse(awayTimer.startedAt) + offset).toISOString();
  expectStatus(await request("/api/timer/stop", "POST", { startedAt: at(-5000), endedAt: at(0) }), 409, "Reject a correction for another timer");
  expectStatus(await request("/api/timer/stop", "POST", { startedAt: awayTimer.startedAt, endedAt: at(-1) }), 400, "Reject ending before the start");
  expectStatus(await request("/api/timer/stop", "POST", { startedAt: awayTimer.startedAt, endedAt: at(3_600_000) }), 400, "Reject ending in the future");
  expectStatus(await request("/api/timer/stop", "POST", { startedAt: awayTimer.startedAt, endedAt: at(20_000), resumeAt: at(10_000) }), 400, "Reject resuming before the end");
  const resumed = expectStatus(await request("/api/timer/stop", "POST", { startedAt: awayTimer.startedAt, endedAt: at(0), resumeAt: at(1) }), 200, "Exclude time away and resume").activeTimer;
  assert.deepEqual([resumed.categoryId, resumed.startedAt], [timerCategory.id, at(1)]);
  assert.equal(expectStatus(await request("/api/timer"), 200, "Resumed timer is running").activeTimer.startedAt, at(1));
  assert.equal(expectStatus(await request("/api/timer/stop", "POST", { startedAt: at(1), endedAt: at(40_001) }), 200, "End at the moment of leaving").timeEntries.length, 1);

  const week = "2026-10-05";
  assert.equal(expectStatus(await request("/api/weekly-reviews/" + week), 200, "Empty weekly review").weeklyReview, null);
  expectStatus(await request("/api/weekly-reviews/2026-10-06"), 400, "Weeks start on Monday");
  const reviewInput = { wins: "Shipped", blockers: "", nextFocus: "- Rest" };
  expectStatus(await request("/api/weekly-reviews/" + week, "PUT", { ...reviewInput, wins: "Draft" }), 200, "Save weekly review");
  const { updatedAt: reviewUpdatedAt, ...review } = expectStatus(await request("/api/weekly-reviews/" + week, "PUT", reviewInput), 200, "Update weekly review").weeklyReview;
  assert.ok(reviewUpdatedAt);
  assert.deepEqual(review, { weekStartDate: week, ...reviewInput });
  assert.equal(expectStatus(await request("/api/backup/export"), 200, "Weekly review is in the backup").weeklyReviews.filter((item) => item.weekStartDate === week).length, 1);

  assert.deepEqual(expectStatus(await request("/api/external-calendars"), 200, "No external calendars").calendars, []);
  for (const address of ["http://calendar.example.com/a.ics", "https://127.0.0.1/a.ics", "https://localhost/a.ics"]) {
    expectStatus(await request("/api/external-calendars", "POST", { name: "Blocked", color: "#112233", url: address }), 400, `Reject calendar address ${address}`);
  }
  expectStatus(await request("/api/external-calendars/" + randomUUID() + "/ics"), 404, "Unknown external calendar");

  // Connection tokens reach the MCP endpoint only, and only with the scope they were given.
  const mcp = async (token, message, headers = {}) => {
    const response = await fetch(url("/api/mcp"), { method: "POST", signal: AbortSignal.timeout(15000), body: JSON.stringify({ jsonrpc: "2.0", ...message }),
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } });
    const text = await response.text();
    return { response, data: text ? JSON.parse(text) : {} };
  };
  expectStatus(await mcp("", { id: 1, method: "tools/list" }), 401, "MCP without a token");
  expectStatus(await request("/api/mcp", "POST", { jsonrpc: "2.0", id: 1, method: "tools/list" }), 401, "A session is not an MCP token");
  const readToken = expectStatus(await request("/api/api-tokens", "POST", { name: "Reader", scope: "READ", days: 30 }), 201, "Create read token");
  const addToken = expectStatus(await request("/api/api-tokens", "POST", { name: "Adder", scope: "ADD", days: 30 }), 201, "Create add token");
  assert.equal(new URL(addToken.url).pathname, "/api/mcp");
  assert.equal(JSON.stringify(addToken.tokens).includes(addToken.token), false, "Listing must not expose a token");
  const tokenOnTodos = await fetch(url("/api/todos"), { headers: { Authorization: `Bearer ${addToken.token}` }, signal: AbortSignal.timeout(15000) });
  assert.equal(tokenOnTodos.status, 401, "Tokens must not open other API routes");
  const initialized = expectStatus(await mcp(readToken.token, { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } }), 200, "MCP handshake");
  assert.equal(initialized.result.protocolVersion, "2025-06-18");
  const toolNames = async (token) => expectStatus(await mcp(token, { id: 2, method: "tools/list" }), 200, "List MCP tools").result.tools.map((tool) => tool.name);
  assert.deepEqual(await toolNames(readToken.token), ["list_today_todos"]);
  assert.deepEqual(await toolNames(addToken.token), ["list_today_todos", "add_todo"]);
  const addCall = { id: 3, method: "tools/call", params: { name: "add_todo", arguments: { title: "Added over MCP", estimateMinutes: 20 } } };
  assert.ok(expectStatus(await mcp(readToken.token, addCall), 200, "Read token cannot add").error);
  const addedTodo = expectStatus(await mcp(addToken.token, addCall), 200, "Add a Todo over MCP").result.structuredContent.todo;
  assert.equal(addedTodo.estimateMinutes, 20);
  assert.equal(expectStatus(await mcp(addToken.token, { ...addCall, params: { name: "add_todo", arguments: { title: "x", id: "forged" } } }), 200, "Reject unknown MCP arguments").result.isError, true);
  const modernMeta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const modernHeaders = { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "list_today_todos" };
  const todayOverMcp = expectStatus(await mcp(readToken.token, { id: 4, method: "tools/call", params: { name: "list_today_todos", arguments: {}, _meta: modernMeta } }, modernHeaders), 200, "Read today over MCP").result;
  assert.equal(todayOverMcp.resultType, "complete");
  assert.ok(todayOverMcp.structuredContent.todos.some((todo) => todo.id === addedTodo.id));
  const adder = addToken.tokens.find((token) => token.name === "Adder");
  expectStatus(await request("/api/api-tokens/" + adder.id, "DELETE"), 200, "Revoke token");
  expectStatus(await mcp(addToken.token, { id: 5, method: "tools/list" }), 401, "Revoked token stops working");
  assert.equal("apiTokens" in expectStatus(await request("/api/backup/export"), 200, "Backup without tokens"), false);
  expectStatus(await request("/api/todos/" + addedTodo.id, "DELETE"), 200, "Remove MCP Todo");

  // One call must return the same data the individual endpoints do, and stay behind sign-in.
  const boot = expectStatus(await request("/api/bootstrap?date=" + today), 200, "Bootstrap").data;
  for (const key of ["/api/categories?limit=100", "/api/todos?archived=all&limit=100", "/api/projects?archived=all&limit=100", "/api/planner-settings", "/api/timer", "/api/goals?limit=100", "/api/routines", "/api/memos?limit=100", "/api/milestones?limit=100", "/api/project-decisions?limit=100"]) {
    assert.ok(boot[key], "Bootstrap is missing " + key);
  }
  assert.deepEqual(boot["/api/categories?limit=100"], expectStatus(await request("/api/categories?limit=100"), 200, "Categories for bootstrap comparison"));
  assert.deepEqual(
    boot["/api/todos?archived=all&limit=100"].todos.map((todo) => todo.id),
    expectStatus(await request("/api/todos?archived=all&limit=100"), 200, "Todos for bootstrap comparison").todos.map((todo) => todo.id),
    "Bootstrap keeps the same Todo order as the list endpoint",
  );
  expectStatus(await request("/api/bootstrap?date=not-a-date"), 400, "Bootstrap rejects a malformed date");
  const timed = await request("/api/timer");
  assert.match(timed.response.headers.get("server-timing") ?? "", /app;dur=\d+/, "API responses report their server time.");

  const night = expectStatus(await request("/api/time-entries", "POST", {
    title: "Local night session", startedAt: "2025-01-01T13:00:00.000Z", endedAt: "2025-01-01T20:00:00.000Z",
  }), 201, "Create entry crossing the 03:00 KST planner-day boundary").timeEntries;
  assert.deepEqual(night.map((entry) => [entry.plannerDate, entry.durationMinutes]), [["2025-01-01", 300], ["2025-01-02", 120]]);
  expectStatus(await request("/api/time-entries", "POST", {
    title: "Future", startedAt: new Date(Date.now() + 3_600_000).toISOString(), endedAt: new Date(Date.now() + 7_200_000).toISOString(),
  }), 400, "Reject future time entry");
  expectStatus(await request("/api/time-entries/" + night[0].id, "PUT", { startedAt: "2025-01-01T13:00:00.000Z", endedAt: "2025-01-01T20:00:00.000Z" }), 400, "Reject edit across 03:00 KST");
  const listed = expectStatus(await request("/api/time-entries?from=2025-01-01&to=2025-01-02"), 200, "List entries by planner date").timeEntries;
  assert.equal(listed.filter((entry) => entry.title === "Local night session").length, 2);
  for (const entry of night) expectStatus(await request("/api/time-entries/" + entry.id, "DELETE"), 200, "Remove isolated time entry");

  // Project deletion, saved preferences (time goal + kanban WIP limits), daily reflection and per-project time totals.
  const created1 = expectStatus(await request("/api/projects", "POST", { name: "Local delete project", status: "ACTIVE" }), 201, "Create project to delete").project;
  expectStatus(await request("/api/projects/" + created1.id, "DELETE"), 200, "Delete project");
  assert.equal(expectStatus(await request("/api/projects"), 200, "List projects after delete").projects.some((item) => item.id === created1.id), false);
  expectStatus(await request("/api/projects/" + created1.id, "DELETE"), 404, "Deleting a missing project is a 404");

  const tracked = expectStatus(await request("/api/projects", "POST", { name: "Local tracked project", status: "ACTIVE" }), 201, "Create tracked project").project;
  const prefs = expectStatus(await request("/api/planner-settings", "PATCH", { dailyGoalMinutes: 240, wipLimits: { [tracked.id]: { TODO: 3 } } }), 200, "Save preferences").plannerSettings;
  assert.equal(prefs.dailyGoalMinutes, 240);
  assert.deepEqual(prefs.wipLimits[tracked.id], { TODO: 3 });
  expectStatus(await request("/api/planner-settings", "PATCH", { wipLimits: { [tracked.id]: { TODO: 0 } } }), 400, "Reject a zero WIP limit");
  expectStatus(await request("/api/planner-settings", "PATCH", {}), 400, "Reject an empty preferences patch");
  assert.equal(expectStatus(await request("/api/planner-settings"), 200, "Reload settings").plannerSettings.dailyGoalMinutes, 240);
  expectStatus(await request("/api/planner-settings", "PATCH", { dailyGoalMinutes: 0, wipLimits: {} }), 200, "Reset preferences");

  expectStatus(await request("/api/reflections/daily/2025-01-03", "PUT", { content: "Local reflection" }), 200, "Save daily reflection");
  const notes = expectStatus(await request("/api/reflections?from=2025-01-03&to=2025-01-03"), 200, "Read daily reflection").reflections;
  assert.deepEqual(notes.map((note) => note.content), ["Local reflection"]);
  expectStatus(await request("/api/reflections/daily/2025-01-03", "PUT", { content: "" }), 200, "Clear daily reflection");
  assert.equal(expectStatus(await request("/api/reflections?from=2025-01-03&to=2025-01-03"), 200, "Reflection cleared").reflections.length, 0);

  const trackedTodo = expectStatus(await request("/api/todos", "POST", { title: "Local tracked todo", date: today, planningState: "SCHEDULED", projectId: tracked.id }), 201, "Create tracked Todo").todo;
  const hour = expectStatus(await request("/api/time-entries", "POST", { todoId: trackedTodo.id, startedAt: "2025-01-05T01:00:00.000Z", endedAt: "2025-01-05T02:30:00.000Z" }), 201, "Measure time on a project Todo").timeEntries;
  const summary = expectStatus(await request("/api/time-summary?from=2025-01-05&to=2025-01-05"), 200, "Summarize time by project");
  assert.equal(expectStatus(await request("/api/time-summary/todos/" + trackedTodo.id), 200, "Total time on one Todo").minutes, 90);
  assert.equal(summary.byProject.find((row) => row.projectId === tracked.id)?.minutes, 90);
  const manualProject = expectStatus(await request("/api/time-entries", "POST", { projectId: tracked.id, startedAt: "2025-01-05T03:00:00.000Z", endedAt: "2025-01-05T04:00:00.000Z" }), 201, "Manual project measurement").timeEntries;
  assert.equal(manualProject[0].projectId, tracked.id);
  assert.equal(manualProject[0].todoId, undefined);
  assert.equal(expectStatus(await request("/api/time-summary?from=2025-01-05&to=2025-01-05"), 200, "Sum manual and Todo project measurement").byProject.find(row => row.projectId === tracked.id)?.minutes, 150);
  expectStatus(await request("/api/time-entries", "POST", { todoId: trackedTodo.id, projectId: tracked.id, startedAt: "2025-01-05T03:00:00.000Z", endedAt: "2025-01-05T04:00:00.000Z" }), 400, "Reject ambiguous manual target");
  for (const entry of manualProject) expectStatus(await request("/api/time-entries/" + entry.id, "DELETE"), 200, "Remove manual project record");
  const child = expectStatus(await request("/api/todos", "POST", { title: "Local child", date: today, projectId: tracked.id, parentTodoId: trackedTodo.id }), 201, "Create linked child").todo;
  expectStatus(await request("/api/todos/" + trackedTodo.id, "PUT", { ...trackedTodo, projectId: null }), 409, "Reject moving a parent separately");
  expectStatus(await request("/api/todos/bulk-update", "POST", { ids: [trackedTodo.id], action: { type: "PROJECT", value: null } }), 409, "Reject bulk project move with children");
  assert.equal(expectStatus(await request("/api/todos/" + child.id), 200, "Child remains linked").todo.parentTodoId, trackedTodo.id);
  expectStatus(await request("/api/todos/" + child.id, "DELETE"), 200, "Remove child");
  for (const entry of hour) expectStatus(await request("/api/time-entries/" + entry.id, "DELETE"), 200, "Remove tracked entry");
  expectStatus(await request("/api/todos/" + trackedTodo.id, "DELETE"), 200, "Remove tracked Todo");
  expectStatus(await request("/api/projects/" + tracked.id, "DELETE"), 200, "Remove tracked project");

  console.log("LOCAL E2E PASS: auth, CRUD, trash recovery, atomic backup, legacy Today plan compatibility, time block scheduling, manual target tracking, hierarchy guard, project deletion, preferences, and reflections.");
} finally {
  if (created) {
    // Only loopback URLs can reach this cleanup path.
    const cleanup = await request(`/api/todos/${id}/trash`, "POST").catch(() => undefined);
    if (cleanup?.data?.trashId) await request(`/api/trash/todos/${cleanup.data.trashId}`, "DELETE");
  }
}
