import { IconPicker } from "../components/common/IconPicker";
import { IconRenderer } from "../components/common/IconRenderer";
import { Modal } from "../components/common/Modal";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { entityColors, getEntityColor } from "../lib/entityColor";
import { workflowStatusLabels } from "../lib/todoLabels";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArchiveRestore, CheckCircle2, CircleDot, ExternalLink, MoreHorizontal, PauseCircle, Pencil, Plus, Save, Target, Trash2, X } from "lucide-react";
import { ProjectDecisionLog } from "../components/project/ProjectDecisionLog";
import { PageHeader } from "../components/common/PageHeader";
import { SelectField } from "../components/ui/SelectField";
import { ProjectKanban, type ProjectWipLimits } from "../components/project/ProjectKanban";
import { ProjectGithubPanel } from "../components/project/ProjectGithubPanel";
import { WorkspaceTabs } from "../components/layout/WorkspaceTabs";
import { useDismissibleDetails } from "../hooks/useDismissibleDetails";
import { useWorkspaceTabs } from "../hooks/useWorkspaceTabs";
import { TargetTimerButton } from "../components/timer/TargetTimerButton";
import { ProjectOverviewTools } from "../components/project/ProjectOverviewTools";
import type { ProjectDuplicateMode } from "../hooks/useProjects";
import type { Category } from "../types/category";
import type { Memo } from "../types/memo";
import type { Milestone, MilestoneInput, Project, ProjectDecision, ProjectDecisionInput, ProjectInput, ProjectResource, ProjectStatus } from "../types/project";
import type { Todo, TodoInput } from "../types/todo";

const projectStatusLabel: Record<ProjectStatus, string> = {
  PLANNING: "계획",
  ACTIVE: "진행 중",
  ON_HOLD: "일시 중지",
  DONE: "완료",
};

const createResourceId = () => typeof crypto !== "undefined" && "randomUUID" in crypto
  ? crypto.randomUUID()
  : `resource-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const isHttpUrl = (value: string) => {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

type ProjectPageProps = {
  focusedProjectId?: string | null;
  onSearchTargetOpened?: () => void;
  projects: Project[];
  memos: Memo[];
  onOpenMemo: (id: string) => void;
  milestones: Milestone[];
  decisions: ProjectDecision[];
  todos: Todo[];
  categories: Category[];
  onAddProject: (input: ProjectInput) => Promise<Project | undefined> | Project | undefined;
  onUpdateProject: (id: string, input: Partial<ProjectInput>) => Promise<Project | undefined> | Project | undefined;
  onDeleteProject: (id: string) => Promise<boolean> | boolean;
  onDuplicateProject: (id: string, input: { name: string; mode: ProjectDuplicateMode }) => Promise<Project | undefined> | Project | undefined;
  onArchiveProject: (id: string) => Promise<Project | undefined> | Project | undefined;
  onUnarchiveProject: (id: string) => Promise<Project | undefined> | Project | undefined;
  onAddMilestone: (input: MilestoneInput) => Promise<Milestone | undefined> | Milestone | undefined;
  onUpdateMilestone: (id: string, input: Partial<MilestoneInput>) => Promise<Milestone | undefined> | Milestone | undefined;
  onDeleteMilestone: (id: string) => Promise<boolean> | boolean;
  onAddDecision: (input: ProjectDecisionInput) => Promise<ProjectDecision | undefined> | ProjectDecision | undefined;
  onDeleteDecision: (id: string) => Promise<boolean> | boolean;
  onAddTodo: (input: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  onUpdateTodo: (id: string, input: Partial<Omit<Todo, "id" | "createdAt">>) => Promise<Todo | undefined> | Todo | undefined;
  onDeleteTodo: (id: string) => void;
  onToggleTodo: (id: string) => void;
  onDetachTodo: (id: string, projectId: string, includeChildren: boolean) => Promise<boolean>;
  onOpenProjectTodos: (projectId: string) => void;
  onReorderTodos: (ids: string[]) => Promise<boolean>;
  wipLimits: ProjectWipLimits;
  onChangeWipLimits: (next: ProjectWipLimits) => void;
};

export function ProjectPage({
  focusedProjectId,
  onSearchTargetOpened,
  projects,
  memos,
  onOpenMemo,
  milestones,
  decisions,
  todos,
  categories,
  onAddProject,
  onUpdateProject,
  onDeleteProject,
  onDuplicateProject,
  onArchiveProject,
  onUnarchiveProject,
  onAddMilestone,
  onUpdateMilestone,
  onDeleteMilestone,
  onAddDecision,
  onDeleteDecision,
  onAddTodo,
  onUpdateTodo,
  onToggleTodo,
  onDeleteTodo,
  onDetachTodo,
  onOpenProjectTodos,
  onReorderTodos,
  wipLimits,
  onChangeWipLimits,
}: ProjectPageProps) {
  const activeProjects = useMemo(() => projects.filter((project) => !project.archived), [projects]);
  const archivedProjects = useMemo(() => projects.filter((project) => project.archived), [projects]);
  const [showArchived, setShowArchived] = useState(false);
  const visibleProjects = showArchived ? archivedProjects : activeProjects;
  const { opened, activeId, closed, open: setSelectedId, close: closeTab, showList, reopen } = useWorkspaceTabs("project");
  const selectedId = activeId ?? "";
  const projectMenuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(projectMenuRef, selectedId);
  const availableIds = projects.map((project) => project.id);
  const openedProjects = opened.flatMap((id) => {
    const project = projects.find((item) => item.id === id);
    return project ? [{ id, title: project.name, color: getEntityColor(project, projects), icon: project.icon }] : [];
  });
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [newName, setNewName] = useState("");
  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [milestoneDate, setMilestoneDate] = useState("");
  const [milestoneEdit, setMilestoneEdit] = useState<{ id: string; title: string; targetDate: string } | null>(null);
  const [savingMilestone, setSavingMilestone] = useState(false);
  const [editingProject, setEditingProject] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [projectDescription, setProjectDescription] = useState("");
  const [projectStartDate, setProjectStartDate] = useState("");
  const [projectColor, setProjectColor] = useState("");
  const [projectIcon, setProjectIcon] = useState("");
  const [projectCategory, setProjectCategory] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [resourceLabel, setResourceLabel] = useState("");
  const [resourceUrl, setResourceUrl] = useState("");
  const [resourceError, setResourceError] = useState("");
  const [deletingProject, setDeletingProject] = useState(false);
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false);
  const [pendingDeleteMilestoneId, setPendingDeleteMilestoneId] = useState<string | null>(null);
  const [projectDialog, setProjectDialog] = useState<"milestones" | "decisions" | "resources" | "memos" | null>(null);

  useEffect(() => {
    if (!focusedProjectId) return;
    const project = projects.find((item) => item.id === focusedProjectId);
    if (!project) return;
    setShowArchived(project.archived);
    setSelectedId(project.id);
    onSearchTargetOpened?.();
  }, [focusedProjectId, projects, onSearchTargetOpened, setSelectedId]);

  useEffect(() => {
    setProjectDialog(null);
    setEditingProject(false);
    setResourceLabel("");
    setResourceUrl("");
    setResourceError("");
  }, [selectedId]);

  const selected = projects.find((project) => project.id === selectedId);
  const projectTodos = useMemo(() => todos.filter((todo) => todo.projectId === selectedId && !todo.archived), [selectedId, todos]);
  const projectMilestones = useMemo(() => milestones.filter((milestone) => milestone.projectId === selectedId), [milestones, selectedId]);
  const projectDecisions = useMemo(() => decisions.filter((decision) => decision.projectId === selectedId), [decisions, selectedId]);
  const [showDuplicate, setShowDuplicate] = useState(false);
  const [projectViews, setProjectViews] = useState<Record<string, "board" | "issues" | "pulls">>({});
  const projectView = projectViews[selectedId] ?? "board";
  const unassignedMilestoneTodos = projectTodos.filter((todo) => !todo.milestoneId).length;
  const createProject = async (event: FormEvent) => {
    event.preventDefault();
    if (!newName.trim()) return;

    const created = await onAddProject({
      name: newName.trim(),
      defaultCategoryId: newCategory || null,
      status: "ACTIVE",
      resources: [],
    });
    if (!created) return;

    setSelectedId(created.id);
    setNewName("");
    setNewCategory("");
    setShowCreateProject(false);
    setShowArchived(false);
  };

  const deleteSelectedProject = async () => {
    if (!selected || deletingProject) return;
    setDeletingProject(true);
    try {
      const deleted = await Promise.resolve(onDeleteProject(selected.id));
      if (deleted) {
        setConfirmDeleteProject(false);
        closeTab(selected.id);
      }
    } finally {
      setDeletingProject(false);
    }
  };

  const beginProjectEdit = () => {
    if (!selected) return;
    setProjectName(selected.name);
    setProjectDescription(selected.description || "");
    setProjectStartDate(selected.startDate || "");
    setProjectColor(selected.color || "");
    setProjectIcon(selected.icon || "");
    setProjectCategory(selected.defaultCategoryId || "");
    setEditingProject(true);
  };

  const saveProjectInfo = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !projectName.trim()) return;

    const updated = await onUpdateProject(selected.id, {
      name: projectName.trim(),
      description: projectDescription.trim() || undefined,
      startDate: projectStartDate || undefined,
      color: projectColor,
      icon: projectIcon,
      defaultCategoryId: projectCategory || null,
    });
    if (updated) setEditingProject(false);
  };

  const addResource = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || selected.archived) return;

    const label = resourceLabel.trim();
    const url = resourceUrl.trim();
    if (!label) {
      setResourceError("링크 이름을 입력하세요.");
      return;
    }
    if (!isHttpUrl(url)) {
      setResourceError("http 또는 https 주소를 입력하세요.");
      return;
    }

    const resources = selected.resources || [];
    if (resources.length >= 12) {
      setResourceError("프로젝트 자료 링크는 최대 12개까지 등록할 수 있습니다.");
      return;
    }
    if (resources.some((resource) => resource.url === url)) {
      setResourceError("이미 등록된 주소입니다.");
      return;
    }

    const next: ProjectResource[] = [...resources, { id: createResourceId(), label, url }];
    const updated = await onUpdateProject(selected.id, { resources: next });
    if (!updated) return;

    setResourceLabel("");
    setResourceUrl("");
    setResourceError("");
  };

  const removeResource = async (resourceId: string) => {
    if (!selected || selected.archived) return;
    await onUpdateProject(selected.id, {
      resources: (selected.resources || []).filter((resource) => resource.id !== resourceId),
    });
  };

  const createMilestone = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !milestoneTitle.trim()) return;

    const created = await onAddMilestone({
      projectId: selected.id,
      title: milestoneTitle.trim(),
      targetDate: milestoneDate || undefined,
    });
    if (!created) return;

    setMilestoneTitle("");
    setMilestoneDate("");
  };

  const saveMilestone = async (event: FormEvent) => {
    event.preventDefault();
    if (!milestoneEdit?.title.trim() || !selected || selected.archived || savingMilestone) return;
    setSavingMilestone(true);
    try {
      const saved = await onUpdateMilestone(milestoneEdit.id, {
        title: milestoneEdit.title.trim(), targetDate: milestoneEdit.targetDate || undefined,
      });
      if (saved) setMilestoneEdit(null);
    } finally {
      setSavingMilestone(false);
    }
  };

  return (
    <div className="page-shell project-page">
      <PageHeader title="프로젝트"
        meta={`진행 ${activeProjects.length}개`}
        actions={<>

            <button type="button" className="btn-secondary" onClick={() => { setShowArchived((value) => !value); setShowCreateProject(false); showList(); }}>
              {showArchived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
              {showArchived ? "진행 프로젝트" : `보관 ${archivedProjects.length}`}
            </button>
            {!showArchived ? (
              <button type="button" className="btn-secondary" onClick={() => setShowCreateProject((value) => !value)}>
                <Plus size={16} />{showCreateProject ? "추가 닫기" : "프로젝트 추가"}
              </button>
            ) : null}

        </>}
      />

      {showCreateProject && !showArchived ? (
        <form className="grid gap-2 border-b border-ui-divider py-4 sm:grid-cols-[minmax(0,1fr)_minmax(140px,0.5fr)_auto] sm:items-end" onSubmit={createProject}>
          <input className="field" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="새 프로젝트 이름" autoFocus />
          <label className="text-xs text-ui-muted">기본 카테고리<SelectField wrapperClassName="w-full" value={newCategory} onChange={event => setNewCategory(event.target.value)}><option value="">없음</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</SelectField></label>
          <button className="btn-secondary" type="submit" disabled={!newName.trim()}><Plus size={16} />추가</button>
        </form>
      ) : null}

      <WorkspaceTabs label="프로젝트 작업 탭" items={openedProjects} activeId={activeId}
        onList={showList} onSelect={setSelectedId} onClose={closeTab}
        onReopen={() => reopen(availableIds)} canReopen={closed.some((id) => availableIds.includes(id))} />
      <div className="project-v4-workspace">
        <div className="project-v4-main min-w-0">
      {selected ? (
        <div className="project-detail min-w-0 space-y-3">
          <section className="project-overview py-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <IconRenderer icon={selected.icon} color={getEntityColor(selected, projects)} name={selected.name} className={selected.icon ? "h-6 w-6 border-0 bg-transparent" : "h-3 w-3"} />
                  <h2 className="min-w-0 text-xl font-semibold tracking-tight text-ui-text">
                    {selected.name}
                  </h2>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-400">
                  {!selected.archived ? <TargetTimerButton target={{ projectId: selected.id }} label={selected.name} /> : null}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <SelectField aria-label="프로젝트 상태" className="min-h-8 h-8 w-auto py-1 text-xs" value={selected.status} onChange={(event) => void onUpdateProject(selected.id, { status: event.target.value as ProjectStatus })} disabled={selected.archived || deletingProject}>
                  <option value="PLANNING">계획</option>
                  <option value="ACTIVE">진행 중</option>
                  <option value="ON_HOLD">일시 중지</option>
                  <option value="DONE">완료</option>
                </SelectField>
                <details ref={projectMenuRef} className="project-actions-menu">
                  <summary className="btn-secondary min-h-8 h-8 px-2.5" aria-label="프로젝트 관리 메뉴" title="프로젝트 관리 메뉴">
                    <MoreHorizontal size={17} aria-hidden="true" />
                  </summary>
                  <div className="project-actions-menu__panel" role="group" aria-label="프로젝트 관리" onClick={(event) => {
                    const menu = event.currentTarget.closest("details");
                    if (menu) menu.open = false;
                  }}>
                    {!selected.archived ? <button type="button" onClick={beginProjectEdit}><Pencil size={15} />정보·아이콘·카테고리 수정</button> : null}
                    <button type="button" onClick={() => onOpenProjectTodos(selected.id)}>전체 할 일에서 보기</button>
                    <button type="button" onClick={() => setProjectDialog("resources")}>자료 링크</button>
                    <button type="button" onClick={() => setProjectDialog("milestones")}>마일스톤 관리</button>
                    <button type="button" onClick={() => setProjectDialog("memos")}>연결된 메모</button>
                    {projectDecisions.length ? <button type="button" onClick={() => setProjectDialog("decisions")}>기존 결정 기록</button> : null}
                    <button type="button" onClick={() => setShowDuplicate(true)}>복제</button>
                    {selected.archived ? (
                      <button type="button" onClick={() => void onUnarchiveProject(selected.id)} disabled={deletingProject}>
                        <ArchiveRestore size={15} />복원
                      </button>
                    ) : (
                      <button type="button" onClick={() => void onArchiveProject(selected.id)} disabled={deletingProject}>
                        <Archive size={15} />보관
                      </button>
                    )}
                    <button type="button" className="project-actions-menu__danger" onClick={() => setConfirmDeleteProject(true)} disabled={deletingProject}>
                      <Trash2 size={15} />{deletingProject ? "삭제 중" : "삭제"}
                    </button>
                  </div>
                </details>
              </div>
            </div>

            <details key={selected.id} className="mt-3 border-t border-ui-divider pt-3 text-sm text-ui-secondary">
              <summary className="cursor-pointer font-semibold text-ui-text">프로젝트 개요 · {projectTodos.filter((todo) => todo.completed).length}/{projectTodos.length} 완료</summary>
              {selected.startDate ? <p className="mt-2">시작일 {selected.startDate}</p> : null}
              {selected.description ? <p className="mt-2 whitespace-pre-wrap break-words">{selected.description}</p> : null}
            </details>

            {editingProject ? (
              <form className="mt-4 grid gap-3 border-t border-ui-divider pt-4 lg:grid-cols-2" onSubmit={saveProjectInfo}>
                <label className="text-xs font-semibold text-ink-400">프로젝트 이름<input className="field mt-1.5" value={projectName} onChange={(event) => setProjectName(event.target.value)} maxLength={120} /></label>
                <fieldset className="text-xs font-semibold text-ink-400">
                  <legend>색상</legend>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {entityColors.map((color, index) => (
                      <button type="button" key={color} aria-label={["파랑", "초록", "황갈색", "장밋빛", "보라", "청록"][index]}
                        aria-pressed={projectColor === color} onClick={() => setProjectColor(color)}
                        className="grid h-8 w-8 place-items-center rounded-md border border-ui-divider aria-pressed:border-ui-focus">
                        <span className="h-4 w-4 rounded-full" style={{ background: `var(--entity-${color})` }} />
                      </button>
                    ))}
                  </div>
                  <input className="field mt-1" aria-label="직접 색상 입력" placeholder="자동 색상" value={projectColor} onChange={(event) => setProjectColor(event.target.value)} maxLength={20} />
                </fieldset>
                <fieldset className="min-w-0 text-xs font-semibold text-ink-400"><legend>아이콘</legend><IconPicker value={projectIcon} onChange={setProjectIcon} color={getEntityColor({ ...selected, color: projectColor }, projects)} name={projectName} /></fieldset>
                <label className="text-xs font-semibold text-ink-400">기본 카테고리<SelectField wrapperClassName="mt-1.5 w-full" value={projectCategory} onChange={event => setProjectCategory(event.target.value)}><option value="">없음</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</SelectField><span className="mt-1 block text-ui-muted">새 Todo에만 적용됩니다. 기존 작업은 유지합니다.</span></label>
                <label className="text-xs font-semibold text-ink-400">시작일<input className="field mt-1.5" type="date" value={projectStartDate} onChange={(event) => setProjectStartDate(event.target.value)} /></label>
                <label className="text-xs font-semibold text-ink-400 lg:col-span-2">설명<textarea className="field mt-1.5 min-h-24 resize-y" value={projectDescription} onChange={(event) => setProjectDescription(event.target.value)} maxLength={1000} placeholder="프로젝트의 목표와 범위를 짧게 기록하세요." /></label>
                <div className="flex justify-end gap-2 lg:col-span-2">
                  <button type="button" className="btn-secondary" onClick={() => setEditingProject(false)}><X size={15} />취소</button>
                  <button type="submit" className="btn-primary" disabled={!projectName.trim()}><Save size={15} />저장</button>
                </div>
              </form>
            ) : null}

          </section>
          {projectDialog === "resources" ? <Modal title="자료 링크" onClose={() => setProjectDialog(null)}>

              {(selected.resources || []).length ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {(selected.resources || []).map((resource) => (
                    <div key={resource.id} className="inline-flex max-w-full items-center rounded-md border border-ink-700/70 bg-ink-950/35">
                      <a className="inline-flex min-h-9 min-w-0 items-center gap-1.5 px-2.5 text-xs font-semibold text-ink-300 hover:text-accent-200" href={resource.url} target="_blank" rel="noreferrer" title={resource.url}>
                        <ExternalLink size={13} className="shrink-0" />
                        <span className="truncate">{resource.label}</span>
                      </a>
                      {!selected.archived ? <button type="button" className="flex h-9 w-8 shrink-0 items-center justify-center border-l border-ink-800 text-ink-600 hover:text-danger" onClick={() => void removeResource(resource.id)} aria-label={`${resource.label} 링크 삭제`}><X size={13} /></button> : null}
                    </div>
                  ))}
                </div>
              ) : <p className="mt-3 text-xs text-ink-500">자주 여는 저장소, 배포 주소, 문서를 연결해두면 프로젝트 화면에서 바로 이동할 수 있습니다.</p>}

              {!selected.archived ? (
                <form className="mt-3 grid gap-2 lg:grid-cols-[11rem_minmax(0,1fr)_auto]" onSubmit={addResource}>
                  <input className="field min-h-9 py-1.5 text-xs" value={resourceLabel} onChange={(event) => setResourceLabel(event.target.value)} placeholder="예: GitHub 저장소" maxLength={80} />
                  <input className="field min-h-9 py-1.5 text-xs" type="url" value={resourceUrl} onChange={(event) => { setResourceUrl(event.target.value); setResourceError(""); }} placeholder="https://..." maxLength={2048} />
                  <button type="submit" className="btn-secondary min-h-9 py-1.5 text-xs" disabled={!resourceLabel.trim() || !resourceUrl.trim()}><Plus size={14} />링크 추가</button>
                  {resourceError ? <p className="text-xs font-semibold text-danger lg:col-span-3">{resourceError}</p> : null}
                </form>
              ) : null}
          </Modal> : null}

          {showDuplicate ? <Modal title="프로젝트 복제" onClose={() => setShowDuplicate(false)}><ProjectOverviewTools duplicateOnly
            project={selected}
            todos={projectTodos}
            milestones={projectMilestones}
            onUpdateTodo={onUpdateTodo}
            onUpdateProject={onUpdateProject}
            onDuplicateProject={onDuplicateProject}
            onDuplicated={(project) => {
              setShowDuplicate(false);
              setShowArchived(false);
              setSelectedId(project.id);
            }}
          /></Modal> : null}

          {projectDialog === "milestones" ? <Modal title="마일스톤 관리" onClose={() => { setMilestoneEdit(null); setProjectDialog(null); }}><section className="py-2">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2"><Target size={17} className="text-accent-300" /><h3 className="font-bold text-ink-100">마일스톤</h3></div>
              {projectTodos.length ? <span className="text-xs text-ink-400">미지정 Todo {unassignedMilestoneTodos}개</span> : null}
            </div>

            {!selected.archived ? (
              <form className="mb-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto]" onSubmit={createMilestone}>
                <input className="field" value={milestoneTitle} onChange={(event) => setMilestoneTitle(event.target.value)} placeholder="마일스톤" />
                <input className="field" type="date" value={milestoneDate} onChange={(event) => setMilestoneDate(event.target.value)} />
                <button className="btn-secondary" type="submit" disabled={!milestoneTitle.trim()}><Plus size={15} />추가</button>
              </form>
            ) : null}

            <div className="space-y-3">
              {projectMilestones.length ? projectMilestones.map((milestone) => {
                const milestoneTodos = projectTodos.filter((todo) => todo.milestoneId === milestone.id);
                const milestoneCompleted = milestoneTodos.filter((todo) => todo.completed).length;
                const milestoneProgress = milestoneTodos.length ? Math.round((milestoneCompleted / milestoneTodos.length) * 100) : 0;
                return (
                  <div key={milestone.id} className="border-b border-ink-700/35 py-3">
                    <div className="flex items-start gap-2">
                      <button type="button" disabled={selected.archived || savingMilestone} className="icon-btn h-9 w-9 shrink-0 rounded-md" onClick={() => void onUpdateMilestone(milestone.id, { status: milestone.status === "DONE" ? "TODO" : "DONE" })} aria-label="마일스톤 완료 토글">
                        {milestone.status === "DONE" ? <CheckCircle2 size={16} className="text-success" /> : <CircleDot size={16} />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className={`min-w-0 truncate text-sm font-semibold ${milestone.status === "DONE" ? "text-ink-500 line-through" : "text-ink-100"}`}>{milestone.title}</p>
                          <span className="text-[11px] font-semibold text-ink-400">{milestoneCompleted}/{milestoneTodos.length} · {milestoneProgress}%</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-2 text-xs text-ink-400">
                          {milestone.targetDate ? <span>일정 {milestone.targetDate}</span> : null}
                          <span>Todo {milestoneTodos.length}개</span>
                        </div>
                      </div>
                      <button type="button" disabled={selected.archived || savingMilestone} className="icon-btn h-9 w-9 shrink-0" onClick={() => setMilestoneEdit({ id: milestone.id, title: milestone.title, targetDate: milestone.targetDate || "" })} aria-label="마일스톤 수정"><Pencil size={14} /></button>
                      <button type="button" disabled={selected.archived || savingMilestone} className="icon-btn h-9 w-9 shrink-0 rounded-md hover:text-danger" onClick={() => setPendingDeleteMilestoneId(milestone.id)} aria-label="마일스톤 삭제"><Trash2 size={14} /></button>
                    </div>

                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-800">
                      <div className="h-full bg-accent-500 transition-[width]" style={{ width: `${milestoneProgress}%` }} />
                    </div>

                    {!selected.archived && milestoneEdit?.id === milestone.id ? <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={saveMilestone}>
                      <input className="field min-w-0 flex-1" aria-label="마일스톤 제목" value={milestoneEdit.title} onChange={(event) => setMilestoneEdit({ ...milestoneEdit, title: event.target.value })} disabled={savingMilestone} autoFocus required />
                      <input className="field w-auto" type="date" aria-label="마일스톤 목표일" value={milestoneEdit.targetDate} onChange={(event) => setMilestoneEdit({ ...milestoneEdit, targetDate: event.target.value })} disabled={savingMilestone} />
                      <button className="btn-primary" type="submit" disabled={savingMilestone || !milestoneEdit.title.trim()}>저장</button>
                      <button className="btn-secondary" type="button" disabled={savingMilestone} onClick={() => setMilestoneEdit(null)}>취소</button>
                    </form> : null}
                    {milestoneTodos.length ? (
                      <div className="mt-3 space-y-1.5 border-t border-ink-800/70 pt-2.5">
                        {milestoneTodos.map((todo) => (
                          <div key={todo.id} className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-ink-900/45">
                            <button type="button" onClick={() => onToggleTodo(todo.id)} className={`h-3.5 w-3.5 shrink-0 rounded-full border ${todo.completed ? "border-success bg-success" : "border-ink-600"}`} aria-label={`${todo.title} 완료 토글`} />
                            <span className={`min-w-0 flex-1 truncate ${todo.completed ? "text-ink-500 line-through" : "text-ink-300"}`}>{todo.title}</span>
                            <span className="shrink-0 text-xs text-ink-400">{workflowStatusLabels[todo.workflowStatus]}</span>
                          </div>
                        ))}
                      </div>
                    ) : <p className="mt-3 border-t border-ink-800/70 pt-2.5 text-xs text-ink-600">연결된 Todo가 없습니다.</p>}
                  </div>
                );
              }) : <p className="py-4 text-center text-sm text-ink-500">아직 마일스톤이 없습니다.</p>}
            </div>
          </section></Modal> : null}

          {projectDialog === "memos" ? <Modal title="연결된 메모" onClose={() => setProjectDialog(null)}>
            <div className="workspace-document-list">
              {memos.filter((memo) => memo.projectIds.includes(selected.id)).map((memo) => (
                <button type="button" key={memo.id} className="workspace-document-row" onClick={() => onOpenMemo(memo.id)}>
                  <span>{memo.title?.trim() || memo.content.trim().split("\n")[0]?.slice(0, 80) || "제목 없는 메모"}</span>
                </button>
              ))}
              {!memos.some((memo) => memo.projectIds.includes(selected.id)) ? <p className="py-4 text-sm text-ui-muted">연결된 메모가 없습니다.</p> : null}
            </div>
          </Modal> : null}
          {projectDialog === "decisions" ? <Modal title="기존 결정 기록" onClose={() => setProjectDialog(null)}><ProjectDecisionLog projectId={selected.id} archived decisions={projectDecisions} onAdd={onAddDecision} onDelete={onDeleteDecision} /></Modal> : null}
          <div className="flex items-center gap-2">
          <div className="page-tabs flex-1" role="group" aria-label="프로젝트 보기">
            {([["board", "칸반"], ["issues", "Issues"], ["pulls", "Pull Requests"]] as const).map(([view, label]) =>
              <button key={view} type="button" className="page-tab" aria-pressed={projectView === view} onClick={() => setProjectViews(current => ({ ...current, [selected.id]: view }))}>{label}</button>
            )}
          </div>
          <button type="button" className="btn-secondary text-xs" onClick={() => setProjectDialog("memos")}>연결 메모 {memos.filter(memo => memo.projectIds.includes(selected.id)).length}</button>
          </div>
          {projectView === "board" ? (
          <ProjectKanban key={selected.id} project={selected} todos={projectTodos} milestones={projectMilestones} categories={categories} projects={projects} onAddTodo={onAddTodo} onUpdateTodo={onUpdateTodo} onToggleTodo={onToggleTodo} onDeleteTodo={onDeleteTodo} onDetachTodo={onDetachTodo} onReorderTodos={onReorderTodos} wipLimits={wipLimits} onChangeWipLimits={onChangeWipLimits} />
          ) : <ProjectGithubPanel key={`${selected.id}:${projectView}`} project={selected} todos={projectTodos} kind={projectView} onAdd={onAddTodo} onUpdate={onUpdateTodo} onConnect={() => setProjectDialog("resources")} />}

        </div>
      ) : visibleProjects.length ? (
        <div className="workspace-document-list" aria-label="프로젝트 전체 목록">
          {visibleProjects.map((project) => {
            const items = todos.filter((todo) => todo.projectId === project.id && !todo.archived);
            const completed = items.filter((todo) => todo.completed).length;
            const rate = items.length ? Math.round((completed / items.length) * 100) : 0;
            const defaultCategory = categories.find((cat) => cat.id === project.defaultCategoryId)?.name;
            return (
              <button key={project.id} type="button" className="workspace-document-row" onClick={() => setSelectedId(project.id)}>
                <span className="workspace-document-row__name min-w-0 flex-1">
                  <IconRenderer icon={project.icon} color={getEntityColor(project, projects)} name={project.name} className={project.icon ? "h-5 w-5 border-0 bg-transparent" : "h-2.5 w-2.5"} />
                  <span className="truncate font-medium text-ui-text">{project.name}</span>
                  {defaultCategory ? <span className="hidden text-xs text-ui-muted sm:inline">· {defaultCategory}</span> : null}
                </span>
                <span className="flex shrink-0 items-center gap-3 text-xs tabular-nums text-ui-muted">
                  {items.length > 0 ? (
                    <span className="hidden items-center gap-2 sm:inline-flex">
                      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-ui-inset">
                        <span className="block h-full rounded-full bg-accent-500" style={{ width: `${rate}%` }} />
                      </span>
                      <span>{completed}/{items.length}</span>
                    </span>
                  ) : <span>작업 없음</span>}
                  <span className="min-w-[3.5rem] text-right font-medium text-ui-secondary">{projectStatusLabel[project.status]}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="app-card flex min-h-56 items-center justify-center p-6 text-center">
          <div>
            <PauseCircle className="mx-auto text-ink-600" />
            <p className="mt-3 text-sm font-semibold text-ink-400">{showArchived ? "보관된 프로젝트가 없습니다." : "프로젝트를 추가해 시작하세요."}</p>
          </div>
        </div>
      )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteProject && Boolean(selected)}
        title="프로젝트 삭제"
        description={selected ? `"${selected.name}" 프로젝트를 삭제할까요? 연결된 Todo는 유지되지만 프로젝트 연결이 해제되며, 마일스톤과 의사결정 기록은 함께 삭제됩니다.` : ""}
        confirmLabel="프로젝트 삭제"
        tone="danger"
        busy={deletingProject}
        onConfirm={deleteSelectedProject}
        onCancel={() => { if (!deletingProject) setConfirmDeleteProject(false); }}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteMilestoneId)}
        title="마일스톤 삭제"
        description="마일스톤을 삭제할까요? 연결된 Todo의 마일스톤 지정만 해제되며 할 일은 유지됩니다."
        confirmLabel="마일스톤 삭제"
        tone="danger"
        onConfirm={async () => {
          const targetId = pendingDeleteMilestoneId;
          setPendingDeleteMilestoneId(null);
          if (targetId) await onDeleteMilestone(targetId);
        }}
        onCancel={() => setPendingDeleteMilestoneId(null)}
      />
    </div>
  );
}
