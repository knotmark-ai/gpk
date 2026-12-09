import { serialQueue } from "../runtime/serial.js";
import type { Failure, Result } from "../domain/operation-types.js";
import type { SecretStore } from "./secret-store.js";
import { debug, since } from "../runtime/debug-log.js";

/**
 * GPK's unified Craft Space REST API v1 client (`https://connect.craft.do/links/<id>/api/v1`).
 *
 * One Craft "Connect All Documents" API connection covers space metadata, folders,
 * documents, blocks, Collections, schemas, views, Tasks, search and binary file uploads
 * (`POST /upload`). The capability URL and optional Bearer API key live exclusively in
 * `SecretStore` under `secretKey` — never in `settings.json`, tool outputs or debug logs.
 */
export type CraftApiCredentials = { url: string; key?: string };

export type UploadedAsset = { blockId: string; assetUrl: string };

export type UploadPosition =
  | { pageId: string; position?: "start" | "end" }
  | { siblingId: string; position: "before" | "after" }
  | { date: string; position?: "start" | "end" };

export type CraftSpace = { id: string; name: string; timezone: string };

export type ConnectionStatus = {
  endpoint: string;
  secretStore: string;
  registered: boolean;
  tokens: "none" | "stored" | "verified";
  /** Why the stored Craft API credentials failed verification; cleared on reconnect. */
  authorizationError?: string;
  space?: CraftSpace;
};

export type CraftConnectionOptions = {
  secretKey: string;
  secrets: SecretStore;
  /** Optional legacy secret keys (e.g. `gpk:craft-uploads:<id>`) checked when `secretKey` has no API credentials yet. */
  fallbackSecretKeys?: readonly string[];
  fetch?: typeof fetch;
  /** Minimum spacing between requests (ms); default 0 with sliding-window rate-limit protection. */
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

export interface CraftConnection {
  status(): Promise<ConnectionStatus>;
  /** Non-blocking local snapshot of stored credentials and any already-cached space metadata (no network probe). */
  peekStatus?(): Promise<ConnectionStatus>;
  /** Verify a Craft Space API v1 URL (+ optional key) against GET /connection, then persist in SecretStore. */
  connect(credentials: CraftApiCredentials, expectedSpaceId?: string): Promise<Result<CraftSpace>>;
  /** Remove stored Craft API credentials from SecretStore and clear cached space state. */
  disconnect(): Promise<Result<void>>;
  /** Execute a JSON REST v1 request relative to the API base (e.g. "/blocks?id=...", "/collections"). */
  request<T = unknown>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<Result<T>>;
  /** Upload binary file bytes via POST /upload. */
  upload(file: { bytes: Buffer; contentType: string; fileName: string }, target: UploadPosition | string): Promise<Result<UploadedAsset>>;
  /** Cached connection metadata for the authorized space. */
  space(): Promise<Result<CraftSpace>>;
  close(): Promise<void>;
}

export const DEFAULT_CRAFT_API_HOST = "https://connect.craft.do";

const CRAFT_LINK_URL = /^https:\/\/connect\.craft\.do\/links?\/[A-Za-z0-9_-]+\/api\/v1\/?$/;
const LOOPBACK_API_URL = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+(?:\/links?\/[A-Za-z0-9_-]+)?\/api\/v1\/?$/;
const MAX_429_RETRIES = 4;
const MAX_RETRY_DELAY_MS = 60_000;
const JSON_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 300_000;

function failure(code: Failure["code"], message: string, next: string): { ok: false; error: Failure } {
  return { ok: false, error: { code, message, affected: [], next } };
}

/** Normalize a valid Craft Space API v1 URL (stripping trailing slash), or return null. */
export function normalizeCraftApiUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!CRAFT_LINK_URL.test(trimmed) && !LOOPBACK_API_URL.test(trimmed)) return null;
  return trimmed.replace(/\/$/, "");
}

/** Mask the capability link ID so status surfaces and logs never expose the secret link path. */
export function maskCraftApiUrl(url: string | undefined | null): string {
  if (!url) return DEFAULT_CRAFT_API_HOST;
  return url.replace(/(\/links?\/)[A-Za-z0-9_-]+(\/api\/v1\b)/i, "$1***$2");
}

/** Parse a stored JSON secret into CraftApiCredentials; returns null for missing, malformed or legacy OAuth records. */
export function parseCraftApiCredentials(raw: string | null): CraftApiCredentials | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CraftApiCredentials>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.url !== "string") return null;
    const url = normalizeCraftApiUrl(parsed.url);
    if (!url) return null;
    const key = typeof parsed.key === "string" && parsed.key.trim() ? parsed.key.trim() : undefined;
    return key ? { url, key } : { url };
  } catch {
    return null;
  }
}

function extractErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as { message?: unknown; error?: unknown };
    if (typeof parsed?.message === "string" && parsed.message.trim()) return parsed.message.trim();
    if (typeof parsed?.error === "string" && parsed.error.trim()) return parsed.error.trim();
    if (parsed?.error && typeof parsed.error === "object" && "message" in parsed.error && typeof (parsed.error as { message?: unknown }).message === "string") {
      return ((parsed.error as { message: string }).message).trim();
    }
  } catch {
    // Plain text response body
  }
  return trimmed.slice(0, 300);
}

export function createCraftConnection(options: CraftConnectionOptions): CraftConnection {
  const doFetch = options.fetch ?? fetch;
  const intervalMs = options.intervalMs ?? 0;
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const authGate = serialQueue();

  let cachedCredentials: CraftApiCredentials | undefined = undefined;
  let spaceCache: CraftSpace | null = null;
  let authorizationError: string | null = null;
  let nextSlot = 0;
  let lowBudget = false;
  const slotTimes: number[] = [];

  async function loadCredentials(): Promise<CraftApiCredentials | null> {
    if (cachedCredentials !== undefined) return cachedCredentials;
    const primary = parseCraftApiCredentials(await options.secrets.read(options.secretKey).catch(() => null));
    if (primary) {
      cachedCredentials = primary;
      return primary;
    }
    for (const fallbackKey of options.fallbackSecretKeys ?? []) {
      if (fallbackKey === options.secretKey) continue;
      const fallback = parseCraftApiCredentials(await options.secrets.read(fallbackKey).catch(() => null));
      if (fallback) {
        cachedCredentials = fallback;
        return fallback;
      }
    }
    return null;
  }

  async function acquireSlot(): Promise<void> {
    const now = Date.now();
    while (slotTimes.length && now - slotTimes[0]! > 61_000) slotTimes.shift();
    const tenSecFloor = slotTimes.length >= 40 ? slotTimes[slotTimes.length - 40]! + 10_200 : 0;
    const minuteFloor = slotTimes.length >= 85 ? slotTimes[slotTimes.length - 85]! + 60_500 : 0;
    const earliest = Math.max(now, nextSlot, tenSecFloor, minuteFloor);
    const gap = Math.max(intervalMs, lowBudget ? 650 : 0);
    nextSlot = earliest + gap;
    slotTimes.push(earliest);
    if (earliest > now) await sleep(earliest - now);
  }

  function updateBudgetHeaders(headers: Headers): void {
    const remaining = Number(headers.get("x-ratelimit-remaining"));
    if (Number.isFinite(remaining)) lowBudget = remaining <= 15;
  }

  function buildHeaders(credentials: CraftApiCredentials, extra: Record<string, string>): Record<string, string> {
    return credentials.key ? { ...extra, authorization: `Bearer ${credentials.key}` } : extra;
  }

  function mapHttpFailure(status: number, method: string, cleanPath: string, rawBody: string, isReadOnly: boolean): { ok: false; error: Failure } {
    const detail = extractErrorDetail(rawBody);
    const suffix = detail ? `: ${detail}` : "";
    if (status === 401) {
      authorizationError = `HTTP 401 Unauthorized`;
      spaceCache = null;
      cachedCredentials = undefined;
      return failure(
        "unauthorized",
        `Craft rejected the API credentials on ${method} ${cleanPath} (HTTP 401)${suffix}.`,
        "Call gpk_setup_open and check the Craft API URL and optional API key in Configuration.",
      );
    }
    if (status === 403) {
      if (cleanPath === "/connection") {
        authorizationError = `HTTP 403 Forbidden`;
        spaceCache = null;
        cachedCredentials = undefined;
      }
      return failure(
        "unauthorized",
        `Craft refused ${method} ${cleanPath} (HTTP 403)${suffix}.`,
        "Ensure the Craft API connection uses 'Connect All Documents' with Read & Write permissions in gpk_setup_open.",
      );
    }
    if (status === 404) {
      if (cleanPath === "/connection") {
        authorizationError = `HTTP 404 Not Found`;
        spaceCache = null;
        cachedCredentials = undefined;
      }
      return failure(
        "not-found",
        `Craft returned HTTP 404 on ${method} ${cleanPath}${suffix}.`,
        cleanPath === "/connection"
          ? "Check the Craft API URL in gpk_setup_open; the API connection may have been deleted in Craft."
          : "Re-resolve or read the affected record back before retrying.",
      );
    }
    if (status === 400 || status === 422) {
      const isMissing = /not found|no such|does not exist/i.test(detail);
      return failure(
        isMissing ? "not-found" : "invalid",
        `Craft rejected ${method} ${cleanPath} (HTTP ${status})${suffix}.`,
        "Correct the request against the current record; nothing is known to have changed.",
      );
    }
    if (status === 429) {
      return failure(
        "unavailable",
        `Craft rate-limited ${method} ${cleanPath} (HTTP 429)${suffix}.`,
        "Wait a minute for the Craft space rate limit window to reset and retry.",
      );
    }
    return failure(
      "unavailable",
      `Craft answered HTTP ${status} on ${method} ${cleanPath}${suffix}.`,
      isReadOnly
        ? "Check network access to Craft and retry."
        : "Retry after reading the affected records back; the effect of an interrupted write is unknown.",
    );
  }

  async function sendWithCredentials(
    credentials: CraftApiCredentials,
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    init: { headers: Record<string, string>; body?: string | Uint8Array; timeoutMs: number },
  ): Promise<Result<{ status: number; text: string; headers: Headers }>> {
    const cleanPath = path.split("?")[0] || path;
    const isReadOnly = method === "GET";
    let rateLimited = 0;
    let serverRetried = false;
    const start = Date.now();

    for (;;) {
      await acquireSlot();
      let response: Response;
      try {
        response = await doFetch(`${credentials.url}${path}`, {
          method,
          headers: buildHeaders(credentials, init.headers),
          ...(init.body !== undefined ? { body: init.body } : {}),
          signal: AbortSignal.timeout(init.timeoutMs),
        });
      } catch (error) {
        if (isReadOnly && !serverRetried) {
          serverRetried = true;
          debug("craft", "network-retry", { method, path: cleanPath });
          await sleep(500);
          continue;
        }
        debug("craft", "network-failed", { method, path: cleanPath, took: since(start), error: error instanceof Error ? error.message : String(error) });
        return failure(
          "unavailable",
          `Craft API connection could not be reached (${method} ${cleanPath}).`,
          isReadOnly
            ? "Check network access to connect.craft.do and retry."
            : "Check network access and read the affected records back before retrying; the effect of an interrupted write is unknown.",
        );
      }

      updateBudgetHeaders(response.headers);

      if (response.status === 429 && rateLimited < MAX_429_RETRIES) {
        await response.body?.cancel().catch(() => undefined);
        const retryAfter = Number(response.headers.get("retry-after"));
        const rawDelay = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : 1000 * 2 ** rateLimited + Math.floor(Math.random() * 400);
        const delay = Math.min(MAX_RETRY_DELAY_MS, rawDelay);
        rateLimited++;
        debug("craft", "rate-limited", { method, path: cleanPath, attempt: rateLimited, waitMs: delay });
        await sleep(delay);
        continue;
      }

      const text = await response.text().catch(() => "");

      if (response.status >= 500 && isReadOnly && !serverRetried) {
        serverRetried = true;
        debug("craft", "server-error-retry", { method, path: cleanPath, status: response.status });
        await sleep(1000);
        continue;
      }

      if (!response.ok) {
        const mapped = mapHttpFailure(response.status, method, cleanPath, text, isReadOnly);
        debug("craft", isReadOnly ? "read-failed" : "write-failed", {
          method, path: cleanPath, status: response.status, took: since(start), code: mapped.error.code,
        });
        return mapped;
      }

      debug("craft", isReadOnly ? "read" : "write", {
        method, path: cleanPath, took: since(start), bytes: text.length,
        ...(rateLimited || serverRetried ? { retried: true } : {}),
      });
      return { ok: true, value: { status: response.status, text, headers: response.headers }, limits: [] };
    }
  }

  async function fetchSpaceWithCredentials(credentials: CraftApiCredentials): Promise<Result<CraftSpace>> {
    const sent = await sendWithCredentials(credentials, "GET", "/connection", {
      headers: { accept: "application/json" },
      timeoutMs: JSON_TIMEOUT_MS,
    });
    if (!sent.ok) return sent;
    try {
      const parsed = JSON.parse(sent.value.text) as { space?: Partial<CraftSpace> };
      const candidate = parsed?.space;
      if (
        !candidate ||
        typeof candidate.id !== "string" || !candidate.id.trim() ||
        typeof candidate.name !== "string" ||
        typeof candidate.timezone !== "string" || !candidate.timezone.trim()
      ) {
        throw new Error("Missing space fields");
      }
      new Intl.DateTimeFormat("en", { timeZone: candidate.timezone }).format();
      const resolved: CraftSpace = { id: candidate.id, name: candidate.name, timezone: candidate.timezone };
      return { ok: true, value: resolved, limits: [] };
    } catch {
      return failure("unavailable", "GET /connection returned an unexpected payload.", "Check that the URL points to a Craft Space API v1 connection.");
    }
  }

  const connection: CraftConnection = {
    async peekStatus(): Promise<ConnectionStatus> {
      const creds = await loadCredentials();
      const verified = Boolean(spaceCache && !authorizationError && creds);
      const tokens: ConnectionStatus["tokens"] = verified ? "verified" : creds ? "stored" : "none";
      return {
        endpoint: maskCraftApiUrl(creds?.url),
        secretStore: options.secrets.description,
        registered: Boolean(creds),
        tokens,
        ...(authorizationError ? { authorizationError } : {}),
        ...(verified && spaceCache ? { space: spaceCache } : {}),
      };
    },

    status: () => authGate(async () => {
      const creds = await loadCredentials();
      if (!creds) {
        spaceCache = null;
        return {
          endpoint: DEFAULT_CRAFT_API_HOST,
          secretStore: options.secrets.description,
          registered: false,
          tokens: "none",
          ...(authorizationError ? { authorizationError } : {}),
        };
      }
      if (!spaceCache || authorizationError !== null) {
        const probe = await fetchSpaceWithCredentials(creds);
        if (probe.ok) {
          spaceCache = probe.value;
          authorizationError = null;
        } else {
          spaceCache = null;
        }
      }
      const verified = Boolean(spaceCache && !authorizationError);
      return {
        endpoint: maskCraftApiUrl(creds.url),
        secretStore: options.secrets.description,
        registered: true,
        tokens: verified ? "verified" : "stored",
        ...(authorizationError ? { authorizationError } : {}),
        ...(verified && spaceCache ? { space: spaceCache } : {}),
      };
    }),

    connect: (input, expectedSpaceId) => authGate(async () => {
      const normalizedUrl = typeof input?.url === "string" ? normalizeCraftApiUrl(input.url) : null;
      if (!normalizedUrl) {
        return failure(
          "invalid",
          "The Craft API URL must look like https://connect.craft.do/links/…/api/v1.",
          "In Craft, open Imagine (or Connections) → API → Create New API Connection → Connect All Documents, and paste the API URL.",
        );
      }
      const cleanKey = typeof input.key === "string" && input.key.trim() ? input.key.trim() : undefined;
      const candidate: CraftApiCredentials = cleanKey ? { url: normalizedUrl, key: cleanKey } : { url: normalizedUrl };
      const verified = await fetchSpaceWithCredentials(candidate);
      if (!verified.ok) return verified;
      if (expectedSpaceId && expectedSpaceId.trim() && verified.value.id.toLowerCase() !== expectedSpaceId.trim().toLowerCase()) {
        return failure(
          "invalid",
          `This API connection belongs to a different Craft space ("${verified.value.name}").`,
          "Create the API connection inside the Craft space this GPK workspace is bound to.",
        );
      }
      try {
        await options.secrets.write(options.secretKey, JSON.stringify(candidate));
      } catch {
        return failure("unavailable", "The Craft API credentials could not be saved in the secret store.", "Check access to your system keychain or secret store and retry.");
      }
      for (const fallbackKey of options.fallbackSecretKeys ?? []) {
        if (fallbackKey !== options.secretKey) {
          await options.secrets.remove(fallbackKey).catch(() => undefined);
        }
      }
      cachedCredentials = candidate;
      spaceCache = verified.value;
      authorizationError = null;
      debug("craft", "connected", { space: verified.value.name, timezone: verified.value.timezone, keyProtected: Boolean(cleanKey) });
      return verified;
    }),

    disconnect: () => authGate(async () => {
      await options.secrets.remove(options.secretKey).catch(() => undefined);
      for (const fallbackKey of options.fallbackSecretKeys ?? []) {
        await options.secrets.remove(fallbackKey).catch(() => undefined);
      }
      cachedCredentials = undefined;
      spaceCache = null;
      authorizationError = null;
      debug("craft", "disconnected");
      return { ok: true, value: undefined, limits: [] };
    }),

    async space(): Promise<Result<CraftSpace>> {
      if (spaceCache) return { ok: true, value: spaceCache, limits: [] };
      return authGate(async () => {
        if (spaceCache) return { ok: true, value: spaceCache, limits: [] };
        const creds = await loadCredentials();
        if (!creds) {
          return failure(
            "unauthorized",
            "Craft is not connected yet.",
            "Call gpk_setup_open and connect your Craft 'Connect All Documents' API URL in the browser console.",
          );
        }
        const verified = await fetchSpaceWithCredentials(creds);
        if (verified.ok) {
          spaceCache = verified.value;
          authorizationError = null;
        }
        return verified;
      });
    },

    async request<T = unknown>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<Result<T>> {
      const creds = await loadCredentials();
      if (!creds) {
        return failure(
          "unauthorized",
          `Craft is not connected (${method} ${path.split("?")[0]}).`,
          "Call gpk_setup_open and connect your Craft 'Connect All Documents' API URL in the browser console.",
        );
      }
      const headers: Record<string, string> = { accept: "application/json" };
      let encodedBody: string | undefined;
      if (body !== undefined) {
        headers["content-type"] = "application/json";
        encodedBody = JSON.stringify(body);
      }
      const sent = await sendWithCredentials(creds, method, path, {
        headers,
        ...(encodedBody !== undefined ? { body: encodedBody } : {}),
        timeoutMs: JSON_TIMEOUT_MS,
      });
      if (!sent.ok) return sent;
      if (!sent.value.text.trim()) return { ok: true, value: {} as T, limits: [] };
      try {
        return { ok: true, value: JSON.parse(sent.value.text) as T, limits: [] };
      } catch {
        const isReadOnly = method === "GET";
        return failure(
          isReadOnly ? "unavailable" : "uncertain",
          `Craft returned a non-JSON payload on ${method} ${path.split("?")[0]}.`,
          isReadOnly ? "Retry the read." : "Read the affected record back before retrying; the write may have taken effect.",
        );
      }
    },

    async upload(file, target): Promise<Result<UploadedAsset>> {
      const creds = await loadCredentials();
      if (!creds) {
        return failure(
          "unavailable",
          "No Craft API connection is configured for uploading local files.",
          "Call gpk_setup_open and connect your Craft API URL in the browser console.",
        );
      }
      const normalizedTarget: UploadPosition = typeof target === "string"
        ? { pageId: target, position: "end" }
        : target;
      const query = new URLSearchParams();
      if ("pageId" in normalizedTarget) {
        query.set("position", normalizedTarget.position ?? "end");
        query.set("pageId", normalizedTarget.pageId);
      } else if ("siblingId" in normalizedTarget) {
        query.set("position", normalizedTarget.position);
        query.set("siblingId", normalizedTarget.siblingId);
      } else {
        query.set("position", normalizedTarget.position ?? "end");
        query.set("date", normalizedTarget.date);
      }
      query.set("fileName", file.fileName);

      const sent = await sendWithCredentials(creds, "POST", `/upload?${query.toString()}`, {
        headers: { "content-type": file.contentType, accept: "application/json" },
        body: new Uint8Array(file.bytes),
        timeoutMs: UPLOAD_TIMEOUT_MS,
      });
      if (!sent.ok) return sent;
      let parsed: Partial<UploadedAsset>;
      try {
        parsed = JSON.parse(sent.value.text) as Partial<UploadedAsset>;
      } catch {
        return failure("uncertain", `Craft accepted ${file.fileName} but its answer was unreadable.`, "Read the record back to see whether the file arrived before retrying.");
      }
      if (typeof parsed.blockId !== "string" || !parsed.blockId || typeof parsed.assetUrl !== "string" || !parsed.assetUrl) {
        return failure("uncertain", `Craft accepted ${file.fileName} without naming the new block.`, "Read the record back before retrying.");
      }
      return { ok: true, value: { blockId: parsed.blockId, assetUrl: parsed.assetUrl }, limits: [] };
    },

    async close(): Promise<void> {
      // Stateless HTTP REST client; nothing to tear down.
    },
  };

  return connection;
}
