import type { Area, AreaRef, AreaState, Project, ProjectRef, ProjectState, Ref, TaskRef } from "../domain/entities.js";
import type {
  AreaInput, AreaOperations, AreaQuery, ContentUpdate, ProjectInput, ProjectMaterial, ProjectMaterialRef, ProjectMaterials,
  ProjectOperations, ProjectQuery, TextEdit, WorkspaceInspection,
} from "../domain/knowledge-backend-port.js";
import type {
  ControlGrant, CreateReceipt, Failure, GrantedWriteGuard, Result, Snapshot, Version, WriteReceipt,
} from "../domain/operation-types.js";
import { readCursor, queryPage } from "./craft-pagination.js";
import { LINKS_HEADING } from "./craft-documents.js";
import { nextFenceState } from "./craft-markdown.js";
import type { KnowledgeLayout } from "../domain/user-control-port.js";
import type { CraftConnection, CraftSpace } from "./craft-connection.js";
import type { TemplateLanguage } from "./craft-templates.js";

/**
 * Areas and Projects as standalone Craft documents organized in browsable folders.
 *
 * - `Areas/`: active Areas sit in the `Areas` folder; inactive Areas sit in `Areas/Inactive/`
 *   (created on demand when an Area is created or transitioned inactive).
 * - `Projects/`: five lifecycle subfolders (`Active`, `Planned`, `Paused`, `Completed`, `Canceled`)
 *   encode `ProjectState` directly so sidebar browsing and drag-and-drop match domain state.
 * - `Project.primaryArea` is stored as a compact `- Primary Area: [Title](block://<id>)` block
 *   at the top of the Project document. Tasks live as native task blocks inside the Project document.
 */
export type CraftBlockPosition =
  | { pageId: string; position: "start" | "end" }
  | { siblingId: string; position: "before" | "after" }
  | { date: string; position: "start" | "end" };

export type CraftBlock = {
  id: string;
  type: string;
  listStyle?: string;
  indentationLevel?: number;
  textStyle?: string;
  markdown?: string;
  title?: string;
  taskInfo?: { state?: string; scheduleDate?: string | null; deadlineDate?: string | null };
  properties?: Record<string, unknown>;
  metadata?: { lastModifiedAt?: string };
  content?: CraftBlock[];
  items?: CraftBlock[];
  nextCursor?: string;
};

export type CraftFolderEntry = WorkspaceInspection["candidates"]["folders"][number];

/** Where a Task lives: its grant root key and kind (inbox, daily-note, project or document). */
export type TaskContainer = { key: string; kind: "inbox" | "daily-note" | "document" | "project"; date?: string; rootId?: string; projectId?: string };

export type CraftEdits = Map<string, { text: string; previousList: string | undefined; previousIndent?: number | undefined }>;

export type CraftContext = {
  connection: CraftConnection;
  backendId: string;
  space(): Promise<Result<CraftSpace>>;
  layout(): Promise<Result<KnowledgeLayout["locations"] | null>>;
  metadataLanguage(): Promise<TemplateLanguage>;
  readBlock(id: string, depth: number): Promise<Result<CraftBlock>>;
  readBlocks(ids: string[], depth: number): Promise<Result<Map<string, CraftBlock>>>;
  addBlocks(payload: { markdown: string } | { blocks: Record<string, unknown>[] }, position: CraftBlockPosition): Promise<Result<CraftBlock[]>>;
  addFormattedBlocks(markdown: string, position: CraftBlockPosition): Promise<Result<CraftBlock[]>>;
  updateBlocks(blocks: Record<string, unknown>[]): Promise<Result<CraftBlock[]>>;
  deleteBlocks(blockIds: string[]): Promise<Result<void>>;
  moveBlocks(blockIds: string[], position: CraftBlockPosition): Promise<Result<void>>;
  createDocument(title: string, destination: { folderId: string } | { destination: "templates" | "unsorted" }): Promise<Result<{ id: string; title: string }>>;
  moveDocument(documentId: string, folderId: string): Promise<Result<void>>;
  folderTree(refresh?: boolean): Promise<Result<CraftFolderEntry[]>>;
  ensureSubfolder(rootFolderId: string, segments: readonly string[]): Promise<Result<string>>;
  pageTitleOf(block: CraftBlock): string;
  digestOf(block: CraftBlock): Version;
  bodyOf(block: CraftBlock): string;
  /** Nested native Collections are not completely represented by body text. */
  contentCoverage(block: CraftBlock): "complete" | "partial";
  /** Enforce a runtime-resolved grant whose root must equal `rootId` exactly. */
  authorizeRoot(guard: GrantedWriteGuard, operation: string, rootId: string, target?: Ref): Promise<Result<ControlGrant>>;
  /** Plan literal edits against a block's children; conflict on ambiguity. */
  planEdits(block: CraftBlock, edits: TextEdit[], target: Ref): Result<CraftEdits>;
  writeEdits(plans: CraftEdits): Promise<Result<void>>;
  /** Append a body to a page, copying the local files it references (see craft.ts writeBody). */
  writeBody(pageId: string, markdown: string, expected?: Version): Promise<Result<{ media: number; mediaVersion?: Version }>>;
  /** Check a body's local file references and upload route without writing; call before creating its record. */
  attachOriginal(ref: Ref, reference: string, expected: Version): Promise<Result<WriteReceipt>>;
  checkBody(markdown: string): Promise<Result<void>>;
  /** Prose, including reasons and link contexts, cannot create native Tasks. */
  checkProse(markdown: string): Result<void>;
  /** Whether a read-back shows every planned edit, including paragraphs split into following siblings. */
  matchesBody(children: CraftBlock[], text: string): boolean;
  editsApplied(after: CraftBlock, plans: CraftEdits): boolean;
  today(): string;
  /** A Task's grant container (inbox, Daily Note, Project document or unmanaged document). */
  taskContainer(ref: TaskRef): Promise<Result<TaskContainer>>;
  /** Enforce a grant against a Task's real container, so the `daily-notes` wildcard applies to Daily Note Tasks. */
  authorizeContainer(guard: GrantedWriteGuard, operation: string, container: TaskContainer, target?: Ref): Promise<Result<ControlGrant>>;
  /** A folder and all its descendants (Craft's folder listing is not recursive). */
  folderWithDescendants(folderId: string, refresh?: boolean): Promise<Result<string[]>>;
  /** IDs linked to or from an endpoint, for relatedTo predicates; set once the link module exists. */
  relatedIds?: (ref: Ref & { kind: string }) => Promise<Result<{ ids: Set<string>; limits: string[] }>>;
};

export const PROJECT_STATE_ORDER: readonly ProjectState[] = ["active", "planned", "paused", "completed", "canceled"];

export const PROJECT_STATE_FOLDERS: Record<ProjectState, { en: string; "zh-CN": string; aliases: readonly string[] }> = {
  active: { en: "Active", "zh-CN": "进行中", aliases: ["active", "ongoing", "进行中"] },
  planned: { en: "Planned", "zh-CN": "计划中", aliases: ["planned", "计划中"] },
  paused: { en: "Paused", "zh-CN": "已暂停", aliases: ["paused", "已暂停", "暂停"] },
  completed: { en: "Completed", "zh-CN": "已完成", aliases: ["completed", "done", "已完成"] },
  canceled: { en: "Canceled", "zh-CN": "已取消", aliases: ["canceled", "cancelled", "已取消"] },
};

export const AREA_INACTIVE_FOLDER = {
  en: "Inactive",
  "zh-CN": "已停用",
  aliases: ["inactive", "已停用", "停用"] as readonly string[],
};

export const PRIMARY_AREA_LINE = /^\s*(?:[-*+]\s+)?(?:Primary Area|所属领域|主领域)\s*[:：]\s*(?:\[(.+)\]\(block:\/\/([0-9a-fA-F-]{36})\)|block:\/\/([0-9a-fA-F-]{36})|([0-9a-fA-F-]{36}))\s*$/i;
const LEADING_PRIMARY_AREA_LINE = /^\s*(?:[-*+]\s+)?(?:Primary Area|所属领域|主领域)\s*[:：]\s*\S+.*$/i;
const LEADING_STATUS_LINE = /^\s*(?:[-*+]\s+)?(?:Status|状态)\s*[:：]\s*\S+.*$/i;

const PROJECT_TRANSITIONS: Record<ProjectState, ProjectState[]> = {
  planned: ["active", "canceled"],
  active: ["paused", "completed", "canceled"],
  paused: ["active", "completed", "canceled"],
  completed: [],
  canceled: [],
};
const AREA_TRANSITIONS: Record<AreaState, AreaState[]> = { active: ["inactive"], inactive: ["active"] };
const PROJECT_STATES: readonly ProjectState[] = ["planned", "active", "paused", "completed", "canceled"];
const AREA_STATES: readonly AreaState[] = ["active", "inactive"];
const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;
const UUID_EXACT = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const UUID_GLOBAL = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_LISTING_PAGES = 50;
const FOLDER_LIST_CONCURRENCY = 4;

/**
 * Extract the target Craft block/document UUID from a raw ID, `block://` URI,
 * `craftdocs://open?spaceId=...&blockId=...` deep link, Markdown link wrapper, or
 * Craft web editor URL (`/editor/d/<spaceId>/<docId>[/x/<blockId>]`), validating
 * `spaceId` against `expectedSpaceId` whenever the link carries one.
 */
export function extractCraftLocator(locator: string, expectedSpaceId: string): Result<string> {
  let clean = locator.trim();
  const mdLink = /^\[[^\]]*\]\(\s*<?([^>\s)]+)>?\s*\)$/.exec(clean);
  if (mdLink) clean = mdLink[1]!.trim();
  else if (clean.startsWith("<") && clean.endsWith(">")) clean = clean.slice(1, -1).trim();

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(clean)) {
    try {
      const url = new URL(clean);
      if (url.protocol === "block:") {
        const candidate = `${url.hostname}${url.pathname}`.replace(/^\/+|\/+$/g, "");
        return UUID_EXACT.test(candidate)
          ? { ok: true, value: candidate, limits: [] }
          : failure("invalid", "The block:// locator does not contain a valid Craft block ID.", "Pass a valid block://<uuid> reference.");
      }
      const spaceParam = url.searchParams.get("spaceId")?.trim();
      if (spaceParam && spaceParam.toLowerCase() !== expectedSpaceId.toLowerCase()) {
        return failure("invalid", "The link belongs to another Craft space.", "Pass a reference or link from the bound Craft space.");
      }
      const blockParam = url.searchParams.get("blockId")?.trim();
      if (blockParam !== undefined) {
        return UUID_EXACT.test(blockParam)
          ? { ok: true, value: blockParam, limits: [] }
          : failure("invalid", "The link's blockId is not a valid Craft block ID.", "Pass a Craft link with a valid blockId.");
      }
      const editorMatch = url.pathname.match(/\/editor\/d\/([^/]+)\/([0-9a-fA-F-]{36})(?:\/x\/([0-9a-fA-F-]{36}))?(?:\/|$)/);
      if (editorMatch) {
        const [, spaceSeg, docId, subId] = editorMatch;
        if (spaceSeg && spaceSeg.toLowerCase() !== expectedSpaceId.toLowerCase()) {
          return failure("invalid", "The link belongs to another Craft space.", "Pass a reference or link from the bound Craft space.");
        }
        const hashId = url.hash.replace(/^#/, "").trim();
        const chosen = subId ?? (UUID_EXACT.test(hashId) ? hashId : docId!);
        return { ok: true, value: chosen, limits: [] };
      }
    } catch {
      // Fall through to plain UUID inspection below.
    }
  }

  const matches = clean.match(UUID_GLOBAL) ?? [];
  const unique = [...new Set(matches.map(m => m.toLowerCase()))];
  if (matches.length === 0) {
    return failure("invalid", "The locator contains no Craft block ID.", "Pass a block ID or a Craft link that includes blockId.");
  }
  if (unique.length > 1) {
    return failure("invalid", "The locator contains multiple UUIDs without an unambiguous blockId.", "Pass a craftdocs://open?spaceId=...&blockId=... link or a single block ID.");
  }
  return { ok: true, value: matches[0]!, limits: [] };
}

/** A real calendar date in YYYY-MM-DD form. */
export function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function isPrimaryAreaBlock(block: CraftBlock): boolean {
  return block.type === "text" && block.listStyle !== "task" && PRIMARY_AREA_LINE.test(block.markdown ?? "");
}

function containsPrimaryAreaLine(markdown: string): boolean {
  let fence = "";
  for (const line of markdown.split(/\r?\n/)) {
    const state = nextFenceState(fence, line);
    if (state.insideFence) {
      fence = state.nextFence;
      continue;
    }
    if (LEADING_PRIMARY_AREA_LINE.test(line)) return true;
  }
  return false;
}

function extractPrimaryAreaId(block: CraftBlock): string | undefined {
  for (const child of block.content ?? []) {
    if ((child.textStyle ?? "").startsWith("h") || /^#{1,6}\s/.test(child.markdown ?? "")) break;
    if (child.type !== "text" || child.listStyle === "task") continue;
    const match = PRIMARY_AREA_LINE.exec(child.markdown ?? "");
    if (match) return match[2] ?? match[3] ?? match[4];
  }
  return undefined;
}

function renderPrimaryAreaLine(areaTitle: string, areaId: string): string {
  const safe = areaTitle.replace(/[\[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim() || "Area";
  return `- Primary Area: [${safe}](block://${areaId})`;
}

function matchesLeadingTitleH1(line: string, title?: string): boolean {
  if (!title) return false;
  const m = /^\s*#\s+(.+?)\s*$/.exec(line);
  if (!m) return false;
  return m[1]!.trim().toLowerCase() === title.trim().toLowerCase();
}

export function stripLeadingTitleLine(content: string, title?: string): string {
  if (!title) return content;
  const lines = content.split(/\r?\n/);
  let i = 0;
  while (i < lines.length && !lines[i]!.trim()) i++;
  if (i < lines.length && matchesLeadingTitleH1(lines[i]!, title)) {
    i++;
    while (i < lines.length && !lines[i]!.trim()) i++;
    return lines.slice(i).join("\n");
  }
  return content;
}

function stripLeadingSystemLines(content: string, stripPrimaryArea: boolean, title?: string): string {
  const lines = content.split(/\r?\n/);
  let i = 0;
  let strippedTitle = false;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    if (!strippedTitle && matchesLeadingTitleH1(line, title)) { strippedTitle = true; i++; continue; }
    if (LEADING_STATUS_LINE.test(line)) { i++; continue; }
    if (stripPrimaryArea && LEADING_PRIMARY_AREA_LINE.test(line)) { i++; continue; }
    break;
  }
  return lines.slice(i).join("\n");
}

export function matchProjectStateFolderName(name: string): ProjectState | null {
  const normalized = name.trim().toLowerCase();
  for (const state of PROJECT_STATE_ORDER) {
    if (PROJECT_STATE_FOLDERS[state].aliases.some(alias => alias.toLowerCase() === normalized)) {
      return state;
    }
  }
  return null;
}

export function isAreaInactiveFolderName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return AREA_INACTIVE_FOLDER.aliases.some(alias => alias.toLowerCase() === normalized);
}

function failure(code: Failure["code"], message: string, next: string, affected: Ref[] = []): Result<never> {
  return { ok: false, error: { code, message, affected, next } };
}

function nonBlankBodyBlocks(page: CraftBlock, excludePrimaryArea: boolean): CraftBlock[] {
  return (page.content ?? []).filter(block => {
    if (block.listStyle === "task") return false;
    if (excludePrimaryArea && isPrimaryAreaBlock(block)) return false;
    const blank = block.type === "text"
      && (!block.textStyle || block.textStyle === "body")
      && (!block.listStyle || block.listStyle === "none")
      && !(block.markdown ?? "").trim() && !(block.title ?? "").trim()
      && !block.content?.length && !block.items?.length && !block.nextCursor
      && !block.taskInfo && !Object.keys(block.properties ?? {}).length;
    return !blank;
  });
}

export type ListedWorkItem<S extends string | undefined = string | undefined> = {
  id: string;
  title: string;
  folderId: string;
  state: S;
};

const WORK_LIST_CACHE_TTL_MS = 1_500;

export function createWorkOperations(ctx: CraftContext) {
  const areaCache = new Map<string, { at: number; map: Map<string, ListedWorkItem<AreaState>> }>();
  const projectCache = new Map<string, { at: number; map: Map<string, ListedWorkItem<ProjectState | undefined>> }>();

  async function locations(): Promise<Result<{ project: string; area: string }>> {
    const layout = await ctx.layout();
    if (!layout.ok) return layout;
    if (!layout.value || layout.value.project.id === "unset" || layout.value.area.id === "unset") {
      return failure("unavailable", "The Projects and Areas folders are not configured.", "Call gpk_setup_open and let the user finish onboarding in the browser.");
    }
    return { ok: true, value: { project: layout.value.project.id, area: layout.value.area.id }, limits: [] };
  }

  async function listFolderDocs(folderIds: readonly string[]): Promise<Result<Map<string, { id: string; title: string; folderId: string }>>> {
    const found = new Map<string, { id: string; title: string; folderId: string }>();
    for (let start = 0; start < folderIds.length; start += FOLDER_LIST_CONCURRENCY) {
      const batch = folderIds.slice(start, start + FOLDER_LIST_CONCURRENCY);
      const results = await Promise.all(batch.map(async folderId => {
        const items: { id: string; title: string; folderId: string }[] = [];
        let cursor: string | undefined;
        for (let page = 0; ; page++) {
          if (page >= MAX_LISTING_PAGES) return failure("unavailable", `A folder listing exceeded ${MAX_LISTING_PAGES} pages.`, "Narrow the folder or retry later.");
          const query = new URLSearchParams({ folderId });
          if (cursor) query.set("cursor", cursor);
          const res = await ctx.connection.request<{ items?: { id?: string; title?: string; isDeleted?: boolean }[]; nextCursor?: string; pagination?: { cursor?: string } }>(
            "GET",
            `/documents?${query.toString()}`,
          );
          if (!res.ok) {
            return res.error.code === "invalid" || res.error.code === "not-found"
              ? failure("not-found", "The configured folder is not listable.", "Rerun Setup inspect to repair the layout.")
              : res;
          }
          for (const item of res.value.items ?? []) {
            if (item.isDeleted || typeof item.id !== "string" || !item.id) continue;
            items.push({ id: item.id, title: (item.title ?? "").trim(), folderId });
          }
          cursor = res.value.nextCursor ?? res.value.pagination?.cursor;
          if (!cursor) break;
        }
        return { ok: true as const, value: items, limits: [] };
      }));
      for (const res of results) {
        if (!res.ok) return res;
        for (const item of res.value) {
          const lower = item.id.toLowerCase();
          if (!found.has(lower)) found.set(lower, item);
        }
      }
    }
    return { ok: true, value: found, limits: [] };
  }

  async function listAreas(areaRootId: string, mode: "fresh" | "cached" = "fresh"): Promise<Result<ListedWorkItem<AreaState>[]>> {
    const rootLower = areaRootId.toLowerCase();
    const cached = areaCache.get(rootLower);
    if (mode === "cached" && cached && Date.now() - cached.at < WORK_LIST_CACHE_TTL_MS) {
      return { ok: true, value: [...cached.map.values()], limits: [] };
    }
    const tree = await ctx.folderTree(true);
    if (!tree.ok) return tree;
    const rootExists = tree.value.some(f => f.id.toLowerCase() === rootLower);
    if (!rootExists) return failure("invalid", "The configured Areas location is not a folder.", "Rerun Setup to repair the layout.");
    const stateByFolder = new Map<string, AreaState>([[rootLower, "active"]]);
    const queue = [areaRootId];
    for (let i = 0; i < queue.length; i++) {
      const parentId = queue[i]!;
      const parentState = stateByFolder.get(parentId.toLowerCase()) ?? "active";
      for (const folder of tree.value) {
        if (folder.parentId?.toLowerCase() !== parentId.toLowerCase()) continue;
        const childState: AreaState = parentId.toLowerCase() === rootLower && isAreaInactiveFolderName(folder.name)
          ? "inactive"
          : parentState;
        stateByFolder.set(folder.id.toLowerCase(), childState);
        queue.push(folder.id);
      }
    }
    const docs = await listFolderDocs(queue);
    if (!docs.ok) return docs;
    const map = new Map<string, ListedWorkItem<AreaState>>();
    for (const [lower, doc] of docs.value) {
      map.set(lower, { ...doc, state: stateByFolder.get(doc.folderId.toLowerCase()) ?? "active" });
    }
    areaCache.set(rootLower, { at: Date.now(), map });
    return { ok: true, value: [...map.values()], limits: [] };
  }

  async function listProjects(projectRootId: string, mode: "fresh" | "cached" = "fresh"): Promise<Result<ListedWorkItem<ProjectState | undefined>[]>> {
    const rootLower = projectRootId.toLowerCase();
    const cached = projectCache.get(rootLower);
    if (mode === "cached" && cached && Date.now() - cached.at < WORK_LIST_CACHE_TTL_MS) {
      return { ok: true, value: [...cached.map.values()], limits: [] };
    }
    const tree = await ctx.folderTree(true);
    if (!tree.ok) return tree;
    const rootExists = tree.value.some(f => f.id.toLowerCase() === rootLower);
    if (!rootExists) return failure("invalid", "The configured Projects location is not a folder.", "Rerun Setup to repair the layout.");
    const stateByFolder = new Map<string, ProjectState | undefined>([[rootLower, undefined]]);
    const queue = [projectRootId];
    for (let i = 0; i < queue.length; i++) {
      const parentId = queue[i]!;
      const parentState = stateByFolder.get(parentId.toLowerCase());
      for (const folder of tree.value) {
        if (folder.parentId?.toLowerCase() !== parentId.toLowerCase()) continue;
        const childState = parentId.toLowerCase() === rootLower
          ? (matchProjectStateFolderName(folder.name) ?? undefined)
          : parentState;
        stateByFolder.set(folder.id.toLowerCase(), childState);
        queue.push(folder.id);
      }
    }
    const docs = await listFolderDocs(queue);
    if (!docs.ok) return docs;
    const map = new Map<string, ListedWorkItem<ProjectState | undefined>>();
    for (const [lower, doc] of docs.value) {
      map.set(lower, { ...doc, state: stateByFolder.get(doc.folderId.toLowerCase()) });
    }
    projectCache.set(rootLower, { at: Date.now(), map });
    return { ok: true, value: [...map.values()], limits: [] };
  }

  async function ensureAreaFolderForState(areaRootId: string, state: AreaState): Promise<Result<string>> {
    if (state === "active") return { ok: true, value: areaRootId, limits: [] };
    const tree = await ctx.folderTree(true);
    if (!tree.ok) return tree;
    const existing = tree.value.find(f => f.parentId?.toLowerCase() === areaRootId.toLowerCase() && isAreaInactiveFolderName(f.name));
    if (existing) return { ok: true, value: existing.id, limits: [] };
    const lang = await ctx.metadataLanguage();
    return ctx.ensureSubfolder(areaRootId, [AREA_INACTIVE_FOLDER[lang]]);
  }

  async function ensureProjectFolderForState(projectRootId: string, state: ProjectState): Promise<Result<string>> {
    const tree = await ctx.folderTree(true);
    if (!tree.ok) return tree;
    const existing = tree.value.find(f => f.parentId?.toLowerCase() === projectRootId.toLowerCase() && matchProjectStateFolderName(f.name) === state);
    if (existing) return { ok: true, value: existing.id, limits: [] };
    const lang = await ctx.metadataLanguage();
    return ctx.ensureSubfolder(projectRootId, [PROJECT_STATE_FOLDERS[state][lang]]);
  }

  async function readAreaDoc(ref: AreaRef, areaRootId: string, mode: "fresh" | "cached" = "fresh"): Promise<Result<{ block: CraftBlock; listed: ListedWorkItem<AreaState> }>> {
    const scoped = await ctx.space();
    if (!scoped.ok) return scoped;
    if (ref.scope !== scoped.value.id || !UUID.test(ref.id)) return failure("invalid", "The reference is not an Area in the bound Craft space.", "Resolve the Area in this space first.", [ref]);
    let items = await listAreas(areaRootId, mode);
    if (!items.ok) return items;
    let listed = items.value.find(item => item.id.toLowerCase() === ref.id.toLowerCase());
    if (!listed && mode === "cached") {
      items = await listAreas(areaRootId, "fresh");
      if (!items.ok) return items;
      listed = items.value.find(item => item.id.toLowerCase() === ref.id.toLowerCase());
    }
    if (!listed) return failure("not-found", "No Area document with this ID is in the Areas folder.", "List Areas to find the current documents.", [ref]);
    const block = await ctx.readBlock(ref.id, 1);
    if (!block.ok) return block.error.code === "invalid" ? failure("not-found", "No Area document with this ID is readable.", "Re-resolve the Area.", [ref]) : block;
    if (block.value.type !== "page") return failure("invalid", "The block is not a document root.", "Use the operations of the entity this block belongs to.", [ref]);
    return { ok: true, value: { block: block.value, listed }, limits: [] };
  }

  async function readProjectDoc(ref: ProjectRef, projectRootId: string, mode: "fresh" | "cached" = "fresh"): Promise<Result<{ block: CraftBlock; listed: ListedWorkItem<ProjectState | undefined> }>> {
    const scoped = await ctx.space();
    if (!scoped.ok) return scoped;
    if (ref.scope !== scoped.value.id || !UUID.test(ref.id)) return failure("invalid", "The reference is not a Project in the bound Craft space.", "Resolve the Project in this space first.", [ref]);
    let items = await listProjects(projectRootId, mode);
    if (!items.ok) return items;
    let listed = items.value.find(item => item.id.toLowerCase() === ref.id.toLowerCase());
    if (!listed && mode === "cached") {
      items = await listProjects(projectRootId, "fresh");
      if (!items.ok) return items;
      listed = items.value.find(item => item.id.toLowerCase() === ref.id.toLowerCase());
    }
    if (!listed) return failure("not-found", "No Project document with this ID is in the Projects folder.", "List Projects to find the current documents.", [ref]);
    const block = await ctx.readBlock(ref.id, 1);
    if (!block.ok) return block.error.code === "invalid" ? failure("not-found", "No Project document with this ID is readable.", "Re-resolve the Project.", [ref]) : block;
    if (block.value.type !== "page") return failure("invalid", "The block is not a document root.", "Use the operations of the entity this block belongs to.", [ref]);
    return { ok: true, value: { block: block.value, listed }, limits: [] };
  }

  function toArea(block: CraftBlock, state: AreaState): Area {
    return {
      title: ctx.pageTitleOf(block),
      content: ctx.bodyOf(block),
      state,
    };
  }

  function toProject(block: CraftBlock, scope: string, state: ProjectState | undefined): Project {
    const areaId = extractPrimaryAreaId(block);
    const bodyChildren = (block.content ?? []).filter(child => !isPrimaryAreaBlock(child));
    const project: Project = {
      title: ctx.pageTitleOf(block),
      content: ctx.bodyOf({ ...block, content: bodyChildren }),
    };
    if (state && (PROJECT_STATES as readonly string[]).includes(state)) project.state = state;
    if (areaId) project.primaryArea = { kind: "Area", scope, id: areaId };
    return project;
  }

  async function appendNote(docId: string, text: string, current?: CraftBlock): Promise<Result<CraftBlock[]>> {
    const linksHeading = (current?.content ?? []).find(child => LINKS_HEADING.test(child.markdown ?? ""));
    const position: CraftBlockPosition = linksHeading
      ? { siblingId: linksHeading.id, position: "before" }
      : { pageId: docId, position: "end" };
    return ctx.addBlocks({ markdown: text }, position);
  }

  async function applyDocUpdate<R extends AreaRef | ProjectRef, T extends { title: string }>(
    ref: R,
    rootFolderId: string,
    kind: "Area" | "Project",
    operation: string,
    update: ContentUpdate,
    guard: GrantedWriteGuard,
    readDoc: (mode: "fresh" | "cached") => Promise<Result<{ block: CraftBlock }>>,
    toEntity: (block: CraftBlock) => T,
  ): Promise<Result<WriteReceipt>> {
    const hasEdits = Boolean(update.edits?.length);
    const hasAppend = update.append !== undefined && update.append.trim().length > 0;
    const hasReplace = update.replaceContent !== undefined;
    if (update.title === undefined && !hasEdits && !hasAppend && !hasReplace) {
      return failure("invalid", "Supply a title, edits, append or replaceContent.", "Nothing to change.");
    }
    if (update.title !== undefined && (!update.title.trim() || /[\r\n]/.test(update.title))) {
      return failure("invalid", `A ${kind} title must be one nonblank line.`, "Supply the title.");
    }
    if (hasReplace && (!guard.expected || hasEdits || hasAppend || !update.replaceContent!.trim())) {
      return failure("invalid", "replaceContent requires expected and cannot be combined with edits or append.", "Read the record and retry replaceContent alone.");
    }
    const granted = await ctx.authorizeRoot(guard, operation, rootFolderId, ref); if (!granted.ok) return granted;
    const current = await readDoc("fresh"); if (!current.ok) return current;
    if (guard.expected !== undefined && guard.expected !== ctx.digestOf(current.value.block)) {
      return failure("conflict", `The ${kind} changed since it was read.`, "Read it again and reapply the change.", [ref]);
    }
    const isProject = kind === "Project";
    const effectiveTitle = update.title?.trim() ?? ctx.pageTitleOf(current.value.block);
    if (hasReplace) {
      const body = stripLeadingSystemLines(update.replaceContent!, isProject, effectiveTitle);
      if (isProject && containsPrimaryAreaLine(body)) {
        return failure("invalid", "Use projects.assignArea to change a Project's primary Area.", "Pass primaryArea on gpk_projects_update instead of writing a Primary Area metadata line in prose.", [ref]);
      }
      if (ctx.contentCoverage(current.value.block) !== "complete") return failure("conflict", `Cannot replace a partially read ${kind}.`, "Read the full record first.", [ref]);
      const existing = nonBlankBodyBlocks(current.value.block, isProject);
      if (ctx.matchesBody(existing, body)) return { ok: true, value: { affected: [ref], version: guard.expected!, verified: true }, limits: [] };
      if (existing.length) return failure("conflict", `The ${kind} already has non-empty body content.`, "Use edits or append instead of replacing existing user content.", [ref]);
      if (update.title !== undefined) {
        const renamed = await ctx.updateBlocks([{ id: ref.id, markdown: update.title.trim() }]);
        if (!renamed.ok) return renamed;
      }
      const written = await ctx.writeBody(ref.id, body, update.title === undefined ? guard.expected : undefined);
      if (!written.ok) return { ok: false, error: { ...written.error, affected: [ref] } };
      const after = await readDoc("cached");
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: `Read the ${kind} back and compare.` } };
      const verified = (update.title === undefined || toEntity(after.value.block).title === update.title.trim())
        && ctx.contentCoverage(after.value.block) === "complete"
        && (written.value.mediaVersion ? ctx.digestOf(after.value.block) === written.value.mediaVersion : ctx.matchesBody(nonBlankBodyBlocks(after.value.block, isProject), body));
      return { ok: true, value: { affected: [ref], verified, version: ctx.digestOf(after.value.block), ...(verified ? {} : { recovery: `Read the ${kind} back and compare.` }) }, limits: verified ? [] : ["Read-back did not show the requested effect."] };
    }
    if (hasAppend) {
      if (isProject && containsPrimaryAreaLine(update.append!)) {
        return failure("invalid", "Use projects.assignArea to change a Project's primary Area.", "Pass primaryArea on gpk_projects_update instead of appending a Primary Area metadata line in prose.", [ref]);
      }
      const checked = await ctx.checkBody(update.append!); if (!checked.ok) return checked;
    }
    const editableBlock: CraftBlock = isProject
      ? { ...current.value.block, content: (current.value.block.content ?? []).filter(child => !isPrimaryAreaBlock(child)) }
      : current.value.block;
    const plans = ctx.planEdits(editableBlock, update.edits ?? [], ref); if (!plans.ok) return plans;
    if (isProject && [...plans.value.values()].some(entry => containsPrimaryAreaLine(entry.text))) {
      return failure("invalid", "Use projects.assignArea to change a Project's primary Area.", "Pass primaryArea on gpk_projects_update instead of editing a Primary Area metadata line in prose.", [ref]);
    }
    if (update.title !== undefined) {
      const renamed = await ctx.updateBlocks([{ id: ref.id, markdown: update.title.trim() }]);
      if (!renamed.ok) return renamed;
    }
    if (hasEdits) {
      const written = await ctx.writeEdits(plans.value);
      if (!written.ok) return { ok: false, error: { ...written.error, code: "partial", affected: [ref], next: `Some edits were applied; read the ${kind} back before retrying.` } };
    }
    if (hasAppend) {
      const appended = await ctx.writeBody(ref.id, update.append!);
      if (!appended.ok) return { ok: false, error: { ...appended.error, code: (update.title !== undefined || hasEdits) ? "partial" : appended.error.code, affected: [ref], next: `Read the ${kind} back before retrying the append.` } };
    }
    const after = await readDoc("cached");
    if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: `Read the ${kind} back and compare.` } };
    const entity = toEntity(after.value.block);
    const verified = (update.title === undefined || entity.title === update.title.trim()) && (!hasEdits || ctx.editsApplied(after.value.block, plans.value));
    return { ok: true, value: { affected: [ref], verified, version: ctx.digestOf(after.value.block), ...(verified ? {} : { recovery: `Read the ${kind} back and compare.` }) }, limits: verified ? [] : ["Read-back did not show the requested effect."] };
  }

  // ---------- Areas ----------
  const areas: AreaOperations = {
    async resolve(locator) {
      const scoped = await ctx.space(); if (!scoped.ok) return scoped;
      const loc = await locations(); if (!loc.ok) return loc;
      const extracted = extractCraftLocator(locator, scoped.value.id);
      if (!extracted.ok) return extracted;
      const id = extracted.value;
      const items = await listAreas(loc.value.area, "fresh"); if (!items.ok) return items;
      const hit = items.value.find(item => item.id.toLowerCase() === id.toLowerCase());
      if (!hit) return failure("not-found", "No Area document with this ID exists in the Areas folder.", "List Areas to find the current documents.");
      return { ok: true, value: { kind: "Area", scope: scoped.value.id, id: hit.id }, limits: [] };
    },
    async read(ref) {
      const loc = await locations(); if (!loc.ok) return loc;
      const read = await readAreaDoc(ref, loc.value.area, "cached"); if (!read.ok) return read;
      return { ok: true, value: { ref, value: toArea(read.value.block, read.value.listed.state), version: ctx.digestOf(read.value.block), coverage: ctx.contentCoverage(read.value.block) }, limits: [] };
    },
    async query(query: AreaQuery) {
      const scoped = await ctx.space(); if (!scoped.ok) return scoped;
      const loc = await locations(); if (!loc.ok) return loc;
      const limit = query.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return failure("invalid", `limit must be an integer from 1 to ${MAX_LIMIT}.`, "Adjust the limit.");
      const key = JSON.stringify(["areas", scoped.value.id, query.states ?? null, query.text ?? null, query.relatedTo ?? null]);
      const cursor = readCursor(query.cursor, key); if (!cursor.ok) return cursor;
      const offset = cursor.value.offset;
      const items = await listAreas(loc.value.area, "fresh"); if (!items.ok) return items;
      let candidates = items.value;
      const limits: string[] = [];
      if (query.relatedTo) {
        const related = await ctx.relatedIds!(query.relatedTo); if (!related.ok) return related;
        candidates = candidates.filter(item => related.value.ids.has(item.id.toLowerCase()));
        limits.push(...related.value.limits);
      }
      if (query.states) candidates = candidates.filter(item => query.states!.includes(item.state));
      let scanned: Map<string, CraftBlock> | null = null;
      const omitted: string[] = [];
      if (query.text) {
        const needle = query.text.toLowerCase();
        const read = await ctx.readBlocks(candidates.map(item => item.id), 1); if (!read.ok) return read;
        scanned = read.value;
        candidates = candidates.filter(item => {
          const block = read.value.get(item.id.toLowerCase());
          if (!block) { omitted.push(item.id); return false; }
          const matched = ctx.pageTitleOf(block).toLowerCase().includes(needle) || ctx.bodyOf(block).toLowerCase().includes(needle);
          if (!matched && ctx.contentCoverage(block) !== "complete") omitted.push(item.id);
          return matched;
        });
      }
      const page = candidates.slice(offset, offset + limit);
      const blocks = scanned ? { ok: true as const, value: scanned, limits: [] } : await ctx.readBlocks(page.map(item => item.id), 1); if (!blocks.ok) return blocks;
      const snapshots: Snapshot<Area, AreaRef>[] = [];
      const unreadable: string[] = [...omitted];
      for (const item of page) {
        const block = blocks.value.get(item.id.toLowerCase()); if (!block) { unreadable.push(item.id); continue; }
        snapshots.push({ ref: { kind: "Area", scope: scoped.value.id, id: item.id }, value: toArea(block, item.state), version: ctx.digestOf(block), coverage: ctx.contentCoverage(block) });
      }
      const next = offset + limit;
      const result = queryPage(snapshots, key, next < candidates.length ? next : undefined, cursor.value.incomplete || !!query.relatedTo, unreadable.map(id => ({ scope: scoped.value.id, id })));
      if (unreadable.length) limits.push(`Listed but unreadable or partial during the query and omitted: ${unreadable.join(", ")}.`);
      return { ok: true, value: result, limits };
    },
    async create(input: AreaInput, guard) {
      const scoped = await ctx.space(); if (!scoped.ok) return scoped;
      const loc = await locations(); if (!loc.ok) return loc;
      if (guard.expected !== undefined) return failure("invalid", "expected must be omitted when creating.", "Remove expected.");
      if (!input.title.trim() || /[\r\n]/.test(input.title)) return failure("invalid", "An Area needs a single-line nonblank title.", "Supply the title.");
      if (!AREA_STATES.includes(input.state)) return failure("invalid", "Area state must be active or inactive.", "Choose active or inactive.");
      const granted = await ctx.authorizeRoot(guard, "areas.create", loc.value.area); if (!granted.ok) return granted;
      const cleanedBody = stripLeadingSystemLines(input.content, false, input.title);
      const checked = await ctx.checkBody(cleanedBody); if (!checked.ok) return checked;
      const targetFolder = await ensureAreaFolderForState(loc.value.area, input.state);
      if (!targetFolder.ok) return targetFolder;
      const created = await ctx.createDocument(input.title.trim(), { folderId: targetFolder.value });
      if (!created.ok) return created;
      const id = created.value.id;
      const ref: AreaRef = { kind: "Area", scope: scoped.value.id, id };
      areaCache.delete(loc.value.area.toLowerCase());
      if (cleanedBody.trim()) {
        const body = await ctx.writeBody(id, cleanedBody);
        if (!body.ok) return { ok: false, error: { ...body.error, code: "partial", affected: [ref], next: "The Area document exists without its body; add the body with areas.update." } };
      }
      const after = await readAreaDoc(ref, loc.value.area, "fresh");
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "The Area was created; read it back and adjust." } };
      const projected = toArea(after.value.block, after.value.listed.state);
      const verified = projected.title === input.title.trim() && projected.state === input.state;
      return {
        ok: true,
        value: { created: ref, affected: [ref], verified, version: ctx.digestOf(after.value.block), ...(verified ? {} : { recovery: "The Area was created; read it back and adjust." }) } satisfies CreateReceipt<AreaRef>,
        limits: verified ? [] : ["Read-back did not show the requested effect."],
      };
    },
    async update(ref, update, guard) {
      const loc = await locations(); if (!loc.ok) return loc;
      return applyDocUpdate(
        ref, loc.value.area, "Area", "areas.update", update, guard,
        mode => readAreaDoc(ref, loc.value.area, mode),
        block => toArea(block, areaCache.get(loc.value.area.toLowerCase())?.map.get(ref.id.toLowerCase())?.state ?? "active"),
      );
    },
    async transition(ref, state, reason, guard) {
      if (!reason.trim()) return failure("invalid", "A transition needs a nonblank reason.", "Explain why the state changes.");
      if (!AREA_STATES.includes(state)) return failure("invalid", "Area state must be active or inactive.", "Choose active or inactive.");
      const prose = ctx.checkProse(reason); if (!prose.ok) return prose;
      const loc = await locations(); if (!loc.ok) return loc;
      const granted = await ctx.authorizeRoot(guard, "areas.transition", loc.value.area, ref); if (!granted.ok) return granted;
      const current = await readAreaDoc(ref, loc.value.area, "fresh"); if (!current.ok) return current;
      if (guard.expected !== undefined && guard.expected !== ctx.digestOf(current.value.block)) return failure("conflict", "The Area changed since it was read.", "Read it again and retry.", [ref]);
      const from = current.value.listed.state;
      if (!AREA_TRANSITIONS[from].includes(state)) return failure("conflict", `An ${from} Area cannot move to ${state}.`, "Choose a valid transition.", [ref]);
      const targetFolder = await ensureAreaFolderForState(loc.value.area, state);
      if (!targetFolder.ok) return targetFolder;
      const moved = await ctx.moveDocument(ref.id, targetFolder.value);
      if (!moved.ok) return moved;
      areaCache.delete(loc.value.area.toLowerCase());
      const note = await appendNote(ref.id, `${state} (${ctx.today()}): ${reason.trim()}`, current.value.block);
      if (!note.ok) return { ok: false, error: { ...note.error, code: "partial", affected: [ref], next: "The state folder changed but the reason was not recorded; add it with areas.update." } };
      const after = await readAreaDoc(ref, loc.value.area, "fresh");
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "Read the Area back; the state change may not have persisted." } };
      const verified = after.value.listed.state === state;
      return { ok: true, value: { affected: [ref], verified, version: ctx.digestOf(after.value.block), ...(verified ? {} : { recovery: "Read the Area back; the state change may not have persisted." }) }, limits: verified ? [] : ["Read-back did not show the requested effect."] };
    },
  };

  // ---------- Projects & Materials ----------
  async function readMaterial(ref: ProjectMaterialRef, mode: "fresh" | "cached" = "fresh"): Promise<Result<CraftBlock>> {
    const scoped = await ctx.space(); if (!scoped.ok) return scoped;
    if (ref.scope !== scoped.value.id || !UUID.test(ref.id)) return failure("invalid", "The material reference is not a block in this space.", "List the Project's materials again.", [ref]);
    const loc = await locations(); if (!loc.ok) return loc;
    const owner = await readProjectDoc(ref.project, loc.value.project, mode); if (!owner.ok) return owner;
    const children = owner.value.block.content ?? [];
    const index = children.findIndex(block => block.id.toLowerCase() === ref.id.toLowerCase());
    const child = children[index];
    if (!child || child.listStyle === "task" || isPrimaryAreaBlock(child)) return failure("not-found", "The material is not in this Project.", "Read the Project's materials again.", [ref]);
    if (child.type === "page") return ctx.readBlock(ref.id, 1);
    const heading = (child.markdown ?? "").match(/^(#{1,6})\s+(.+)$/);
    if (!heading) return failure("not-found", "The inline material heading no longer exists.", "Read the Project again.", [ref]);
    let end = index + 1;
    while (end < children.length) {
      const next = (children[end]!.markdown ?? "").match(/^(#{1,6})\s+/);
      if (next && next[1]!.length <= heading[1]!.length) break;
      if (children[end]!.listStyle === "task") break;
      end++;
    }
    return { ok: true, value: { ...child, title: heading[2]!, content: children.slice(index + 1, end) }, limits: [] };
  }

  function materialTitleOf(block: CraftBlock): string {
    return block.type === "page" ? ctx.pageTitleOf(block) : (block.title ?? block.markdown ?? "");
  }

  const materials: ProjectMaterials = {
    async list(project, options) {
      const scoped = await ctx.space(); if (!scoped.ok) return scoped;
      const loc = await locations(); if (!loc.ok) return loc;
      if (options?.cursor) return failure("invalid", "Material listings are returned in one page.", "Omit the cursor.");
      if (options?.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > MAX_LIMIT)) {
        return failure("invalid", `limit must be an integer from 1 to ${MAX_LIMIT}.`, "Adjust the limit.");
      }
      const doc = await readProjectDoc(project, loc.value.project, "cached"); if (!doc.ok) return doc;
      const all: Snapshot<ProjectMaterial, ProjectMaterialRef>[] = [];
      for (const child of doc.value.block.content ?? []) {
        if (child.type !== "page" || child.listStyle === "task") continue;
        all.push({ ref: { scope: scoped.value.id, id: child.id, role: "project-material", project }, value: { title: materialTitleOf(child), content: "", presentation: "child-document" }, coverage: "partial" });
      }
      const items = options?.limit ? all.slice(0, options.limit) : all;
      const inline = (doc.value.block.content ?? []).some(child => /^#{1,6}\s+/.test(child.markdown ?? ""));
      return { ok: true, value: { items, coverage: (inline || items.length < all.length) ? "partial" : "complete" }, limits: ["Lists nested pages only. Inline sections remain in the Project body and can be read/updated with the heading reference returned at append."] };
    },
    async read(ref) {
      const block = await readMaterial(ref, "cached"); if (!block.ok) return block;
      return { ok: true, value: { ref, value: { title: materialTitleOf(block.value), content: ctx.bodyOf(block.value), presentation: block.value.type === "page" ? "child-document" : "inline" }, version: ctx.digestOf(block.value), coverage: ctx.contentCoverage(block.value) }, limits: [] };
    },
    async append(project, material, guard) {
      const scoped = await ctx.space(); if (!scoped.ok) return scoped;
      const loc = await locations(); if (!loc.ok) return loc;
      if (!material.title.trim() || /[\r\n]/.test(material.title)) return failure("invalid", "Material needs a single-line nonblank title.", "Supply the heading.");
      const granted = await ctx.authorizeRoot(guard, "projects.materials.append", loc.value.project, project); if (!granted.ok) return granted;
      const current = await readProjectDoc(project, loc.value.project, "fresh"); if (!current.ok) return current;
      if (guard.expected !== undefined && guard.expected !== ctx.digestOf(current.value.block)) return failure("conflict", "The Project changed since it was read.", "Read it again and retry.", [project]);
      const checked = await ctx.checkBody(material.content); if (!checked.ok) return checked;
      let id: string | undefined;
      if (material.presentation === "child-document") {
        const added = await ctx.addBlocks(
          { blocks: [{ type: "page", markdown: material.title.trim(), content: [] }] },
          { pageId: project.id, position: "end" },
        );
        if (!added.ok) return added;
        id = added.value[0]?.id;
        if (!id) return failure("uncertain", "Craft did not report the created block ID.", "List the Project's materials before retrying.");
        if (material.content.trim()) {
          const body = await ctx.writeBody(id, material.content);
          if (!body.ok) return { ok: false, error: { ...body.error, code: "partial", affected: [{ scope: scoped.value.id, id }, project], next: `The material page exists but its body is missing or incomplete: ${body.error.next}` } };
        }
      } else {
        const before = new Set((current.value.block.content ?? []).map(child => child.id.toLowerCase()));
        const body = await ctx.writeBody(project.id, `## ${material.title.trim()}\n\n${material.content}`); if (!body.ok) return body;
        const after = await ctx.readBlock(project.id, 1); if (!after.ok) return after;
        id = (after.value.content ?? []).find(child => !before.has(child.id.toLowerCase()))?.id;
        if (!id) return failure("uncertain", "Craft did not report the created heading block.", "List the Project's materials before retrying.");
      }
      const ref: ProjectMaterialRef = { scope: scoped.value.id, id, role: "project-material", project };
      const back = await readMaterial(ref, "cached");
      if (!back.ok) return { ok: false, error: { ...back.error, code: "uncertain", affected: [ref, project], next: "Read the Project before retrying; the material may already exist." } };
      const verified = materialTitleOf(back.value).trim() === material.title.trim() &&
        (!material.content.trim() || material.content.includes("file://") || ctx.matchesBody(back.value.content ?? [], material.content));
      return { ok: true, value: { created: ref, affected: [ref, project], verified, version: ctx.digestOf(back.value), ...(verified ? {} : { recovery: "Read the material back and compare its title and body before retrying." }) }, limits: material.presentation === "inline" ? ["Inline material is a heading plus paragraphs in the Project body; its reference is the heading block."] : [] };
    },
    async update(ref, update, guard) {
      const hasEdits = Boolean(update.edits?.length);
      const hasAppend = update.append !== undefined && update.append.trim().length > 0;
      if (update.replaceContent !== undefined) return failure("unsupported", "replaceContent is not supported on Project materials.", "Use edits or append.");
      if (update.title === undefined && !hasEdits && !hasAppend) return failure("invalid", "Supply a title, edits or append.", "Nothing to change.");
      if (update.title !== undefined && (!update.title.trim() || /[\r\n]/.test(update.title))) return failure("invalid", "A material title must be one nonblank line.", "Correct the title.");
      const loc = await locations(); if (!loc.ok) return loc;
      const granted = await ctx.authorizeRoot(guard, "projects.materials.update", loc.value.project, ref); if (!granted.ok) return granted;
      const block = await readMaterial(ref, "fresh"); if (!block.ok) return block;
      if (guard.expected !== undefined && guard.expected !== ctx.digestOf(block.value)) return failure("conflict", "The material changed since it was read.", "Read it again and retry.", [ref]);
      if (hasAppend) {
        const checked = ctx.checkProse(update.append!); if (!checked.ok) return checked;
      }
      const plans = ctx.planEdits(block.value, update.edits ?? [], ref); if (!plans.ok) return plans;
      if (update.title !== undefined) {
        const prefix = block.value.type === "page" ? "" : `${block.value.markdown!.match(/^#+/)![0]} `;
        const renamed = await ctx.updateBlocks([{ id: ref.id, markdown: prefix + update.title.trim() }]);
        if (!renamed.ok) return renamed;
      }
      if (hasEdits) {
        const written = await ctx.writeEdits(plans.value);
        if (!written.ok) return { ok: false, error: { ...written.error, code: "partial", affected: [ref], next: "Some edits were applied; read the material back before retrying." } };
      }
      if (hasAppend) {
        if (block.value.type === "page") {
          const appended = await ctx.writeBody(ref.id, update.append!);
          if (!appended.ok) return { ok: false, error: { ...appended.error, code: (update.title !== undefined || hasEdits) ? "partial" : appended.error.code, affected: [ref] } };
        } else {
          const anchor = (block.value.content ?? []).at(-1)?.id ?? ref.id;
          const appended = await ctx.addFormattedBlocks(update.append!.trim(), { siblingId: anchor, position: "after" });
          if (!appended.ok) return { ok: false, error: { ...appended.error, code: (update.title !== undefined || hasEdits) ? "partial" : appended.error.code, affected: [ref] } };
        }
      }
      const after = await readMaterial(ref, "cached");
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain" } };
      const verified = (update.title === undefined || materialTitleOf(after.value).trim() === update.title.trim()) && (!hasEdits || ctx.editsApplied(after.value, plans.value));
      return { ok: true, value: { affected: [ref], verified, version: ctx.digestOf(after.value), ...(verified ? {} : { recovery: "Read the material back and compare." }) }, limits: verified ? [] : ["Read-back did not show the requested effect."] };
    },
  };

  const projects: ProjectOperations = {
    async resolve(locator) {
      const scoped = await ctx.space(); if (!scoped.ok) return scoped;
      const loc = await locations(); if (!loc.ok) return loc;
      const extracted = extractCraftLocator(locator, scoped.value.id);
      if (!extracted.ok) return extracted;
      const id = extracted.value;
      const items = await listProjects(loc.value.project, "fresh"); if (!items.ok) return items;
      const hit = items.value.find(item => item.id.toLowerCase() === id.toLowerCase());
      if (!hit) return failure("not-found", "No Project document with this ID exists in the Projects folder.", "List Projects to find the current documents.");
      return { ok: true, value: { kind: "Project", scope: scoped.value.id, id: hit.id }, limits: [] };
    },
    async read(ref) {
      const loc = await locations(); if (!loc.ok) return loc;
      const read = await readProjectDoc(ref, loc.value.project, "cached"); if (!read.ok) return read;
      return { ok: true, value: { ref, value: toProject(read.value.block, ref.scope, read.value.listed.state), version: ctx.digestOf(read.value.block), coverage: ctx.contentCoverage(read.value.block) }, limits: [] };
    },
    async query(query: ProjectQuery) {
      const scoped = await ctx.space(); if (!scoped.ok) return scoped;
      const loc = await locations(); if (!loc.ok) return loc;
      const limit = query.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return failure("invalid", `limit must be an integer from 1 to ${MAX_LIMIT}.`, "Adjust the limit.");
      const key = JSON.stringify(["projects", scoped.value.id, query.states ?? null, query.area ?? null, query.text ?? null, query.relatedTo ?? null]);
      const cursor = readCursor(query.cursor, key); if (!cursor.ok) return cursor;
      const offset = cursor.value.offset;
      const items = await listProjects(loc.value.project, "fresh"); if (!items.ok) return items;
      let candidates = items.value;
      const limits: string[] = [];
      const unstatable: string[] = [];
      if (query.relatedTo) {
        const related = await ctx.relatedIds!(query.relatedTo); if (!related.ok) return related;
        candidates = candidates.filter(item => related.value.ids.has(item.id.toLowerCase()));
        limits.push(...related.value.limits);
      }
      if (query.states) {
        for (const item of candidates) {
          if (!item.state) unstatable.push(item.id);
        }
        candidates = candidates.filter(item => Boolean(item.state && query.states!.includes(item.state)));
      }
      let scanned: Map<string, CraftBlock> | null = null;
      const omitted: string[] = [];
      if (query.area || query.text) {
        const read = await ctx.readBlocks(candidates.map(item => item.id), 1); if (!read.ok) return read;
        scanned = read.value;
        const needle = query.text?.toLowerCase();
        candidates = candidates.filter(item => {
          const block = read.value.get(item.id.toLowerCase());
          if (!block) { omitted.push(item.id); return false; }
          if (query.area) {
            const primaryAreaId = extractPrimaryAreaId(block);
            if (!primaryAreaId || primaryAreaId.toLowerCase() !== query.area.id.toLowerCase()) return false;
          }
          if (needle !== undefined) {
            const projected = toProject(block, scoped.value.id, item.state);
            const matched = projected.title.toLowerCase().includes(needle) || projected.content.toLowerCase().includes(needle);
            if (!matched && ctx.contentCoverage(block) !== "complete") omitted.push(item.id);
            return matched;
          }
          return true;
        });
      }
      const page = candidates.slice(offset, offset + limit);
      const blocks = scanned ? { ok: true as const, value: scanned, limits: [] } : await ctx.readBlocks(page.map(item => item.id), 1); if (!blocks.ok) return blocks;
      const snapshots: Snapshot<Project, ProjectRef>[] = [];
      const unreadable: string[] = [...omitted, ...unstatable];
      for (const item of page) {
        const block = blocks.value.get(item.id.toLowerCase()); if (!block) { unreadable.push(item.id); continue; }
        snapshots.push({ ref: { kind: "Project", scope: scoped.value.id, id: item.id }, value: toProject(block, scoped.value.id, item.state), version: ctx.digestOf(block), coverage: ctx.contentCoverage(block) });
      }
      const next = offset + limit;
      const result = queryPage(snapshots, key, next < candidates.length ? next : undefined, cursor.value.incomplete || !!query.relatedTo || unstatable.length > 0, unreadable.map(id => ({ scope: scoped.value.id, id })));
      if (omitted.length || unreadable.length > unstatable.length) {
        const onlyUnreadable = unreadable.filter(id => !unstatable.includes(id));
        if (onlyUnreadable.length) limits.push(`Listed but unreadable or partial during the query and omitted: ${onlyUnreadable.join(", ")}.`);
      }
      if (unstatable.length) limits.push(`Project document(s) outside state subfolders have no readable state and were omitted: ${unstatable.join(", ")}.`);
      return { ok: true, value: result, limits };
    },
    async create(input: ProjectInput, guard) {
      const scoped = await ctx.space(); if (!scoped.ok) return scoped;
      const loc = await locations(); if (!loc.ok) return loc;
      if (guard.expected !== undefined) return failure("invalid", "expected must be omitted when creating.", "Remove expected.");
      if (!input.title.trim() || /[\r\n]/.test(input.title)) return failure("invalid", "A Project needs a single-line nonblank title.", "Supply the title.");
      if (!PROJECT_STATES.includes(input.state)) return failure("invalid", "Invalid Project state.", "Choose planned, active, paused, completed or canceled.");
      if (input.primaryArea.scope !== scoped.value.id) return failure("invalid", "The primary Area belongs to another space.", "Resolve an Area in this space.");
      const historical = input.state === "paused" || input.state === "completed" || input.state === "canceled";
      if (historical !== (input.history !== undefined)) return failure("invalid", historical ? `A Project is created ${input.state} only from recorded history.` : "history applies only to a paused, completed or canceled Project.", historical ? "Supply history with its origin and date, or create it planned or active." : "Remove history.");
      if (input.history && (!input.history.origin.trim() || (input.history.date !== undefined && !isValidDate(input.history.date)))) return failure("invalid", "history needs a nonblank origin, and a date when given must be a valid YYYY-MM-DD.", "Correct history.");
      if (input.history) { const prose = ctx.checkProse(input.history.origin); if (!prose.ok) return prose; }
      const granted = await ctx.authorizeRoot(guard, "projects.create", loc.value.project); if (!granted.ok) return granted;
      const cleanedBody = stripLeadingSystemLines(input.content, true, input.title);
      const checked = await ctx.checkBody(cleanedBody); if (!checked.ok) return checked;
      const areaItems = await listAreas(loc.value.area, "fresh"); if (!areaItems.ok) return areaItems;
      const areaItem = areaItems.value.find(item => item.id.toLowerCase() === input.primaryArea.id.toLowerCase());
      if (!areaItem) {
        return failure("not-found", "The primary Area is not a document in the Areas folder.", "Create or resolve the Area first.", [input.primaryArea]);
      }
      const targetFolder = await ensureProjectFolderForState(loc.value.project, input.state);
      if (!targetFolder.ok) return targetFolder;
      const created = await ctx.createDocument(input.title.trim(), { folderId: targetFolder.value });
      if (!created.ok) return created;
      const id = created.value.id;
      const ref: ProjectRef = { kind: "Project", scope: scoped.value.id, id };
      projectCache.delete(loc.value.project.toLowerCase());
      const metaWritten = await ctx.addBlocks({ markdown: renderPrimaryAreaLine(areaItem.title, areaItem.id) }, { pageId: id, position: "start" });
      if (!metaWritten.ok) return { ok: false, error: { ...metaWritten.error, code: "partial", affected: [ref], next: "The Project document exists without its Primary Area header; set it with projects.assignArea." } };
      if (cleanedBody.trim()) {
        const body = await ctx.writeBody(id, cleanedBody);
        if (!body.ok) return { ok: false, error: { ...body.error, code: "partial", affected: [ref], next: "The Project document exists without its body; add the body with projects.update." } };
      }
      if (input.history) {
        const note = await appendNote(id, `${input.state} (${input.history.date ?? "date unknown"}): recorded from ${input.history.origin.trim()}`);
        if (!note.ok) return { ok: false, error: { ...note.error, code: "partial", affected: [ref], next: "The Project exists without its history record; add it with projects.update." } };
      }
      const after = await readProjectDoc(ref, loc.value.project, "fresh");
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "The Project was created; read it back and adjust." } };
      const projected = toProject(after.value.block, scoped.value.id, after.value.listed.state);
      const verified = projected.title === input.title.trim() && projected.state === input.state && projected.primaryArea?.id.toLowerCase() === input.primaryArea.id.toLowerCase();
      return {
        ok: true,
        value: { created: ref, affected: [ref], verified, version: ctx.digestOf(after.value.block), ...(verified ? {} : { recovery: "The Project was created; read it back and adjust." }) } satisfies CreateReceipt<ProjectRef>,
        limits: verified ? [] : ["Read-back did not show the requested effect."],
      };
    },
    async update(ref, update, guard) {
      const loc = await locations(); if (!loc.ok) return loc;
      return applyDocUpdate(
        ref, loc.value.project, "Project", "projects.update", update, guard,
        mode => readProjectDoc(ref, loc.value.project, mode),
        block => toProject(block, ref.scope, projectCache.get(loc.value.project.toLowerCase())?.map.get(ref.id.toLowerCase())?.state),
      );
    },
    async transition(ref, state, reason, guard) {
      if (!reason.trim()) return failure("invalid", "A transition needs a nonblank reason.", "Explain why the state changes.");
      if (!PROJECT_STATES.includes(state)) return failure("invalid", "Invalid Project state.", "Choose planned, active, paused, completed or canceled.");
      const prose = ctx.checkProse(reason); if (!prose.ok) return prose;
      const loc = await locations(); if (!loc.ok) return loc;
      const granted = await ctx.authorizeRoot(guard, "projects.transition", loc.value.project, ref); if (!granted.ok) return granted;
      const current = await readProjectDoc(ref, loc.value.project, "fresh"); if (!current.ok) return current;
      if (guard.expected !== undefined && guard.expected !== ctx.digestOf(current.value.block)) return failure("conflict", "The Project changed since it was read.", "Read it again and retry.", [ref]);
      const from = current.value.listed.state;
      if (!from) return failure("ambiguous", "The Project document is not inside a recognized state subfolder (Active, Planned, Paused, Completed, Canceled).", "Move the Project into its current state subfolder in Craft before transitioning.", [ref]);
      if (!PROJECT_TRANSITIONS[from].includes(state)) return failure("conflict", `A ${from} Project cannot move to ${state}.`, "Choose a valid transition; closed Projects are not reopened here.", [ref]);
      if (state === "completed" || state === "canceled") {
        const open = (current.value.block.content ?? []).filter(child => child.listStyle === "task" && !["done", "canceled", "cancelled"].includes(child.taskInfo?.state ?? "todo"));
        if (open.length) return failure("conflict", `${open.length} Task(s) are still open; closing requires their explicit disposition.`, "Complete, cancel or move the remaining Tasks first, then close the Project.", open.map(child => ({ scope: ref.scope, id: child.id })));
      }
      const targetFolder = await ensureProjectFolderForState(loc.value.project, state);
      if (!targetFolder.ok) return targetFolder;
      const moved = await ctx.moveDocument(ref.id, targetFolder.value);
      if (!moved.ok) return moved;
      projectCache.delete(loc.value.project.toLowerCase());
      const note = await appendNote(ref.id, `${state} (${ctx.today()}): ${reason.trim()}`, current.value.block);
      if (!note.ok) return { ok: false, error: { ...note.error, code: "partial", affected: [ref], next: "The state folder changed but the reason was not recorded; add it with projects.update." } };
      const after = await readProjectDoc(ref, loc.value.project, "fresh");
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "Read the Project back; the state change may not have persisted." } };
      const verified = after.value.listed.state === state;
      return { ok: true, value: { affected: [ref], verified, version: ctx.digestOf(after.value.block), ...(verified ? {} : { recovery: "Read the Project back; the state change may not have persisted." }) }, limits: verified ? [] : ["Read-back did not show the requested effect."] };
    },
    async assignArea(ref, area, reason, guard) {
      if (!reason.trim()) return failure("invalid", "Reassigning the primary Area needs a nonblank reason.", "Explain the change.");
      const prose = ctx.checkProse(reason); if (!prose.ok) return prose;
      if (area.scope !== ref.scope) return failure("invalid", "The Area belongs to another space.", "Resolve an Area in this space.");
      const loc = await locations(); if (!loc.ok) return loc;
      const granted = await ctx.authorizeRoot(guard, "projects.assignArea", loc.value.project, ref); if (!granted.ok) return granted;
      const current = await readProjectDoc(ref, loc.value.project, "fresh"); if (!current.ok) return current;
      if (guard.expected !== undefined && guard.expected !== ctx.digestOf(current.value.block)) return failure("conflict", "The Project changed since it was read.", "Read it again and retry.", [ref]);
      const areaItems = await listAreas(loc.value.area, "fresh"); if (!areaItems.ok) return areaItems;
      const areaItem = areaItems.value.find(item => item.id.toLowerCase() === area.id.toLowerCase());
      if (!areaItem) return failure("not-found", "The Area is not a document in the Areas folder.", "Create or resolve the Area first.", [area]);
      const newLine = renderPrimaryAreaLine(areaItem.title, areaItem.id);
      const existingMeta = (current.value.block.content ?? []).find(isPrimaryAreaBlock);
      const written = existingMeta
        ? await ctx.updateBlocks([{ id: existingMeta.id, markdown: newLine }])
        : await ctx.addBlocks({ markdown: newLine }, { pageId: ref.id, position: "start" });
      if (!written.ok) return written;
      const note = await appendNote(ref.id, `primary Area → ${area.id} (${ctx.today()}): ${reason.trim()}`, current.value.block);
      if (!note.ok) return { ok: false, error: { ...note.error, code: "partial", affected: [ref], next: "The Area changed but the reason was not recorded." } };
      const after = await readProjectDoc(ref, loc.value.project, "cached");
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "Read the Project back; the Area change may not have persisted." } };
      const projected = toProject(after.value.block, ref.scope, after.value.listed.state);
      const verified = projected.primaryArea?.id.toLowerCase() === area.id.toLowerCase();
      return { ok: true, value: { affected: [ref], verified, version: ctx.digestOf(after.value.block), ...(verified ? {} : { recovery: "Read the Project back; the Area change may not have persisted." }) }, limits: verified ? [] : ["Read-back did not show the requested effect."] };
    },
    async orderTasks(ref, tasks, guard) {
      if (tasks.some(task => task.scope !== ref.scope)) return failure("invalid", "Every Task in the order must belong to the same space.", "Resolve Tasks in this space.");
      const loc = await locations(); if (!loc.ok) return loc;
      const granted = await ctx.authorizeRoot(guard, "projects.orderTasks", loc.value.project, ref); if (!granted.ok) return granted;
      const current = await readProjectDoc(ref, loc.value.project, "fresh"); if (!current.ok) return current;
      if (guard.expected !== undefined && guard.expected !== ctx.digestOf(current.value.block)) return failure("conflict", "The Project changed since it was read.", "Read it again and retry.", [ref]);
      const currentTasks = (current.value.block.content ?? []).filter(child => child.listStyle === "task").map(child => child.id.toLowerCase());
      const requested = tasks.map(task => task.id.toLowerCase());
      if (new Set(requested).size !== requested.length) return failure("invalid", "The order lists a Task more than once.", "List each Task exactly once.");
      if (requested.length !== currentTasks.length || !requested.every(id => currentTasks.includes(id))) {
        return failure("conflict", "The order must list exactly the Project's current Tasks.", "Read the Project again and include every current Task once.", [ref]);
      }
      for (let i = 1; i < tasks.length; i++) {
        const moved = await ctx.moveBlocks([tasks[i]!.id], { siblingId: tasks[i - 1]!.id, position: "after" });
        if (!moved.ok) return { ok: false, error: { ...moved.error, code: "partial", affected: [ref], next: "The order was partly applied; read the Project back and retry." } };
      }
      const after = await readProjectDoc(ref, loc.value.project, "cached");
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "Read the Project back to see the resulting order." } };
      const resulting = (after.value.block.content ?? []).filter(child => child.listStyle === "task").map(child => child.id.toLowerCase());
      const verified = resulting.join(",") === requested.join(",");
      return { ok: true, value: { affected: [ref, ...tasks], verified, version: ctx.digestOf(after.value.block), ...(verified ? {} : { recovery: "Read the Project back and compare the Task order." }) }, limits: [] };
    },
    materials,
  };

  return {
    areas,
    projects,
    listAreas,
    listProjects,
    readProjectDoc,
    invalidateCaches() {
      areaCache.clear();
      projectCache.clear();
    },
  };
}
