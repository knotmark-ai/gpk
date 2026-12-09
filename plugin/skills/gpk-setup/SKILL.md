---
name: gpk-setup
description: Use for GPK onboarding, readiness checks, reconnecting the knowledge base, updating preferences or template bindings, and whenever a GPK call reports onboarding required. Opens GPK's local browser console for backend connection, workspace setup and session retention settings.
---

# GPK Setup

## References (Load on Demand)

- **Core protocols:** [MCP guide](../../guides/mcp.md) and [conventions](../../knowledge/conventions.md)
- **Post-setup session catch-up (JIT):** Load [session ingestion](../../guides/session-ingestion.md) only when configuring or running Agent conversation retention.

## 1. Check Readiness

- Call `gpk_status` with `{ "include": ["setup", "grants"] }`:
  - **Already ready:** If `onboarding === "complete"` and `settings === "ready"`, report readiness (including any host setup tip from [MCP guide](../../guides/mcp.md)) or resume the user's original workflow.
  - **Invalid control file:** If `settings === "invalid"`, report which file under `controlRoot` failed validation so it can be repaired rather than overwritten blindly.

## 2. Open the Browser Console

- Backend credentials, workspace container creation/adoption, persisted container grants, and native templates are configured **exclusively in the browser** via `gpk_setup_open`:
  - Pass `{}` for initial onboarding, or `{ "view": "console" }` to inspect/reconfigure an existing workspace.
  - **URL safety:** Never fetch, open, or submit the returned one-time URL yourself; display it to the user if `opened` is `false`.
  - **User handoff:** Guide the user concisely to connect Craft, create or adopt the five GPK folders, and confirm language/timezone or session-retention options, then wait for confirmation without polling.

## 3. Verify & Update Preferences

- **Verify completion:** Re-run `gpk_status` (`{ "include": ["setup", "grants"] }`) and report `controlRoot`, layout health, active grants, and template bindings. Never claim completion while `onboarding === "required"`.
- **Update preferences:**
  - Use `gpk_preferences_update` (with `expected: settingsVersion` from `gpk_status`) for `contentLanguage`, `timezone`, `profileWiki`, `instructions`, `templates`, or `automaticIngestionEnabled`.
  - Use `gpk_setup_open` (`{ "view": "console" }`) for credential or folder-layout changes.
