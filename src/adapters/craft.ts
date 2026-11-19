import { serialQueue } from "../runtime/serial.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Ref, Task, TaskRef, TaskState } from "../domain/entities.js";
import type {
  BackendTemplate, Capture, CaptureOperations, CaptureRef, CaptureSurface, CaptureSurfaceRef,
  DiscoveredWorkspace, KnowledgeBackendPort, KnowledgeTemplateOperations, TaskInput, TaskOperations,
  TaskQuery, TextEdit, WorkspaceInspection, WorkspaceLocationCheck,
  WorkspaceOperations,
} from "../domain/knowledge-backend-port.js";
import type {
  Capabilities, Capability, ControlGrant, CreateReceipt, Failure, GrantedWriteGuard,
  ReadOptions, Result, Snapshot, Version, WriteReceipt,
} from "../domain/operation-types.js";
import { readCursor, queryPage } from "./craft-pagination.js";
import type { KnowledgeLayout, TemplateBindingChanges, TemplateRole } from "../domain/user-control-port.js";
import { withFileLock, writeFileAtomic } from "./file-lock.js";
import { checkLocalFile, readLocalFile, type LocalFile } from "./local-files.js";
import { craftBodyBlocks, craftBodyMarkdown, nextFenceState, parseListLineIndent, type PreparedCraftBlock } from "./craft-markdown.js";
import {
  createWorkOperations, extractCraftLocator, isValidDate, matchProjectStateFolderName, PROJECT_STATE_FOLDERS, PROJECT_STATE_ORDER,
  type CraftBlock, type CraftBlockPosition, type CraftContext, type CraftEdits,
} from "./craft-work.js";
import { createDocumentOperations, LINKS_HEADING, sourceRecoveryBlocks } from "./craft-documents.js";
import type { CraftConnection, CraftSpace } from "./craft-connection.js";
import {
  CRAFT_DAILY_NOTE_TEMPLATE_TITLE, CRAFT_TEMPLATE_ROLES, craftDailyNoteTemplateBody,
  craftTemplateBody, craftTemplateTitle, sanitizeCraftTemplate,
  type CraftTemplateRole, type TemplateLanguage,
} from "./craft-templates.js";
import { debug } from "../runtime/debug-log.js";

/**
 * Craft knowledge adapter over Craft's official Space REST API v1 (`https://connect.craft.do/links/<id>/api/v1`).
 *
 * Shared reads, authorization, prose validation, local binary uploads (`POST /upload`),
 * Tasks, captures, native Templates and Workspace Setup are composed with folder-backed
 * Area/Project and Source/Wiki/Output document operations.
 */
export type CraftFilePolicy = {
  roots: string[];
  unrestricted?: boolean | undefined;
  disallowedRoots?: readonly string[] | undefined;
};

export type CraftAdapterOptions = {
  connection: CraftConnection;
  backendId: string;
  /** Optional local `.gpk` control root for setup/workspace logs; keeps user Craft folders free of system documents. */
  controlRoot?: string | undefined;
  /** Current layout locations from Settings, read on demand; null before Setup. */
  layout?: () => Promise<Result<KnowledgeLayout["locations"] | null>>;
  /** Preferred structural metadata language (`"en"` or `"zh-CN"`), used when creating lifecycle subfolders on demand. */
  metadataLanguage?: () => Promise<TemplateLanguage>;
  /** Local file read policy from Settings; when omitted, copying local files is disabled ("unsupported"). */
  files?: () => Promise<Result<CraftFilePolicy>>;
};

const LOCAL_MEDIA_LINE = /^\s*(!?)\[([^\]]*)\]\((?:<(file:\/\/[^>]+)>|(file:\/\/[^\s)]+))\)\s*$/;

export type CraftTaskContainer = { key: string; kind: "inbox" | "daily-note" | "document" | "project"; date?: string; rootId?: string; projectId?: string };

type LayoutRole = keyof KnowledgeLayout["locations"];
type LayoutLocationCheck = WorkspaceLocationCheck;
type ExistingWorkspace = DiscoveredWorkspace;
type LayoutInspection = WorkspaceInspection;

const WORKSPACES_DIR = "workspaces";
const WORKSPACES_LOCK_FILE = ".workspaces.lock";
type LayoutRecord = {
  version: 1;
  areas: string; projects: string; sources: string; wikis: string; outputs: string;
  namespace: string | null;
  metadataLanguage: TemplateLanguage;
  templates?: Partial<Record<CraftTemplateRole, string>>;
  setupPlanKey?: string;
};

const TASK_STATES: readonly TaskState[] = ["todo", "doing", "waiting", "done", "canceled"];

export type CraftKnowledgeAdapter = KnowledgeBackendPort & {
  /** Which grant root a Task falls under: `inbox`, `daily-notes/<date>` or a document root ID. */
  containerOf(ref: TaskRef, mode?: "fresh" | "cached"): Promise<Result<CraftTaskContainer>>;
};

const TAG_STATES = ["doing", "waiting"] as const;
const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;
const LINE_PREFIX = /^\s*(?:[-+*]|\d+[.)])\s*(?:\[[ xX-]\]\s*)?/;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;
const MAX_LISTING_PAGES = 25;
const READ_CONCURRENCY = 4;
const FOLDER_TREE_TTL_MS = 1_500;
const MAX_CHILD_PAGES = 100;
const BUILTIN_FOLDER_IDS = new Set(["unsorted", "trash", "templates", "daily_notes"]);

const TRANSITIONS: Record<TaskState, TaskState[]> = {
  todo: ["doing", "waiting", "done", "canceled"],
  doing: ["todo", "waiting", "done", "canceled"],
  waiting: ["todo", "doing", "done", "canceled"],
  done: ["todo"],
  canceled: ["todo"],
};

type ListedTask = { id: string; line: string; state: TaskState; scheduleDate?: string; container: CraftTaskContainer };

type RestTaskItem = {
  id?: string;
  markdown?: string;
  taskInfo?: { state?: string; scheduleDate?: string | null; deadlineDate?: string | null };
  location?: { type?: string; date?: string; documentId?: string; title?: string };
};

type RestFolderNode = {
  id?: string;
  name?: string;
  documentCount?: number;
  folders?: RestFolderNode[];
};

function failure(code: Failure["code"], message: string, next: string, affected: Ref[] = []): Result<never> {
  return { ok: false, error: { code, message, affected, next } };
}

function todayIn(timezone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function parseActionLine(markdown: string): { title: string; tagState?: "doing" | "waiting" } {
  let line = markdown.replace(LINE_PREFIX, "").trim();
  const struck = line.match(/^~(.*)~$/);
  if (struck) line = struck[1]!.trim();
  const tag = line.match(/\s*#gpk\/task\/(doing|waiting)\s*$/);
  if (tag) return { title: line.slice(0, tag.index).trim(), tagState: tag[1] as "doing" | "waiting" };
  return { title: line };
}

function renderActionLine(title: string, state: TaskState): string {
  return TAG_STATES.includes(state as "doing") ? `${title} #gpk/task/${state}` : title;
}

function stateOf(native: string | undefined, tagState?: "doing" | "waiting"): TaskState {
  if (native === "done") return "done";
  if (native === "canceled" || native === "cancelled") return "canceled";
  return tagState ?? "todo";
}

function parseTaskItems(items: RestTaskItem[]): ListedTask[] {
  const tasks: ListedTask[] = [];
  for (const item of items) {
    if (typeof item.id !== "string" || !item.id) continue;
    const rawLine = item.markdown ?? "";
    const parsed = parseActionLine(rawLine);
    const state = stateOf(item.taskInfo?.state, parsed.tagState);
    let container: CraftTaskContainer = { key: "unknown", kind: "document" };
    if (item.location?.type === "inbox") {
      container = { key: "inbox", kind: "inbox" };
    } else if (item.location?.type === "dailyNote" && item.location.date) {
      container = { key: `daily-notes/${item.location.date}`, kind: "daily-note", date: item.location.date };
    } else if (item.location?.type === "document" && item.location.documentId) {
      container = { key: item.location.documentId, kind: "document", rootId: item.location.documentId };
    }
    const entry: ListedTask = { id: item.id, line: rawLine, state, container };
    if (typeof item.taskInfo?.scheduleDate === "string" && item.taskInfo.scheduleDate) {
      entry.scheduleDate = item.taskInfo.scheduleDate;
    }
    tasks.push(entry);
  }
  return tasks;
}

/** Extract the clean title of a Craft `page` block whether `title` is set or `markdown` wraps `<page>...</page>`. */
export function pageTitleOf(block: CraftBlock): string {
  if (typeof block.title === "string" && block.title.length > 0) return block.title;
  const raw = block.markdown ?? "";
  const structured = raw.match(/^<(?:page|card)\b[^>]*>\s*<pageTitle>([\s\S]*?)<\/pageTitle>/i);
  if (structured) return structured[1]!.trim();
  const simple = raw.match(/^<(?:page|card)\b[^>]*>([\s\S]*?)<\/(?:page|card)>$/i);
  if (simple) return simple[1]!.trim();
  return raw;
}

function digestOf(block: CraftBlock): Version {
  const hash = createHash("sha256");
  const visit = (entry: CraftBlock): void => {
    hash.update(JSON.stringify([entry.id, entry.metadata?.lastModifiedAt, entry.markdown, entry.indentationLevel ?? 0, entry.properties, entry.taskInfo]));
    for (const child of entry.content ?? []) visit(child);
  };
  visit(block);
  return "sha256:" + hash.digest("hex");
}

function formatBlockMarkdown(child: CraftBlock): string {
  if (child.type === "page" && child.listStyle !== "task") return pageTitleOf(child);
  if (child.type === "line") return child.markdown || "---";
  const md = child.markdown ?? "";
  const indent = typeof child.indentationLevel === "number" && child.indentationLevel > 0
    ? Math.min(4, Math.floor(child.indentationLevel))
    : 0;
  const isList = child.listStyle === "bullet" || child.listStyle === "numbered" || child.listStyle === "toggle"
    || /^(?:[-+*]|\d+[.)])\s/.test(md);
  if (indent > 0 && isList && md && !/^\s/.test(md)) return `${"  ".repeat(indent)}${md}`;
  return md;
}

function bodyOf(block: CraftBlock): string {
  return (block.content ?? []).map(child => {
    const head = formatBlockMarkdown(child);
    return [head, bodyOf(child)].filter(Boolean).join("\n\n");
  }).join("\n\n");
}

const tableDivider = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;
function tableCells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(cell => cell.trim());
}

function tableLength(lines: string[]): number {
  if (!lines[0]?.includes("|") || !tableDivider.test(lines[1] ?? "")) return 0;
  let end = 2;
  while (lines[end]?.includes("|")) end++;
  return end;
}

function fencedCodeBody(lines: string[]): { body: string; consumed: number } | null {
  const open = nextFenceState("", lines[0] ?? "");
  if (!open.insideFence || !open.nextFence) return null;
  let fence = open.nextFence;
  for (let i = 1; i < lines.length; i++) {
    const step = nextFenceState(fence, lines[i]!);
    if (!step.nextFence) return { body: lines.slice(1, i).join("\n"), consumed: i + 1 };
    fence = step.nextFence;
  }
  return null;
}

function matchesBody(children: CraftBlock[], text: string, followingSiblings = false): boolean {
  let remaining = craftBodyMarkdown(text).replace(/^(?:\r?\n)+|\s+$/g, "");
  for (const child of children) {
    if (followingSiblings && !remaining) return true;
    const head = formatBlockMarkdown(child);
    const chunk = [head, bodyOf(child)].filter(Boolean).join("\n\n").replace(/^(?:\r?\n)+|\s+$/g, "");
    const lines = remaining.split("\n");
    const first = lines[0] ?? "";
    if (first === "---" && (child.type === "line" || chunk === "---")) {
      remaining = lines.slice(1).join("\n").replace(/^(?:\r?\n)+/, "");
      continue;
    }
    const expectedCode = fencedCodeBody(lines);
    if (expectedCode) {
      const chunkLines = chunk.split("\n");
      const actualCode = fencedCodeBody(chunkLines);
      if (!actualCode || actualCode.consumed !== chunkLines.length || actualCode.body !== expectedCode.body) return false;
      remaining = lines.slice(expectedCode.consumed).join("\n").replace(/^(?:\r?\n)+/, "");
      continue;
    }
    const item = first.match(/^( *)([-+*]|\d+[.)])\s+/);
    const heading = first.match(/^(#{1,4})\s/);
    if (item) {
      const expectedIndent = Math.min(4, Math.floor(item[1]!.length / 2));
      const actualIndent = Math.min(4, Math.max(0, Math.floor(child.indentationLevel ?? 0)));
      const style = item[2] === "+" ? "toggle" : /^\d/.test(item[2]!) ? "numbered" : "bullet";
      if (child.listStyle !== style || child.type !== "text" || actualIndent !== expectedIndent) return false;
      const body = first.slice(item[0].length);
      if (chunk.replace(/^ *(?:[-+*]|\d+[.)])\s+/, "") !== body) return false;
      remaining = lines.slice(1).join("\n").replace(/^(?:\r?\n)+/, "");
      continue;
    }
    if (heading && child.textStyle !== `h${heading[1]!.length}`) return false;
    const rows = tableLength(lines);
    if (rows) {
      const actual = chunk.split("\n");
      if (child.type !== "table" || actual.length !== rows) return false;
      for (const [i, row] of actual.entries()) {
        const cells = (line: string) => tableCells(line).map(cell =>
          i === 1 ? cell.replace(/^(:?)-+(:?)$/, "$1-$2") : cell);
        if (JSON.stringify(cells(row)) !== JSON.stringify(cells(lines[i]!))) return false;
      }
      remaining = lines.slice(rows).join("\n").replace(/^(?:\r?\n)+/, "");
    } else {
      if (!chunk || !remaining.startsWith(chunk)) return false;
      if (child.type === "text" && !/^(`{3,}|~{3,})/.test(chunk)) {
        const chunkLines = chunk.split("\n");
        if (chunkLines.some(line => tableDivider.test(line)) || chunkLines.slice(1).some(line => /^\s*(?:[-+*]|\d+[.)]|#{1,4})\s/.test(line))) return false;
      }
      remaining = remaining.slice(chunk.length);
      if (remaining && !/^\r?\n/.test(remaining)) return false;
      remaining = remaining.replace(/^(?:\r?\n)+/, "");
    }
  }
  return !remaining;
}

function contentCoverage(block: CraftBlock): "complete" | "partial" {
  return (block.content ?? []).some(child => child.type === "collection" || contentCoverage(child) === "partial") ? "partial" : "complete";
}

/** Raw body operations must not create native Tasks. Code fences are literal text. */
function containsTaskSyntax(markdown: string): boolean {
  let fence = "";
  for (const line of markdown.split(/\r?\n/)) {
    const state = nextFenceState(fence, line);
    if (state.insideFence) {
      fence = state.nextFence;
      continue;
    }
    if (/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[[ xX-]\]/.test(line)) return true;
    if (/<[^>]*\b(?:listStyle|taskInfo)\s*[:=]/i.test(line)) return true;
  }
  return false;
}

function checkProse(markdown: string): Result<void> {
  return containsTaskSyntax(craftBodyMarkdown(markdown))
    ? failure("invalid", "Prose cannot create native Task blocks.", "Use tasks.create for accepted actions, or plain ☐ / ☑ text for quoted checkboxes.")
    : { ok: true, value: undefined, limits: [] };
}

function unwrapBlockPayload(raw: unknown): { block: CraftBlock | null; nextCursor?: string } {
  if (!raw || typeof raw !== "object") return { block: null };
  const record = raw as Record<string, unknown>;
  if (typeof record.id === "string" && record.id) {
    const nextCursor = typeof record.nextCursor === "string" ? record.nextCursor : undefined;
    return { block: record as unknown as CraftBlock, ...(nextCursor ? { nextCursor } : {}) };
  }
  if (Array.isArray(record.data)) {
    const first = record.data[0] as CraftBlock | undefined;
    const nextCursor = typeof record.nextCursor === "string" ? record.nextCursor : undefined;
    return { block: first ?? null, ...(nextCursor ? { nextCursor } : {}) };
  }
  return { block: null };
}

export function createCraftAdapter(options: CraftAdapterOptions): CraftKnowledgeAdapter {
  const { connection, backendId } = options;
  const originalWrites = serialQueue();
  const dailyWrites = serialQueue();
  let spaceCache: CraftSpace | null = null;

  async function space(): Promise<Result<CraftSpace>> {
    const result = await connection.space();
    if (result.ok) spaceCache = result.value;
    return result;
  }

  async function appendChildPages(block: CraftBlock, baseQuery: URLSearchParams, cursor: string | undefined): Promise<Result<CraftBlock>> {
    for (let page = 0; cursor; page++) {
      if (page >= MAX_CHILD_PAGES) return failure("unavailable", `The block has more than ${MAX_CHILD_PAGES * 50} direct children.`, "Split the page; GPK reads at most that many blocks of one page.");
      const nextQuery = new URLSearchParams(baseQuery);
      nextQuery.set("cursor", cursor);
      const next = await connection.request<unknown>("GET", `/blocks?${nextQuery.toString()}`);
      if (!next.ok) return next;
      const unwrapped = unwrapBlockPayload(next.value);
      (block.content ??= []).push(...(unwrapped.block?.content ?? []));
      cursor = unwrapped.nextCursor;
    }
    return { ok: true, value: block, limits: [] };
  }

  async function readWhole(target: { id: string } | { date: string }, maxDepth: number, metadata = true): Promise<Result<CraftBlock | null>> {
    const query = new URLSearchParams();
    if ("id" in target) query.set("id", target.id);
    else query.set("date", target.date);
    query.set("maxDepth", String(maxDepth));
    if (metadata) query.set("fetchMetadata", "true");
    const read = await connection.request<unknown>("GET", `/blocks?${query.toString()}`);
    if (!read.ok) return read;
    const unwrapped = unwrapBlockPayload(read.value);
    if (!unwrapped.block) return { ok: true, value: null, limits: [] };
    return appendChildPages(unwrapped.block, query, unwrapped.nextCursor);
  }

  async function hydrate(block: CraftBlock, ancestors = new Set<string>(), budget = { remaining: 5000 }): Promise<Result<CraftBlock>> {
    if (ancestors.has(block.id) || ancestors.size >= 30 || --budget.remaining < 0) {
      return failure("unavailable", "Nested content exceeded the read budget or contains a cycle.", "Narrow the record before relying on complete content.");
    }
    const chain = new Set([...ancestors, block.id]);
    for (let i = 0; i < (block.content ?? []).length; i++) {
      let child = block.content![i]!;
      if (child.nextCursor || (child.type === "page" && child.content === undefined)) {
        const full = await readWhole({ id: child.id }, -1, true);
        if (!full.ok) return full;
        if (!full.value) return failure("unavailable", `Nested block ${child.id} was unreadable.`, "Read the record again before changing it.");
        child = full.value;
        block.content![i] = child;
      }
      if (child.content?.length || child.type === "page") {
        const nested = await hydrate(child, chain, budget);
        if (!nested.ok) return nested;
        block.content![i] = nested.value;
      }
    }
    return { ok: true, value: block, limits: [] };
  }

  async function readBlock(id: string, depth: number): Promise<Result<CraftBlock>> {
    const maxDepth = depth <= 0 ? 0 : -1;
    const read = await readWhole({ id }, maxDepth, true);
    if (!read.ok) {
      return read.error.code === "not-found" || read.error.code === "invalid"
        ? failure("not-found", "No block with this ID is readable in the space.", "Re-resolve the reference; it may have been deleted.")
        : read;
    }
    if (!read.value) return failure("not-found", "No block with this ID is readable in the space.", "Re-resolve the reference; it may have been deleted.");
    return depth > 0 ? hydrate(read.value) : { ok: true, value: read.value, limits: [] };
  }

  async function readBlocks(ids: string[], depth: number): Promise<Result<Map<string, CraftBlock>>> {
    const blocks = new Map<string, CraftBlock>();
    if (!ids.length) return { ok: true, value: blocks, limits: [] };
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      const lower = id.toLowerCase();
      if (!seen.has(lower)) { seen.add(lower); unique.push(id); }
    }
    for (let start = 0; start < unique.length; start += READ_CONCURRENCY) {
      const batch = unique.slice(start, start + READ_CONCURRENCY);
      const results = await Promise.all(batch.map(id => readBlock(id, depth)));
      for (const res of results) {
        if (!res.ok) {
          if (res.error.code === "unauthorized") return res;
          continue;
        }
        blocks.set(res.value.id.toLowerCase(), res.value);
      }
    }
    return { ok: true, value: blocks, limits: [] };
  }

  async function addBlocks(payload: { markdown: string } | { blocks: Record<string, unknown>[] }, position: CraftBlockPosition): Promise<Result<CraftBlock[]>> {
    const res = await connection.request<{ items?: CraftBlock[] }>("POST", "/blocks", { ...payload, position });
    if (!res.ok) return res;
    return { ok: true, value: Array.isArray(res.value.items) ? res.value.items : [], limits: [] };
  }

  async function addPreparedBlocks(prepared: readonly PreparedCraftBlock[], position: CraftBlockPosition): Promise<Result<CraftBlock[]>> {
    if (!prepared.length) return { ok: true, value: [], limits: [] };
    const written = await addBlocks({ markdown: prepared.map(b => b.markdown).join("\n\n") }, position);
    if (!written.ok) return written;
    if (prepared.some(b => b.indent > 0) && written.value.length === prepared.length) {
      const indents = prepared
        .map((block, index) => ({ id: written.value[index]?.id, indentationLevel: block.indent }))
        .filter((entry): entry is { id: string; indentationLevel: number } => Boolean(entry.id) && entry.indentationLevel > 0);
      if (indents.length) {
        const indented = await updateBlocks(indents);
        if (!indented.ok) return indented;
      }
    }
    return written;
  }

  async function addFormattedBlocks(markdown: string, position: CraftBlockPosition): Promise<Result<CraftBlock[]>> {
    return addPreparedBlocks(craftBodyBlocks(markdown), position);
  }

  async function updateBlocks(blocks: Record<string, unknown>[]): Promise<Result<CraftBlock[]>> {
    const res = await connection.request<{ items?: CraftBlock[] }>("PUT", "/blocks", { blocks });
    if (!res.ok) return res;
    return { ok: true, value: Array.isArray(res.value.items) ? res.value.items : [], limits: [] };
  }

  async function deleteBlocks(blockIds: string[]): Promise<Result<void>> {
    const res = await connection.request<unknown>("DELETE", "/blocks", { blockIds });
    return res.ok ? { ok: true, value: undefined, limits: [] } : res;
  }

  async function moveBlocks(blockIds: string[], position: CraftBlockPosition): Promise<Result<void>> {
    const res = await connection.request<unknown>("PUT", "/blocks/move", { blockIds, position });
    return res.ok ? { ok: true, value: undefined, limits: [] } : res;
  }

  async function createDocument(title: string, destination: { folderId: string } | { destination: "templates" | "unsorted" }): Promise<Result<{ id: string; title: string }>> {
    const res = await connection.request<{ items?: Array<{ id?: string; title?: string }> }>(
      "POST",
      "/documents",
      { documents: [{ title }], destination },
    );
    if (!res.ok) return res;
    const item = res.value.items?.[0];
    if (!item || typeof item.id !== "string" || !item.id) {
      return failure("uncertain", `Craft did not report the root block ID for "${title}".`, "List documents in the destination before retrying.");
    }
    return { ok: true, value: { id: item.id, title: item.title ?? title }, limits: [] };
  }

  async function moveDocument(documentId: string, folderId: string): Promise<Result<void>> {
    const res = await connection.request<unknown>("PUT", "/documents/move", {
      documentIds: [documentId],
      destination: { folderId },
    });
    if (!res.ok) return res;
    workOps.invalidateCaches();
    return { ok: true, value: undefined, limits: [] };
  }

  async function readTaskBlock(ref: TaskRef): Promise<Result<CraftBlock>> {
    const scoped = await space();
    if (!scoped.ok) return scoped;
    if (ref.kind !== "Task" || ref.scope !== scoped.value.id || !UUID.test(ref.id)) {
      return failure("invalid", "The reference is not a Task in the bound Craft space.", "Resolve the Task in this space first.", [ref]);
    }
    const block = await readBlock(ref.id, 1);
    if (!block.ok) return block.error.code === "not-found" ? { ...block, error: { ...block.error, affected: [ref], next: "Re-resolve the Task; it may have been deleted." } } : block;
    if (block.value.listStyle !== "task") return failure("invalid", "The block is not a task block.", "Use the operations of the entity this block belongs to.", [ref]);
    return block;
  }

  async function readTaskBlocks(refs: TaskRef[]): Promise<Result<Map<string, CraftBlock>>> {
    const blocks = await readBlocks(refs.map(ref => ref.id), 1);
    if (!blocks.ok) return blocks;
    for (const [id, block] of blocks.value) if (block.listStyle !== "task") blocks.value.delete(id);
    return blocks;
  }

  function toTask(block: CraftBlock, container?: CraftTaskContainer, scope?: string): Task {
    const parsed = parseActionLine(block.markdown ?? "");
    const task: Task = {
      title: parsed.title,
      content: bodyOf(block),
      state: stateOf(block.taskInfo?.state, parsed.tagState),
    };
    if (block.taskInfo?.scheduleDate) task.time = block.taskInfo.scheduleDate;
    if (container?.kind === "project" && container.projectId && scope) task.project = { kind: "Project", scope, id: container.projectId };
    return task;
  }

  function snapshotOf(ref: TaskRef, block: CraftBlock, container?: CraftTaskContainer): Snapshot<Task, TaskRef> {
    return { ref, value: toTask(block, container, ref.scope), version: digestOf(block), coverage: contentCoverage(block) };
  }

  async function projectFolderId(): Promise<Result<string | null>> {
    const layout = options.layout ? await options.layout() : { ok: true as const, value: null, limits: [] };
    if (!layout.ok) return layout;
    const folderId = layout.value?.project.id;
    if (!folderId || folderId === "unset") return { ok: true, value: null, limits: [] };
    return { ok: true, value: folderId, limits: [] };
  }

  async function projectMembership(mode: "fresh" | "cached" = "fresh"): Promise<Result<{ folderId: string; ids: Map<string, string> } | null>> {
    const folder = await projectFolderId();
    if (!folder.ok) return folder;
    if (!folder.value) return { ok: true, value: null, limits: [] };
    const listed = await workOps.listProjects(folder.value, mode);
    if (!listed.ok) return listed;
    const ids = new Map<string, string>();
    for (const item of listed.value) ids.set(item.id.toLowerCase(), item.id);
    return { ok: true, value: { folderId: folder.value, ids }, limits: [] };
  }

  async function refineContainer(ref: TaskRef, container: CraftTaskContainer, mode: "fresh" | "cached" = "fresh"): Promise<Result<CraftTaskContainer>> {
    if (container.kind !== "document" || !container.rootId) return { ok: true, value: container, limits: [] };
    const membership = await projectMembership(mode);
    if (!membership.ok) return membership;
    const projectId = membership.value?.ids.get(container.rootId.toLowerCase());
    if (!projectId || !membership.value) return { ok: true, value: container, limits: [] };
    const refined: CraftTaskContainer = { key: membership.value.folderId, kind: "project", rootId: projectId, projectId };
    containerHints.set(ref.id.toLowerCase(), refined);
    return { ok: true, value: refined, limits: [] };
  }

  const containerHints = new Map<string, CraftTaskContainer>();
  function remember(tasksSeen: ListedTask[]): void {
    for (const task of tasksSeen) if (task.container.key !== "unknown") containerHints.set(task.id.toLowerCase(), task.container);
  }

  async function listTasks(scope: "all" | "active" | "upcoming" | "inbox" | "document" = "all", documentId?: string): Promise<Result<{ tasks: ListedTask[]; complete: boolean }>> {
    const tasksSeen: ListedTask[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LISTING_PAGES; page++) {
      const query = new URLSearchParams({ scope });
      if (documentId) query.set("documentId", documentId);
      if (cursor) query.set("cursor", cursor);
      const listing = await connection.request<{ items?: RestTaskItem[]; nextCursor?: string; pagination?: { cursor?: string } }>(
        "GET",
        `/tasks?${query.toString()}`,
      );
      if (!listing.ok) {
        return listing.error.code === "invalid"
          ? failure("unsupported", "The Craft connection does not expose the full-space task listing.", "Connect Craft using 'Connect All Documents' in gpk_setup_open.")
          : listing;
      }
      const parsed = parseTaskItems(listing.value.items ?? []);
      remember(parsed);
      tasksSeen.push(...parsed);
      cursor = listing.value.nextCursor ?? listing.value.pagination?.cursor;
      if (!cursor) return { ok: true, value: { tasks: tasksSeen, complete: true }, limits: [] };
    }
    return { ok: true, value: { tasks: tasksSeen, complete: false }, limits: [] };
  }

  async function dailyNoteRoot(date: string): Promise<Result<string | null>> {
    const read = await readWhole({ date }, 0, false);
    if (!read.ok) return read.error.code === "invalid" || read.error.code === "not-found" ? { ok: true, value: null, limits: [] } : read;
    return { ok: true, value: read.value?.id ?? null, limits: [] };
  }

  async function verifyHint(ref: TaskRef, hint: CraftTaskContainer, mode: "fresh" | "cached"): Promise<boolean> {
    if (hint.kind === "project" && hint.projectId) {
      const membership = await projectMembership(mode);
      if (!membership.ok || !membership.value || membership.value.folderId.toLowerCase() !== hint.key.toLowerCase()) return false;
      if (!membership.value.ids.has(hint.projectId.toLowerCase())) return false;
      const item = await readBlock(hint.projectId, 1);
      return item.ok && (item.value.content ?? []).some(child => child.id.toLowerCase() === ref.id.toLowerCase());
    }
    if (hint.kind === "inbox") {
      const listing = await listTasks("inbox");
      return listing.ok && listing.value.tasks.some(task => task.id.toLowerCase() === ref.id.toLowerCase());
    }
    let rootId = hint.rootId ?? null;
    if (hint.kind === "daily-note" && hint.date) {
      const root = await dailyNoteRoot(hint.date);
      rootId = root.ok ? root.value : null;
    }
    if (!rootId) return false;
    const listing = await listTasks("document", rootId);
    return listing.ok && listing.value.tasks.some(task => task.id.toLowerCase() === ref.id.toLowerCase());
  }

  async function containerOf(ref: TaskRef, mode: "fresh" | "cached" = "fresh"): Promise<Result<CraftTaskContainer>> {
    const hint = containerHints.get(ref.id.toLowerCase());
    if (hint && await verifyHint(ref, hint, mode)) {
      return hint.kind === "document" ? refineContainer(ref, hint, mode) : { ok: true, value: hint, limits: [] };
    }
    const all = await listTasks();
    if (!all.ok) return all;
    const found = all.value.tasks.find(task => task.id.toLowerCase() === ref.id.toLowerCase());
    if (!found) {
      return all.value.complete
        ? failure("not-found", "The Task is not present in the space task listing.", "Re-resolve the Task; it may have been deleted or moved out of scope.", [ref])
        : failure("unavailable", `The space task listing exceeded ${MAX_LISTING_PAGES} pages before the Task was found.`, "Narrow the space or retry later; the Task's container could not be established.", [ref]);
    }
    return refineContainer(ref, found.container, mode);
  }

  /** Enforce runtime-resolved grants against a Craft container. */
  async function authorize(guard: GrantedWriteGuard, operations: string | readonly string[], container: CraftTaskContainer, target?: Ref): Promise<Result<ControlGrant>> {
    const scoped = await space();
    if (!scoped.ok) return scoped;
    const wanted = typeof operations === "string" ? [operations] : operations;
    const match = guard.grants.find(grant => {
      if (grant.backendId !== backendId) return false;
      if (guard.unattended && !grant.unattended) return false;
      if (!wanted.some(op => grant.operations.includes(op))) return false;
      if (grant.root.scope.toLowerCase() !== scoped.value.id.toLowerCase()) return false;
      const rootId = grant.root.id.toLowerCase();
      const key = container.key.toLowerCase();
      return rootId === key || (rootId === "daily-notes" && container.kind === "daily-note");
    });
    if (!match) {
      return failure("unauthorized", `No grant covers ${wanted[0]} on ${container.key}.`, "Open the GPK console via gpk_setup_open to sync workspace permissions, or verify the target belongs to GPK's bound containers.", target ? [target] : []);
    }
    return { ok: true, value: match, limits: [] };
  }

  async function checkExpected(guard: GrantedWriteGuard, block: CraftBlock, ref: TaskRef): Promise<Result<void>> {
    if (guard.expected !== undefined && guard.expected !== digestOf(block)) {
      return failure("conflict", "The Task changed since it was read.", "Read the Task again and reapply the change to the current content.", [ref]);
    }
    return { ok: true, value: undefined, limits: [] };
  }

  async function verifyTask(ref: TaskRef, predicate: (task: Task, block: CraftBlock) => boolean, recovery: string): Promise<Result<WriteReceipt>> {
    const after = await readTaskBlock(ref);
    if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: recovery } };
    const verified = predicate(toTask(after.value), after.value);
    const receipt: WriteReceipt = { affected: [ref], verified, version: digestOf(after.value) };
    if (!verified) receipt.recovery = recovery;
    return { ok: true, value: receipt, limits: verified ? [] : ["Read-back did not show the requested effect."] };
  }

  async function authorizeRoot(guard: GrantedWriteGuard, operation: string, rootId: string, target?: Ref): Promise<Result<ControlGrant>> {
    return authorize(guard, operation, { key: rootId, kind: "document", rootId }, target);
  }

  function planEdits(block: CraftBlock, edits: TextEdit[], target: Ref): Result<CraftEdits> {
    const children = (block.content ?? []).filter(child => child.type === "text" && child.listStyle !== "task");
    const plans: CraftEdits = new Map();
    for (const edit of edits) {
      if (!edit.before) return failure("invalid", "TextEdit.before must be nonempty.", "Supply the exact text to replace.");
      if (edit.after.includes("file://")) return failure("unsupported", "Local files are copied only when a record or Project material is created, not by an edit.", "Add the file as new Project material, or report it as not transferred.");
      const prose = checkProse(edit.after); if (!prose.ok) return prose;
      const hits = children.filter(child => (plans.get(child.id)?.text ?? formatBlockMarkdown(child)).includes(edit.before));
      if (hits.length !== 1) return failure("conflict", hits.length ? "The text occurs in more than one block." : "The text was not found in the body.", "Read the record again and choose a unique fragment within one block.", [target]);
      const child = hits[0]!;
      const working = plans.get(child.id)?.text ?? formatBlockMarkdown(child);
      if (working.split(edit.before).length !== 2) return failure("conflict", "The text occurs more than once within the block.", "Choose a longer, unique fragment.", [target]);
      const updated = working.replace(edit.before, () => edit.after);
      const combined = checkProse(updated); if (!combined.ok) return combined;
      plans.set(child.id, { text: updated, previousList: child.listStyle, previousIndent: child.indentationLevel ?? 0 });
    }
    return { ok: true, value: plans, limits: [] };
  }

  async function writeEdits(plans: CraftEdits): Promise<Result<void>> {
    const single: Record<string, unknown>[] = [];
    const multi: Array<{ id: string; markdown: string; indentationLevel?: number; extra?: PreparedCraftBlock[] }> = [];
    for (const [id, { text, previousList, previousIndent }] of plans) {
      const prepared = craftBodyBlocks(text);
      const wasList = Boolean(previousList && previousList !== "none");
      const prevIndent = previousIndent ?? 0;
      if (prepared.length === 1 && !prepared[0]!.markdown.includes("\n")) {
        const first = prepared[0]!;
        const isList = parseListLineIndent(first.rendered) !== null;
        const markdown = wasList && isList ? first.markdown.replace(LINE_PREFIX, "") : first.markdown;
        const nextIndent = isList ? first.indent : 0;
        single.push({
          id,
          markdown,
          ...(nextIndent !== prevIndent ? { indentationLevel: nextIndent } : {}),
        });
        continue;
      }
      if (prepared.length > 1 && prepared.some(b => b.indent > 0)) {
        const first = prepared[0]!;
        const isList = parseListLineIndent(first.rendered) !== null;
        const markdown = wasList && isList ? first.markdown.replace(LINE_PREFIX, "") : first.markdown;
        const nextIndent = isList ? first.indent : 0;
        multi.push({
          id,
          markdown,
          ...(nextIndent !== prevIndent ? { indentationLevel: nextIndent } : {}),
          extra: prepared.slice(1),
        });
        continue;
      }
      const markdown = craftBodyMarkdown(wasList ? text.replace(LINE_PREFIX, "") : text);
      (markdown.includes("\n") ? multi : single).push({ id, markdown, ...(prevIndent > 0 ? { indentationLevel: 0 } : {}) });
    }
    if (single.length > 1) {
      const written = await updateBlocks(single);
      if (!written.ok) return written;
    } else if (single.length === 1) {
      multi.unshift(single[0] as { id: string; markdown: string; indentationLevel?: number });
    }
    for (const { id, markdown, indentationLevel, extra } of multi) {
      const written = await updateBlocks([{ id, markdown, ...(indentationLevel !== undefined ? { indentationLevel } : {}) }]);
      if (!written.ok) return written;
      if (extra?.length) {
        const added = await addPreparedBlocks(extra, { siblingId: id, position: "after" });
        if (!added.ok) return added;
      }
    }
    return { ok: true, value: undefined, limits: [] };
  }

  function editsApplied(after: CraftBlock, plans: CraftEdits): boolean {
    const children = after.content ?? [];
    for (const [id, { text, previousList }] of plans) {
      const index = children.findIndex(child => child.id.toLowerCase() === id.toLowerCase());
      if (index < 0) return false;
      const first = children[index]!;
      if (previousList && previousList !== "none" && first.listStyle !== previousList) return false;
      if (!text.trim()) { if (first.markdown?.trim()) return false; continue; }
      if (!matchesBody(children.slice(index), text, true)) return false;
    }
    return true;
  }

  type BodyPlan = { segments: ({ text: string } | { file: LocalFile })[]; media: number };

  async function ensureUploadReady(): Promise<Result<CraftFilePolicy>> {
    if (!options.files) return failure("unsupported", "Copying local files is not available in this runtime.", "Leave the files out and report them as not transferred.");
    const policy = await options.files();
    if (!policy.ok) return policy;
    const status = connection.peekStatus ? await connection.peekStatus() : await connection.status();
    if (status.tokens === "none") {
      return failure("unavailable", "No Craft API connection is set up for copying local files.", "Ask the user to connect the Craft API URL in the GPK Configuration console (gpk open).");
    }
    return policy;
  }

  /** Split a body at non-fenced local file lines and check every file and the upload route, writing nothing. */
  async function planBody(markdown: string): Promise<Result<BodyPlan>> {
    const prose = checkProse(markdown); if (!prose.ok) return prose;
    const segments: BodyPlan["segments"] = [];
    const references: { index: number; reference: string }[] = [];
    let text: string[] = [];
    let fence = "";
    for (const line of markdown.split("\n")) {
      const state = nextFenceState(fence, line);
      if (state.insideFence) {
        fence = state.nextFence;
        text.push(line);
        continue;
      }
      const match = line.match(LOCAL_MEDIA_LINE);
      if (!match) {
        if (line.includes("file://")) return failure("invalid", "A local file reference must be alone on its line as ![alt](file:///…) or [name](file:///…).", "Put each local image or attachment on its own line.");
        text.push(line);
        continue;
      }
      if (text.join("\n").trim()) segments.push({ text: text.join("\n") });
      text = [];
      references.push({ index: segments.length, reference: (match[3] ?? match[4])! });
      segments.push({ text: "" });
    }
    if (text.join("\n").trim()) segments.push({ text: text.join("\n") });
    if (!references.length) return { ok: true, value: { segments: [{ text: markdown }], media: 0 }, limits: [] };
    const ready = await ensureUploadReady();
    if (!ready.ok) return ready;
    for (const { index, reference } of references) {
      const checked = await checkLocalFile(reference, ready.value.roots, { unrestricted: ready.value.unrestricted, disallowedRoots: ready.value.disallowedRoots });
      if (!checked.ok) return checked;
      segments[index] = { file: checked.value };
    }
    return { ok: true, value: { segments, media: references.length }, limits: [] };
  }

  async function writeBody(pageId: string, markdown: string, expected?: Version): Promise<Result<{ media: number; mediaVersion?: Version }>> {
    const plan = await planBody(markdown); if (!plan.ok) return plan;
    let initialVersion = expected;
    const readBeforeAppend = async (): Promise<Result<CraftBlock>> => {
      const current = await readBlock(pageId, 1);
      if (current.ok && initialVersion !== undefined) {
        if (digestOf(current.value) !== initialVersion || sourceRecoveryBlocks(current.value).length) {
          return failure("conflict", "The record changed during recovery.", "Read the record again.");
        }
        initialVersion = undefined;
      }
      return current;
    };
    const order: string[] = [];
    const textRevisions = new Map<string, Version>();
    const appendText = async (text: string): Promise<Result<void>> => {
      const before = await readBeforeAppend(); if (!before.ok) return before;
      const ids = new Set((before.value.content ?? []).map(child => child.id));
      const linksHeading = expected === undefined
        ? (before.value.content ?? []).find(child => LINKS_HEADING.test(child.markdown ?? ""))
        : undefined;
      const position: CraftBlockPosition = linksHeading
        ? { siblingId: linksHeading.id, position: "before" }
        : { pageId, position: "end" };
      const written = await addFormattedBlocks(text, position);
      if (!written.ok) return written;
      const after = await readBlock(pageId, 1); if (!after.ok) return after;
      const added = (after.value.content ?? []).filter(child => !ids.has(child.id));
      if (!matchesBody(added, text)) {
        return failure("uncertain", "Read-back did not verify the appended body text.", "Inspect the record and compare the provider's rendering before retrying; the append may have occurred.", [{ scope: spaceCache?.id ?? "", id: pageId }]);
      }
      if (expected !== undefined && plan.value.media) {
        for (const block of added) {
          order.push(block.id.toLowerCase());
          textRevisions.set(block.id.toLowerCase(), digestOf(block));
        }
      }
      return { ok: true, value: undefined, limits: [] };
    };
    if (!plan.value.media) {
      const written = await appendText(markdown);
      return written.ok ? { ok: true, value: { media: 0 }, limits: [] } : written;
    }
    const segments = plan.value.segments;
    const media = segments.filter(segment => "file" in segment);
    const uploaded: string[] = [];
    let written = 0;
    const partial = (error: Failure, done: string): Result<never> => ({
      ok: false,
      error: {
        ...error,
        code: written ? "partial" : error.code,
        affected: [{ scope: spaceCache?.id ?? "", id: pageId }],
        next: written ? `${done} ${error.next}` : error.next,
      },
    });
    for (const segment of segments) {
      const done = `The body was written up to the item before this one (${uploaded.length} of ${media.length} files copied).`;
      if ("text" in segment) {
        const added = await appendText(segment.text);
        if (!added.ok) return partial(added.error, done);
      } else {
        const bytes = await readLocalFile(segment.file); if (!bytes.ok) return partial(bytes.error, done);
        const before = await readBeforeAppend(); if (!before.ok) return partial(before.error, done);
        const linksHeading = expected === undefined
          ? (before.value.content ?? []).find(child => LINKS_HEADING.test(child.markdown ?? ""))
          : undefined;
        const uploadTarget = linksHeading
          ? { siblingId: linksHeading.id, position: "before" as const }
          : { pageId, position: "end" as const };
        const sent = await connection.upload(
          { bytes: bytes.value, contentType: segment.file.contentType, fileName: segment.file.fileName },
          uploadTarget,
        );
        if (!sent.ok) return partial(sent.error, done);
        uploaded.push(sent.value.blockId.toLowerCase());
        if (expected !== undefined) order.push(sent.value.blockId.toLowerCase());
      }
      written++;
    }
    const after = await readBlock(pageId, 1);
    if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "The body was written; read it back to confirm the copied files." } };
    const present = new Set((after.value.content ?? []).filter(child => child.type === "image" || child.type === "file" || child.type === "video").map(child => child.id.toLowerCase()));
    const missing = uploaded.filter(id => !present.has(id));
    if (missing.length) return failure("uncertain", `${missing.length} of ${uploaded.length} copied files are not in the page on read-back.`, "Read the record and compare it with the source before retrying.");
    if (expected !== undefined) {
      const children = sourceRecoveryBlocks(after.value);
      if (children.length !== order.length || children.some((block, index) => {
        const key = block.id.toLowerCase();
        return key !== order[index] || (textRevisions.has(key) && textRevisions.get(key) !== digestOf(block));
      })) {
        return failure("uncertain", "The recovered body changed during the upload.", "Compare the existing Source and its attachments before retrying.");
      }
    }
    debug("craft", "body-media", { pageId, files: uploaded.length, segments: segments.length });
    return { ok: true, value: { media: uploaded.length, mediaVersion: digestOf(after.value) }, limits: [] };
  }

  async function attachOriginal(ref: Ref, reference: string, expected: Version): Promise<Result<WriteReceipt>> {
    const ready = await ensureUploadReady();
    if (!ready.ok) return ready;
    const file = await checkLocalFile(reference, ready.value.roots, { unrestricted: ready.value.unrestricted, disallowedRoots: ready.value.disallowedRoots });
    if (!file.ok) return file;
    const bytes = await readLocalFile(file.value); if (!bytes.ok) return bytes;
    const marker = "Original SHA-256: " + createHash("sha256").update(bytes.value).digest("hex");
    const slots = (block: CraftBlock) => (block.content ?? []).filter(child =>
      child.type === "page" && child.content?.some(line => line.type === "text" && line.markdown === marker));
    const inspect = async () => readBlock(ref.id, 1);
    let current = await inspect(); if (!current.ok) return current;
    if (digestOf(current.value) !== expected) return failure("conflict", "The Source changed.", "Read the Source again.", [ref]);
    let createdSlot = false;
    if (!slots(current.value).length) {
      const page = { type: "page", markdown: "Original file · " + file.value.fileName.replace(/[\r\n<>]/g, " "), content: [{ type: "text", markdown: marker }] };
      const added = await addBlocks({ blocks: [page] }, { pageId: ref.id, position: "end" });
      if (!added.ok) return added;
      createdSlot = true;
      current = await inspect(); if (!current.ok) return current;
    }
    const candidates = slots(current.value);
    if (candidates.length !== 1) return failure("uncertain", "The original file location is ambiguous.", "Inspect the existing Source before retrying.", [ref]);
    const slot = candidates[0]!;
    const assets = (block: CraftBlock) => (block.content ?? []).filter(child => ["file", "image", "video"].includes(child.type));
    const previous = assets(slot);
    if (previous.length > 1) return failure("conflict", "The original file location has multiple attachments.", "Inspect them before retrying.", [ref]);
    if (!previous.length) {
      const sent = await connection.upload(
        { bytes: bytes.value, fileName: file.value.fileName, contentType: file.value.contentType },
        { pageId: slot.id, position: "end" },
      );
      if (!sent.ok) {
        return createdSlot
          ? { ok: false, error: { ...sent.error, code: sent.error.code === "uncertain" ? "uncertain" : "partial", affected: [ref], next: `The Original file slot page was created on the Source, so read the Source again for its new version before retrying: ${sent.error.next}` } }
          : sent;
      }
      current = await inspect(); if (!current.ok) return current;
      const confirmed = slots(current.value);
      if (confirmed.length !== 1 || assets(confirmed[0]!).length !== 1 || assets(confirmed[0]!)[0]!.id.toLowerCase() !== sent.value.blockId.toLowerCase()) {
        return failure("uncertain", "The uploaded original was not verified.", "Read and retry the same Source.", [ref]);
      }
    }
    return { ok: true, value: { affected: [ref], verified: true, version: digestOf(current.value) }, limits: [] };
  }

  // ---------- workspace & native templates helpers ----------
  async function ensureSubfolder(rootFolderId: string, segments: readonly string[]): Promise<Result<string>> {
    if (!segments.length) return { ok: true, value: rootFolderId, limits: [] };
    let tree = await folderTree();
    if (!tree.ok) return tree;
    let currentParent = rootFolderId;
    for (const rawSeg of segments) {
      const seg = rawSeg.trim();
      const hit = tree.value.find(f => f.parentId?.toLowerCase() === currentParent.toLowerCase() && f.name.trim().toLowerCase() === seg.toLowerCase());
      if (hit) {
        currentParent = hit.id;
        continue;
      }
      const refreshed = await folderTree(true);
      if (!refreshed.ok) return refreshed;
      tree = refreshed;
      const retryHit = tree.value.find(f => f.parentId?.toLowerCase() === currentParent.toLowerCase() && f.name.trim().toLowerCase() === seg.toLowerCase());
      if (retryHit) {
        currentParent = retryHit.id;
        continue;
      }
      const created = await createFolder(seg, currentParent);
      if (!created.ok) return created;
      folderTreeCache = null;
      const after = await folderTree(true);
      if (after.ok) tree = after;
      currentParent = created.value;
    }
    return { ok: true, value: currentParent, limits: [] };
  }

  const ctx: CraftContext = {
    attachOriginal: (ref, reference, expected) => originalWrites(() => attachOriginal(ref, reference, expected)),
    connection, backendId, space, readBlock, readBlocks,
    addBlocks, addFormattedBlocks, updateBlocks, deleteBlocks, moveBlocks, createDocument, moveDocument,
    folderTree, ensureSubfolder, pageTitleOf,
    digestOf, bodyOf, matchesBody, contentCoverage, authorizeRoot, planEdits, writeEdits, editsApplied, writeBody,
    checkProse,
    checkBody: async markdown => { const plan = await planBody(markdown); return plan.ok ? { ok: true, value: undefined, limits: [] } : plan; },
    layout: async () => options.layout ? options.layout() : { ok: true, value: null, limits: [] },
    metadataLanguage: async () => options.metadataLanguage ? options.metadataLanguage() : "en",
    today: () => todayIn(spaceCache?.timezone ?? "UTC"),
    async folderWithDescendants(folderId, refresh) {
      const tree = await folderTree(refresh);
      if (!tree.ok) return tree;
      const ids = [folderId];
      for (let i = 0; i < ids.length; i++) {
        for (const folder of tree.value) {
          if (folder.parentId?.toLowerCase() === ids[i]!.toLowerCase()) ids.push(folder.id);
        }
      }
      return { ok: true, value: ids, limits: [] };
    },
    taskContainer: ref => containerOf(ref),
    authorizeContainer: (guard, operation, container, target) => authorize(guard, operation, container, target),
  };
  const workOps = createWorkOperations(ctx);
  const documentOps = createDocumentOperations(ctx, workOps);
  ctx.relatedIds = ref => documentOps.relatedIds(ref as Parameters<typeof documentOps.relatedIds>[0]);

  function insertionPositionFor(item: CraftBlock): CraftBlockPosition {
    const children = item.content ?? [];
    const lastTask = [...children].reverse().find(child => child.listStyle === "task");
    if (lastTask) return { siblingId: lastTask.id, position: "after" };
    const heading = children.find(child => (child.textStyle ?? "").startsWith("h") && /(?:plan|actions?|tasks?|计划|行动|任务|待办)/i.test(child.markdown ?? ""));
    if (heading) return { siblingId: heading.id, position: "after" };
    const linksHeading = children.find(child => LINKS_HEADING.test(child.markdown ?? ""));
    if (linksHeading) return { siblingId: linksHeading.id, position: "before" };
    return { pageId: item.id, position: "end" };
  }

  async function updateNativeTask(taskId: string, patch: { markdown?: string; state?: "todo" | "done" | "canceled"; scheduleDate?: string }): Promise<Result<void>> {
    const taskInfo = (patch.state !== undefined || patch.scheduleDate !== undefined)
      ? {
          ...(patch.state !== undefined ? { state: patch.state } : {}),
          ...(patch.scheduleDate !== undefined ? { scheduleDate: patch.scheduleDate } : {}),
        }
      : undefined;
    const res = await connection.request<unknown>("PUT", "/tasks", {
      tasksToUpdate: [{
        id: taskId,
        ...(patch.markdown !== undefined ? { markdown: patch.markdown } : {}),
        ...(taskInfo ? { taskInfo } : {}),
      }],
    });
    return res.ok ? { ok: true, value: undefined, limits: [] } : res;
  }

  const tasks: TaskOperations = {
    async resolve(locator) {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      const extracted = extractCraftLocator(locator, scoped.value.id);
      if (!extracted.ok) return extracted;
      const ref: TaskRef = { kind: "Task", scope: scoped.value.id, id: extracted.value };
      const block = await readTaskBlock(ref);
      return block.ok ? { ok: true, value: ref, limits: [] } : block;
    },
    async read(ref) {
      const block = await readTaskBlock(ref);
      if (!block.ok) return block;
      const container = await containerOf(ref, "cached");
      if (!container.ok) return container;
      return { ok: true, value: snapshotOf(ref, block.value, container.value), limits: [] };
    },
    async query(query: TaskQuery) {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      const limit = query.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return failure("invalid", `limit must be an integer from 1 to ${MAX_LIMIT}.`, "Adjust the limit.");
      if (query.time) {
        for (const bound of [query.time.from, query.time.to]) if (bound !== undefined && !isValidDate(bound)) return failure("invalid", "time bounds must be valid YYYY-MM-DD dates.", "Correct the date.");
        if (query.time.from && query.time.to && query.time.from > query.time.to) return failure("invalid", "time.from must not be after time.to.", "Correct the range.");
      }
      const key = JSON.stringify(["tasks", scoped.value.id, query.states ?? null, query.project ?? "any", query.time ?? null, query.text ?? null, query.relatedTo ?? null]);
      const cursor = readCursor(query.cursor, key); if (!cursor.ok) return cursor;
      const offset = cursor.value.offset;
      const projFolder = await projectFolderId();
      if (!projFolder.ok) return projFolder;
      const limits: string[] = [];
      let candidates: ListedTask[];
      const containers = new Map<string, CraftTaskContainer>();
      if (query.project) {
        if (!projFolder.value) return failure("unavailable", "The Projects folder is not configured.", "Call gpk_setup_open and let the user finish onboarding in the browser.");
        if (query.project.scope !== scoped.value.id) return failure("invalid", "The Project belongs to another space.", "Resolve the Project in this space.");
        const doc = await workOps.readProjectDoc(query.project, projFolder.value, "cached");
        if (!doc.ok) return doc;
        candidates = (doc.value.block.content ?? []).filter(child => child.listStyle === "task").map(child => {
          const parsed = parseActionLine(child.markdown ?? "");
          const listed: ListedTask = {
            id: child.id,
            line: child.markdown ?? "",
            state: stateOf(child.taskInfo?.state, parsed.tagState),
            container: { key: projFolder.value!, kind: "project", rootId: query.project!.id, projectId: query.project!.id },
          };
          if (child.taskInfo?.scheduleDate) listed.scheduleDate = child.taskInfo.scheduleDate;
          containers.set(child.id.toLowerCase(), listed.container);
          return listed;
        });
      } else {
        const openOnly = Boolean(query.states?.length) && query.states!.every(state => state === "todo" || state === "doing" || state === "waiting");
        const datedWindow = Boolean(query.time) && !query.time!.includeUnset;
        let all: Result<{ tasks: ListedTask[]; complete: boolean }>;
        if (openOnly && datedWindow) {
          const today = todayIn(scoped.value.timezone);
          const needActive = !query.time!.from || query.time!.from <= today;
          const needUpcoming = !query.time!.to || query.time!.to > today;
          const parts = [needActive ? await listTasks("active") : null, needUpcoming ? await listTasks("upcoming") : null].filter(Boolean) as Result<{ tasks: ListedTask[]; complete: boolean }>[];
          const failed = parts.find(part => !part.ok);
          if (failed) return failed as Result<never>;
          const seen = new Set<string>();
          const merged: ListedTask[] = [];
          let complete = true;
          for (const part of parts as { ok: true; value: { tasks: ListedTask[]; complete: boolean } }[]) {
            complete &&= part.value.complete;
            for (const task of part.value.tasks) if (!seen.has(task.id.toLowerCase())) { seen.add(task.id.toLowerCase()); merged.push(task); }
          }
          all = { ok: true, value: { tasks: merged, complete }, limits: [] };
          limits.push("Open dated Tasks came from Craft's active/upcoming task scopes.");
        } else {
          all = await listTasks();
        }
        if (!all.ok) return all;
        limits.push("Discovery uses the space-wide task listing, which is not a transactional snapshot.");
        if (!all.value.complete) limits.push(`Only the first ${MAX_LISTING_PAGES} listing pages were scanned.`);
        let membership: { folderId: string; ids: Map<string, string> } | null = null;
        if (projFolder.value && all.value.tasks.some(task => task.container.kind === "document")) {
          const resolved = await projectMembership("fresh");
          if (!resolved.ok) return resolved;
          membership = resolved.value;
        }
        let unmanaged = 0;
        candidates = [];
        for (const task of all.value.tasks) {
          let container = task.container;
          if (container.kind === "document") {
            const projectId = container.rootId ? membership?.ids.get(container.rootId.toLowerCase()) : undefined;
            if (!projectId || !membership) { unmanaged++; continue; }
            container = { key: membership.folderId, kind: "project", rootId: projectId, projectId };
            containerHints.set(task.id.toLowerCase(), container);
          }
          if (query.project === null && container.kind === "project") continue;
          containers.set(task.id.toLowerCase(), container);
          candidates.push({ ...task, container });
        }
        if (unmanaged) limits.push(`${unmanaged} task block(s) in documents outside GPK's locations were not considered.`);
      }
      if (query.relatedTo) {
        const related = await ctx.relatedIds!(query.relatedTo);
        if (!related.ok) return related;
        candidates = candidates.filter(task => related.value.ids.has(task.id.toLowerCase()));
        limits.push(...related.value.limits);
      }
      if (query.states) candidates = candidates.filter(task => query.states!.includes(task.state));
      if (query.time) {
        const { from, to, includeUnset } = query.time;
        candidates = candidates.filter(task => task.scheduleDate
          ? (!from || task.scheduleDate >= from) && (!to || task.scheduleDate <= to)
          : Boolean(includeUnset));
      }
      let scanned: Map<string, CraftBlock> | null = null;
      const unreadable: string[] = [];
      if (query.text) {
        const needle = query.text.toLowerCase();
        const read = await readTaskBlocks(candidates.map(task => ({ kind: "Task", scope: scoped.value.id, id: task.id }))); if (!read.ok) return read;
        scanned = read.value;
        candidates = candidates.filter(task => {
          const block = read.value.get(task.id.toLowerCase());
          if (!block) { unreadable.push(task.id); return false; }
          const matched = parseActionLine(block.markdown ?? "").title.toLowerCase().includes(needle) || bodyOf(block).toLowerCase().includes(needle);
          if (!matched && contentCoverage(block) !== "complete") unreadable.push(task.id);
          return matched;
        });
      }
      const page = candidates.slice(offset, offset + limit);
      const items: Snapshot<Task, TaskRef>[] = [];
      const refs = page.map(listed => ({ kind: "Task", scope: scoped.value.id, id: listed.id }) as TaskRef);
      const blocks = scanned ? { ok: true as const, value: scanned, limits: [] } : await readTaskBlocks(refs);
      if (!blocks.ok) return blocks;
      for (const ref of refs) {
        const block = blocks.value.get(ref.id.toLowerCase());
        if (!block) { unreadable.push(ref.id); continue; }
        items.push(snapshotOf(ref, block, containers.get(ref.id.toLowerCase())));
      }
      const next = offset + limit;
      const exhausted = next >= candidates.length;
      const incomplete = cursor.value.incomplete || !!query.relatedTo || limits.some(limit => limit.startsWith("Only the first"));
      const result = queryPage(items, key, exhausted ? undefined : next, incomplete, unreadable.map(id => ({ scope: scoped.value.id, id })));
      if (unreadable.length) limits.push(`Unreadable or partial during the query and omitted: ${unreadable.join(", ")}.`);
      return { ok: true, value: result, limits };
    },
    async create(input: TaskInput, guard) {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      if (guard.expected !== undefined) return failure("invalid", "expected must be omitted when creating.", "Remove expected.");
      if (!input.title.trim()) return failure("invalid", "A Task needs a nonblank title.", "Supply the action text.");
      if (!TASK_STATES.includes(input.state)) return failure("invalid", "Invalid Task state.", "Choose todo, doing, waiting, done or canceled.");
      if (/[\r\n]|#gpk\/task\//.test(input.title) || containsTaskSyntax(input.title) || containsTaskSyntax(input.content)) {
        return failure("invalid", "Task text cannot inject a state tag or nested native Tasks.", "Use the state field and Task operations instead.");
      }
      if (input.time !== undefined && !isValidDate(input.time)) return failure("invalid", "time must be a valid YYYY-MM-DD date.", "Correct the date.");
      if (input.content.includes("file://")) return failure("unsupported", "A Task body cannot hold copied local files.", "Put the file in the Project's material or a Source and link it from the Task.");
      const closed = input.state === "done" || input.state === "canceled";
      if (closed !== (input.history !== undefined)) {
        return failure("invalid", closed ? `A Task is created ${input.state} only from recorded history.` : "history applies only to a done or canceled Task.", closed ? "Supply history with its origin and date, or create the Task open and transition it later." : "Remove history.");
      }
      if (input.history && (!input.history.origin.trim() || (input.history.date !== undefined && !isValidDate(input.history.date)))) {
        return failure("invalid", "history needs a nonblank origin, and a date when given must be a valid YYYY-MM-DD.", "Correct history.");
      }
      if (input.history) { const prose = checkProse(input.history.origin); if (!prose.ok) return prose; }
      if (input.history && !input.project && input.history.date === undefined) {
        return failure("invalid", "A recorded standalone Task in Craft needs history.date, because it is placed in that day's Daily Note.", "Supply the date, or record the Task under its Project.");
      }
      const line = renderActionLine(input.title.trim(), input.state);
      let id: string | undefined;
      let container: CraftTaskContainer;
      let placement: string;
      if (input.project) {
        if (input.project.scope !== scoped.value.id) return failure("invalid", "The Project belongs to another space.", "Resolve the Project in this space.");
        const projFolder = await projectFolderId();
        if (!projFolder.ok) return projFolder;
        if (!projFolder.value) return failure("unavailable", "The Projects folder is not configured.", "Call gpk_setup_open and let the user finish onboarding in the browser.");
        const granted = await authorizeRoot(guard, "tasks.create", projFolder.value, input.project);
        if (!granted.ok) return granted;
        const doc = await workOps.readProjectDoc(input.project, projFolder.value, "fresh");
        if (!doc.ok) return doc;
        container = { key: projFolder.value, kind: "project", rootId: input.project.id, projectId: input.project.id };
        const before = new Set((doc.value.block.content ?? []).map(child => child.id.toLowerCase()));
        const created = await addBlocks({ markdown: `- [ ] ${line}` }, insertionPositionFor(doc.value.block));
        if (!created.ok) return created;
        id = created.value[0]?.id;
        if (!id) {
          const after = await readBlock(input.project.id, 1);
          id = after.ok ? (after.value.content ?? []).find(child => child.listStyle === "task" && !before.has(child.id.toLowerCase()))?.id : undefined;
        }
        if (!id) return failure("uncertain", "Craft did not report the created Task ID.", "Read the Project to find the new Task before retrying.");
        if (input.time || input.state === "done" || input.state === "canceled") {
          const adjusted = await updateNativeTask(id, {
            ...(input.time ? { scheduleDate: input.time } : {}),
            ...(input.state === "done" || input.state === "canceled" ? { state: input.state } : {}),
          });
          if (!adjusted.ok) return { ok: false, error: { ...adjusted.error, code: "partial", affected: [{ kind: "Task", scope: scoped.value.id, id }], next: "The Task exists; set its date or state with tasks.schedule / tasks.transition." } };
        }
        placement = `Created in Project document ${input.project.id} after its last Task.`;
      } else {
        const date = input.history?.date ?? todayIn(scoped.value.timezone);
        container = { key: `daily-notes/${date}`, kind: "daily-note", date };
        const granted = await authorize(guard, "tasks.create", container);
        if (!granted.ok) return granted;
        const taskInfo = (input.time || input.state === "done" || input.state === "canceled")
          ? {
              ...(input.state === "done" || input.state === "canceled" ? { state: input.state } : { state: "todo" }),
              ...(input.time ? { scheduleDate: input.time } : {}),
            }
          : undefined;
        const created = await connection.request<{ items?: Array<{ id?: string }> }>("POST", "/tasks", {
          tasks: [{
            markdown: line,
            location: { type: "dailyNote", date },
            ...(taskInfo ? { taskInfo } : {}),
          }],
        });
        if (!created.ok) return created;
        id = created.value.items?.[0]?.id;
        if (!id) return failure("uncertain", "Craft did not report the created Task ID.", "List today's Daily Note tasks to find the new Task before retrying.");
        placement = `Created in the Daily Note for ${date}; Craft defaults an unscheduled Daily Note Task's time to that date.`;
      }
      const ref: TaskRef = { kind: "Task", scope: scoped.value.id, id };
      containerHints.set(id.toLowerCase(), container);
      const affected: Ref[] = [ref];
      if (input.content.trim()) {
        const body = await writeBody(id, input.content);
        if (!body.ok) return { ok: false, error: { ...body.error, code: "partial", affected, next: "The Task exists without its body; add the body with tasks.update instead of creating again." } };
      }
      if (input.history) {
        const note = await addBlocks(
          { markdown: `${input.state} (${input.history.date ?? "date unknown"}): recorded from ${input.history.origin.trim()}` },
          { pageId: id, position: "end" },
        );
        if (!note.ok) return { ok: false, error: { ...note.error, code: "partial", affected, next: "The Task exists without its history record; add it with tasks.update instead of creating again." } };
      }
      const verified = await verifyTask(ref, task => task.title === input.title.trim() && task.state === input.state && (input.time === undefined || task.time === input.time), "The Task was created; read it back and adjust with tasks.update.");
      if (!verified.ok) return verified;
      const receipt: CreateReceipt<TaskRef> = { ...verified.value, created: ref, affected };
      return { ok: true, value: receipt, limits: [placement] };
    },
    async update(ref, update, guard) {
      const hasEdits = Boolean(update.edits?.length);
      const hasAppend = update.append !== undefined && update.append.trim().length > 0;
      if (update.replaceContent !== undefined) return failure("unsupported", "replaceContent is not supported on Tasks.", "Use edits or append.");
      if (update.title === undefined && !hasEdits && !hasAppend) return failure("invalid", "Supply a title, edits or append.", "Nothing to change.");
      if (update.title !== undefined && !update.title.trim()) return failure("invalid", "A Task title cannot be blank.", "Supply the action text.");
      if (update.title !== undefined && (/[\r\n]|#gpk\/task\//.test(update.title) || containsTaskSyntax(update.title))) {
        return failure("invalid", "A Task title cannot carry state encoding or extra blocks.", "Use tasks.transition to change state.");
      }
      if (hasAppend && (update.append!.includes("file://") || !checkProse(update.append!).ok)) {
        return update.append!.includes("file://")
          ? failure("unsupported", "A Task body cannot hold copied local files.", "Put the file in a Source or Project material and link it.")
          : checkProse(update.append!) as Result<never>;
      }
      const current = await readTaskBlock(ref);
      if (!current.ok) return current;
      const container = await containerOf(ref);
      if (!container.ok) return container;
      const granted = await authorize(guard, "tasks.update", container.value, ref);
      if (!granted.ok) return granted;
      const fresh = await checkExpected(guard, current.value, ref);
      if (!fresh.ok) return fresh;
      const block = current.value;
      const parsed = parseActionLine(block.markdown ?? "");
      const state = stateOf(block.taskInfo?.state, parsed.tagState);
      const affected: Ref[] = [ref];
      const planned = planEdits(block, update.edits ?? [], ref);
      if (!planned.ok) return planned;
      const plans = planned.value;
      if (update.title !== undefined) {
        const renamed = await updateNativeTask(ref.id, { markdown: renderActionLine(update.title.trim(), state) });
        if (!renamed.ok) return renamed;
      }
      if (hasEdits) {
        const written = await writeEdits(plans);
        if (!written.ok) return { ok: false, error: { ...written.error, code: "partial", affected, next: "Some edits were applied; read the Task back before retrying the rest." } };
      }
      if (hasAppend) {
        const appended = await writeBody(ref.id, update.append!);
        if (!appended.ok) return { ok: false, error: { ...appended.error, code: (update.title !== undefined || hasEdits) ? "partial" : appended.error.code, affected, next: "Read the Task back before retrying the append." } };
      }
      const after = await readTaskBlock(ref);
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "Read the Task back to see which edits persisted." } };
      const before = new Set((block.content ?? []).map(child => child.id));
      for (const child of after.value.content ?? []) if (!before.has(child.id)) affected.push({ scope: ref.scope, id: child.id });
      const titleOk = update.title === undefined || toTask(after.value).title === update.title.trim();
      const editsOk = !hasEdits || editsApplied(after.value, plans);
      return { ok: true, value: { affected, verified: titleOk && editsOk, version: digestOf(after.value), ...(titleOk && editsOk ? {} : { recovery: "Read the Task back and compare." }) }, limits: [] };
    },
    async transition(ref, state, reason, guard) {
      if (!reason.trim()) return failure("invalid", "A transition needs a nonblank reason.", "Explain why the state changes.");
      if (!TASK_STATES.includes(state)) return failure("invalid", "Invalid Task state.", "Choose todo, doing, waiting, done or canceled.");
      const prose = checkProse(reason); if (!prose.ok) return prose;
      const current = await readTaskBlock(ref);
      if (!current.ok) return current;
      const container = await containerOf(ref);
      if (!container.ok) return container;
      const granted = await authorize(guard, "tasks.transition", container.value, ref);
      if (!granted.ok) return granted;
      const fresh = await checkExpected(guard, current.value, ref);
      if (!fresh.ok) return fresh;
      const block = current.value;
      const parsed = parseActionLine(block.markdown ?? "");
      const from = stateOf(block.taskInfo?.state, parsed.tagState);
      if (!TRANSITIONS[from].includes(state)) return failure("conflict", `A ${from} Task cannot move to ${state}.`, "Read the current state and choose a valid transition.", [ref]);
      const patch: { markdown?: string; state?: "todo" | "done" | "canceled" } = {};
      if (state === "done" || state === "canceled") {
        patch.state = state;
        if (parsed.tagState) patch.markdown = renderActionLine(parsed.title, state);
      } else {
        patch.markdown = renderActionLine(parsed.title, state);
        if (from === "done" || from === "canceled") patch.state = "todo";
      }
      const written = await updateNativeTask(ref.id, patch);
      if (!written.ok) return written;
      const stamp = todayIn(spaceCache?.timezone ?? "UTC");
      const note = await addBlocks({ markdown: `${state} (${stamp}): ${reason.trim()}` }, { pageId: ref.id, position: "end" });
      if (!note.ok) return { ok: false, error: { ...note.error, code: "partial", affected: [ref], next: "The state changed but the reason was not recorded; add it with tasks.update." } };
      return verifyTask(ref, (task, after) => task.state === state && parseActionLine(after.markdown ?? "").tagState === (TAG_STATES.includes(state as "doing") ? state : undefined), "Read the Task back; the state change may not have persisted.");
    },
    async assignProject(ref, project, reason, guard) {
      if (!reason.trim()) return failure("invalid", "Reassigning ownership needs a nonblank reason.", "Explain the change.");
      const prose = checkProse(reason); if (!prose.ok) return prose;
      const current = await readTaskBlock(ref);
      if (!current.ok) return current;
      const source = await containerOf(ref);
      if (!source.ok) return source;
      if (source.value.kind === "document") return failure("unsupported", "The Task lives in a document outside GPK's locations; it is not moved.", "Recreate the Task under the Project instead.", [ref]);
      const sourceGranted = await authorize(guard, "tasks.assignProject", source.value, ref);
      if (!sourceGranted.ok) return sourceGranted;
      const fresh = await checkExpected(guard, current.value, ref);
      if (!fresh.ok) return fresh;
      const scoped = await space();
      if (!scoped.ok) return scoped;
      let destination: CraftTaskContainer;
      let position: CraftBlockPosition;
      if (project) {
        if (project.scope !== ref.scope) return failure("invalid", "The Project belongs to another space.", "Resolve the Project in this space.");
        const projFolder = await projectFolderId();
        if (!projFolder.ok) return projFolder;
        if (!projFolder.value) return failure("unavailable", "The Projects folder is not configured.", "Call gpk_setup_open and let the user finish onboarding in the browser.");
        if (source.value.kind === "project" && source.value.projectId?.toLowerCase() === project.id.toLowerCase()) {
          return failure("conflict", "The Task already belongs to this Project.", "Nothing to change.", [ref]);
        }
        const granted = await authorizeRoot(guard, "tasks.assignProject", projFolder.value, ref);
        if (!granted.ok) return granted;
        const doc = await workOps.readProjectDoc(project, projFolder.value, "fresh");
        if (!doc.ok) return doc;
        destination = { key: projFolder.value, kind: "project", rootId: project.id, projectId: project.id };
        position = insertionPositionFor(doc.value.block);
      } else {
        if (source.value.kind !== "project") return failure("conflict", "The Task is already standalone.", "Nothing to change.", [ref]);
        const date = todayIn(scoped.value.timezone);
        destination = { key: `daily-notes/${date}`, kind: "daily-note", date };
        const granted = await authorize(guard, "tasks.assignProject", destination, ref);
        if (!granted.ok) return granted;
        position = { date, position: "end" };
      }
      const moved = await moveBlocks([ref.id], position);
      if (!moved.ok) return moved;
      containerHints.set(ref.id.toLowerCase(), destination);
      const stamp = todayIn(scoped.value.timezone);
      const note = await addBlocks(
        { markdown: `${project ? `moved to Project ${project.id}` : "made standalone"} (${stamp}): ${reason.trim()}` },
        { pageId: ref.id, position: "end" },
      );
      if (!note.ok) return { ok: false, error: { ...note.error, code: "partial", affected: [ref], next: "The Task moved but the reason was not recorded; add it with tasks.update." } };
      const after = await containerOf(ref);
      if (!after.ok) return { ok: false, error: { ...after.error, code: "uncertain", next: "Read the Task back to see where it is now." } };
      const verified = after.value.key.toLowerCase() === destination.key.toLowerCase() && after.value.projectId?.toLowerCase() === destination.projectId?.toLowerCase();
      const block = await readTaskBlock(ref);
      return { ok: true, value: { affected: [ref], verified, ...(block.ok ? { version: digestOf(block.value) } : {}), ...(verified ? {} : { recovery: "Read the Task back; the move may not have persisted." }) }, limits: [] };
    },
    async schedule(ref, time, guard) {
      if (time !== null && !isValidDate(time)) return failure("invalid", "time must be a valid YYYY-MM-DD date or null.", "Correct the date.");
      const current = await readTaskBlock(ref);
      if (!current.ok) return current;
      const container = await containerOf(ref);
      if (!container.ok) return container;
      const granted = await authorize(guard, "tasks.schedule", container.value, ref);
      if (!granted.ok) return granted;
      const fresh = await checkExpected(guard, current.value, ref);
      if (!fresh.ok) return fresh;
      const written = await updateBlocks([{ id: ref.id, taskInfo: { scheduleDate: time } }]);
      if (!written.ok) return written;
      return verifyTask(ref, task => (task.time ?? null) === time, "Read the Task back; the planned time may not have persisted.");
    },
  };

  async function recordDaily(date: string, summary: string, related: Parameters<CaptureOperations["recordActivity"]>[2], guard: GrantedWriteGuard): Promise<Result<WriteReceipt>> {
    if (guard.expected !== undefined) return failure("unsupported", "expected revision assertions are not supported on Daily Note appends.", "Omit expected.");
    if (!isValidDate(date)) return failure("invalid", "Invalid Daily Note date.", "Supply a calendar date as YYYY-MM-DD.");
    const trimmed = summary.trim();
    const rawLines = trimmed ? trimmed.split(/\r?\n/).map(line => line.trimEnd()).filter(line => line.trim().length > 0) : [];
    const text = (rawLines[0] ?? "").trim();
    const subRaw = rawLines.slice(1);
    const validLine = (line: string, subBullet: boolean): boolean => {
      if (subBullet && !/^\s*[-+*]\s+\S/.test(line)) return false;
      if (!subBullet && /^\s*(?:[-+*#>`]|\d+[.)]\s)/.test(line)) return false;
      const body = subBullet ? line.replace(/^\s*[-+*]\s+/, "").trim() : line.trim();
      if (!body || body.length > 600 || /^\s*(?:#|>|`|(?:\d+[.)]\s))/.test(body)) return false;
      const withoutExternalLinks = body.replace(/\[[^\[\]\r\n]+\]\(https?:\/\/[^\s()<>]+\)/g, "link");
      return !(/[\r\n<>\[\]]/.test(withoutExternalLinks) || /block:\/\//i.test(body) || containsTaskSyntax(line) || containsTaskSyntax(body));
    };
    if (
      !rawLines.length || trimmed.length > 1200 || subRaw.length > 8
      || !validLine(text, false) || subRaw.some(line => !validLine(line, true))
    ) {
      return failure("invalid", "A daily entry needs a single-line headline (optionally followed by '- ...' sub-bullets; external https:// links allowed, no block://, unclosed brackets or task syntax).", "Supply a headline sentence (plus optional '- ...' sub-bullets) and use the related field for the GPK record link.");
    }
    const subNotes = subRaw.map(line => line.replace(/^\s*[-+*]\s+/, "").trim());
    const isIngestion = related?.kind === "Source";
    const allowedOps = (text === "Saved" && subNotes.length === 0 && isIngestion)
      ? ["captures.recordActivity", "captures.recordSource"]
      : ["captures.recordActivity"];
    const granted = await authorize(guard, allowedOps, { key: `daily-notes/${date}`, kind: "daily-note", date }, related);
    if (!granted.ok) return granted;
    let link = "";
    let title = "";
    if (related) {
      const record = related.kind === "Project" ? await workOps.projects.read(related)
        : related.kind === "Area" ? await workOps.areas.read(related)
        : related.kind === "Task" ? await tasks.read(related)
        : related.kind === "Source" ? await documentOps.sources.read(related)
        : related.kind === "Wiki" ? await documentOps.wikis.read(related)
        : await documentOps.outputs.read(related);
      if (!record.ok) return record;
      link = `(block://${related.id.toLowerCase()})`;
      title = record.value.value.title.replace(/[\[\]\\<>\r\n]/g, " ").replace(/\s+/g, " ").trim() || related.kind;
    }
    const bulletMarkdown = isIngestion
      ? `- [${title}]${link}${text === "Saved" ? "" : ` — ${text}`}`
      : related ? `- ${text} [${title}]${link}` : `- ${text}`;
    const sectionMatcher = isIngestion
      ? /^#{1,6}\s*(?:today['’]?s\s+ingestions?|ingestions?|今日收录|今日输入|今日阅读)\s*$/i
      : /^#{1,6}\s*(?:today['’]?s\s+(?:progress|activity|outcomes?)|activity(?:\s*&\s*outcomes?)?|今日进展|今日活动|今日成果)\s*$/i;
    const defaultHeading = isIngestion ? "## Today's Ingestions" : "## Today's Progress";
    const bulletBodyOf = (block: CraftBlock): string => (block.markdown ?? "").replace(/^\s*[-+*]\s+/, "").trim();
    const matchesEntry = (block: CraftBlock): boolean => {
      if (block.type !== "text" || block.listStyle === "task" || (block.indentationLevel ?? 0) > 0) return false;
      const normalized = bulletBodyOf(block);
      if (isIngestion) {
        if (!normalized.startsWith("[")) return false;
        if (text === "Saved") return normalized.toLowerCase().includes(link);
        return normalized.toLowerCase().includes(`${link} — `) && normalized.endsWith(` — ${text}`);
      }
      return link
        ? normalized.startsWith(`${text} [`) && normalized.toLowerCase().endsWith(link)
        : normalized === text;
    };
    const childBulletsAfter = (blocks: CraftBlock[], idx: number): CraftBlock[] => {
      const children: CraftBlock[] = [];
      for (let i = idx + 1; i < blocks.length; i++) {
        const b = blocks[i]!;
        if ((b.indentationLevel ?? 0) < 1) break;
        children.push(b);
      }
      return children;
    };
    const inspectDay = async () => {
      const day = await readWhole({ date }, 1, false);
      if (!day.ok) return day;
      const blocks = day.value?.content ?? [];
      const entryIdx = blocks.findIndex(matchesEntry);
      const entry = entryIdx >= 0 ? blocks[entryIdx] : undefined;
      return { ok: true as const, value: { blocks, entry, entryIdx }, limits: [] };
    };
    let dayState = await inspectDay();
    if (!dayState.ok && dayState.error.code !== "not-found" &&
        !(dayState.error.code === "invalid" && /not found|does not exist|no (?:daily )?note/i.test(dayState.error.message))) return dayState;
    if (!dayState.ok || !dayState.value.entry) {
      const blocks = dayState.ok ? dayState.value.blocks : [];
      const isHeading = (b: CraftBlock) => Boolean(b.textStyle?.startsWith("h")) || /^#{1,6}\s/.test(b.markdown ?? "");
      const sectionIdx = blocks.findIndex(b => isHeading(b) && sectionMatcher.test((b.markdown ?? "").trim()));
      if (sectionIdx >= 0) {
        let anchorIdx = sectionIdx;
        for (let i = sectionIdx + 1; i < blocks.length; i++) {
          if (isHeading(blocks[i]!)) break;
          if (!(blocks[i]!.markdown ?? "").trim() && !blocks[i]!.listStyle && !blocks[i]!.content?.length) continue;
          anchorIdx = i;
        }
        const written = await addBlocks({ markdown: bulletMarkdown }, { siblingId: blocks[anchorIdx]!.id, position: "after" });
        if (!written.ok) return written;
      } else {
        const written = await addBlocks({ markdown: `${defaultHeading}\n\n${bulletMarkdown}` }, { date, position: "end" });
        if (!written.ok) return written;
      }
      const refreshed = await inspectDay(); if (!refreshed.ok) return refreshed;
      dayState = refreshed;
    }
    if (!dayState.value.entry) return failure("uncertain", "The activity was not visible in the Daily Note.", "Retry only the entry with the same date, sentence and reference.");
    if (subNotes.length > 0) {
      const existingChildren = childBulletsAfter(dayState.value.blocks, dayState.value.entryIdx);
      const present = new Set(existingChildren.map(bulletBodyOf));
      const missing = subNotes.filter(note => !present.has(note));
      if (missing.length > 0) {
        const anchorId = existingChildren.at(-1)?.id ?? dayState.value.entry.id;
        const addedSub = await addBlocks({ markdown: missing.map(note => `- ${note}`).join("\n\n") }, { siblingId: anchorId, position: "after" });
        if (!addedSub.ok) return addedSub;
        if (addedSub.value.length > 0) {
          const indented = await updateBlocks(addedSub.value.map(item => ({ id: item.id, indentationLevel: 1 })));
          if (!indented.ok) return indented;
        }
        const refreshed = await inspectDay(); if (!refreshed.ok) return refreshed;
        dayState = refreshed;
      }
      if (!dayState.value.entry) return failure("uncertain", "The activity was not visible in the Daily Note.", "Retry only the entry with the same date, sentence and reference.");
      const finalChildren = childBulletsAfter(dayState.value.blocks, dayState.value.entryIdx);
      const finalTexts = new Set(finalChildren.map(bulletBodyOf));
      if (subNotes.some(note => !finalTexts.has(note))) {
        return failure("uncertain", "Sub-bullets under the Daily Note entry were not all visible on read-back.", "Inspect the Daily Note and retry.");
      }
      const matchedChildRefs = subNotes
        .map(note => finalChildren.find(child => bulletBodyOf(child) === note))
        .filter((child): child is CraftBlock => Boolean(child))
        .map(child => ({ scope: granted.value.root.scope, id: child.id }));
      return {
        ok: true,
        value: { affected: [{ scope: granted.value.root.scope, id: dayState.value.entry.id }, ...matchedChildRefs], verified: true, version: digestOf(dayState.value.entry) },
        limits: [],
      };
    }
    return { ok: true, value: { affected: [{ scope: granted.value.root.scope, id: dayState.value.entry.id }], verified: true, version: digestOf(dayState.value.entry) }, limits: [] };
  }

  const captures: CaptureOperations = {
    recordActivity: (date, summary, related, guard) => dailyWrites(() => recordDaily(date, summary, related, guard)),
    async resolve(surface: CaptureSurface) {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      if (surface.name === "inbox") return { ok: true, value: { scope: scoped.value.id, id: "inbox", role: "capture-surface" }, limits: [] };
      if (!isValidDate(surface.date)) return failure("invalid", "Daily Note dates must be valid YYYY-MM-DD.", "Correct the date.");
      const read = await readWhole({ date: surface.date }, 0, false);
      if (!read.ok) return read.error.code === "invalid" || read.error.code === "not-found" ? failure("not-found", `No Daily Note exists for ${surface.date}.`, "Choose a date with a Daily Note.") : read;
      if (!read.value) return failure("not-found", `No Daily Note exists for ${surface.date}.`, "Choose a date with a Daily Note.");
      return { ok: true, value: { scope: scoped.value.id, id: `daily-notes/${surface.date}`, role: "capture-surface" }, limits: [] };
    },
    async list(surface: CaptureSurfaceRef, options?: ReadOptions) {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      if (surface.scope !== scoped.value.id) return failure("unauthorized", "The surface belongs to another space.", "Resolve the surface in this space.");
      const limit = options?.limit;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)) {
        return failure("invalid", `limit must be an integer from 1 to ${MAX_LIMIT}.`, "Adjust the limit.");
      }
      const key = JSON.stringify(["captures", surface.scope, surface.id]);
      const cursor = readCursor(options?.cursor, key);
      if (!cursor.ok) return cursor;
      const { offset, incomplete } = cursor.value;
      function page(items: Snapshot<Capture, CaptureRef>[], complete: boolean) {
        const end = limit === undefined ? items.length : offset + limit;
        return queryPage(items.slice(offset, end), key, end < items.length ? end : undefined, incomplete || !complete, []);
      }
      if (surface.id === "inbox") {
        const listing = await listTasks("inbox");
        if (!listing.ok) return listing;
        const items = listing.value.tasks.map(task => {
          const mark = task.state === "done" ? "x" : task.state === "canceled" ? "-" : " ";
          const content = LINE_PREFIX.test(task.line) ? task.line : `- [${mark}] ${task.line}`;
          return {
            ref: { scope: scoped.value.id, id: task.id, role: "capture" as const, surface },
            value: { content },
            coverage: "complete" as const,
          };
        });
        return { ok: true, value: page(items, listing.value.complete), limits: ["Craft's Inbox holds task blocks only; each item is its action line.", ...(listing.value.complete ? [] : [`Inbox traversal stopped after ${MAX_LISTING_PAGES} pages.`])] };
      }
      const date = surface.id.match(/^daily-notes\/(\d{4}-\d{2}-\d{2})$/)?.[1];
      if (!date || !isValidDate(date)) return failure("invalid", "Unknown capture surface.", "Resolve the surface first.");
      const read = await readWhole({ date }, 2, false);
      if (!read.ok) return read;
      const root = read.value;
      if (!root) return failure("not-found", `No Daily Note exists for ${date}.`, "Choose a date with a Daily Note.");
      const items = (root.content ?? []).map(child => ({
        ref: { scope: scoped.value.id, id: child.id, role: "capture" as const, surface },
        value: { content: child.type === "page" && child.listStyle !== "task" ? pageTitleOf(child) : (child.markdown ?? "") },
        coverage: (child.content?.length ? "partial" : "complete") as "partial" | "complete",
      }));
      return { ok: true, value: page(items, true), limits: ["Top-level blocks of the Daily Note; nested content needs captures.read."] };
    },
    async read(ref: CaptureRef) {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      if (ref.scope !== scoped.value.id || !ref.surface || ref.surface.scope !== scoped.value.id || !UUID.test(ref.id)) {
        return failure("invalid", "The capture reference or its surface is not in this space.", "List the surface again.", [ref]);
      }
      // Verify surface membership before reading the block so forged CaptureRefs cannot read arbitrary blocks.
      if (ref.surface.id === "inbox") {
        const listing = await listTasks("inbox");
        if (!listing.ok) return listing;
        const present = listing.value.tasks.some(task => task.id.toLowerCase() === ref.id.toLowerCase());
        if (!present) {
          return listing.value.complete
            ? failure("not-found", "The capture is not in the Inbox.", "List the Inbox again.", [ref])
            : failure("unavailable", "Inbox membership could not be established within the listing cap.", "Clear or narrow the Inbox.", [ref]);
        }
      } else {
        const date = ref.surface.id.match(/^daily-notes\/(\d{4}-\d{2}-\d{2})$/)?.[1];
        if (!date || !isValidDate(date)) return failure("invalid", "Unknown capture surface.", "Resolve the surface first.", [ref]);
        const day = await readWhole({ date }, 1, false);
        if (!day.ok) return day;
        if (!day.value) return failure("not-found", `No Daily Note exists for ${date}.`, "Choose a date with a Daily Note.", [ref]);
        if (!(day.value.content ?? []).some(child => child.id.toLowerCase() === ref.id.toLowerCase())) {
          return failure("not-found", `The capture block is not on the Daily Note for ${date}.`, "List that Daily Note again.", [ref]);
        }
      }
      const read = await readBlock(ref.id, 1);
      if (!read.ok) return read.error.code === "invalid" ? failure("not-found", "The capture block is not readable.", "List the surface again.", [ref]) : read;
      const block = read.value;
      const head = block.type === "page" && block.listStyle !== "task" ? pageTitleOf(block) : (block.markdown ?? "");
      const content = [head, bodyOf(block)].filter(Boolean).join("\n\n");
      return { ok: true, value: { ref, value: { content }, version: digestOf(block), coverage: contentCoverage(block) }, limits: contentCoverage(block) === "partial" ? ["Nested native Collections need a separate native read."] : [] };
    },
  };

  async function listFolders(): Promise<Result<LayoutInspection["candidates"]["folders"]>> {
    const result = await connection.request<{ items?: RestFolderNode[] }>("GET", "/folders");
    if (!result.ok) return result;
    const folders: LayoutInspection["candidates"]["folders"] = [];
    const seen = new Set<string>();
    const walk = (nodes: RestFolderNode[] | undefined, parentId: string | null) => {
      for (const node of nodes ?? []) {
        if (typeof node.id !== "string" || !node.id) continue;
        if (BUILTIN_FOLDER_IDS.has(node.id)) continue;
        if (!seen.has(node.id)) {
          seen.add(node.id);
          folders.push({
            id: node.id,
            name: node.name ?? "",
            documents: typeof node.documentCount === "number" ? node.documentCount : 0,
            parentId,
          });
        }
        if (Array.isArray(node.folders) && node.folders.length) {
          walk(node.folders, node.id);
        }
      }
    };
    walk(result.value.items, null);
    return { ok: true, value: folders, limits: [] };
  }

  /** List documents at a Craft selector (`folderId` or `location`), following pagination. */
  async function listDocumentsIn(selector: { folderId: string } | { location: "templates" | "unsorted" | "trash" }): Promise<Result<Map<string, { id: string; title: string }>>> {
    const map = new Map<string, { id: string; title: string }>();
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const query = new URLSearchParams("folderId" in selector ? { folderId: selector.folderId } : { location: selector.location });
      if (cursor) query.set("cursor", cursor);
      const result = await connection.request<{ items?: Array<{ id?: string; title?: string }>; nextCursor?: string; pagination?: { cursor?: string } }>(
        "GET",
        `/documents?${query.toString()}`,
      );
      if (!result.ok) return result;
      for (const item of result.value.items ?? []) {
        if (typeof item.id === "string" && item.id) {
          map.set(item.id.toLowerCase(), { id: item.id, title: (item.title ?? "").trim() });
        }
      }
      cursor = result.value.nextCursor ?? result.value.pagination?.cursor;
      if (!cursor) return { ok: true, value: map, limits: [] };
    }
    return failure("unavailable", "The document listing exceeded 20 pages.", "Narrow the listing before inferring absence.");
  }

  /** List documents in Craft's native `templates` area, following pagination. */
  async function listTemplateDocuments(): Promise<Result<Map<string, { id: string; title: string }>>> {
    const listed = await listDocumentsIn({ location: "templates" });
    return listed.ok ? listed : failure(listed.error.code, listed.error.message.replace("document listing", "Templates listing"), "Clean up unused templates before retrying.");
  }

  function workspaceLogFile(scopeId: string): string | null {
    if (!options.controlRoot) return null;
    const root = path.resolve(options.controlRoot);
    const scopeHash = createHash("sha256").update(scopeId).digest("hex");
    return path.join(root, WORKSPACES_DIR, `${scopeHash}.json`);
  }

  async function readLocalWorkspaces(scopeId: string): Promise<LayoutRecord[]> {
    const file = workspaceLogFile(scopeId);
    if (!file) return [];
    try {
      const parsed = JSON.parse(await readFile(file, "utf8")) as { version?: unknown; scope?: unknown; records?: unknown };
      if (parsed?.version !== 1 || parsed.scope !== scopeId || !Array.isArray(parsed.records)) return [];
      return parsed.records.filter((r): r is LayoutRecord => Boolean(r && typeof r === "object" && (r as LayoutRecord).version === 1));
    } catch {
      return [];
    }
  }

  async function upsertLocalWorkspace(
    scopeId: string,
    record: LayoutRecord,
    match: { setupPlanKey?: string; projects?: string },
  ): Promise<string | null> {
    const file = workspaceLogFile(scopeId);
    if (!file || !options.controlRoot) return null;
    const lockFile = path.join(path.resolve(options.controlRoot), WORKSPACES_LOCK_FILE);
    try {
      await withFileLock(lockFile, async () => {
        const current = await readLocalWorkspaces(scopeId);
        const filtered = current.filter(entry => {
          if (match.setupPlanKey && entry.setupPlanKey === match.setupPlanKey) return false;
          if (match.projects && entry.projects && entry.projects.toLowerCase() === match.projects.toLowerCase()) return false;
          return true;
        });
        filtered.push(record);
        await writeFileAtomic(file, Buffer.from(JSON.stringify({ version: 1, scope: scopeId, records: filtered }, null, 2) + "\n"), 0o600);
      });
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "Cannot write local workspace log.";
    }
  }

  function subtreeDocumentCount(folders: LayoutInspection["candidates"]["folders"], rootId: string): number {
    const ids = [rootId];
    for (let i = 0; i < ids.length; i++) {
      for (const child of folders) {
        if (child.parentId?.toLowerCase() === ids[i]!.toLowerCase()) ids.push(child.id);
      }
    }
    return ids.reduce((sum, fid) => sum + (folders.find(f => f.id.toLowerCase() === fid.toLowerCase())?.documents ?? 0), 0);
  }

  function hasProjectStateSubfolders(folders: LayoutInspection["candidates"]["folders"], projFolderId: string): boolean {
    const children = folders.filter(f => f.parentId?.toLowerCase() === projFolderId.toLowerCase());
    const matched = new Set<string>();
    for (const child of children) {
      const state = matchProjectStateFolderName(child.name);
      if (state) matched.add(state);
    }
    return ["active", "planned", "completed", "canceled"].every(s => matched.has(s));
  }

  async function findExistingWorkspaces(folders: LayoutInspection["candidates"]["folders"], scopeId: string): Promise<Result<ExistingWorkspace[]>> {
    if (!folders.length) return { ok: true, value: [], limits: [] };
    const localRecords = await readLocalWorkspaces(scopeId);
    const byId = new Map(folders.map(f => [f.id.toLowerCase(), f] as const));
    const usedProjectFolderIds = new Set<string>();
    const found: ExistingWorkspace[] = [];

    const buildExisting = async (
      areasFolder: typeof folders[number],
      projectsFolder: typeof folders[number],
      sourcesFolder: typeof folders[number] | undefined,
      wikisFolder: typeof folders[number] | undefined,
      outputsFolder: typeof folders[number] | undefined,
      namespaceFolder: typeof folders[number] | null,
      metadataLanguage: TemplateLanguage | null,
      record: LayoutRecord | null,
    ): Promise<ExistingWorkspace> => {
      const templateBindings: TemplateBindingChanges = {};
      if (record?.templates) {
        for (const role of CRAFT_TEMPLATE_ROLES) {
          const tplId = record.templates[role];
          if (tplId) templateBindings[role] = { scope: scopeId, id: tplId };
        }
      }
      const [areaList, projList] = await Promise.all([
        workOps.listAreas(areasFolder.id, "fresh"),
        workOps.listProjects(projectsFolder.id, "fresh"),
      ]);
      const areaItems = areaList.ok ? areaList.value.length : subtreeDocumentCount(folders, areasFolder.id);
      const projectItems = projList.ok ? projList.value.length : subtreeDocumentCount(folders, projectsFolder.id);
      const folderEntry = (f: typeof folders[number] | undefined) => f
        ? { id: f.id, name: f.name, documents: subtreeDocumentCount(folders, f.id) }
        : null;
      const source = folderEntry(sourcesFolder);
      const wiki = folderEntry(wikisFolder);
      const output = folderEntry(outputsFolder);
      return {
        home: { id: namespaceFolder?.id ?? projectsFolder.id, title: namespaceFolder?.name || "GPK" },
        areas: { id: areasFolder.id, name: areasFolder.name, items: areaItems },
        projects: { id: projectsFolder.id, name: projectsFolder.name, items: projectItems },
        folders: source && wiki && output ? { source, wiki, output } : null,
        ...(Object.keys(templateBindings).length ? { templates: templateBindings } : {}),
        namespace: namespaceFolder ? namespaceFolder.id : null,
        metadataLanguage,
      };
    };

    // 1. Workspaces recorded in the local `.gpk/workspaces/` log whose folders still exist in Craft.
    for (const record of localRecords) {
      if (record.setupPlanKey) continue;
      const areasFolder = byId.get(record.areas.toLowerCase());
      const projectsFolder = byId.get(record.projects.toLowerCase());
      if (!areasFolder || !projectsFolder || usedProjectFolderIds.has(projectsFolder.id.toLowerCase())) continue;
      if (!hasProjectStateSubfolders(folders, projectsFolder.id)) continue;
      const namespaceFolder = record.namespace ? byId.get(record.namespace.toLowerCase()) ?? null : null;
      if (record.namespace && !namespaceFolder) continue;
      usedProjectFolderIds.add(projectsFolder.id.toLowerCase());
      found.push(await buildExisting(
        areasFolder,
        projectsFolder,
        byId.get(record.sources.toLowerCase()),
        byId.get(record.wikis.toLowerCase()),
        byId.get(record.outputs.toLowerCase()),
        namespaceFolder,
        record.metadataLanguage,
        record,
      ));
    }

    // 2. Folder-tree discovery (fresh machines or cleared `.gpk` roots): a Projects folder containing
    //    lifecycle state subfolders (`Active`, `Planned`, `Completed`, `Canceled` or Chinese equivalents)
    //    paired with sibling `Areas` (`领域`) and optional `Sources`/`Wikis`/`Outputs` folders.
    for (const projFolder of folders) {
      if (usedProjectFolderIds.has(projFolder.id.toLowerCase())) continue;
      if (!hasProjectStateSubfolders(folders, projFolder.id)) continue;
      if (localRecords.some(r => Boolean(r.setupPlanKey) && r.projects.toLowerCase() === projFolder.id.toLowerCase())) {
        continue;
      }
      const siblings = folders.filter(f => f.parentId === projFolder.parentId && f.id.toLowerCase() !== projFolder.id.toLowerCase());
      const uniqueByNames = (names: readonly string[]) => {
        const lower = names.map(n => n.toLowerCase());
        const hits = siblings.filter(f => lower.includes(f.name.trim().toLowerCase()));
        return hits.length === 1 ? hits[0] : undefined;
      };
      const areasFolder = uniqueByNames(["Areas", "领域"]);
      if (!areasFolder) continue;
      const sourcesFolder = uniqueByNames(["Sources", "来源"]);
      const wikisFolder = uniqueByNames(["Wikis", "知识"]);
      const outputsFolder = uniqueByNames(["Outputs", "产出"]);
      const namespaceFolder = projFolder.parentId ? byId.get(projFolder.parentId.toLowerCase()) ?? null : null;
      const zhDetected = areasFolder.name.trim() === "领域"
        || projFolder.name.trim() === "项目"
        || folders.some(f => f.parentId?.toLowerCase() === projFolder.id.toLowerCase() && ["进行中", "计划中", "已完成"].includes(f.name.trim()));
      usedProjectFolderIds.add(projFolder.id.toLowerCase());
      found.push(await buildExisting(
        areasFolder,
        projFolder,
        sourcesFolder,
        wikisFolder,
        outputsFolder,
        namespaceFolder,
        zhDetected ? "zh-CN" : "en",
        null,
      ));
    }

    return { ok: true, value: found, limits: [] };
  }

  let folderTreeCache: { at: number; value: LayoutInspection["candidates"]["folders"] } | null = null;
  async function folderTree(refresh = false): Promise<Result<LayoutInspection["candidates"]["folders"]>> {
    if (!refresh && folderTreeCache && Date.now() - folderTreeCache.at < FOLDER_TREE_TTL_MS) return { ok: true, value: folderTreeCache.value, limits: [] };
    const listed = await listFolders();
    if (listed.ok) folderTreeCache = { at: Date.now(), value: listed.value };
    return listed;
  }

  async function checkLocation(role: LayoutRole, ref: Ref, scopeId: string, preloadedFolders?: LayoutInspection["candidates"]["folders"]): Promise<LayoutLocationCheck> {
    if (ref.scope !== scopeId || !ref.id || ref.id === "unset") return { role, ref, status: "unset", detail: "No location selected." };
    const folders = preloadedFolders ? { ok: true as const, value: preloadedFolders, limits: [] } : await listFolders();
    if (!folders.ok) return { role, ref, status: "missing", detail: folders.error.message };
    const folder = folders.value.find(entry => entry.id.toLowerCase() === ref.id.toLowerCase());
    if (!folder) return { role, ref, status: "missing", detail: "No folder with this ID." };
    const parent = folder.parentId ? folders.value.find(entry => entry.id.toLowerCase() === folder.parentId!.toLowerCase()) : undefined;
    const totalDocs = subtreeDocumentCount(folders.value, folder.id);
    const inParent = parent ? ` in "${parent.name}"` : "";
    return { role, ref, status: "ok", detail: `Folder "${folder.name}"${inParent} (${totalDocs} documents).` };
  }

  async function createFolder(name: string, parentFolderId?: string | null): Promise<Result<string>> {
    const res = await connection.request<{ items?: Array<{ id?: string }> }>("POST", "/folders", {
      folders: [{ name, ...(parentFolderId ? { parentFolderId } : {}) }],
    });
    if (!res.ok) return res;
    const id = res.value.items?.[0]?.id;
    if (!id) return failure("uncertain", `Craft did not report the folder ID for "${name}".`, "List folders before retrying.");
    return { ok: true, value: id, limits: [] };
  }

  const workspace: WorkspaceOperations = {
    space,
    defaultGrants(scope, locations) {
      const taskOps = ["tasks.create", "tasks.update", "tasks.transition", "tasks.schedule", "tasks.assignProject"];
      return [
        { backendId, root: { scope, id: "daily-notes" }, operations: ["captures.recordActivity", ...taskOps, "links.add"], unattended: false },
        { backendId, root: { scope, id: "inbox" }, operations: ["tasks.update", "tasks.transition", "tasks.schedule", "tasks.assignProject", "links.add"], unattended: false },
        { backendId, root: locations.project, operations: ["projects.create", "projects.update", "projects.transition", "projects.assignArea", "projects.orderTasks", "projects.materials.append", "projects.materials.update", ...taskOps, "links.add"], unattended: false },
        { backendId, root: locations.area, operations: ["areas.create", "areas.update", "areas.transition", "links.add"], unattended: false },
        { backendId, root: locations.source, operations: ["sources.create", "sources.update", "links.add"], unattended: false },
        { backendId, root: locations.wiki, operations: ["wikis.create", "wikis.update", "links.add"], unattended: false },
        { backendId, root: locations.output, operations: ["outputs.create", "outputs.update", "links.add"], unattended: false },
      ];
    },
    async inspect(locations) {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      const folders = await listFolders();
      if (!folders.ok) return folders;
      const checks: LayoutLocationCheck[] = [];
      if (locations) {
        for (const role of ["area", "project", "source", "wiki", "output"] as const) {
          checks.push(await checkLocation(role, locations[role], scoped.value.id, folders.value));
        }
      }
      const inspection: LayoutInspection = { locations: checks, candidates: { folders: folders.value } };
      if (!locations) {
        const existing = await findExistingWorkspaces(folders.value, scoped.value.id);
        if (!existing.ok) return existing;
        inspection.existing = existing.value;
      }
      return { ok: true, value: inspection, limits: [] };
    },
    async establish(plan) {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      const scopeId = scoped.value.id;
      const created: Ref[] = [];
      const adopted: Ref[] = [];
      const partial = (error: Failure, step: string): Result<never> => ({
        ok: false,
        error: {
          ...error,
          code: created.length ? "partial" : error.code,
          affected: created,
          next: `${step} failed. ${created.length ? "Keep the created structures and rerun establish adopting them by ID." : error.next}`,
        },
      });

      const tree = await listFolders();
      if (!tree.ok) return tree;

      const checkAdoptedIds = async (currentPlan: typeof plan): Promise<Result<void>> => {
        const adoptions: [LayoutRole, { id: string } | { name: string }][] = [
          ["area", currentPlan.areas], ["project", currentPlan.projects],
          ["source", currentPlan.sources], ["wiki", currentPlan.wikis], ["output", currentPlan.outputs],
        ];
        for (const [role, choice] of adoptions) {
          if (!("id" in choice)) continue;
          const check = await checkLocation(role, { scope: scopeId, id: choice.id }, scopeId, tree.value);
          if (check.status !== "ok") return failure("invalid", `${role} folder ${choice.id}: ${check.detail}`, "Adopt an existing folder by ID, or create a new one by name.");
        }
        return { ok: true, value: undefined, limits: [] };
      };
      const initialAdoptions = await checkAdoptedIds(plan);
      if (!initialAdoptions.ok) return initialAdoptions;

      const initialNamespace = plan.namespace ?? "root";
      let namespacePlan = initialNamespace;
      if (initialNamespace !== "root" && "folder" in initialNamespace) {
        const matches = tree.value.filter(entry => entry.parentId === null && entry.name === initialNamespace.folder);
        if (matches.length > 1) return failure("ambiguous", `Several top-level folders are named "${initialNamespace.folder}".`, "Inspect them in Craft and choose a distinct folder name.");
      }
      let existingNamespace = initialNamespace === "root" ? null
        : "folderId" in initialNamespace ? tree.value.find(entry => entry.id.toLowerCase() === initialNamespace.folderId.toLowerCase()) ?? null
        : tree.value.find(entry => entry.parentId === null && entry.name === initialNamespace.folder) ?? null;
      if (initialNamespace !== "root" && "folderId" in initialNamespace && !existingNamespace) {
        return failure("not-found", `No folder with ID ${initialNamespace.folderId}.`, "Choose an existing folder ID or a name.");
      }

      const setupPlanKey = createHash("sha256").update(JSON.stringify([
        initialNamespace, plan.areas, plan.projects, plan.sources, plan.wikis, plan.outputs,
        plan.metadataLanguage ?? "en", plan.templates !== false,
      ])).digest("hex");
      const tracking = [plan.areas, plan.projects, plan.sources, plan.wikis, plan.outputs].some(choice => "name" in choice)
        || (initialNamespace !== "root" && "folder" in initialNamespace);
      const localRecords = await readLocalWorkspaces(scopeId);
      const unfinished = tracking ? localRecords.find(r => r.setupPlanKey === setupPlanKey) ?? null : null;

      const verifiedChoice = async (role: LayoutRole, id: string | undefined, fallback: { name: string } | { id: string }): Promise<{ name: string } | { id: string }> => {
        if (!id) return fallback;
        const check = await checkLocation(role, { scope: scopeId, id }, scopeId, tree.value);
        return check.status === "ok" ? { id } : fallback;
      };

      if (unfinished) {
        if (initialNamespace !== "root" && "folder" in initialNamespace && unfinished.namespace) {
          const hit = tree.value.find(entry => entry.id.toLowerCase() === unfinished.namespace!.toLowerCase());
          if (hit) {
            namespacePlan = { folderId: hit.id };
            existingNamespace = hit;
          }
        }
        plan = {
          ...plan,
          ...(namespacePlan !== initialNamespace ? { namespace: namespacePlan } : {}),
          areas: await verifiedChoice("area", unfinished.areas, plan.areas),
          projects: await verifiedChoice("project", unfinished.projects, plan.projects),
          sources: await verifiedChoice("source", unfinished.sources, plan.sources),
          wikis: await verifiedChoice("wiki", unfinished.wikis, plan.wikis),
          outputs: await verifiedChoice("output", unfinished.outputs, plan.outputs),
        };
      }

      const namedRoles = ([
        ["area", plan.areas], ["project", plan.projects],
        ["source", plan.sources], ["wiki", plan.wikis], ["output", plan.outputs],
      ] as const).filter(([, choice]) => "name" in choice) as Array<[LayoutRole, { name: string }]>;
      const distinctNames = new Set(namedRoles.map(([, choice]) => choice.name.trim().toLowerCase()));
      if (distinctNames.size !== namedRoles.length) {
        return failure("invalid", "Each created workspace folder needs a distinct name.", "Choose distinct names for Areas, Projects, Sources, Wikis and Outputs.");
      }

      if (namespacePlan !== "root" && existingNamespace && !unfinished && "name" in plan.projects) {
        const inside = tree.value.filter(f => f.parentId?.toLowerCase() === existingNamespace!.id.toLowerCase());
        if (inside.some(child => hasProjectStateSubfolders(tree.value, child.id))) {
          return failure("conflict", `Folder "${existingNamespace.name}" already contains a GPK workspace. Nothing was created.`, "Continue with the existing workspace, or choose another parent folder name.", [{ scope: scopeId, id: existingNamespace.id }]);
        }
      }

      const folderParent = namespacePlan === "root" ? null : existingNamespace?.id ?? undefined;
      const clashes = folderParent === undefined ? [] : namedRoles
        .flatMap(([role, choice]) => tree.value
          .filter(entry => entry.parentId === folderParent && entry.name === choice.name.trim())
          .map(entry => ({ role, name: choice.name.trim(), id: entry.id })));
      if (clashes.length) {
        return failure(
          "conflict",
          `${clashes.map(clash => `"${clash.name}"`).join(", ")} already ${clashes.length === 1 ? "exists" : "exist"} where GPK would create its folders. Nothing was created.`,
          "Use the existing folder, or choose another name.",
          clashes.map(clash => ({ scope: scopeId, id: clash.id })),
        );
      }

      let namespaceId: string | null = null;
      if (namespacePlan !== "root") {
        if (existingNamespace) {
          namespaceId = existingNamespace.id;
          adopted.push({ scope: scopeId, id: namespaceId });
        } else if ("folder" in namespacePlan) {
          const result = await createFolder(namespacePlan.folder);
          if (!result.ok) return partial(result.error, "Creating the namespace folder");
          namespaceId = result.value;
          created.push({ scope: scopeId, id: namespaceId });
        }
      }

      const priorRecord = !tracking && "id" in plan.projects
        ? localRecords.find(r => !r.setupPlanKey && r.projects.toLowerCase() === (plan.projects as { id: string }).id.toLowerCase()) ?? null
        : null;
      const metadataLanguage = plan.metadataLanguage ?? "en";
      const progress: LayoutRecord = {
        version: 1,
        areas: "id" in plan.areas ? plan.areas.id : "",
        projects: "id" in plan.projects ? plan.projects.id : "",
        sources: "id" in plan.sources ? plan.sources.id : "",
        wikis: "id" in plan.wikis ? plan.wikis.id : "",
        outputs: "id" in plan.outputs ? plan.outputs.id : "",
        namespace: namespaceId,
        metadataLanguage,
        setupPlanKey,
      };
      const saveProgress = async (): Promise<Result<void>> => {
        if (!tracking) return { ok: true, value: undefined, limits: [] };
        const error = await upsertLocalWorkspace(scopeId, progress, { setupPlanKey });
        return error ? failure("uncertain", error, "Check filesystem permissions for the .gpk control root before retrying Setup.") : { ok: true, value: undefined, limits: [] };
      };
      const started = await saveProgress();
      if (!started.ok) return partial(started.error, "Recording Setup progress");

      async function ensureRoleFolder(role: LayoutRole, choice: { name: string } | { id: string }): Promise<Result<string>> {
        if ("id" in choice) {
          const check = await checkLocation(role, { scope: scopeId, id: choice.id }, scopeId);
          if (check.status !== "ok") return failure("invalid", `${role} folder ${choice.id}: ${check.detail}`, "Adopt an existing folder by ID or create one by name.");
          adopted.push({ scope: scopeId, id: choice.id });
          return { ok: true, value: choice.id, limits: [] };
        }
        const result = await createFolder(choice.name.trim(), namespaceId);
        if (!result.ok) return result;
        created.push({ scope: scopeId, id: result.value });
        return result;
      }

      const areas = await ensureRoleFolder("area", plan.areas);
      if (!areas.ok) return partial(areas.error, "Establishing the Areas folder");
      progress.areas = areas.value;
      const areaProgress = await saveProgress(); if (!areaProgress.ok) return partial(areaProgress.error, "Recording the Areas folder");

      const projects = await ensureRoleFolder("project", plan.projects);
      if (!projects.ok) return partial(projects.error, "Establishing the Projects folder");
      progress.projects = projects.value;
      const projectProgress = await saveProgress(); if (!projectProgress.ok) return partial(projectProgress.error, "Recording the Projects folder");

      // Ensure the 5 domain lifecycle subfolders exist inside the Projects folder.
      const afterProjTree = await listFolders();
      if (!afterProjTree.ok) return partial(afterProjTree.error, "Inspecting Project state subfolders");
      const projChildren = afterProjTree.value.filter(f => f.parentId?.toLowerCase() === projects.value.toLowerCase());
      for (const state of PROJECT_STATE_ORDER) {
        const existingSub = projChildren.find(f => matchProjectStateFolderName(f.name) === state);
        if (existingSub) {
          adopted.push({ scope: scopeId, id: existingSub.id });
          continue;
        }
        const sub = await createFolder(PROJECT_STATE_FOLDERS[state][metadataLanguage], projects.value);
        if (!sub.ok) return partial(sub.error, `Creating the Projects/${PROJECT_STATE_FOLDERS[state][metadataLanguage]} subfolder`);
        created.push({ scope: scopeId, id: sub.value });
      }

      const sources = await ensureRoleFolder("source", plan.sources);
      if (!sources.ok) return partial(sources.error, "Establishing the Sources folder");
      progress.sources = sources.value;
      const sourceProgress = await saveProgress(); if (!sourceProgress.ok) return partial(sourceProgress.error, "Recording the Sources folder");

      const wikis = await ensureRoleFolder("wiki", plan.wikis);
      if (!wikis.ok) return partial(wikis.error, "Establishing the Wikis folder");
      progress.wikis = wikis.value;
      const wikiProgress = await saveProgress(); if (!wikiProgress.ok) return partial(wikiProgress.error, "Recording the Wikis folder");

      const outputs = await ensureRoleFolder("output", plan.outputs);
      if (!outputs.ok) return partial(outputs.error, "Establishing the Outputs folder");
      progress.outputs = outputs.value;
      const outputProgress = await saveProgress(); if (!outputProgress.ok) return partial(outputProgress.error, "Recording the Outputs folder");

      folderTreeCache = null;
      workOps.invalidateCaches();

      const limits: string[] = [];

      // Native Craft templates: installed into Craft's `templates` area and bound by ID so
      // edits made in Craft UI are read back on subsequent entity creation.
      const templates: Ref[] = [];
      const templateBindings: TemplateBindingChanges = {};
      const recordedTemplates: Partial<Record<CraftTemplateRole, string>> = {};
      if (plan.templates !== false) {
        const listed = await listTemplateDocuments();
        const byTitle = new Map<string, string>();
        if (listed.ok) {
          for (const entry of listed.value.values()) if (!byTitle.has(entry.title)) byTitle.set(entry.title, entry.id);
        }
        for (const role of CRAFT_TEMPLATE_ROLES) {
          const title = craftTemplateTitle(role);
          const existingId = byTitle.get(title);
          if (existingId) {
            const ref = { scope: scopeId, id: existingId };
            templateBindings[role] = ref;
            recordedTemplates[role] = existingId;
            adopted.push(ref);
            continue;
          }
          const createdDoc = await createDocument(title, { destination: "templates" });
          if (!createdDoc.ok) { limits.push(`Template "${title}" was not installed: ${createdDoc.error.message}`); continue; }
          const id = createdDoc.value.id;
          const body = await addFormattedBlocks(craftTemplateBody(role), { pageId: id, position: "end" });
          if (!body.ok) limits.push(`Template "${title}" was created without its body: ${body.error.message}`);
          const ref = { scope: scopeId, id };
          templates.push(ref);
          templateBindings[role] = ref;
          recordedTemplates[role] = id;
          created.push(ref);
        }
        const dailyExisting = byTitle.get(CRAFT_DAILY_NOTE_TEMPLATE_TITLE);
        if (dailyExisting) {
          adopted.push({ scope: scopeId, id: dailyExisting });
        } else {
          const createdDaily = await createDocument(CRAFT_DAILY_NOTE_TEMPLATE_TITLE, { destination: "templates" });
          if (!createdDaily.ok) {
            limits.push(`Template "${CRAFT_DAILY_NOTE_TEMPLATE_TITLE}" was not installed: ${createdDaily.error.message}`);
          } else {
            const dailyId = createdDaily.value.id;
            const body = await addFormattedBlocks(craftDailyNoteTemplateBody(), { pageId: dailyId, position: "end" });
            if (!body.ok) limits.push(`Template "${CRAFT_DAILY_NOTE_TEMPLATE_TITLE}" was created without its body: ${body.error.message}`);
            const ref = { scope: scopeId, id: dailyId };
            templates.push(ref);
            created.push(ref);
          }
        }
      }

      const recorded = await upsertLocalWorkspace(scopeId, {
        version: 1,
        areas: areas.value,
        projects: projects.value,
        sources: sources.value,
        wikis: wikis.value,
        outputs: outputs.value,
        namespace: namespaceId,
        metadataLanguage,
        ...(Object.keys(recordedTemplates).length ? { templates: recordedTemplates } : priorRecord?.templates ? { templates: priorRecord.templates } : {}),
      }, { setupPlanKey, projects: projects.value });
      if (recorded) limits.push(`The local workspace log was not saved: ${recorded}`);
      return {
        ok: true,
        value: {
          locations: {
            area: { scope: scopeId, id: areas.value }, project: { scope: scopeId, id: projects.value },
            source: { scope: scopeId, id: sources.value }, wiki: { scope: scopeId, id: wikis.value }, output: { scope: scopeId, id: outputs.value },
          },
          templateBindings,
          created, adopted,
          namespace: namespaceId ? { scope: scopeId, id: namespaceId } : null,
          templates,
        },
        limits,
      };
    },
  };

  const templatesOps: KnowledgeTemplateOperations = {
    async discover(): Promise<Result<TemplateBindingChanges>> {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      const listed = await listTemplateDocuments();
      if (!listed.ok) return listed;
      const found: TemplateBindingChanges = {};
      for (const role of CRAFT_TEMPLATE_ROLES) {
        const title = craftTemplateTitle(role);
        const matches = [...listed.value.values()].filter(doc => doc.title === title);
        if (matches.length === 1) found[role] = { scope: scoped.value.id, id: matches[0]!.id };
      }
      return { ok: true, value: found, limits: [] };
    },
    async read(ref: Ref, role: TemplateRole): Promise<Result<Snapshot<BackendTemplate>>> {
      const scoped = await space();
      if (!scoped.ok) return scoped;
      if (ref.scope !== scoped.value.id || !UUID.test(ref.id)) {
        return failure("invalid", "The template reference is not in the bound Craft space.", "Check the template binding in Settings.", [ref]);
      }
      const listed = await listTemplateDocuments();
      if (!listed.ok) return listed;
      if (!listed.value.has(ref.id.toLowerCase())) {
        return failure("not-found", `No template with ID ${ref.id} exists in Craft's Templates area.`, "Restore the template in Craft or reset to the bundled default.", [ref]);
      }
      const block = await readBlock(ref.id, 1);
      if (!block.ok) return block;
      const coverage = contentCoverage(block.value);
      const sanitized = sanitizeCraftTemplate(bodyOf(block.value), role);
      const limits = [...sanitized.limits];
      if (coverage === "partial") {
        limits.push("The template contains nested native structures that are not represented as Markdown; readable sections were kept.");
      }
      return {
        ok: true,
        value: {
          ref,
          value: { role, content: sanitized.content },
          version: digestOf(block.value),
          coverage,
        },
        limits,
      };
    },
  };

  const adapter: CraftKnowledgeAdapter = {
    capabilities: async (): Promise<Result<Capabilities>> => {
      const capabilities: Capabilities = {};
      const evidence = ["Craft Space REST API v1 (connect.craft.do/links/*/api/v1), domain checks 2026-10-09 to 2026-11-23."];
      const native = (limits: string[]): Capability => ({ mode: "native", limits, evidence });
      const emulated = (limits: string[]): Capability => ({ mode: "emulated", limits, evidence });
      Object.assign(capabilities, {
        "workspace.space": native([]),
        "workspace.inspect": native(["Finds GPK folder workspaces and verifies configured folder locations."]),
        "workspace.establish": native(["Creates entity folders, Project lifecycle subfolders, and native Craft Templates via REST v1."]),
        "templates.read": native(["Reads from Craft's native Templates area, preserving Craft dialect blocks and sanitizing stray checkboxes."]),
        "tasks.resolve": native(["Block IDs and Craft links carrying blockId."]),
        "tasks.read": native(["Ownership comes from the Task's container: a Project document, a Daily Note or the Inbox."]),
        "tasks.query": emulated(["Space-wide GET /tasks listing filtered in memory; only Inbox, Daily Note and Project-document Tasks are considered."]),
        "tasks.query.states": emulated(["Native checkbox plus line-end #gpk/task tag."]),
        "tasks.query.time": emulated(["Filters the listing's schedule dates."]),
        "tasks.query.text": emulated(["Case-insensitive substring match over title and body."]),
        "tasks.query.project": emulated(["A Project's Tasks are its document's task blocks; project: null excludes them."]),
        "tasks.query.relatedTo": { mode: "degraded", evidence, limits: ["Filters by links discovered through a body scan; see links.query."] },
        "tasks.create": native(["Standalone Tasks go to today's Daily Note via POST /tasks; Project-owned Tasks follow the last Task of the Project document."]),
        "tasks.update": emulated(["Title via PUT /tasks; body edits and appends per child block; expected is detected by re-read."]),
        "tasks.transition": emulated(["done/canceled are native; doing/waiting are a line-end tag; the reason is appended as a child block."]),
        "tasks.schedule": native(["taskInfo.scheduleDate via PUT /blocks JSON update."]),
        "tasks.assignProject": emulated(["PUT /blocks/move into the Project document or today's Daily Note; authorized on both source and destination roots."]),
        "areas.resolve": native(["Root block IDs of documents in the Areas folder (including Inactive)."]),
        "areas.read": native([]),
        "areas.query": emulated(["Folder listing read and filtered in memory."]),
        "areas.query.states": native(["Areas folder (active) vs. Areas/Inactive subfolder (inactive)."]),
        "areas.query.text": emulated(["Case-insensitive substring match over title and body."]),
        "areas.query.relatedTo": { mode: "degraded", evidence, limits: ["Filters by links discovered through a body scan; see links.query."] },
        "areas.create": native(["POST /documents in Areas or Areas/Inactive; the body is appended to the document."]),
        "areas.update": emulated(["Title via the root block; body edits, appends and empty-body recovery."]),
        "areas.transition": emulated(["PUT /documents/move between Areas and Areas/Inactive plus an appended reason block."]),
        "projects.resolve": native(["Root block IDs of documents in the Projects folder (recursive)."]),
        "projects.read": native(["State comes from the Projects/{Active,Planned,Paused,Completed,Canceled} subfolder; primary Area is a block link."]),
        "projects.query": emulated(["Folder listing read and filtered in memory."]),
        "projects.query.states": native(["Projects lifecycle subfolders."]),
        "projects.query.area": emulated(["Primary Area block link at the top of the Project document."]),
        "projects.query.text": emulated(["Case-insensitive substring match over title and body."]),
        "projects.query.relatedTo": { mode: "degraded", evidence, limits: ["Filters by links discovered through a body scan; see links.query."] },
        "projects.create": native(["POST /documents in the matching Projects state subfolder with Primary Area link and body."]),
        "projects.update": emulated(["Title via the root block; body edits, appends and empty-body recovery."]),
        "projects.transition": emulated(["PUT /documents/move between Projects state subfolders plus an appended reason block; closing requires no open Tasks."]),
        "projects.assignArea": emulated(["Updates the Primary Area block link plus an appended reason block."]),
        "projects.orderTasks": emulated(["Sequential PUT /blocks/move; the order must list every current Task."]),
        "projects.materials.list": { mode: "degraded", evidence, limits: ["Lists nested pages; inline sections use their heading reference or the Project body."] },
        "projects.materials.read": native([]),
        "projects.materials.append": native(["Inline heading plus body, or a nested page."]),
        "projects.materials.update": emulated(["Title via PUT /blocks; body edits and appends."]),
        "sources.resolve": native(["Root block IDs of documents in the Sources folder (recursive)."]),
        "sources.read": native(["Title is the root block; body is its child blocks; relative subfolder exposed in folder."]),
        "sources.query": emulated(["Folder listing filtered in memory; bounded-concurrency reads per page."]),
        "sources.query.text": emulated(["Case-insensitive substring match over enumerated folder documents."]),
        "sources.query.relatedTo": { mode: "degraded", evidence, limits: ["Filters by links discovered through a body scan."] },
        "sources.create": native(["POST /documents in Sources (creating relative subfolders on demand), body appended, optional originalFile uploaded via POST /upload."]),
        "sources.update": emulated(["Title, body edits/append/replaceContent, subfolder move via PUT /documents/move, or originalFile attachment via POST /upload."]),
        "wikis.resolve": native(["Root block IDs of documents in the Wikis folder (recursive)."]),
        "wikis.read": native(["Title is the root block; body is its child blocks; relative subfolder exposed in folder."]),
        "wikis.query": emulated(["Folder listing filtered in memory; bounded-concurrency reads per page."]),
        "wikis.query.text": emulated(["Case-insensitive substring match over enumerated folder documents."]),
        "wikis.query.relatedTo": { mode: "degraded", evidence, limits: ["Filters by links discovered through a body scan."] },
        "wikis.create": native(["POST /documents in Wikis (creating relative subfolders on demand), body appended."]),
        "wikis.update": emulated(["Title via the root block; body edits, append, subfolder move and empty-body recovery."]),
        "outputs.resolve": native(["Root block IDs of documents in the Outputs folder (recursive)."]),
        "outputs.read": native(["Title is the root block; body is its child blocks; relative subfolder exposed in folder."]),
        "outputs.query": emulated(["Folder listing filtered in memory; bounded-concurrency reads per page."]),
        "outputs.query.text": emulated(["Case-insensitive substring match over enumerated folder documents."]),
        "outputs.query.relatedTo": { mode: "degraded", evidence, limits: ["Filters by links discovered through a body scan."] },
        "outputs.create": native(["POST /documents in Outputs (creating relative subfolders on demand), body appended."]),
        "outputs.update": emulated(["Title via the root block; body edits, append, subfolder move and empty-body recovery."]),
        "links.query": { mode: "degraded", evidence, limits: ["Incoming links use title search and omit standalone Task bodies; discovery is partial."] },
        "links.add": emulated(["A bullet with a block link and context under the record's Links heading (a child block on a Task)."]),
        "links.remove": emulated(["Deletes the matching link bullet."]),
        "captures.resolve": native(["inbox and daily-notes surfaces."]),
        "captures.list": native(["Inbox items are task action lines. Omit limit for all items in the bounded traversal."]),
        "captures.read": native(["Verifies surface membership before reading the block."]),
        "captures.recordActivity": { mode: "emulated", evidence: ["Adapter regression fixture."], limits: ["Daily Note entries are identified by date, sentence and optional related record."] },
        "captures.recordSource": { mode: "emulated", evidence: ["Adapter regression fixture."], limits: ["Legacy grant alias accepted for Saved Source Daily Note entries."] },
      });
      return { ok: true, value: capabilities, limits: [] };
    },
    workspace,
    templates: templatesOps,
    areas: workOps.areas,
    projects: workOps.projects,
    tasks,
    sources: documentOps.sources,
    wikis: documentOps.wikis,
    outputs: documentOps.outputs,
    captures,
    links: documentOps.links,
    containerOf,
  };
  return adapter;
}
