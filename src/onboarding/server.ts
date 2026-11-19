import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { writeFileAtomic } from "../adapters/file-lock.js";
import type { Result } from "../domain/operation-types.js";
import type { GrantSelection, Operations, SetupPlan } from "../runtime/operations.js";
import { serialQueue } from "../runtime/serial.js";
import page from "./page.html";
import { debug, since } from "../runtime/debug-log.js";
import type { IngestOriginPolicy, PreferenceChanges } from "../domain/user-control-port.js";

const execFileAsync = promisify(execFile);
const CODEX_ENABLE_COMMAND = "codex features enable default_mode_request_user_input" as const;

export type CodexHostPanelStatus = {
  installed: boolean;
  blockingQuestionPanel: boolean;
  enableCommand: typeof CODEX_ENABLE_COMMAND;
};

/**
 * The local browser console: GPK's Setup, Configuration, Status and MCP & Skills surface.
 * It is served from the runtime process on the loopback interface and drives the same
 * operations as every other surface, writing `settings.json` and `grants.json` (plus an
 * explicit user-triggered toggle for Codex's `default_mode_request_user_input` feature flag).
 * Workspace grants are persisted exclusively here when establishing, resuming or syncing
 * a workspace; the Agent opens the page but holds no credential that submits it.
 *
 * Any web page in the user's browser can send requests to 127.0.0.1, so every request
 * must name this server in Host (against DNS rebinding) and carry the session cookie;
 * writes must also come from this origin (Origin and Sec-Fetch-Site) with a JSON body.
 *
 * The Agent must not hold a credential that confirms the page. `open()` mints a
 * one-time launch token and hands the URL to the browser; the first page load trades
 * it for an HttpOnly session cookie, so the URL is dead once used. The URL reaches the
 * Agent only when no browser could be opened, and then an Agent that spends it leaves
 * the user's link visibly expired. This keeps the credential out of tool output; it
 * cannot prove a human clicked, since a process with the user's local shell can do
 * anything the user can, including editing grants.json directly.
 */
export type OnboardingOptions = {
  operations: Operations;
  env?: NodeJS.ProcessEnv | undefined;
  serviceInfo?: () => Promise<unknown>;
  exclusive?: ReturnType<typeof serialQueue>;
  /** Opens a URL in the user's browser; false when it could not. */
  openBrowser: (url: string) => Promise<boolean>;
  /** Close the server after this much inactivity (default 30 minutes). */
  idleMs?: number;
};

export type OnboardingHandle = {
  /** Start (or reuse) the server and open the page; the URL is returned only when no browser opened. */
  open(view?: "setup" | "console"): Promise<Result<{ opened: boolean; url?: string }>>;
  close(): Promise<void>;
};

type Json = Record<string, unknown>;
const LANGUAGES = ["en", "zh-CN"] as const;


/**
 * Knowledge bases the page offers. Only implemented adapters are available; the
 * others are listed so the page does not read as tied to one product, and the
 * server refuses to connect them.
 */
const KNOWLEDGE_BACKENDS: readonly { id: string; name: string; available: boolean }[] = [
  { id: "craft", name: "Craft", available: true },
  { id: "notion", name: "Notion", available: false },
  { id: "obsidian", name: "Obsidian", available: false },
  { id: "lark", name: "Lark", available: false },
];

function failure(code: "invalid" | "unavailable", message: string, next: string): Result<never> {
  return { ok: false, error: { code, message, affected: [], next } };
}

function sameToken(given: string | undefined | null, token: string | null): boolean {
  if (!given || !token) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 80;
}

const FOLDER_KEYS = ["areas", "projects", "sources", "wikis", "outputs"] as const;
type FolderKey = typeof FOLDER_KEYS[number];

/**
 * The plan the page submitted, checked field by field. The only IDs the page may pass
 * are existing folders the user chose to use instead of creating a same-named one
 * (`adopt`); the route checks each against the inspected folders before this plan runs.
 */
function planFromForm(body: Json): Result<SetupPlan> {
  const names = body.names as Json | undefined;
  const metadataLanguage = body.metadataLanguage;
  if (body.workspace !== "dedicated" && body.workspace !== "shared") return failure("invalid", "Choose a dedicated or shared workspace.", "Pick one.");
  const requiredKeys = body.workspace === "shared"
    ? ["host", "areas", "projects", "sources", "wikis", "outputs"]
    : ["areas", "projects", "sources", "wikis", "outputs"];
  if (!names || !requiredKeys.every(key => isName(names[key]))) {
    return failure("invalid", "Every name must be nonblank text of at most 80 characters.", "Correct the names.");
  }
  if (!LANGUAGES.includes(metadataLanguage as never)) return failure("invalid", "Unsupported metadata language.", "Choose en or zh-CN.");
  const adopt = (body.adopt ?? {}) as Json;
  if (typeof adopt !== "object" || Array.isArray(adopt) || !Object.entries(adopt).every(([key, value]) => FOLDER_KEYS.includes(key as FolderKey) && typeof value === "string" && value.length > 0 && value.length <= 64)) {
    return failure("invalid", "adopt may name only existing Areas, Projects, Sources, Wikis or Outputs folders.", "Reload the page.");
  }
  const folder = (key: FolderKey) => typeof adopt[key] === "string" ? { id: adopt[key] as string } : { name: (names[key] as string).trim() };
  const timezone = body.timezone;
  if (!(timezone === null || timezone === undefined || isName(timezone))) return failure("invalid", "The timezone must be an IANA name or empty.", "Correct the timezone.");
  return {
    ok: true,
    value: {
      ...(body.workspace === "shared" ? { namespace: { folder: (names.host as string).trim() } } : {}),
      areas: folder("areas"), projects: folder("projects"),
      sources: folder("sources"), wikis: folder("wikis"), outputs: folder("outputs"),
      preferences: { metadataLanguage: metadataLanguage as "en" | "zh-CN", timezone: typeof timezone === "string" ? timezone.trim() : null },
    },
    limits: [],
  };
}

interface TomlLineScan {
  inMultilineAtStart: boolean;
  bracketDepthAtStart: number;
  braceDepthAtStart: number;
  commentIndex: number;
  code: string;
  /** `code` with string literals (including quotes) replaced by spaces so delimiters inside strings never match syntax. */
  masked: string;
}

function scanTomlLines(lines: readonly string[]): TomlLineScan[] {
  let quote: '"' | "'" | '"""' | "'''" | null = null;
  let bracketDepth = 0;
  let braceDepth = 0;
  const result: TomlLineScan[] = [];

  for (const line of lines) {
    const inMultilineAtStart = quote === '"""' || quote === "'''";
    const bracketDepthAtStart = bracketDepth;
    const braceDepthAtStart = braceDepth;
    let commentIndex = line.length;
    const maskedChars: string[] = [];
    let i = 0;

    while (i < line.length) {
      const ch = line[i]!;
      if (quote === '"""') {
        if (ch === "\\") {
          maskedChars.push(" ");
          if (i + 1 < line.length) { maskedChars.push(" "); i += 2; continue; }
          i += 1;
          continue;
        }
        if (line.startsWith('"""', i)) {
          while (line[i + 3] === '"') { maskedChars.push(" "); i += 1; }
          maskedChars.push(" ", " ", " ");
          i += 3;
          quote = null;
          continue;
        }
        maskedChars.push(" ");
        i += 1;
        continue;
      }
      if (quote === "'''") {
        if (line.startsWith("'''", i)) {
          while (line[i + 3] === "'") { maskedChars.push(" "); i += 1; }
          maskedChars.push(" ", " ", " ");
          i += 3;
          quote = null;
          continue;
        }
        maskedChars.push(" ");
        i += 1;
        continue;
      }
      if (quote === '"') {
        if (ch === "\\") {
          maskedChars.push(" ");
          if (i + 1 < line.length) { maskedChars.push(" "); i += 2; continue; }
          i += 1;
          continue;
        }
        maskedChars.push(" ");
        i += 1;
        if (ch === '"') quote = null;
        continue;
      }
      if (quote === "'") {
        maskedChars.push(" ");
        i += 1;
        if (ch === "'") quote = null;
        continue;
      }

      if (ch === "#") { commentIndex = i; break; }
      if (line.startsWith('"""', i)) { quote = '"""'; maskedChars.push(" ", " ", " "); i += 3; continue; }
      if (line.startsWith("'''", i)) { quote = "'''"; maskedChars.push(" ", " ", " "); i += 3; continue; }
      if (ch === '"') { quote = '"'; maskedChars.push(" "); i += 1; continue; }
      if (ch === "'") { quote = "'"; maskedChars.push(" "); i += 1; continue; }
      if (ch === "[") bracketDepth += 1;
      else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === "{") braceDepth += 1;
      else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
      maskedChars.push(ch);
      i += 1;
    }

    if (quote === '"' || quote === "'") quote = null;
    result.push({
      inMultilineAtStart,
      bracketDepthAtStart,
      braceDepthAtStart,
      commentIndex,
      code: line.slice(0, commentIndex),
      masked: maskedChars.join(""),
    });
  }
  return result;
}

function normalizeTomlTablePath(rawHeaderBody: string): string {
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < rawHeaderBody.length; i++) {
    const ch = rawHeaderBody[i]!;
    if (escaped) { current += ch; escaped = false; continue; }
    if (quote === '"' && ch === "\\") { escaped = true; continue; }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ".") { parts.push(current.trim()); current = ""; continue; }
    current += ch;
  }
  parts.push(current.trim());
  return parts.join(".");
}

function parseTomlHeader(scan: TomlLineScan): { kind: "table" | "array"; path: string } | null {
  if (scan.inMultilineAtStart || scan.bracketDepthAtStart > 0 || scan.braceDepthAtStart > 0) return null;
  const trimmedMasked = scan.masked.trim();
  const trimmedCode = scan.code.trim();
  if (/^\[\[[^\][\r\n]+\]\]$/.test(trimmedMasked)) {
    return { kind: "array", path: normalizeTomlTablePath(trimmedCode.slice(2, -2)) };
  }
  if (/^\[[^\][\r\n]+\]$/.test(trimmedMasked)) {
    return { kind: "table", path: normalizeTomlTablePath(trimmedCode.slice(1, -1)) };
  }
  return null;
}

function findInlineTableSpan(
  scans: readonly TomlLineScan[],
  startLine: number,
  openCol: number,
): { endLine: number; closeCol: number } | null {
  let depth = 0;
  for (let lineIdx = startLine; lineIdx < scans.length; lineIdx++) {
    const masked = scans[lineIdx]!.masked;
    const from = lineIdx === startLine ? openCol : 0;
    for (let col = from; col < masked.length; col++) {
      const ch = masked[col]!;
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) return { endLine: lineIdx, closeCol: col };
      }
    }
  }
  return null;
}

function parseCodexBlockingPanelEnabled(raw: string): boolean {
  const lines = raw.split(/\r?\n/);
  const scans = scanTomlLines(lines);
  let section = "";
  let enabled = false;

  for (let i = 0; i < scans.length; i++) {
    const scan = scans[i]!;
    const header = parseTomlHeader(scan);
    if (header) {
      section = header.kind === "array" ? `[[${header.path}]]` : header.path;
      continue;
    }
    if (scan.inMultilineAtStart || scan.bracketDepthAtStart > 0 || scan.braceDepthAtStart > 0) continue;
    const clean = scan.masked.trim();
    if (!clean) continue;

    if (section === "features") {
      const match = /^default_mode_request_user_input\s*=\s*(true|false)\b/.exec(clean);
      if (match) enabled = match[1] === "true";
    } else if (section === "") {
      const dotted = /^features\s*\.\s*default_mode_request_user_input\s*=\s*(true|false)\b/.exec(clean);
      if (dotted) { enabled = dotted[1] === "true"; continue; }
      const inlineStart = /^(\s*features\s*=\s*)\{/.exec(scan.masked);
      if (inlineStart) {
        const openCol = inlineStart[1]!.length;
        const span = findInlineTableSpan(scans, i, openCol);
        if (span) {
          const chunks: string[] = [];
          for (let j = i; j <= span.endLine; j++) {
            const m = scans[j]!.masked;
            const s = j === i ? openCol + 1 : 0;
            const e = j === span.endLine ? span.closeCol : m.length;
            chunks.push(m.slice(s, e));
          }
          const innerMasked = chunks.join("\n");
          const inner = /(?:^|,)\s*default_mode_request_user_input\s*=\s*(true|false)\b/.exec(innerMasked);
          if (inner) enabled = inner[1] === "true";
          i = span.endLine;
        }
      }
    }
  }
  return enabled;
}

function ensureSuppressUnstableWarningToml(raw: string): string {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  if (!raw.trim()) return `suppress_unstable_features_warning = true${eol}`;
  const lines = raw.split(/\r?\n/);
  const scans = scanTomlLines(lines);
  let section = "";
  let firstHeader = -1;

  for (let i = 0; i < scans.length; i++) {
    const scan = scans[i]!;
    const header = parseTomlHeader(scan);
    if (header) {
      if (firstHeader < 0) firstHeader = i;
      section = header.kind === "array" ? `[[${header.path}]]` : header.path;
      continue;
    }
    if (scan.inMultilineAtStart || scan.bracketDepthAtStart > 0 || scan.braceDepthAtStart > 0) continue;
    const clean = scan.masked.trim();
    if (section === "" && /^suppress_unstable_features_warning\s*=/.test(clean)) return raw;
  }

  if (firstHeader < 0) return `${raw.replace(/\s+$/, "")}${eol}suppress_unstable_features_warning = true${eol}`;
  lines.splice(firstHeader, 0, "suppress_unstable_features_warning = true", "");
  return lines.join(eol);
}

function upsertCodexBlockingPanelToml(raw: string): string {
  raw = ensureSuppressUnstableWarningToml(raw);
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.length ? raw.split(/\r?\n/) : [];
  const scans = scanTomlLines(lines);
  let section = "";
  let featuresHeaderIdx = -1;
  let firstFeaturesSubtableIdx = -1;
  let lastTopFeaturesDottedIdx = -1;

  for (let i = 0; i < scans.length; i++) {
    const scan = scans[i]!;
    const header = parseTomlHeader(scan);
    if (header) {
      section = header.kind === "array" ? `[[${header.path}]]` : header.path;
      if (header.kind === "table" && header.path === "features" && featuresHeaderIdx < 0) featuresHeaderIdx = i;
      else if ((header.path.startsWith("features.")) && firstFeaturesSubtableIdx < 0) firstFeaturesSubtableIdx = i;
      continue;
    }
    if (scan.inMultilineAtStart || scan.bracketDepthAtStart > 0 || scan.braceDepthAtStart > 0) continue;
    const clean = scan.masked.trim();
    if (!clean) continue;

    if (section === "features" && /^default_mode_request_user_input\s*=\s*(?:true|false)\b/.test(clean)) {
      const codeReplaced = scan.code.replace(/^(\s*default_mode_request_user_input\s*=\s*)(?:true|false)\b/, "$1true");
      lines[i] = codeReplaced + lines[i]!.slice(scan.commentIndex);
      return lines.join(eol);
    }
    if (section === "" && /^features\s*\.\s*default_mode_request_user_input\s*=\s*(?:true|false)\b/.test(clean)) {
      const codeReplaced = scan.code.replace(/^(\s*features\s*\.\s*default_mode_request_user_input\s*=\s*)(?:true|false)\b/, "$1true");
      lines[i] = codeReplaced + lines[i]!.slice(scan.commentIndex);
      return lines.join(eol);
    }
    if (section === "" && /^features\s*\./.test(clean)) {
      lastTopFeaturesDottedIdx = i;
      continue;
    }
    if (section === "") {
      const inlineStart = /^(\s*features\s*=\s*)\{/.exec(scan.masked);
      if (inlineStart) {
        const openCol = inlineStart[1]!.length;
        const span = findInlineTableSpan(scans, i, openCol);
        if (span) {
          for (let j = i; j <= span.endLine; j++) {
            const m = scans[j]!.masked;
            const s = j === i ? openCol + 1 : 0;
            const e = j === span.endLine ? span.closeCol : m.length;
            const seg = m.slice(s, e);
            const hit = /(?:^|,)\s*(default_mode_request_user_input\s*=\s*)(true|false)\b/.exec(seg);
            if (hit) {
              const keyOffset = s + hit.index + hit[0].indexOf(hit[1]!);
              const valStart = keyOffset + hit[1]!.length;
              const valEnd = valStart + hit[2]!.length;
              lines[j] = lines[j]!.slice(0, valStart) + "true" + lines[j]!.slice(valEnd);
              return lines.join(eol);
            }
          }
          let nonEmptyBeforeClose = "";
          for (let j = i; j <= span.endLine; j++) {
            const m = scans[j]!.masked;
            const s = j === i ? openCol + 1 : 0;
            const e = j === span.endLine ? span.closeCol : m.length;
            nonEmptyBeforeClose += m.slice(s, e).trim();
          }
          const closeLine = lines[span.endLine]!;
          const beforeClose = closeLine.slice(0, span.closeCol);
          const afterClose = closeLine.slice(span.closeCol);
          if (!nonEmptyBeforeClose) {
            lines[span.endLine] = `${beforeClose.replace(/\s+$/, "")} default_mode_request_user_input = true ${afterClose}`;
          } else if (nonEmptyBeforeClose.endsWith(",")) {
            const sep = beforeClose.trim() ? " " : "  ";
            lines[span.endLine] = `${beforeClose.replace(/\s+$/, "")}${sep}default_mode_request_user_input = true ${afterClose}`;
          } else {
            lines[span.endLine] = `${beforeClose.replace(/\s+$/, "")}, default_mode_request_user_input = true ${afterClose}`;
          }
          return lines.join(eol);
        }
      }
    }
  }

  if (featuresHeaderIdx >= 0) {
    lines.splice(featuresHeaderIdx + 1, 0, "default_mode_request_user_input = true");
    return lines.join(eol);
  }
  if (lastTopFeaturesDottedIdx >= 0) {
    lines.splice(lastTopFeaturesDottedIdx + 1, 0, "features.default_mode_request_user_input = true");
    return lines.join(eol);
  }
  if (firstFeaturesSubtableIdx >= 0) {
    lines.splice(firstFeaturesSubtableIdx, 0, "[features]", "default_mode_request_user_input = true", "");
    return lines.join(eol);
  }
  const trimmed = raw.replace(/\s+$/, "");
  return (trimmed ? `${trimmed}${eol}${eol}` : "") + `[features]${eol}default_mode_request_user_input = true${eol}`;
}

function resolveCodexPaths(env: NodeJS.ProcessEnv): { codexHome: string; configPath: string; binaryPath: string | null } {
  const explicit = env.CODEX_HOME?.trim();
  const home = env.HOME?.trim() || os.homedir();
  const codexHome = explicit ? path.resolve(explicit) : path.join(home, ".codex");
  const configPath = path.join(codexHome, "config.toml");
  const candidates = process.platform === "win32" ? ["codex.exe", "codex.cmd", "codex"] : ["codex"];
  let binaryPath: string | null = null;
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    for (const bin of candidates) {
      const full = path.join(dir, bin);
      try {
        if (statSync(full).isFile()) { binaryPath = full; break; }
      } catch { /* ignore */ }
    }
    if (binaryPath) break;
  }
  return { codexHome, configPath, binaryPath };
}

function inspectCodexHost(env: NodeJS.ProcessEnv): CodexHostPanelStatus {
  const { codexHome, configPath, binaryPath } = resolveCodexPaths(env);
  let homeExists = false;
  try { homeExists = statSync(codexHome).isDirectory(); } catch { homeExists = false; }
  let raw = "";
  try {
    if (existsSync(configPath) && !lstatSync(configPath).isSymbolicLink() && statSync(configPath).isFile()) {
      raw = readFileSync(configPath, "utf8");
    }
  } catch { raw = ""; }
  return {
    installed: homeExists || binaryPath !== null,
    blockingQuestionPanel: raw ? parseCodexBlockingPanelEnabled(raw) : false,
    enableCommand: CODEX_ENABLE_COMMAND,
  };
}

async function enableCodexBlockingPanel(env: NodeJS.ProcessEnv): Promise<Result<CodexHostPanelStatus>> {
  const { codexHome, configPath, binaryPath } = resolveCodexPaths(env);
  if (!path.isAbsolute(codexHome) || path.dirname(codexHome) === codexHome) {
    return failure("invalid", "CODEX_HOME must be an absolute directory below the filesystem root.", `Run \`${CODEX_ENABLE_COMMAND}\` in your terminal.`);
  }
  try {
    if (existsSync(codexHome) && lstatSync(codexHome).isSymbolicLink()) {
      return failure("invalid", "Refusing to modify a symlinked Codex home directory.", `Run \`${CODEX_ENABLE_COMMAND}\` in your terminal.`);
    }
    if (existsSync(configPath) && lstatSync(configPath).isSymbolicLink()) {
      return failure("invalid", "Refusing to modify a symlinked Codex config.toml.", `Run \`${CODEX_ENABLE_COMMAND}\` in your terminal.`);
    }
  } catch {
    return failure("unavailable", "Could not inspect the Codex configuration path.", `Run \`${CODEX_ENABLE_COMMAND}\` in your terminal.`);
  }

  if (binaryPath) {
    try {
      await execFileAsync(binaryPath, ["features", "enable", "default_mode_request_user_input"], {
        env: { ...env, CODEX_HOME: codexHome },
        timeout: 8000,
      });
      if (existsSync(configPath)) {
        const afterCli = readFileSync(configPath, "utf8");
        const quieted = ensureSuppressUnstableWarningToml(afterCli);
        if (quieted !== afterCli) await writeFileAtomic(configPath, quieted, 0o600);
      }
      const verified = inspectCodexHost(env);
      if (verified.blockingQuestionPanel) return { ok: true, value: verified, limits: [] };
    } catch { /* Fall through to atomic config.toml update when CLI is unavailable or non-zero. */ }
  }

  try {
    mkdirSync(codexHome, { recursive: true, mode: 0o700 });
    const existing = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";
    const updated = upsertCodexBlockingPanelToml(existing);
    await writeFileAtomic(configPath, updated, 0o600);
    const verified = inspectCodexHost(env);
    if (!verified.blockingQuestionPanel) {
      return failure("unavailable", "Updated Codex config.toml, but default_mode_request_user_input still reads as disabled.", `Run \`${CODEX_ENABLE_COMMAND}\` manually and inspect ${configPath}.`);
    }
    return { ok: true, value: verified, limits: [] };
  } catch {
    return failure("unavailable", "Could not write Codex's config.toml.", `Run \`${CODEX_ENABLE_COMMAND}\` in your terminal.`);
  }
}

export function createOnboarding(options: OnboardingOptions): OnboardingHandle {
  const { operations } = options;
  const env = options.env ?? process.env;
  const idleMs = options.idleMs ?? 30 * 60 * 1000;
  let server: http.Server | null = null;
  let origin = "";
  const cookieName = "gpk_session_" + randomBytes(8).toString("hex");
  const launches = new Map<string, string>();
  const opening = serialQueue();
  let fallback: string | null = null;
  /** Session cookies issued by spending a launch token. */
  const sessions = new Set<string>();
  let idle: NodeJS.Timeout | null = null;

  const hasSession = (request: http.IncomingMessage) => {
    const value = (request.headers.cookie ?? "").split(/;\s*/).find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    return [...sessions].some(session => sameToken(value, session));
  };
  function touch(): void {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => { void handle.close(); }, idleMs);
    idle.unref();
  }

  async function access() {
    const grants = await operations.grantsList();
    if (!grants.ok) return grants;
    const proposal = await operations.setupProposeGrants();
    if (!proposal.ok) return proposal;
    return { ok: true as const, value: { proposal: proposal.value, grants: grants.value.items }, limits: [] };
  }

  async function state(): Promise<Result<unknown>> {
    const inspection = await operations.setupInspect();
    if (!inspection.ok) return inspection;
    const value: Json = { ...inspection.value, backends: KNOWLEDGE_BACKENDS, hosts: { codex: inspectCodexHost(env) } };
    if (inspection.value.settings === "ready") {
      const permissions = await access();
      if (permissions.ok) {
        value.proposal = permissions.value.proposal;
        value.grantRecords = permissions.value.grants;
        value.granted = permissions.value.grants.map(item => item.value);
      } else value.accessError = permissions.error.message;
    }
    return { ok: true, value, limits: inspection.limits };
  }

  async function localState(): Promise<Result<unknown>> {
    const inspection = await operations.setupLocal();
    if (!inspection.ok) return inspection;
    const value: Json = { ...inspection.value, backends: KNOWLEDGE_BACKENDS, hosts: { codex: inspectCodexHost(env) } };
    if (inspection.value.settings === "ready") {
      const permissions = await access();
      if (permissions.ok) {
        value.proposal = permissions.value.proposal;
        value.grantRecords = permissions.value.grants;
        value.granted = permissions.value.grants.map(item => item.value);
      } else value.accessError = permissions.error.message;
    }
    return { ok: true, value, limits: inspection.limits };
  }

  async function route(method: string, path: string, body: Json): Promise<Result<unknown>> {
    if (method === "GET" && path === "/api/service" && options.serviceInfo) return { ok: true, value: await options.serviceInfo(), limits: [] };
    if (method === "GET" && path === "/api/local") return localState();
    if (method === "GET" && path === "/api/runtime") return operations.runtimeStatus();
    if (method === "GET" && path === "/api/access") return access();
    if (method === "GET" && path === "/api/state") return state();
    if (method === "POST" && path === "/api/host/codex-panel") {
      if (body.enable !== true) return failure("invalid", "Pass { enable: true } to enable Codex's blocking question panel.", "Reload the page.");
      return enableCodexBlockingPanel(env);
    }
    if (method === "POST" && (path === "/api/connect" || path === "/api/uploads")) {
      if (body.backend !== undefined) {
        const backend = KNOWLEDGE_BACKENDS.find(entry => entry.id === body.backend);
        if (!backend) return failure("invalid", "Unknown knowledge base.", "Choose one of the listed knowledge bases.");
        if (!backend.available) return failure("invalid", `${backend.name} is not supported yet.`, "Choose an available knowledge base.");
      }
      if (body.disconnect === true) return operations.connectionDisconnect();
      if (typeof body.url !== "string" || !body.url.trim() || body.url.length > 512) {
        return failure("invalid", "Paste the API URL of the Craft connection.", "Copy it from Craft: Imagine → API → Connect All Documents.");
      }
      if (!(body.key === undefined || body.key === null || (typeof body.key === "string" && body.key.length <= 512))) {
        return failure("invalid", "The API key must be text.", "Paste the key again.");
      }
      return operations.connectionConnect(body.url, typeof body.key === "string" && body.key.trim() ? body.key : undefined);
    }
    if (method === "POST" && path === "/api/establish") {
      const current = await operations.setupInspect();
      if (current.ok && current.value.settings === "ready" && current.value.layout?.locations.every(location => location.status === "ok")) {
        return failure("invalid", "GPK is already set up in this workspace.", "Change preferences instead, or reset GPK to start over.");
      }
      const plan = planFromForm(body);
      if (!plan.ok) return plan;
      // Continue with a workspace already in the space: only one the inspection found,
      // reused whole by ID; nothing is created for the parts it already has.
      if (body.resume !== undefined) {
        const existing = current.ok ? (current.value.layout?.existing ?? []).find(entry => entry.home.id === body.resume) : undefined;
        if (!existing) return failure("invalid", "That GPK workspace was not found in this space.", "Reload the page and choose again.");
        const value = plan.value;
        value.areas = { id: existing.areas.id };
        value.projects = { id: existing.projects.id };
        if (existing.folders) {
          value.sources = { id: existing.folders.source.id };
          value.wikis = { id: existing.folders.wiki.id };
          value.outputs = { id: existing.folders.output.id };
        }
        if (existing.namespace) value.namespace = { folderId: existing.namespace };
        else delete value.namespace;
        if (existing.metadataLanguage && value.preferences) value.preferences = { ...value.preferences, metadataLanguage: existing.metadataLanguage };
      }
      // An adopted folder must be a folder the inspection found, with the name typed for it,
      // so the page can only reuse the same-named folder it showed, never an arbitrary ID.
      const adopt = (body.adopt ?? {}) as Record<string, string>;
      if (Object.keys(adopt).length) {
        const folders = current.ok ? current.value.layout?.candidates.folders ?? [] : [];
        const names = body.names as Json;
        for (const [key, id] of Object.entries(adopt)) {
          const found = folders.find(entry => entry.id === id);
          if (!found || found.name !== (names[key] as string).trim()) return failure("invalid", `The folder chosen for ${key} is not the existing "${(names[key] as string).trim()}" folder.`, "Reload the page and choose again.");
        }
      }
      return operations.setupEstablish(plan.value);
    }
    if (method === "POST" && path === "/api/grants") {
      const selection = body.grants;
      if (!Array.isArray(selection) || !selection.every(item => item && typeof item.root === "string" && Array.isArray(item.operations) && item.operations.every((op: unknown) => typeof op === "string"))) {
        return failure("invalid", "grants must be a list of { root, operations }.", "Reload the page.");
      }
      return operations.setupGrant(selection as GrantSelection[]);
    }
    if (method === "POST" && path === "/api/revoke") {
      const ref = body.ref as Json | undefined;
      if (!ref || typeof ref.scope !== "string" || typeof ref.id !== "string" || typeof body.expected !== "string" || !body.expected)
        return failure("invalid", "Select a saved grant.", "Refresh Configuration.");
      return operations.grantsRevoke({ scope: ref.scope, id: ref.id }, body.expected);
    }
    if (method === "POST" && path === "/api/preferences") {
      const changes: PreferenceChanges = {};
      if (body.contentLanguage !== undefined) {
        if (!(body.contentLanguage === null || isName(body.contentLanguage))) return failure("invalid", "The content language must be a language tag or empty.", "Correct it.");
        changes.contentLanguage = typeof body.contentLanguage === "string" ? body.contentLanguage.trim() : null;
      }
      if (body.timezone !== undefined) {
        if (!(body.timezone === null || isName(body.timezone))) return failure("invalid", "The timezone must be an IANA name or empty.", "Correct it.");
        changes.timezone = typeof body.timezone === "string" ? body.timezone.trim() : null;
      }
      if (body.instructions !== undefined) {
        if (typeof body.instructions !== "string") return failure("invalid", "Instructions must be text.", "Edit the instructions.");
        changes.instructions = body.instructions;
      }
      if (body.expected !== undefined && typeof body.expected !== "string") return failure("invalid", "Invalid settings revision.", "Reload the page.");
      return operations.settingsUpdate({ preferences: changes }, body.expected);
    }
    if (method === "POST" && path === "/api/files") {
      const roots = body.roots;
      if (!Array.isArray(roots) || roots.length > 20 || !roots.every(root => typeof root === "string" && root.trim() && root.length <= 1024)) return failure("invalid", "roots must be a list of folder paths.", "Reload the page.");
      return operations.filesSetRoots(roots as string[]);
    }
    if (method === "POST" && path === "/api/ingestion") {
      if (typeof body.enabled !== "boolean") return failure("invalid", "Specify whether to enable automatic session retention.", "Reload Configuration.");
      if (body.origins === undefined) {
        const retention = body.retention === undefined ? undefined : body.retention;
        const instructions = body.instructions === undefined ? undefined : body.instructions;
        if (retention !== undefined && !["summary", "excerpts", "full"].includes(String(retention))) return failure("invalid", "Unsupported retention granularity.", "Choose summary, excerpts or full.");
        if (instructions !== undefined && (typeof instructions !== "string" || instructions.length > 4000)) return failure("invalid", "Session instructions must be text of at most 4000 characters.", "Shorten the instructions.");
        return operations.sessionsConfigureSimple({
          enabled: body.enabled,
          retention: retention as IngestOriginPolicy["retention"] | undefined,
          instructions,
        });
      }
      if (!Array.isArray(body.origins) || body.origins.length > 20 || !body.origins.every(origin => origin && typeof origin.id === "string" && typeof origin.reader === "string" && typeof origin.location === "string" && origin.location.length <= 1024 && Array.isArray(origin.exclusions) && typeof origin.retention === "string" && typeof origin.instructions === "string")) return failure("invalid", "Choose session folders and whether to enable automatic retention.", "Reload the session settings.");
      return operations.sessionsConfigure(body.enabled, body.origins as IngestOriginPolicy[]);
    }
    return failure("invalid", `No route ${method} ${path}.`, "Reload the page.");
  }

  const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

  async function serve(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const start = Date.now();
    const reply = (status: number, payload: unknown, type = "application/json; charset=utf-8") => {
      const outcome = payload && typeof payload === "object" && "ok" in payload ? payload as Result<unknown> : null;
      debug("onboarding", "request", {
        method: request.method, path: (request.url ?? "/").split("?")[0], status, took: since(start),
        ...(outcome ? (outcome.ok ? { ok: true } : { ok: false, code: outcome.error.code, message: outcome.error.message }) : status >= 400 ? { refused: typeof payload === "string" ? "page" : payload } : {}),
      });
      response.writeHead(status, {
        "content-type": type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "content-security-policy": CSP,
        "referrer-policy": "no-referrer",
      });
      response.end(typeof payload === "string" ? payload : JSON.stringify(payload));
    };
    const host = request.headers.host ?? "";
    const port = new URL(origin).port;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return reply(403, { error: "host" });
    const url = new URL(request.url ?? "/", origin);
    if (request.method === "GET" && ["/", "/config", "/console", "/tools", "/sources"].includes(url.pathname)) {
      const given = url.searchParams.get("t");
      if (given !== null) {
        const destination = launches.get(given);
        if (!destination) return reply(403, "This onboarding link was already used or has expired. Ask the Agent to open GPK setup again.", "text/plain; charset=utf-8");
        // Spend the launch token: the URL stops working and the browser keeps a cookie.
        launches.delete(given);
        debug("onboarding", "launch-spent", { sessions: sessions.size + 1 });
        const session = randomBytes(24).toString("base64url");
        sessions.add(session);
        touch();
        debug("onboarding", "request", { method: request.method, path: "/", status: 303, took: since(start), note: "launch token traded for a session cookie" });
        response.writeHead(303, { location: destination, "set-cookie": `${cookieName}=${session}; HttpOnly; SameSite=Lax; Path=/`, "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer" });
        return void response.end();
      }
      if (!hasSession(request)) return reply(403, "This onboarding link was already used or has expired. Ask the Agent to open GPK setup again.", "text/plain; charset=utf-8");
      touch();
      return reply(200, page, "text/html; charset=utf-8");
    }
    if (!url.pathname.startsWith("/api/")) return reply(404, { error: "not found" });
    if (!hasSession(request)) return reply(403, { error: "session" });
    const fetchSite = request.headers["sec-fetch-site"];
    if (fetchSite !== undefined && fetchSite !== "same-origin") return reply(403, { error: "site" });
    let body: Json = {};
    if (request.method === "POST") {
      // Writes need the markers a browser adds to a same-origin fetch; their absence is refused.
      const requestOrigin = request.headers.origin;
      if (requestOrigin !== origin && requestOrigin !== origin.replace("127.0.0.1", "localhost")) return reply(403, { error: "origin" });
      if (fetchSite !== "same-origin") return reply(403, { error: "site" });
      if (!(request.headers["content-type"] ?? "").startsWith("application/json")) return reply(415, { error: "json only" });
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += buf.length;
        if (length > 64 * 1024) return reply(413, { error: "too large" });
        chunks.push(buf);
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        const parsed = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return reply(400, { error: "invalid json" });
        body = parsed as Json;
      } catch { return reply(400, { error: "invalid json" }); }
      // Connection capability URLs and API keys are credentials; they never reach the debug log.
      const secretRoute = url.pathname === "/api/connect" || url.pathname === "/api/uploads";
      debug("onboarding", "submit", { path: url.pathname, body: secretRoute ? { fields: Object.keys(body) } : body });
    }
    touch();
    try {
      const run = () => route(request.method ?? "GET", url.pathname, body);
      reply(200, await (request.method === "POST" && options.exclusive ? options.exclusive(run) : run()));
    }
    catch { reply(500, failure("unavailable", "The onboarding request failed.", "Reload the page and try again.")); }
  }

  const handle: OnboardingHandle = {
    open(view = "setup") { return opening(async () => {
      if (!server) {
        const next = http.createServer((request, response) => {
          void serve(request, response).catch(() => {
            if (!response.headersSent) response.writeHead(500);
            response.end();
          });
        });
        const started = await new Promise<boolean>(resolve => {
          next.once("error", () => resolve(false));
          next.listen(0, "127.0.0.1", () => resolve(true));
        });
        if (!started) return failure("unavailable", "The onboarding page could not start a local server.", "Retry; check that the loopback interface is available.");
        next.unref();
        server = next;
        origin = `http://127.0.0.1:${(next.address() as AddressInfo).port}`;
        debug("onboarding", "server-start", { origin, idleMinutes: Math.round(idleMs / 60000) });
      }
      touch();
      // Each open mints a new launch token; a session already in a browser keeps working.
      const launch = randomBytes(24).toString("base64url");
      launches.set(launch, view === "console" ? "/console" : "/");
      if (launches.size > 64) launches.delete(launches.keys().next().value!);
      const url = `${origin}/?t=${launch}`;
      const opened = await options.openBrowser(url).catch(() => false);
      debug("onboarding", "open", { opened, sessions: sessions.size });
      if (opened) return { ok: true, value: { opened }, limits: [] };
      if (fallback) launches.delete(fallback);
      fallback = launch;
      return { ok: true, value: { opened, url }, limits: ["The browser could not be opened; show the URL to the user. It works once."] };
    }); },
    async close() {
      if (server) debug("onboarding", "server-stop");
      if (idle) clearTimeout(idle);
      idle = null;
      launches.clear();
      fallback = null;
      sessions.clear();
      const current = server;
      server = null;
      if (current) {
        current.closeAllConnections?.();
        await new Promise<void>(resolve => current.close(() => resolve()));
      }
    },
  };
  return handle;
}
