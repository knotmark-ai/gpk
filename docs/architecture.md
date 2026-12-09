# Architecture

[中文说明](architecture.zh-CN.md)

This page starts with GPK's logical architecture: entry routing, Skills/workflows,
the domain model, storage ports and adapters. Component implementation follows separately,
covering runtime binding, connections, operations and host integration. The
[README](../README.md#current-support) remains the sole statement of current
support. Implementation examples are design illustrations, not an installed tool
inventory.

The design targets one person using Codex, Claude Code or Antigravity with Craft for knowledge
and an explicitly selected local `.gpk` directory for User Control. GPK keeps
meaning independent of both client and store, uses current user-owned records,
and shares deterministic rules across workflows. It requires neither
a new editor nor a central knowledge mirror, hosted GPK service or GPK scheduler.
One per-user localhost service owns the MCP tools and Craft connections. Desktop hosts use
its Streamable HTTP endpoint directly or through a bundled stdio bridge.


## Overall architecture

Skills are GPK's business core. A host Hook loads shared routing rules into the
Agent's context; the Agent uses those rules to select the appropriate Skill for
the user's intent. Explicit Skill invocation enters the same business core
directly. Skills compose knowledge and user-control operations defined by ports;
concrete adapters implement those contracts for the selected stores.

```mermaid
flowchart TD
    Hook[Host Hook] -->|load shared routing rules| Route[Agent selects a Skill]
    Intent[User intent] --> Route
    Route --> Skill[Skill / workflow]
    Explicit[Explicit Skill invocation] --> Skill
    Skill --> KB[KnowledgeBackendPort]
    Skill --> Control[UserControlPort]
    KB --> KA[Knowledge backend adapter]
    Control --> CA[User control adapter]
    KA --> Knowledge[Replaceable knowledge backend]
    CA --> Resources[Selected user control store]
```

These arrows describe logical use, not process or protocol hops. The domain model
supplies the vocabulary and rules used by Skills, ports and implementations. A
workflow asks for Projects, Sources or Wiki revisions; selecting a different
conforming backend changes how those operations are fulfilled, not their meaning.
Backend products, transports and executable entrypoints belong to the
[component implementation](#component-implementation) below.

### Entry routing and the Skill core

The entry Hook is a small host binding: load the shared routing policy at session
start or context restoration, and provide a short routing checkpoint on a new
user message where the host supports it. The Agent interprets intent and loads
the selected Skill. The Hook does not classify natural language in a separate
process, run business workflows or access the knowledge backend merely to route.

Keep one shared routing policy, loaded before business Skills. Host integrations
deliver that policy through their supported instruction/Hook facilities; they
do not maintain separate intent tables. The
[shared routing policy](../plugin/rules/routing.md) owns selection and transition
behavior. Both Hooks and the manual `gpk` entry read it; the loader and policy are
packaged together as described in [entry Hook loading](plugin-runtime.md#entry-hook-loading).

Setup, Ingest, Plan, Work and Review own business judgments and workflow
composition. `gpk` remains the explanation, query and explicit fallback entrypoint;
automatic routing need not load it before every business Skill. Tool bindings,
operation handlers and adapters provide callable operations under the Skills.
They do not become another workflow engine or duplicate the Agent's judgments.

Routing bootstrap and connection bootstrap have different purposes. Loading
instructions needs no backend connection; a selected workflow resolves current
resources and access only as its work requires. An explicit request remains
usable without a Hook, and a host with different Hook facilities needs its own
validated binding. See [Hook integration](#hooks-and-execution-triggers) for
delivery boundaries and the [README](../README.md#current-support) for support.

### Example: ingest a URL

For "ingest this URL", the Agent uses the loaded routing rules to select the
Ingest Skill, or enters it through an explicit invocation. It obtains the input,
reads relevant current knowledge through `KnowledgeBackendPort`, interprets how
the material should be used and applies authorized Source, Wiki, Project or Task
changes through that same contract. `UserControlPort` supplies relevant current
preferences and grants. The Skill reports actual retained/integrated results and
any limits; the backend implementation handles physical storage.

Fetching an external URL uses an available source reader/host capability; reading
or changing retained knowledge uses the knowledge port. A port does not imply a
web reader. Neither step requires the user to invoke a GPK CLI. The complete
judgment and routing rules belong to the [Ingest workflow](workflow-design.md#ingest).

## Core components

| Component | Responsibility and boundary |
|---|---|
| Entry Hooks and routing policy | Load shared selection rules and refresh the routing checkpoint; the Agent chooses a Skill without executing business operations in the Hook. |
| Skills and workflows | Interpret intent and current context; assess relevance, outcomes and capacity; compose Setup, Ingest, Plan, Work and Review through domain operations. |
| Domain model | Define entities, relationships, states and invariants shared by all workflows and backends. |
| KnowledgeBackendPort | Describe workspace setup, backend templates, and retrieval/persistence of domain records and links, with explicit coverage and effects. |
| UserControlPort | Access typed Settings (preferences, backend connections, layout, template bindings, ingestion policy), separately approved grants, and local per-workspace processing checkpoints. |
| Backend adapters | Implement the ports for selected stores while preserving domain meaning, current user content and declared capability limits. |
| Host facilities | Execute the Agent, load Skills, expose tools and provide interaction, source access and supported execution triggers. |

Skills own semantic judgment; deterministic code checks facts and effects that it
can establish. Ports define needed capabilities, and adapters implement them.
See [storage ports](storage-contracts.md#public-contracts) for the contract map.
Executable modules are an implementation of these responsibilities, not additional
conceptual layers the user must navigate.

## Domain model in the runtime

The [domain model](../plugin/knowledge/domain-model.md) owns definitions,
relationships, lifecycle transitions and operation invariants. The diagram below
shows the relationships that runtime operations must preserve, not a storage schema.

```mermaid
flowchart LR
    Area[Area] -->|primary Area for each Project| Project[Project]
    Project -->|optional primary Project for each Task| Task[Task]
    Project ---|context and evidence| Source[Source]
    Project ---|reusable understanding| Wiki[Wiki]
    Source ---|evidence for explanations| Wiki
    Source ---|citations and variants| Source
    Wiki ---|related explanations| Wiki
    Project -->|producer when applicable| Output[Output]
    Task -->|producer when applicable| Output
```

A Project has one primary Area and can relate to others; a Task has at most one
primary Project and can stand alone. Evidence/context links are many-to-many.
Outputs can also have independent purposes. Physical placement does not determine
these relationships. Objective/KRs are Project content; there is no separate Goal
entity. Capture surfaces, Project material, links and processing checkpoints are
supporting operations; Focus and Full Plan are views.

These choices shape implementation:

- [Domain types](../src/domain/entities.ts) provide typed references and state
  vocabularies. Adapters resolve a reference's kind, scope and existence rather
  than merely casting a provider ID. Read projections do not replace whole native
  documents or discard unknown content.
- Each entity declares its own operations and can evolve independently; see
  [knowledge operation contracts](storage-contracts.md#3-knowledge-backend-port).
- Area, Project and Task have their own lifecycle rules. Source, Wiki and Output
  have no universal lifecycle. The canonical transition table stays in the domain model.
- State meaning, storage encoding and query strategy are separate. A readable
  state tag does not prove a native state filter. Queries disclose actual scope,
  predicates and coverage through the [storage contracts](storage-contracts.md).
- Semantic decisions remain with the Agent/user; code verifies their required
  current facts and operation preconditions. A legal state transition alone is
  neither authorization nor evidence of a completed outcome.

## Component implementation

The following choices explain how the logical architecture runs in the initial
integration. They can evolve without changing the Skill-to-port dependency or
the domain model. Craft is the first knowledge-backend target; local `.gpk` files
are the first User Control target. Further provider
support requires its own adapter and conformance evidence.

### Runtime responsibilities

| Responsibility | Implementation boundary |
|---|---|
| Tool binding | Translate host tool input into a shared operation request and preserve its result; the initial binding uses MCP. |
| Routing bootstrap | Load the shared Agent routing policy through a supported host Hook/instruction binding; refresh a small checkpoint when appropriate. |
| Connection bootstrap | Resolve connection configuration and the minimal control locator; establish access and construct scoped adapters before control resources necessarily exist. |
| Operation handlers | Coordinate fresh reads, current grants, capabilities, domain checks, persistence and verification for a bounded operation. |
| Validation and resource lookup | Enforce deterministic rules and resolve current context/templates as an operation needs them. Semantic drafting and judgments remain with the Agent; native rendering belongs to adapters. |
| Provider adapter and transport | Implement port operations, encode native content and manage local filesystem access or authorized downstream MCP/API calls. |
| Platform integration | Load tools, routing instructions and Skills, obtain user input and translate supported host hooks/runner events into workflow intent. |

These responsibilities need not become separate modules, classes or services.
Start with one working MCP operation and its concrete local-control or Craft adapter; keep simple checks
and lookups with that operation. Extract helpers when implemented callers share
the same rule. Domain entities and operation inputs stay independently declared,
as described in the [contract map](storage-contracts.md#public-contracts). A generic
workflow engine, dynamic registry, event bus or new Harness port has no current consumer. See
[adapter development](adapters/README.md) for provider implementation guidance.

### Where the adapter runs

The local service owns the shared executable operations, adapters and HTTP binding.
A callable implementation is needed to execute the TypeScript contracts. The
invocation protocol and deployment location do not belong in the domain model.

The MCP binding exposes a 28-tool Agent BFF facade to the Agent; shared handlers in
`src/runtime/operations.ts` call `KnowledgeBackendPort` and `UserControlPort` without
importing concrete adapter classes, and connection bootstrap supplies concrete adapters.
The logical Skill → Port arrow does not mean Markdown directly invokes a TypeScript
interface. Tool names and schemas become public contracts in TypeScript with their
actual implementation; port declarations alone do not register tools. See
[current support](../README.md#current-support) and the actual
[runtime layout](plugin-runtime.md#executable-and-hook-integration).

An MCP Server may remain alive while its host connection is active. Its lifetime
does not make cached preferences, grants or domain records authoritative. It
resolves current facts through the selected connection and control authority.
Facing the host, it is a Server; calling Craft, it is a Client with its own
connection and authorization. A separately configured API transport is another
provider implementation route, validated independently.

MCP hosts manage separate client connections to servers; GPK cannot assume access
to another plugin's tools or authenticated connection merely because both plugins
are installed. Explicit host bridging can be integrated where supported and
validated. This follows the [MCP connection architecture](https://modelcontextprotocol.io/docs/learn/architecture)
and [server isolation principles](https://modelcontextprotocol.io/specification/2025-11-25/architecture).
Official [MCP SDKs](https://modelcontextprotocol.io/docs/sdk) provide both client
and server building blocks; composing them is GPK's implementation responsibility.

Manifests load tool surfaces separately from Skills. Entry-level tool permission
does not grant every downstream mutation. Shared operation grants and effective
provider permissions constrain each call. See [plugin loading](plugin-runtime.md).

### Shared local service

A host starts its bundled stdio bridge or connects directly to the authenticated loopback
`/mcp` endpoint. The bridge discovers the service through a private per-user registry,
checks its response to a random challenge and serializes cold starts under a filesystem lock.
The service executable lives outside the plugin cache. Exiting a host closes its bridge.
The service prefers port 46321 and discovers a free port when that port is occupied.

```mermaid
flowchart LR
    A["Codex, Claude Code or Antigravity"] --> B[stdio bridge]
    B --> H[Loopback Streamable HTTP]
    C[HTTP client] --> H
    H --> R[Runtime for the approved control root]
    R --> K[Craft connection]
    R --> F[Local User Control]
```

A trusted launcher binds the selected control root to a private instance credential.
Tool inputs cannot choose another root. Each instance owns a Craft connection, Setup listener
and operation queue. A competing GPK write checks its expected version after the preceding
operation finishes. Native Craft edits can still race with a GPK write. The console’s
Configuration page manages Craft Space API connection, workspace setup,
automatic session retention and writing/time preferences.

### Startup and operation sequence

Discovery below is conceptual: the SDK handles the protocol version actually
supported by each client. The sequence does not require a particular handshake.

```mermaid
sequenceDiagram
    participant Host as Agent host and MCP Client
    participant Agent as Agent following Skill
    participant GPK as shared GPK service
    participant Control as Selected User Control
    participant KB as Craft backend
    Host->>GPK: Discover service and bind approved instance
    GPK-->>Host: Expose implemented tools through supported MCP protocol
    Host->>Agent: Load Skill instructions and available tool surface
    Agent->>Host: Request a bounded operation
    Host->>GPK: MCP tool call
    GPK->>Control: Read current Settings, template bindings, grants and checkpoints as needed
    Control-->>GPK: Current scoped resources or explicit failure
    opt Operation needs knowledge access
        GPK->>KB: Read current facts and declared capabilities
        KB-->>GPK: Facts, coverage and revision limits
    end
    alt Authorized write with valid preconditions
        GPK->>KB: Apply bounded change through adapter
        GPK->>KB: Read back and verify actual effects
        KB-->>GPK: Verified, partial or uncertain outcome
    else Read-only or blocked operation
        Note over GPK: No mutation; preserve coverage or failure meaning
    end
    GPK-->>Host: Shared operation result mapped to tool response
    Host-->>Agent: Result, limits and recovery information
    Agent-->>Host: Continue Skill or ask user about unresolved decisions
```

Setup's control writes use the control adapter and their own readback. They are
not an atomic transaction with Craft changes; the sequence depicts a knowledge
write for brevity. Conversational confirmation alone is not a trusted grant.

### Future extension: Streamable HTTP

HTTP is an alternative **GPK-facing binding**, not a different Craft adapter or
a requirement to build a new Agent harness. For mobile operation independent of
an online desktop, the tool service must run in a reachable independent deployment.
A localhost HTTP endpoint alone does not provide that outcome.

```mermaid
flowchart TB
    Desktop[Desktop Agent host with shared Skills and MCP Client]
    Mobile[Supported mobile Agent host with shared Skills and MCP Client]
    subgraph Service[Independently deployed GPK service]
        HTTP[HTTPS MCP endpoint and request authentication]
        Bind[Same tool contracts and registration]
        Scope[Verified caller to approved instance and secret bindings]
        Ops[Same shared operation handlers]
        KP[KnowledgeBackendPort] --> KA[Craft adapter and authorized Space REST API client]
        CP[UserControlPort] --> CA[Selected control adapter]
        HTTP --> Bind --> Ops
        HTTP --> Scope -->|scoped dependencies| Ops
        Ops --> KP
        Ops --> CP
    end
    Runtime[Deployment runtime manages service lifetime] --> HTTP
    Desktop -->|authenticated Streamable HTTP| HTTP
    Mobile -->|authenticated Streamable HTTP| HTTP
    CA --> Store[One durable server-accessible control authority]
    KA -->|separate backend authorization| Craft[Same Craft knowledge authority]
```

This is a future deployment target, not a claim that a particular mobile app
loads GPK Skills or can read desktop conversation files. Host integration and
source acquisition require separate evidence. GPK still supplies operations;
the user's Agent executes semantic workflows, not an LLM embedded in this service.

| Boundary | Local service | Remote service |
|---|---|---|
| Process lifecycle | Independent per-user daemon with optional host bridges | Deployment runtime manages an independent service |
| MCP entrypoint | Loopback Streamable HTTP with an optional stdio bridge | Streamable HTTP endpoint, with protocol compatibility checks |
| Caller scope | Trusted approved launch context and current operation grants | Validated request identity mapped server-side to an approved instance; current grants still apply |
| Shared behavior | Tool schemas, handlers, domain rules and storage ports | Reuse unchanged semantics and shared acceptance fixtures |
| Control authority | One explicitly selected desktop `.gpk` root | One durable server-accessible store; a single-user deployment can reuse the file adapter on a persistent volume |
| Craft access | Adapter's own authorized client on the desktop | Same adapter, with service-side backend access and secrets; no inherited desktop login |
| Agent facilities | Client-side Skills, Hooks, readers and native scheduling | Remain client-specific; HTTP does not transfer host capabilities |

The extension seam is ordinary dependency injection: a transport entrypoint
obtains a **trusted, bounded execution scope**, constructs the selected adapters
and invokes the same tool registration and shared operations. Local paths,
authentication tokens, SDK request objects and protocol session state do not enter
domain requests. Do not accept a model-supplied user ID, grant or root as proof of
authority. Concrete TypeScript signatures are defined with the first working
consumer, not duplicated as new speculative ports in this document.

Use the official [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
for protocol handling and select/pin a version after verifying the supported desktop hosts.
Protocol revisions, SDK major versions and JSON-RPC 2.0 are distinct. The
[2026-07-28 MCP revision](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
introduces a stateless core, but host uptake must be tested; neither compatibility
state nor a long-lived process may become GPK's fact or grant store. The MCP
transport is [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http),
not a new proprietary REST domain API or the deprecated HTTP+SSE transport.

### Migration and implementation boundary

Remote deployment extends the local service. Before enabling it:

1. Run the same handler fixtures against the deployed service, including partial and uncertain effects.
2. Authenticate requests and validate endpoint/origin exposure before selecting
   an instance. Verify tokens and resource scope on each request, not client
   metadata or a remembered connection. An authentication service may be external;
   a custom GPK account system is not required. See
   [remote MCP authentication](https://developers.openai.com/plugins/build/auth).
3. Select durable service-accessible User Control and rebind secrets/backend
   authorization in that execution environment. A persistent server `.gpk` volume
   can reuse the file adapter; a service/database adapter is needed only when the
   deployment actually requires it. Ephemeral server disks cannot be the authority.
4. Preview, transfer, verify and explicitly cut over control resources and client
   locators to one authority. Re-evaluate grants and secret references. Do not
   silently fall back to local control, keep two independent writers or add hidden
   synchronization. Craft facts stay in Craft; no knowledge mirror migration.
5. Test independent restart, changed/revoked access, caller isolation, concurrent
   edits, request interruption and retry through actual desktop/mobile clients.
   Inspect retained effects before retrying; stateless transport is not exactly-once
   execution. Unsupported safe overlap must remain explicit.

Remote work includes public endpoint deployment, remote
authentication integration, multi-user service, cloud synchronization and a GPK
Agent/scheduler. The local service binds to loopback. The
[acceptance inventory](conformance-scenarios.md#implementation-acceptance) owns
the desktop and future remote verification cases; the
[roadmap](roadmap.md) owns product delivery milestones.

### Optional CLI

The bundled CLI opens the control console, reports status, discovers the instance’s HTTP configuration and stops the service. See [installation and commands](getting-started.md#open-the-local-service). Skills call the MCP tools directly.

## Setup and connection lifecycle

**Onboarding surface (decision of 2026-10-12).** Setup is a web page, not a
conversation. `gpk_setup_open` starts a server on `127.0.0.1` inside the
runtime process (`src/onboarding/`) and opens the page in the user's browser.
The console shares one navigation shell across **Status**, **Configuration** and
**MCP & Skills** (Skill-to-MCP visual explorer and structured tool parameters).
Craft Space API connection (`Connect All Documents`), workspace selection and
full non-destructive container grant persistence share this page.
Returning users can inspect that layout, update or disconnect the Craft API
connection, configure automatic session retention and update writing preferences.

- **Consent stays with the user.** No MCP tool writes grants or runs layout
  establishment; the Agent can open the page but cannot confirm it. A grant
  the page submits must be a subset of the proposal, so the page cannot widen
  authority either.
- **Onboarding gates everything.** Until Settings exist and at least one
  grant is persisted, runtime status reports `onboarding: required` and every
  knowledge operation, reads included, fails `unavailable` with a `next` step
  naming `gpk_setup_open`. Only the capability inventory, which reads no
  records, stays available.
- **Loopback hardening.** Any website can send requests to `127.0.0.1`, so
  the server checks Host against DNS rebinding, requires a session cookie on
  every request, requires a same-origin `Origin` and `Sec-Fetch-Site` on writes,
  accepts only JSON bodies, and stops after 30 idle minutes or with the runtime.
- **The Agent holds no confirming credential.** `gpk_setup_open` mints a
  one-time launch token and gives the URL to the browser; the first load trades
  it for an HttpOnly, SameSite=Lax session cookie and the URL stops working.
  The tool result carries the URL only when no browser could be opened. If an
  Agent spends that URL, the user's link shows as expired, so misuse is
  visible. Residual risk, accepted: a process running with the user's local
  privileges can forge browser headers or edit `grants.json` directly, so no
  loopback design proves that a human clicked. The boundary is that GPK never
  hands the Agent a credential or a tool that confirms.
- **Remote deployment.** The page's handlers call `Operations` only, so a
  remote GPK serves the same page behind an authenticated session instead of
  the loopback launch token.
- **A space used before (decision of 2026-10-15, updated 2026-11-23).** Settings, grants,
  checkpoints and setup/workspace logs live locally under the selected `.gpk` root so
  user Craft folders stay free of system documents. On the same machine, `<controlRoot>/workspaces/`
  records the workspace's folder IDs, namespace, metadata language, template bindings and
  interrupted-setup progress. When no Settings or local workspace logs exist (e.g. a new machine),
  inspection discovers existing folder-browsable GPK workspaces by matching `Areas` and `Projects`
  folders (with lifecycle subfolders) at top level or inside a shared namespace folder, skipping trash.
  The page offers to continue with the workspace it finds; continuing reuses every existing folder
  by ID, creates nothing duplicate in Craft, and persists the local workspace grants on that machine
  (`grants.json` never leaves the machine).
- **Languages.** Reply in the conversation language by default. `preferences.contentLanguage`
  (null by default) optionally pins newly authored record bodies to a chosen language
  (otherwise following the conversation and current record language). Preserve original
  titles, quotations and user-authored content. The workspace's `metadataLanguage`
  controls folder, lifecycle subfolder and template names. Schema keys, state values and task tags use English.

Setup selects local control before establishing knowledge-backend access. Installing
a separate Craft MCP plugin in the host is not required: GPK connects directly to
Craft's official Space REST API (`Connect All Documents`) using its own stored
secret reference; any host-held Craft MCP connector session remains separate and is
never implicitly scraped or transferred.
The actual connection's authentication and capabilities are verified against `GET /connection`.

Connection bootstrap follows this sequence:

1. **Select and inspect local control.** Resolve the explicit instance and stable
   `.gpk` root; verify authorized filesystem access and read existing Settings.
   Do not scan the machine, select a parent directory implicitly or create one
   control store per Project/client. The root is not a plugin-install/cache directory.
   Confirmed never-initialized Settings permits a proposal; known missing, invalid
   or inaccessible resources require recovery, not defaults or another authority.
2. **Select the knowledge connection route.** Use the existing active configuration
   or the user's first-use choice. For Craft, the verified route is Craft's official
   Space REST API v1 (`Connect All Documents`): the user pastes the capability URL
   (`https://connect.craft.do/links/<id>/api/v1`) and optional Bearer API key in the
   browser console; GPK verifies space identity via `GET /connection`, stores the
   credentials exclusively in the host-neutral secret store, and records a
   `secret-reference` `api` connection in `settings.json`. Do not scrape another
   plugin's token files or reuse the host connector's session.
3. **Authenticate once per instance.** The first Setup verifies and stores the
   Craft Space API credentials; later process starts reuse the stored secret
   across Claude Code, Codex and Antigravity without re-entry, covering both
   structured domain operations and binary file uploads (`POST /upload`) on one
   connection. Deleting or rotating the connection in Craft takes effect immediately.
4. **Verify backend access.** Establish the protocol connection, inspect actual operations,
   resolve provider/space identity from connection metadata and verify a scoped
   read. Record limitations; a readable connection does not prove write support
   or complete workspace access. Any write probe requires its own bounded
   authorization. See the [Craft mapping](adapters/craft.md) for the dated evidence.
5. **Save bootstrap and complete business Setup.** User-side host/local bootstrap
   keeps the selected control locator and host secret/profile bindings. It is
   not a second Settings database. Credential-bearing URLs remain secret references.
   All exposed runtime bindings reuse that seed; an optional CLI needs no second setup.
   Verify the selected layout and resources before initializing/updating typed
   Settings. Adopt only requested personal templates under the
   [Setup workflow contract](workflow-design.md#setup), then read back the results.
   Local control and Craft writes are independent effects. Connecting alone does
   not create templates, migrate content, activate work or register a timer.
6. **Report separate readiness.** Distinguish transport access, selected control
   authority and operation capabilities. After partial failure, retain valid
   connection configuration and recover resources; do not report the instance
   fully configured or recreate resources blindly.

Before control resources exist, the current user/host authorization can permit
the bounded initial Setup operations. It is not a fabricated persistent grant or
blanket permission for later work; subsequent operations use current authorization
and the selected control authority. The provider authorizes GPK's dedicated Craft API connection, not the host's
connector: Craft lists GPK's API connection independently of Claude Code's,
Codex's or Antigravity's connectors. One GPK instance holds one secret entry in a
host-neutral secret store on the machine and keyed by instance, so a process
launched by any supported harness reuses the same connection without a second
configuration step.
The [storage contracts](storage-contracts.md#4-user-control-port) define the
three authorization layers and the grant resolution rule that every knowledge
mutation follows.

Normal calls reuse the selected configuration. Credential refresh follows the
chosen provider mechanism; revoked or expired access stops dependent operations
and requests reconnection when needed. Repeated Setup verifies and changes the
selected configuration instead of resetting the instance. Missing access to a
known control store is an error, not evidence of a new installation.

Bootstrap supplies the selected local root before reading User Control. The
[local control mapping](adapters/local-control.md) owns file layout and scope.
Settings owns backend configurations and safe MCP/API descriptions; sensitive
endpoint/credential contents stay in host secret facilities under logical references.
Bootstrap is only the access seed for control. Settings, template bindings, grants, checkpoints and origin
policy remain in the selected authority. Personal background stays in a referenced
Wiki or relevant Area/Project content, not a duplicated control Profile. The
[data ownership contract](storage-contracts.md#1-two-storage-ports-and-the-host-boundary)
defines this split. Authorized Codex, Claude Code and Antigravity clients on the same machine
can share that root without copying Settings. Local Settings remain
readable when Craft is offline; dependent domain work stops until backend access
recovers, without resetting control. A new device or cloud session does not
automatically have local-file access. For a remote deployment, choose durable
server-accessible control as described in the [HTTP extension](#future-extension-streamable-http),
with explicit verified cutover, not implicit sync/fallback. A service-backed
provider is an option, not required merely because the entrypoint uses HTTP.
Note-backed control is not an initial target; reconsider only with an appropriate
native/plugin-private configuration surface, not ordinary visible knowledge notes.
A bridge available only inside one host does not establish access elsewhere.

The Setup Skill must be able to establish this configuration through the host's
GPK tools and user interaction. The runtime starts without an existing backend
connection and exposes connection setup/diagnostics before storage operations are
ready. No `gpk setup` terminal command is required.

The first implementation must select concrete bootstrap/secret facilities for
each supported execution environment and validate the exposed tool binding.
No custom credential database or host-token extraction is implied by this design.

### Typed Settings and onboarding

[UserControlPort](../src/domain/user-control-port.ts) exposes named `settings`,
`grants` and per-workspace `checkpoints` groups, not a generic KV interface. Nested preferences,
backend selection/configurations, per-backend layout locations, six backend
template bindings (`null` selects the bundled default) and automatic-ingestion
policy have explicit consumers and declared defaults; editable entity templates
live in `KnowledgeBackendPort.templates` (see [GPK templates](../plugin/guides/templates.md)
and [storage contracts](storage-contracts.md#4-user-control-port)).
Layout describes placement, not a domain schema or ownership. Multiple stored
configurations select exactly one active backend; no federation or silent fallback.
The current host supplies Agent capabilities rather than a mutable Agent-ID setting.

Setup is the principal configuration writer; plugin onboarding is its first-use
path. Success is complete valid Settings initialization with verified active
connection/layout and selected resources, followed by persistent readback. There
is no independent onboarding-completed boolean. Defaults include English language,
bundled template choice and disabled automatic session retention; actual placement,
grants and access cannot be invented. Onboarding need not collect a Profile or
enable optional automation. A later connection failure does not erase initialization.

The following variants describe **GPK → knowledge backend** access, not the
first-release GPK-facing binding. MCP HTTP targets may be safe public URLs or
secret references; stdio selects an approved host connection profile, and host
bridging needs a validated explicit
bridge reference. API is a separately selected route. Declaring these variants is
not an implementation/support claim. Another host may need to authorize logical
credential/profile references; raw credentials are never copied through Settings.
Ordinary Settings changes cannot grant permissions or automatically run configured
commands. Backend/control cutovers require explicit verification; keep current
facts, personal references, templates and grant scope coherent without implicit migration.

## Workflow and operation execution

### Shared execution pipeline

Entry routing has already selected the business Skill before this operation
path begins. Selecting an operation here is tool dispatch, not another natural
language Skill router.

Skills compose implemented operations. Implement an operation as an ordinary
function; the tool binding decodes its input and preserves its result. A simple
read handler can call the port directly. The steps below are a behavior checklist,
not a pipeline interface or a mandatory chain of middleware objects.
An optional additional entrypoint calls the same operation. Public schemas, operation inputs
and results belong in TypeScript beside their actual consumer; storage contracts
remain in [src/domain](../src/index.ts).

| Stage | Work performed | Stop boundary |
|---|---|---|
| Decode and dispatch | Validate external input, select an implemented operation and distinguish read-only intent from mutation | Invalid/unsupported input never reaches a write |
| Connect and bind | Resolve connection and control locator; construct scoped adapters | Missing or ambiguous access stops dependent work; connection Setup can run before control exists |
| Load current facts | Read relevant resources, target records, dependencies and actual capabilities | Partial/unknown coverage cannot establish absence, uniqueness or complete review |
| Assess and guard | Obtain required Agent/user decisions; check current grants, entity rules and supported revision expectations | A fully specified command can proceed; unresolved judgment returns to its caller without guessing |
| Execute | Call ports; adapters validate native data, render or narrowly edit supported content | No hidden permission expansion, provider fallback or cascade |
| Verify and recover | Read back effects; retain verified progress/recovery evidence when needed | Ambiguous effects require inspection before retry; successful steps remain successful |
| Present | Return normalized results to the calling Skill/tool consumer | Formatting cannot hide partial results, uncertainty or failures |

Authorization and invariant checks also apply at the port implementation boundary
using shared code. A direct adapter call cannot bypass them. Preconditions and
readback are mandatory pipeline steps, not optional hooks.

### Core operation families

This inventory maps implementation responsibilities; it does not add methods to
the public ports or promise that every domain operation is one command.

| Family | Handler implementation | Contract/detail owner |
|---|---|---|
| Setup and connection diagnostics | Bootstrap transport; verify scope; discover/select control; adopt resources; report read/write readiness separately | [Setup](workflow-design.md#setup) and connection lifecycle above |
| Read/list/search | Resolve typed targets or perform scoped queries; follow requested continuations; preserve record and discovery coverage separately | [Entity-specific read/query contracts](../src/domain/knowledge-backend-port.ts), [query guarantees](storage-contracts.md#state-representation-and-query-guarantees) |
| Area operations | Persist explicit direction/state/relationship changes; review judgments stay with the Agent | [Area operations](../src/domain/knowledge-backend-port.ts) and domain model |
| Project operations | Compose creation, primary-Area assignment, Task ordering, process material and reviewed transitions; preserve significant decisions | [Project operations](../src/domain/knowledge-backend-port.ts), Plan and Review |
| Task operations | Handle accepted actions, parent assignment, one planned time, state and useful result return | [Task operations](../src/domain/knowledge-backend-port.ts) and Work |
| Source, Wiki and Output operations | Persist retained evidence, current explanations and artifact references; preparation/synthesis/retention decisions come from workflows | [Knowledge entities](../src/domain/knowledge-backend-port.ts) and Ingest/result return |
| Captures and links | Address native capture surfaces and contextual links without raw-content bypasses | [Supporting operations](../src/domain/knowledge-backend-port.ts) |
| Control, checkpoints and templates | Read/write selected Settings, grants and local processing checkpoints; distinguish unset from inaccessible; resolve a current template before applicable creation | [User Control](../src/domain/user-control-port.ts), [templates](workflow-design.md#3-templates) |
| Preservation operations | Compose scoped archive/restore, deletion or restructuring only with supported reference and recovery handling | Domain model and [effect boundaries](storage-contracts.md#content-and-effect-boundaries) |

Setup, Ingest, Plan, Work and Review are Agent workflows that compose these
families. They are not five autonomous Node commands that reproduce all Agent
judgment. A runtime tool may accept bounded intent or an assessed action,
but it must declare which part it executes and return unresolved choices to the
Agent/user. The [workflow design](workflow-design.md) owns those decisions and
stop boundaries. A trigger needing interpretation, synthesis or outcome judgment
must launch a supported Agent execution; a Node process alone does not supply an
LLM or complete an Ingest/Review workflow.

### Example: list all Projects

```mermaid
sequenceDiagram
    participant Caller as Skill through runtime tool
    participant Handler as Shared list handler
    participant Adapter as Bound Craft adapter
    participant Craft as Craft Space REST API
    Caller->>Handler: List Projects in selected scope
    Handler->>Adapter: Check capabilities and query Projects
    loop Required pages and current record reads
        Adapter->>Craft: Enumerate or search, then read native content
        Craft-->>Adapter: Records, continuation and access limits
        Adapter->>Adapter: Recover kind/state and apply all predicates
    end
    Adapter-->>Handler: Typed records and explicit coverage
    Handler-->>Caller: Projects, limits and any continuation
```

A list handler uses the selected adapter's query implementation. An exhaustive
route traverses the relevant authorized population; a search route may only
produce candidates. Requesting all results drives available continuation within
a bounded budget, but cannot upgrade a degraded search into a complete inventory.
The result reports incomplete scope when traversal, access or current-state
coverage is insufficient, regardless of the calling surface. Listing does not
repair state markers.

### Example: create a Project and its plan

The Plan Skill frames Objective/KRs, resolves the primary Area, reads commitments
and obtains any activation decision. The runtime resolves the current template,
validates required references and supported rendering, creates the Project, then
creates/assigns known Tasks and establishes order/material/links as needed. Each
effect returns its actual reference and is verified independently. If a Task
write fails after the Project exists, report the saved portion and resume the
remaining plan without creating another Project. A saved plan and an active
commitment remain distinct results.

### Example: complete a Task or close a Project

Work supplies an assessed Task result. The handler reads the Task and relevant
current context, records useful results and persists the justified transition
through shared guards. A result write succeeding while the transition fails is
reported as two effects. External artifact/execution evidence is checked through
available host capabilities; a successful GPK write does not prove that external
work happened or complete the parent Project.

Project closure uses Review's outcome assessment and explicit disposition of
remaining Tasks. The handler needs adequate coverage of those Tasks and current
Project evidence, applies the agreed Task effects, then persists the accepted
Project transition. Incomplete evidence or an unfinished dependent effect stops
closure. Code checks the presence and consistency of the required assessment;
it does not infer KR attainment from headings or checked boxes. The first working
caller must settle the draft write contracts around this evidence, rather than
assume a transition reason string proves it.

### Example: resume Ingest after partial success

The source reader supplies bounded, attributed input. Ingest resolves work
identity, reads local checkpoint progress and current backend records, and distinguishes changed input from completed
destination effects. Preparation and semantic routing use the Agent; handlers
persist the resulting Source/Project/Wiki/Task changes. Verified acquisition and
integration progress advance separately. If Source and Project changes succeed
but Wiki fails, inspect current effects and retry only the Wiki work. Transport
retries must not blindly replay uncertain mutations; a checkpoint is neither an
atomic lock nor an exactly-once guarantee. Detailed behavior belongs to
[source processing and recovery](workflow-design.md#5-generic-source-processing-and-periodic-execution).

## Hooks and execution triggers

### User automation versus internal feature processing

Classify by the requested behavior and ownership, not by whether implementation
uses a clock or Hook:

- **User-requested automation:** the person asks for recurring business work,
  such as "clean my Inbox by these rules every day" or "update my weekly report
  from sessions every day." Use the selected Agent harness's supported scheduler
  to invoke the applicable GPK Skill. The purpose, business cadence and rules are
  user choices. If that capability is unavailable, report the limit instead of
  silently adding a GPK scheduler or service to fulfill the request.
- **Internal feature processing:** the person enables a product feature such as
  automatic session retention. GPK owns change capture, batching, processing,
  deduplication, recovery and its integration lifecycle. Hooks, timers or their
  combination are implementation choices; the user need not create or maintain
  a recurring business task to make the feature work. Reusing a host scheduler
  underneath does not change this ownership, nor does an internal interval turn
  the feature into user-requested automation.

Feature enablement declares its approved origins, retention and downstream scope;
it is not permission to collect every session or expand grants. Users control the
feature and can inspect useful effects and failures without managing its internal
trigger choice. Disabling it or revoking scope stops affected processing and
reconciles its own registrations, without changing unrelated user automations.
Policy, registration references and local processing checkpoints belong in User Control; retained input and
domain entities belong in the Knowledge Backend. Actual trigger state
belongs to the executing host/runtime, never an adapter-owned facts database.

Both paths reuse the same Skills and operation guards. This distinction requires
neither a new Skill/domain entity nor a custom timing service by default. A trigger
still needs a supported Agent execution environment for semantic Ingest; a timer
or running MCP process alone does not supply one. Validate the feature's declared
execution window and catch-up behavior rather than hiding unavailable execution.

### Trigger delivery and operation boundaries

Conversation retention has one shared input/progress coordinator under
`src/runtime/`: approved host readers supply native session identity and changed
turns, and the existing Ingest Skill owns semantic retention/integration. The
[session procedure](../plugin/guides/session-ingestion.md) is shared by automatic
Hook intent and manual date-window requests; [reader evidence](session-readers.md)
documents formats, exclusive process ownership, durable local checkpoint progress and the
active-host execution window. No separate domain entity, knowledge mirror or
semantic workflow engine is introduced. Support claims remain in the README.

Distinguish entry routing, external workflow triggers and required stages inside
an operation. They have different consumers and effects.

| Mechanism | Role | Implementation boundary |
|---|---|---|
| Session/context Hook | Load shared routing instructions before business Skill selection | Inject Agent-readable policy; no business execution or implicit backend scan |
| User-message Hook | Remind the Agent to select or continue the appropriate workflow | Small checkpoint referring to the loaded policy; no duplicate intent table or standalone classifier |
| Internal preconditions and post-write verification | Always enforce authorization, invariants and actual effects | Ordinary operation code; cannot be disabled by omitting a hook |
| Host lifecycle/tool hooks | Offer context refresh or request scoped result return/Ingest when an observed event makes it useful | Platform integration translates a supported event into intent; shared workflow handles meaning |
| User-requested scheduled trigger | Run recurring business work at the user's requested cadence | Selected harness scheduler invokes the applicable Skill and owns actual job state |
| Internal feature trigger | Capture and process changed session material for an enabled feature | GPK manages its implemented Hook/timer integration and processing lifecycle; timing is not a user business task |
| Manual invocation | Explicit request for the same workflow/operation | Works without host hooks; does not establish periodic execution support |

Session and message Hooks prepare Agent routing. Source/tool events and runners
request bounded workflows after routing. Neither Hook output nor a selected
Skill grants additional authority; the workflow reads current grants and each
operation enforces its required guards. Loading policy does not establish a
connection, initialize User Control or register a recurring job.

Add progress/reporting integration only when an implemented binding needs it;
there is no callback registration layer to build in advance. A reporting failure
after a verified write does not undo the write or justify replaying it.

Session availability, newly available source material or finished tool activity
are candidate events, not claims that supported target clients expose identical hooks.
A tool-finished event is not proof a Task is complete. Exact hook names, payloads,
registration files and delivery guarantees belong to the platform integration
when implemented. Missing hooks leave manual invocation available and their
automation capability unavailable; no fake successful registration is reported.

A registered hook/runner supplies bounded instance, origin scope and intent. Each
run re-enters the common execution path, reads current grants and checkpoint/backend progress,
and applies the same rules as manual execution. Duplicate/reordered events and
offline periods are reconciled against current facts. Exclude generated receipts
and outputs where needed to prevent self-triggered ingestion. Unknown payloads or
unresolved authorization stop the affected run; a Source or hook payload cannot
expand grants.

Hook registration and schedule creation require the applicable user-request or
feature-enablement authorization. The host/runtime owns actual registrations;
User Control stores intended policy and the reference used to reconcile it.
Disabling policy or revoking access stops dependent execution even if a stale
event arrives. A running MCP Server is not a scheduler. A next-session hook is
not a substitute for an explicitly requested timed run. If a
workflow needs Agent judgment, the selected runner must actually provide that
execution environment. See the authoritative
[periodic execution contract](workflow-design.md#5-generic-source-processing-and-periodic-execution).

## Existing knowledge bases (deferred decision)

The first release targets a knowledge base that GPK sets up itself: a fresh
Craft workspace with the structures at its top level (the default), or a
dedicated namespace folder in an existing space. In both
cases GPK writes only inside the structures Setup created and treats
everything else in the space as read-only material it may search and link
but never edits, moves or classifies. Adoption of an existing folder
as a GPK location is implemented and offered only when the user
names and selects the folder; it is not implicit.

How GPK should relate to a pre-existing body of notes beyond that (treating
the old space as a read-only legacy backend, promoting individual documents
into GPK locations with recorded provenance, filtering legacy Tasks out of
Focus, or learning the user's own organization) is deliberately undecided.
The evidence gathered so far lives in
[docs/research/知识库插件与模板结构调研.md](research/知识库插件与模板结构调研.md):
every product surveyed isolates its own output in a namespace, every
methodology author advises a fresh start with the old material frozen as
cold storage, and Craft confines links to one space. Decide this after the
first end-to-end milestone, with usage evidence from the fresh-space path.

## Classification and archiving (updated 2026-11-23)

- **Folder-browsable standalone documents across all five document entities.**
  Areas live as standalone documents in `Areas/` (with on-demand `Areas/Inactive/`
  for inactive Areas) and Projects live as standalone documents in
  `Projects/{Active,Planned,Paused,Completed,Canceled}/` (recording Primary Area as
  a leading `block://` link), superseding the earlier 2026-10-12 home-page
  Collections layout so Craft's native sidebar tree mirrors lifecycle state
  directly without a 1,000-row table ceiling or a synthetic home document.
  `Sources/`, `Wikis/` and `Outputs/` start flat during Setup and create relative
  subfolders on demand when `folder` is passed on create/update.
- **Lightweight `#topic-tag`s, no type tags.** Entity kind comes from folder
  subtree placement rather than `#type` tags, while optional inline `#topic-tag`s
  and contextual `block://` links connect related `Sources`, `Wikis`, `Projects`
  and `Outputs` across folders.
- **Lifecycle closure vs. destructive removal.** Completed and canceled Projects
  remain browsable in `Projects/Completed/` and `Projects/Canceled/` with stable
  `block://` IDs; GPK exposes no destructive delete/archive tool because Craft's
  trash purges documents after 30 days.

## Data authority, failure and recovery

The [storage contracts](storage-contracts.md) own persistent-data authority,
coverage and effect guarantees. Architecture follows three boundaries: domain
facts in Knowledge Backend, personal resources/grants/checkpoints in selected User
Control, and access bootstrap/actual job registrations in the executing host/runtime
facilities (desktop host initially; service runtime for a remote deployment).
Adapters own no persistent truth. The selected control store and Craft
Knowledge Backend have independent writes; neither makes the other's effects atomic.

Failures retain their meaning across tool calls and workflow triggers. Validation
or access failure stops before the affected write; partial or uncertain failure may follow actual
effects. Re-read before retrying, preserve intervening user edits and report
verified, pending and conflicting effects separately. Supported revision guards
provide only their actual backend guarantees; process-local serialization cannot
protect against edits from another client. Unattended overlapping writes require
validated runner/backend coordination or must be reported unsupported.

Diagnostics expose the operation, stage, bounded scope, limits and recovery action
without dumping credentials or private document bodies. Optional diagnostic output
must not corrupt tool protocol streams or any optional CLI machine output. Logs
are diagnostic material, not a replacement for backend recovery evidence. Canceling a caller or
losing a process does not prove that an in-flight write failed or undo its effects.

## Code and packaging boundaries

| Location | Ownership |
|---|---|
| `src/domain/` | Entity data/references/states in `entities.ts`, knowledge and user-control contracts in their respective `*-port.ts` files, and shared inputs/results in `operation-types.ts`; shared deterministic rules added as implemented |
| `src/adapters/` | Concrete Craft Space REST API, local-control and secret-store Port implementations; unimplemented operations fail closed until provider behavior is validated |
| `src/runtime/` and `src/mcp/` | Protocol-independent handlers/bootstrap, 28-tool BFF schemas/registration, shared HTTP daemon and stdio/CLI entrypoint |
| `src/onboarding/` | Loopback browser console (Status, Configuration, MCP & Skills), Setup validation and the human permission surface; calls shared operations |
| `plugin/` | Only Agent content read at runtime: shared routing rules, Skills, domain model/conventions/Ingest Plan guidance, operational guides, ingest scripts, templates and sample workspace |
| `platforms/` | Host metadata and entry Hook loading configuration; tool configuration accompanies its first implementation |
| `docs/` | Architecture, workflow/contract design, provider evidence, acceptance and delivery guidance |
| `dist/` | Generated types, installable packages and archives with separate ownership inventories |

Domain data and operation contracts belong together. `Port` identifies the role
of an interface implemented by an adapter; it does not require a separate layer
or directory. The dependency direction is concrete adapters → domain contracts;
within the domain, contracts use entities and shared operation types. Runtime
composition imports concrete adapters; operation handlers work against contracts.
Domain code does not import a host SDK, Craft API, CLI parser or MCP SDK. Entry
adapters import shared handlers, never duplicate their rules or require CLI output scraping.

Adding executable code requires building and packaging it with its runtime
dependencies, registering each exposed surface deliberately and validating
isolated installation. CLI packaging is needed only if that optional surface is
implemented. Shipping `.d.ts` files or adding a manifest entry alone cannot
produce a working tool. Actual file/loading rules belong to
[plugin runtime](plugin-runtime.md); build/release rules belong to
[distribution](distribution.md). Do not edit generated output or put design-only
Skills or placeholder hook files into the product. The explicitly requested
engineering-skeleton Skills and unsupported adapter implementations are a scoped
exception, not proof of implemented workflows or backend conformance.

### Manual code review order

Read one operation across its boundaries before reviewing each directory in
isolation. For example, trace Task creation from the Work Skill to the MCP schema,
the runtime's current grant lookup, the adapter's actual container and body checks,
and the read-back assertions in the runtime tests. Then repeat for interrupted
Setup and an Ingest checkpoint. This exposes authority and recovery gaps that a
file-by-file syntax review misses.

| Order | Files | What to establish |
|---|---|---|
| 1 | [README current support](../README.md#current-support), [domain model](../plugin/knowledge/domain-model.md), [storage guarantees](storage-contracts.md) | Current product boundary, entity meaning, preservation and what complete/verified actually means |
| 2 | [entities](../src/domain/entities.ts), [operation types](../src/domain/operation-types.ts), [knowledge port](../src/domain/knowledge-backend-port.ts), [control port](../src/domain/user-control-port.ts) | References, lifecycle, ownership, scope, omitted/null values, revision and failure contracts |
| 3 | [stdio entry](../src/mcp/stdio.mts), [bootstrap](../src/runtime/bootstrap.ts), [tool registration](../src/mcp/server.ts) | Which contracts are actually exposed, launch-selected control root, binding selection, input validation and shutdown |
| 4 | [operations](../src/runtime/operations.ts), [local control](../src/adapters/local-control.ts) | Fresh grants, destination authorization, onboarding gate, Settings changes and file-access authority |
| 5 | [onboarding server](../src/onboarding/server.ts), [page](../src/onboarding/page.html), [Craft connection](../src/adapters/craft-connection.ts), [secret store](../src/adapters/secret-store.ts), [file lock](../src/adapters/file-lock.ts) | Browser confirmation/session boundary, Craft Space API verification & redaction, shared credentials and concurrent control writes |
| 6 | [Craft core](../src/adapters/craft.ts) | Review its sections in order: encoding and versions → block reads and pagination → containment/grants → prose edits and uploads → Tasks/captures → Setup/recovery → capability claims |
| 7 | [Areas & Projects](../src/adapters/craft-work.ts), [documents](../src/adapters/craft-documents.ts), [pagination](../src/adapters/craft-pagination.ts), [local files](../src/adapters/local-files.ts), [templates](../src/adapters/craft-templates.ts) | Provider mapping, closure checks, material boundaries, query predicates/coverage, native template sanitization and actual effects; compare [dated Craft evidence](adapters/craft.md) |
| 8 | [review inventory](../src/runtime/review.ts), [session ingestion](../src/runtime/session-ingestion.ts), [routing](../plugin/rules/routing.md), [Skills](../plugin/skills/gpk/SKILL.md), [guides](../plugin/guides/mcp.md), [templates](../plugin/assets/templates/project.md), [entry Hook](../src/hooks/entry.mts) | Agent judgment versus deterministic checks, parent-state eligibility, checkpoint retry rules and host loading |
| 9 | [runtime tests](../tests/runtime/run-test.mjs), [Craft fixture](../tests/runtime/fake-craft.mjs), [review regressions](../tests/runtime/review-regressions.mjs), [type consumers](../tests/types/contracts.test.ts) | Read the assertion with its implementation; distinguish fake behavior, local protocol checks, real-provider evidence and installed-client acceptance |
| 10 | [package metadata](../package.json), [build](../scripts/build-plugins.mjs), [generated ownership](../scripts/lib/generated-files.mjs), [release packaging](../scripts/package-release.mjs), [developer commands](../scripts/dev.mjs), [release CI](../.github/workflows/release.yml) | Host manifests in `platforms/`, self-contained resource closure, generated-output preservation, credentials, destructive developer commands and publication; finish with packaging/release tests |

The executable call path is `stdio.mts` → shared HTTP service → server registration → operations →
concrete adapters. Bootstrap composes the dependencies; `src/domain/` supplies
their contracts. The independent Agent-content path is host Hook → shared routing
→ workflow Skill → discovered GPK tool. `debug-log.ts` observes these paths and
must not supply facts or authority. Review `dist/` only as rebuilt output, never
as a second source implementation.

## Delivery and verification

Deliver vertical slices: shared entry routing and a validated host loader;
one scoped read handler callable by a Skill through the MCP binding with working
Craft access; repeatable Setup through the host and
current control/template discovery; guarded
operations for Plan/Work; then Ingest, Review and verified automated execution.
The [roadmap](roadmap.md) owns product milestones and their completion criteria,
and [current support](../README.md#current-support) states what ships today;
contract guarantees are described in [storage contracts](storage-contracts.md#public-contracts).

Verification must distinguish shared-rule checks, entrypoint parity, real provider
behavior, composed Agent workflows and installed-host execution. The
[conformance scenarios](conformance-scenarios.md#implementation-acceptance) own the
acceptance inventory, including connection Setup, tool-to-handler equivalence and
hooks. Validate the exposed binding, direct user edits, lost responses, revoked
grants, fresh processes and actual host/runner execution. Add cross-entrypoint
parity checks when an optional CLI or another binding is implemented. Packaging and
type checks do not establish live Craft effects or cross-host portability.

Connection/secret facilities, provider protocol support and exact host hook/runner
mechanisms must be selected and proven by each integration. These are bounded
implementation decisions, not permission to change domain rules or silently
substitute another authority. Record evidence with the applicable provider and
scenario, rather than claiming support from this architecture.

## One authoritative body per subject

English documents are authoritative; Chinese companions explain the same design.
This page owns runtime composition and execution architecture. It summarizes the
domain only to explain implementation; detailed definitions, workflow judgments,
public signatures and behavioral guarantees remain with their owners.

| Review question | Authoritative source |
|---|---|
| Why does GPK exist, for whom, and what works now? | [README](../README.md) |
| Which methodology principles does GPK adopt and reject? | [Methodology synthesis and design principles](methodology.md) |
| Which user needs and situations must the product serve? | [User needs and scenarios](requirements.md) |
| What do entities, relationships and operations mean? | [Domain model](../plugin/knowledge/domain-model.md) |
| How does intent select a Skill? | [Shared routing policy](../plugin/rules/routing.md) |
| How do context, templates and workflows behave? | [Workflow design](workflow-design.md) |
| What crosses the storage boundaries? | [TypeScript contracts](../src/index.ts) and [contract map](storage-contracts.md#public-contracts) |
| Who owns data; what do coverage, effects and recovery guarantee? | [Storage contracts](storage-contracts.md) |
| How does a concrete provider represent and implement it? | [Provider mappings](adapters/README.md) |
| What behavior must be demonstrated? | [Conformance scenarios](conformance-scenarios.md) |
| What ships, how is it loaded, and how is it released? | [Plugin runtime](plugin-runtime.md) and [distribution](distribution.md) |
| How can the current foundation be tried? | [Getting started](getting-started.md) |
| What is delivered next? | [Roadmap](roadmap.md) |
| What must a contribution preserve? | [Repository instructions](../AGENTS.md) |

When requirements change, edit their owning body and affected summaries, mappings
and checks. Preserve one current decision; do not leave superseded alternatives
as competing rules. Observed provider limits must be reported rather than silently
relaxing domain meaning. Refresh generated packages from their canonical sources.

## Product artifacts and private knowledge

Reusable specifications, architecture, Skills, templates, code, tests and drafts
live in this repository and must be reviewable without private notes. Personal
Project plans, user context, research history and review notes stay in the selected
knowledge backend. Product files must not include the owner's actual Area
membership, responsibilities, finances, personal OKRs or time allocation; generic
concepts and synthetic examples suffice.

Private records may link to repository artifacts. Distributable work must not
depend on private note URLs, IDs, titles, personal workspace paths or instructions
to consult private material. Include authorized product requirements and reasoning
directly with repository-local or public references. Removing a private link does
not make personal background publishable. Each artifact retains one authoritative
body; its producing Project/Task keeps a useful summary and artifact/revision link.
Temporary context is not a competing Project, Task or control database.
