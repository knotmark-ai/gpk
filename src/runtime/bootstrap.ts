import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createCraftAdapter, type CraftFilePolicy, type CraftKnowledgeAdapter } from "../adapters/craft.js";
import { createCraftConnection, DEFAULT_CRAFT_API_HOST, type CraftConnection } from "../adapters/craft-connection.js";
import { createLocalControlAdapter, resolveControlRoot } from "../adapters/local-control.js";
import { defaultSecretStore, type SecretStore } from "../adapters/secret-store.js";
import type { Failure, Result } from "../domain/operation-types.js";
import type { KnowledgeBackendConfiguration, KnowledgeLayout, UserControlPort, UserSettings } from "../domain/user-control-port.js";
import { createOperations, type KnowledgeBinding } from "./operations.js";
import { createOnboarding, type OnboardingOptions } from "../onboarding/server.js";
import { debug } from "./debug-log.js";
import { spawn } from "node:child_process";

/** Open a URL in the user's default browser; resolves false when no opener ran. */
export function openBrowser(url: string): Promise<boolean> {
  let parsed: URL;
  try {
    if (/[\s\r\n\0]/.test(url)) return Promise.resolve(false);
    parsed = new URL(url);
  } catch {
    return Promise.resolve(false);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return Promise.resolve(false);
  const safe = parsed.toString();
  const [command, args] = process.platform === "darwin" ? ["open", [safe]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", safe]]
    : ["xdg-open", [safe]];
  return new Promise(resolve => {
    try {
      const child = spawn(command, args as string[], { stdio: "ignore", detached: true });
      child.once("error", () => resolve(false));
      child.once("spawn", () => { child.unref(); resolve(true); });
    } catch { resolve(false); }
  });
}

/**
 * Instance bootstrap for the shared GPK service.
 *
 * The control root comes from the launch environment (`GPK_CONTROL_ROOT`, else
 * `~/.gpk`), never from tool arguments. The knowledge binding is resolved from the
 * active Settings backend on each use, so Setup can change it without a restart.
 * Craft is the only implemented adapter; its Space API v1 capability URL and optional
 * Bearer API key live in the host-neutral secret store under the configuration's
 * secret-reference key or a derived default key.
 */
export type BootstrapOptions = {
  env?: NodeJS.ProcessEnv;
  secrets?: SecretStore;
  createConnection?: typeof createCraftConnection;
  /** Opens the onboarding page; tests replace it so no browser starts. */
  openBrowser?: (url: string) => Promise<boolean>;
  service?: Pick<OnboardingOptions, "serviceInfo" | "exclusive">;
};

const DEFAULT_BACKEND_ID = "craft";

function failure(code: Failure["code"], message: string, next: string): Result<never> {
  return { ok: false, error: { code, message, affected: [], next } };
}

/**
 * The secret-store key used before Settings record one. It is derived from the control
 * root so two roots on one machine (two spaces, or a test root) never share a secret
 * entry; the default root keeps the plain form. Settings then record the key Setup used.
 */
export function defaultCredentialsRef(backendId: string, controlRoot: string, home: string | undefined): string {
  const suffix = controlRoot === resolveControlRoot({ HOME: home }) ? "" : `:${createHash("sha256").update(controlRoot).digest("hex").slice(0, 8)}`;
  return `gpk:craft:${backendId}${suffix}`;
}

export function bootstrap(options: BootstrapOptions = {}) {
  const env = options.env ?? process.env;
  const controlRoot = resolveControlRoot(env);
  const homeDir = env.HOME || os.homedir();
  const disallowedRoots = [
    path.join(homeDir, ".gpk-runtime"),
    path.join(homeDir, ".ssh"),
    path.join(homeDir, ".aws"),
    path.join(homeDir, ".gnupg"),
    "/etc",
    "/private/etc",
    "/var/root",
  ];
  const fileDisallowedRoots = [controlRoot, ...disallowedRoots];

  let secrets: SecretStore | null = options.secrets ?? null;
  const secretStore = () => (secrets ??= defaultSecretStore(controlRoot));
  const connections = new Map<string, { connection: CraftConnection; knowledge: CraftKnowledgeAdapter }>();

  /** Local file read policy from current Settings; read per body so page changes apply at once. */
  async function currentFiles(): Promise<Result<CraftFilePolicy>> {
    const settings = await control.settings.read();
    if (!settings.ok) return settings;
    if (settings.value === null) return { ok: true, value: { roots: [], disallowedRoots: fileDisallowedRoots }, limits: [] };
    const configuration = activeConfiguration(settings.value.value);
    if (!configuration.ok) return configuration;
    const roots = settings.value.value.files.roots;
    return {
      ok: true,
      value: { roots, ...(roots.length === 0 ? { unrestricted: true } : {}), disallowedRoots: fileDisallowedRoots },
      limits: [],
    };
  }

  /** The active layout from current Settings, read on demand so Setup changes apply without restart. */
  async function currentLayout(): Promise<Result<KnowledgeLayout["locations"] | null>> {
    const settings = await control.settings.read();
    if (!settings.ok) return settings;
    if (settings.value === null) return { ok: true, value: null, limits: [] };
    const configuration = activeConfiguration(settings.value.value);
    return configuration.ok ? { ok: true, value: configuration.value.layout.locations, limits: [] } : configuration;
  }

  async function currentMetadataLanguage(): Promise<"en" | "zh-CN"> {
    const settings = await control.settings.read();
    if (!settings.ok || settings.value === null) return "en";
    return settings.value.value.preferences.metadataLanguage === "zh-CN" ? "zh-CN" : "en";
  }

  function bind(backendId: string, secretKey?: string, fallbackSecretKeys?: readonly string[]): KnowledgeBinding {
    const resolvedSecretKey = secretKey ?? defaultCredentialsRef(backendId, controlRoot, env.HOME);
    const fallbacks = [...new Set((fallbackSecretKeys ?? []).filter(k => k && k !== resolvedSecretKey))];
    const key = `${backendId}|${resolvedSecretKey}|${fallbacks.join(",")}`;
    let bound = connections.get(key);
    if (!bound) {
      const store = secretStore();
      const rawConnection = (options.createConnection ?? createCraftConnection)({
        secretKey: resolvedSecretKey,
        secrets: store,
        ...(fallbacks.length ? { fallbackSecretKeys: fallbacks } : {}),
      });
      const connection: CraftConnection = {
        ...rawConnection,
        async space() {
          const actual = await rawConnection.space();
          if (!actual.ok) return actual;
          const settings = await control.settings.read();
          if (!settings.ok) return settings;
          const timezone = settings.value?.value.preferences.timezone ?? actual.value.timezone;
          try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format(); }
          catch { return failure("invalid", "The configured timezone is not a usable IANA timezone.", "Correct the timezone in the GPK Configuration console (gpk open)."); }
          return { ok: true, value: { ...actual.value, timezone }, limits: actual.limits };
        },
      };
      debug("runtime", "bind", { backendId, endpoint: DEFAULT_CRAFT_API_HOST, secretKey: resolvedSecretKey, secretStore: store.description });
      bound = { connection, knowledge: createCraftAdapter({ connection, backendId, controlRoot, layout: currentLayout, metadataLanguage: currentMetadataLanguage, files: currentFiles }) };
      connections.set(key, bound);
    }
    return {
      backendId,
      adapter: "craft",
      endpoint: DEFAULT_CRAFT_API_HOST,
      secretKey: resolvedSecretKey,
      connection: bound.connection,
      knowledge: bound.knowledge,
    };
  }

  // Grants may name any port operation; the capability inventory lists them without I/O.
  const knownOperations = async () => {
    const inventory = await bind(DEFAULT_BACKEND_ID).knowledge.capabilities();
    return inventory.ok ? Object.keys(inventory.value).filter(key => !key.includes(".query.")) : [];
  };
  const control: UserControlPort = createLocalControlAdapter({ root: controlRoot, knownOperations });

  function activeConfiguration(settings: UserSettings): Result<KnowledgeBackendConfiguration> {
    const configuration = settings.knowledgeBackend.configurations.find(entry => entry.id === settings.knowledgeBackend.activeId);
    if (!configuration) return failure("invalid", "Settings select a backend configuration that does not exist.", "Repair settings.json or rerun Setup.");
    if (configuration.adapter !== "craft") return failure("unsupported", `Backend adapter ${configuration.adapter} is not implemented.`, "Select a craft backend configuration.");
    const connection = configuration.connection;
    if (connection.kind === "api") {
      if (connection.endpoint.kind !== "secret-reference") {
        return failure("unsupported", "Craft API connections carry a capability URL and must use a secret-reference endpoint.", "Reconnect Craft in the GPK console (gpk_setup_open).");
      }
      return { ok: true, value: configuration, limits: [] };
    }
    // Accept pre-cutover Craft HTTP MCP configurations so existing control roots upgrade cleanly.
    if (connection.kind === "mcp" && connection.transport === "http" && connection.endpoint.kind === "public-url") {
      return { ok: true, value: configuration, limits: [] };
    }
    return failure("unsupported", "Only Craft Space API connections are implemented for Craft.", "Configure connection.kind api with a secret-reference endpoint, or reopen GPK setup.");
  }

  /** The active backend from Settings; knowledge operations require it. */
  async function binding(): Promise<Result<KnowledgeBinding>> {
    const settings = await control.settings.read();
    if (!settings.ok) return settings;
    if (settings.value === null) return failure("unavailable", `GPK is not set up in ${controlRoot}.`, "Call gpk_setup_open and let the user finish onboarding in the browser.");
    // Settings are validated at the storage boundary; this guard keeps any shape it
    // missed a normalized failure instead of an exception escaping to the tool call.
    try {
      const configuration = activeConfiguration(settings.value.value);
      if (!configuration.ok) return configuration;
      const config = configuration.value;
      const conn = config.connection;
      const secretKey = conn.kind === "api" && conn.endpoint.kind === "secret-reference"
        ? conn.endpoint.ref
        : (conn as { credentialsRef?: string }).credentialsRef ?? defaultCredentialsRef(config.id, controlRoot, env.HOME);
      const legacyUploadKey = defaultCredentialsRef(config.id, controlRoot, env.HOME).replace(/^gpk:craft:/, "gpk:craft-uploads:");
      const fallbacks = [config.uploads?.endpoint.ref, legacyUploadKey].filter((k): k is string => Boolean(k));
      return { ok: true, value: bind(config.id, secretKey, fallbacks), limits: [] };
    } catch {
      return failure("invalid", "The active backend configuration in settings.json cannot be used.", "Repair settings.json by hand or reopen GPK setup.");
    }
  }

  /** Setup and diagnostics work before Settings exist, on the default Craft binding. */
  async function setupBinding(): Promise<Result<KnowledgeBinding>> {
    const settings = await control.settings.read();
    if (settings.ok && settings.value !== null) return binding();
    if (!settings.ok && settings.error.code !== "invalid") return settings;
    const legacyUploadKey = defaultCredentialsRef(DEFAULT_BACKEND_ID, controlRoot, env.HOME).replace(/^gpk:craft:/, "gpk:craft-uploads:");
    return {
      ok: true,
      value: bind(DEFAULT_BACKEND_ID, undefined, [legacyUploadKey]),
      limits: settings.ok ? [] : ["Settings are invalid; the default Craft connection is used for diagnostics only."],
    };
  }

  const operations = createOperations({ controlRoot, homeDir, control, binding, setupBinding, disallowedRoots });
  const onboarding = createOnboarding({ operations, env, ...options.service, openBrowser: options.openBrowser ?? openBrowser });
  return {
    operations,
    onboarding,
    async close() {
      await operations.closeSessions();
      await onboarding.close();
      await Promise.all([...connections.values()].map(entry => entry.connection.close().catch(() => undefined)));
    },
  };
}
