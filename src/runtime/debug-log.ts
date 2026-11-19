import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Opt-in debug trace for development runs. stdout belongs to MCP and the host keeps
 * stderr out of sight, so with `GPK_DEBUG` set the runtime appends one line per event
 * to a file (`GPK_DEBUG=1` → `<control root>/logs/debug.log`; any other value is the
 * file path). Unconfigured, `debug()` does nothing, so tests and normal runs stay quiet.
 *
 * Lines are redacted before they are written: Craft capability links, API keys,
 * the onboarding launch token and session cookie never reach the file, and every
 * value is truncated so record bodies do not land in the log whole.
 */
let file: string | null = null;
const scopedLog = new AsyncLocalStorage<string | null>();
export function withDebugLog<T>(target: string | null, operation: () => T): T {
  return scopedLog.run(target, operation);
}
const MAX_VALUE = 300;

export function debugLogPath(env: NodeJS.ProcessEnv, controlRoot: string): string | null {
  const setting = env.GPK_DEBUG?.trim();
  if (!setting || setting === "0" || setting === "false") return null;
  const target = setting === "1" || setting === "true" ? path.join(controlRoot, "logs", "debug.log") : path.resolve(setting);
  try {
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    return target;
  } catch {
    return null;
  }
}

export function configureDebugLog(env: NodeJS.ProcessEnv, controlRoot: string) {
  file = debugLogPath(env, controlRoot);
  return file;
}

export function debugEnabled(): boolean {
  return Boolean(scopedLog.getStore() ?? file);
}

const SECRET_PATTERNS: [RegExp, string][] = [
  [/(https?:\/\/[^/\s"']+\/links?\/)[A-Za-z0-9_-]+(\/api\/v1\b)/gi, "$1***$2"],
  [/([?&#](?:t|code|state|code_verifier|access_token|refresh_token)=)[^&\s"']+/gi, "$1***"],
  [/("?(?:access_token|refresh_token|id_token|client_secret|code_verifier|verifier|token|apiKey|key)"?\s*[:=]\s*"?)[^"&\s,}]+/gi, "$1***"],
  [/\bpdk_[A-Za-z0-9_-]+/g, "pdk_***"],
  [/(gpk_session(?:_[a-f0-9]+)?=)[^;\s"]+/gi, "$1***"],
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1***"],
];

export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

function stringifySafe(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function render(value: unknown): string {
  const text = stringifySafe(value);
  const clean = redact(text).replace(/\s*\n\s*/g, " ⏎ ");
  return clean.length > MAX_VALUE ? `${clean.slice(0, MAX_VALUE)}…(+${clean.length - MAX_VALUE})` : clean;
}

/** Append `<time> [<area>] <event> key=value …`; never throws. */
export function debug(area: string, event: string, fields: Record<string, unknown> = {}): void {
  const target = scopedLog.getStore() ?? file;
  if (!target) return;
  const parts = Object.entries(fields).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${render(value)}`);
  const line = `${new Date().toISOString()} [${area}] ${event}${parts.length ? " " + parts.join(" ") : ""}\n`;
  try { appendFileSync(target, line, { mode: 0o600 }); } catch { /* a debug trace must never break the runtime */ }
}

/** Milliseconds since `start`, for duration fields. */
export const since = (start: number) => `${Date.now() - start}ms`;
