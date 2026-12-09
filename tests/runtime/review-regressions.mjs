import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import vm from "node:vm";
import { spawnSync } from "node:child_process";

/** Regression scenarios from the full-tree review; all provider traffic is local. */
export async function reviewRegressions(api) {
  const { fakeCraft, createCraftAdapter, createLocalControlAdapter, bootstrap, memorySecretStore, createCraftConnection, temporary, repo, settings, SPACE } = api;
  const plan = { namespace: { folder: "Review" }, areas: { name: "Areas" }, projects: { name: "Projects" }, sources: { name: "Sources" }, wikis: { name: "Wikis" }, outputs: { name: "Outputs" }, views: false, templates: false };
  async function fixture() {
    const fake = fakeCraft();
    let locations = null;
    const knowledge = createCraftAdapter({ connection: fake.connection, backendId: "primary", layout: async () => ({ ok: true, value: locations, limits: [] }) });
    const setup = await knowledge.workspace.establish(plan); assert.equal(setup.ok, true, JSON.stringify(setup));
    locations = setup.value.locations;
    const guard = (root, operations) => ({ grants: [{ backendId: "primary", root, operations, unattended: false }] });
    const area = await knowledge.areas.create({ title: "Area", content: "", state: "active" }, guard(locations.area, ["areas.create"]));
    const project = await knowledge.projects.create({ title: "Project", content: "", state: "active", primaryArea: area.value.created }, guard(locations.project, ["projects.create"]));
    return { fake, knowledge, locations, guard, area: area.value.created, project: project.value.created };
  }

  {
    const root = path.join(temporary, "reset-preserves-originals"); fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "original.txt"), "keep");
    const result = spawnSync(process.execPath, ["scripts/dev.mjs", "reset", "--craft", "--yes", "--root", root], { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 1); assert.match(result.stderr, /Nothing was changed/);
    assert.equal(fs.readFileSync(path.join(root, "original.txt"), "utf8"), "keep");
    console.log("PASS: reset refuses unproven Craft cleanup before touching credentials or local files");
  }

  const f = await fixture();
  const { fake, knowledge, locations, guard, area, project } = f;
  {
    const table = "| 产品 | 用户目标 |\n|---|---|\n| 语音输入 | 快速输入文字 |\n| 会议转写 | 整理会议纪要 |";
    const input = { title: "Import recovery", content: table };
    const create = guard(locations.source, ["sources.create"]);
    const update = guard(locations.source, ["sources.update"]);
    const initialCount = fake.documents.size;
    const req = fake.connection.request;
    fake.connection.request = async (method, path, body) => method === "POST" && path === "/blocks" && typeof body?.markdown === "string" ?
      { ok: false, error: { code: "unavailable", message: "502", affected: [], next: "Read back" } } : req(method, path, body);
    let partial;
    try { partial = await knowledge.sources.create(input, create); }
    finally { fake.connection.request = req; }
    assert.equal(partial.error.code, "partial");
    const [ref] = partial.error.affected;
    const read = () => knowledge.sources.read(ref);
    const recover = expected => knowledge.sources.update(ref, { replaceContent: table }, { ...update, expected });
    const empty = await read();
    assert.equal(empty.value.value.content, "");
    assert.equal((await recover(empty.value.version)).value.verified, true);
    const complete = await read();
    assert.equal(complete.value.value.content, table);
    const doc = fake.documents.get(ref.id);
    assert.equal(doc.body[0].type, "table");
    assert.ok(fake.calls.some(([kind, cmd, body]) => kind === "write" && cmd === "POST /blocks" && typeof body?.markdown === "string" && body.markdown.includes(table)), "Craft receives physical row boundaries");
    const writes = () => fake.calls.filter(([kind]) => kind === "write").length;
    const before = writes();
    assert.equal((await recover(complete.value.version)).value.verified, true, "replaying a committed body verifies without an append");
    assert.equal((await recover(empty.value.version)).error.code, "conflict");
    doc.body[0].markdown = table.replaceAll("\n", "\\n");
    doc.body[0].type = "text";
    const broken = await read();
    assert.equal((await recover(broken.value.version)).error.code, "conflict");
    assert.equal(writes(), before);
    const repair = await knowledge.sources.update(ref, { edits: [{ before: broken.value.value.content, after: table }] }, { ...update, expected: broken.value.version });
    assert.equal(repair.value.verified, true);
    assert.equal(doc.body[0].type, "table");
    assert.equal((await read()).value.value.content, table);
    assert.equal(fake.documents.size, initialCount + 1);
    doc.body[0].type = "text";
    assert.equal((await recover((await read()).value.version)).error.code, "conflict", "plain text cannot attest to a native table");
    console.log("PASS: partial Source recovery preserves identity, guards revisions, verifies native table rows and repairs flattened blocks");
  }
  {
    const create = guard(locations.source, ["sources.create"]);
    const update = guard(locations.source, ["sources.update"]);
    const ref = (await knowledge.sources.create({ title: "Empty paragraphs", content: "" }, create)).value.created;
    const doc = fake.documents.get(ref.id);
    const blank = { id: "55555555-0000-0000-0000-000000000001", type: "text", textStyle: "body", markdown: "" };
    const second = { ...blank, id: "55555555-0000-0000-0000-000000000002", markdown: "  " };
    doc.body.push(blank, second);
    const body = "Origin and retained material";
    const read = () => knowledge.sources.read(ref);
    const recover = expected => knowledge.sources.update(ref, { replaceContent: body }, { ...update, expected });
    const original = await read();
    assert.equal(original.value.value.content.trim(), "");
    assert.equal((await recover(original.value.version)).value.verified, true);
    const written = await read();
    assert.equal(written.value.value.content.trim(), body);
    assert.deepEqual(doc.body.slice(0, 2), [blank, second]);
    const writes = () => fake.calls.filter(([kind]) => kind === "write").length;
    const before = writes();
    assert.equal((await recover(written.value.version)).value.verified, true);
    assert.equal((await recover(original.value.version)).error.code, "conflict");
    for (const block of [{ type: "image" }, { type: "file" }, { type: "collection" }, { textStyle: "h2" }, { listStyle: "task" }, { markdown: "User note" }]) {
      doc.body = [blank, { ...second, ...block }];
      assert.equal((await recover((await read()).value.version)).error.code, "conflict", JSON.stringify(block));
    }
    assert.equal(writes(), before);
    console.log("PASS: Source recovery with existing blank paragraphs appends once, keeps their IDs and refuses structured or edited content");
  }
  {
    const input = "Reason\n\n- [ ] Undeclared task";
    const task = await knowledge.tasks.create({ title: "Guarded action", content: "", state: "todo", project }, guard(locations.project, ["tasks.create"]));
    const ref = task.value.created;
    const before = fake.calls.filter(([kind]) => kind === "write").length;
    const calls = [
      () => knowledge.tasks.transition(ref, "waiting", input, guard(locations.project, ["tasks.transition"])),
      () => knowledge.tasks.assignProject(ref, null, input, { grants: [{ backendId: "primary", root: locations.project, operations: ["tasks.assignProject"], unattended: false }, { backendId: "primary", root: { scope: SPACE.id, id: "daily-notes" }, operations: ["tasks.assignProject"], unattended: false }] }),
      () => knowledge.areas.transition(area, "inactive", input, guard(locations.area, ["areas.transition"])),
      () => knowledge.projects.transition(project, "paused", input, guard(locations.project, ["projects.transition"])),
      () => knowledge.projects.assignArea(project, area, input, guard(locations.project, ["projects.assignArea"])),
      () => knowledge.links.add({ from: project, to: area, context: input }, guard(locations.project, ["links.add"])),
      () => knowledge.projects.create({ title: "History", content: "", state: "completed", primaryArea: area, history: { origin: input } }, guard(locations.project, ["projects.create"])),
      () => knowledge.tasks.create({ title: "History", content: "", state: "done", project, history: { origin: input } }, guard(locations.project, ["tasks.create"])),
    ];
    for (const call of calls) { const result = await call(); assert.equal(result.ok, false, JSON.stringify(result)); assert.equal(result.error.code, "invalid"); }
    assert.equal(fake.calls.filter(([kind]) => kind === "write").length, before, "prose validation precedes every state, ownership, link and creation effect");
    console.log("PASS: transition, reassignment, link and history prose cannot create native Tasks under another operation's grant");
  }
  {
    const cpRoot = path.join(temporary, "checkpoint-regressions");
    const control = createLocalControlAdapter({ root: cpRoot });
    const restarted = createLocalControlAdapter({ root: cpRoot });
    const key = "ingest/recovery";
    const old = JSON.stringify({ source: "stable-source", turns: { old: "done" }, effects: { wiki: "verified" } });
    assert.equal((await control.checkpoints.save(SPACE.id, key, "unexpected", { expected: "sha256:missing" })).error.code, "conflict", "expected on a nonexistent checkpoint fails closed");
    const first = await control.checkpoints.save(SPACE.id, key, old, {});
    assert.equal(first.value.verified, true);
    assert.equal((await restarted.checkpoints.read(SPACE.id, key)).value.value, old, "a fresh process reads the persisted local checkpoint");
    const roundtrip = "Paragraph one\n\n- [ ] This is checkpoint data\n\nOwner's Unicode: 中文";
    const second = await control.checkpoints.save(SPACE.id, key, roundtrip, { expected: first.value.version });
    assert.equal(second.value.verified, true);
    assert.equal((await control.checkpoints.read(SPACE.id, key)).value.value, roundtrip);
    assert.equal((await control.checkpoints.save(SPACE.id, key, "stale", { expected: first.value.version })).error.code, "conflict");
    const cleared = await control.checkpoints.save(SPACE.id, key, "", { expected: second.value.version });
    assert.equal(cleared.value.verified, true);
    assert.equal((await control.checkpoints.read(SPACE.id, key)).value.value, "");
    // Corrupt checkpoint files fail closed rather than silently resetting progress.
    const scopeDir = fs.readdirSync(path.join(cpRoot, "checkpoints"))[0];
    const cpFile = path.join(cpRoot, "checkpoints", scopeDir, fs.readdirSync(path.join(cpRoot, "checkpoints", scopeDir))[0]);
    fs.writeFileSync(cpFile, "{corrupt");
    assert.equal((await control.checkpoints.read(SPACE.id, key)).error.code, "invalid");
    assert.equal((await control.checkpoints.save(SPACE.id, key, "overwrite", {})).error.code, "invalid", "corrupt checkpoint files are never overwritten blindly");
    assert.equal([...fake.documents.values()].some(doc => doc.title === "GPK System"), false);
    console.log("PASS: local checkpoints preserve Markdown/checkbox/Unicode/empty payloads, enforce optimistic concurrency and fail closed on corruption without touching Craft");
  }
  {
    const owned = await fixture();
    await owned.knowledge.tasks.create({ title: "Must remain visible", content: "", state: "todo", project: owned.project }, owned.guard(owned.locations.project, ["tasks.create"]));
    const req = owned.fake.connection.request;
    owned.fake.connection.request = async (method, path, body) => method === "GET" && path.startsWith("/documents?folderId=")
      ? { ok: false, error: { code: "unavailable", message: "Folder listing failed", affected: [], next: "Retry" } } : req(method, path, body);
    try { assert.equal((await owned.knowledge.tasks.query({})).error.code, "unavailable", "failing Project folder listings cannot establish that their Tasks are outside GPK"); }
    finally { owned.fake.connection.request = req; }
  }
  {
    const captures = await fixture();
    const firstId = captures.fake.seed("First capture", "todo", { kind: "inbox" }).id;
    const secondId = captures.fake.seed("Second capture", "todo", { kind: "inbox" }).id;
    const req = captures.fake.connection.request;
    const listing = (id, title, nextCursor = "") => ({
      ok: true,
      value: {
        items: [{ id, markdown: `- [ ] ${title}`, taskInfo: { state: "todo" }, location: { type: "inbox" } }],
        ...(nextCursor ? { nextCursor } : {}),
      },
      limits: [],
    });
    captures.fake.connection.request = async (method, path, body) => method === "GET" && path === "/tasks?scope=inbox" ? listing(firstId, "First capture", "second")
      : method === "GET" && path === "/tasks?scope=inbox&cursor=second" ? listing(secondId, "Second capture") : req(method, path, body);
    try {
      const surface = { scope: SPACE.id, id: "inbox", role: "capture-surface" };
      const result = await captures.knowledge.captures.list(surface);
      assert.deepEqual(result.value.items.map(item => item.ref.id), [firstId, secondId]); assert.equal(result.value.coverage, "complete");
      const first = await captures.knowledge.captures.list(surface, { limit: 1 });
      assert.deepEqual(first.value.items.map(item => item.ref.id), [firstId]);
      assert.equal(first.value.coverage, "partial");
      assert.ok(first.value.next);
      const last = await captures.knowledge.captures.list(surface, { cursor: first.value.next, limit: 1 });
      assert.deepEqual(last.value.items.map(item => item.ref.id), [secondId]);
      assert.equal(last.value.coverage, "complete");
      assert.equal(last.value.next, undefined);
      const daily = { ...surface, id: "daily-notes/2026-11-04" };
      assert.equal((await captures.knowledge.captures.list(daily, { cursor: first.value.next })).error.code, "invalid");
      const children = [firstId, secondId].map((id, index) => ({ id, type: "text", markdown: `Note ${index}` }));
      captures.fake.connection.request = async (method, path, body) => method === "GET" && path === "/blocks?date=2026-11-04&maxDepth=2"
        ? { ok: true, value: { id: "daily", type: "page", content: children }, limits: [] } : req(method, path, body);
      const notePage = await captures.knowledge.captures.list(daily, { limit: 1 });
      assert.deepEqual(notePage.value.items.map(item => item.value.content), ["Note 0"]);
      const noteEnd = await captures.knowledge.captures.list(daily, { cursor: notePage.value.next });
      assert.deepEqual(noteEnd.value.items.map(item => item.value.content), ["Note 1"]);
      assert.equal(noteEnd.value.coverage, "complete");
      captures.fake.connection.request = async (method, path, body) => method === "GET" && path.startsWith("/tasks?scope=inbox") ? listing(firstId, "First capture", "keeps-going") : req(method, path, body);
      assert.equal((await captures.knowledge.captures.list({ scope: SPACE.id, id: "inbox", role: "capture-surface" })).value.coverage, "partial", "an exhausted traversal budget is disclosed");
    } finally { captures.fake.connection.request = req; }
  }
  {
    const paged = await fixture();
    for (let i = 1; i < 101; i++) {
      paged.fake.documents.set(`cccccccc-0000-0000-0000-${String(i).padStart(12, "0")}`, {
        title: `Area ${i}`,
        folderId: paged.locations.area.id,
        location: "folder",
        body: [],
      });
    }
    const req = paged.fake.connection.request;
    paged.fake.connection.request = async (method, path, body) => method === "GET" && path.startsWith(`/blocks?id=${paged.area.id}&`) ? { ok: true, value: {}, limits: [] } : req(method, path, body);
    try {
      const page = await paged.knowledge.areas.query({ limit: 100 }); assert.ok(page.value.next); assert.equal(page.value.gaps[0].id, paged.area.id);
      const last = await paged.knowledge.areas.query({ limit: 100, cursor: page.value.next });
      assert.equal(last.value.coverage, "partial", "a continuation itself remembers earlier unreadable records");
      const inventory = await api.reviewInventory(paged.knowledge, "weekly", "2026-11-04");
      assert.equal(inventory.value.population.areas, 100); assert.equal(inventory.value.population.coverage, "partial");
      assert.ok(inventory.value.population.gaps.some(gap => gap.includes(paged.area.id)));
    } finally { paged.fake.connection.request = req; }
    console.log("PASS: missing parent reads fail closed, Inbox continuations are traversed and earlier page gaps survive Review aggregation");
  }
  {
    const media = await fixture(); const approved = path.join(temporary, "race-approved"); fs.mkdirSync(approved);
    const file = path.join(approved, "picture.png"), outside = path.join(temporary, "race-outside-secret");
    fs.writeFileSync(outside, "must never be uploaded");
    let uploads = 0, swap;
    const req = media.fake.connection.request;
    const uploadConnection = {
      ...media.fake.connection,
      upload: async () => { uploads++; return { ok: false, error: { code: "unsupported", message: "unverified bytes reached upload", affected: [], next: "Fix the read guard" } }; },
      request: async (method, path, body) => {
        const result = await req(method, path, body);
        if (method === "POST" && path === "/blocks" && typeof body?.markdown === "string" && body.markdown.trim() === "Intro") swap();
        return result;
      },
    };
    const adapter = createCraftAdapter({
      connection: uploadConnection,
      backendId: "primary",
      layout: async () => ({ ok: true, value: media.locations, limits: [] }),
      files: async () => ({ ok: true, value: { roots: [approved] }, limits: [] }),
    });
    for (const kind of ["symlink", "growth"]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      fs.writeFileSync(file, "image");
      swap = () => { if (kind === "symlink") { fs.unlinkSync(file); fs.symlinkSync(outside, file); } else fs.truncateSync(file, 101 * 1024 * 1024); };
      const result = await adapter.sources.create({ title: "Race", content: `Intro\n\n![picture](file://${file})` }, media.guard(media.locations.source, ["sources.create"]));
      assert.equal(result.ok, false); assert.equal(result.error.code, "partial"); assert.equal(uploads, 0);
    }
    console.log("PASS: a checked attachment replaced by a symlink or grown during earlier body writes never reaches upload");
  }
  {
    const before = fake.tasks.size;
    const rejected = await knowledge.projects.create({ title: "Raw Tasks", content: "- [x] Closed without history", state: "planned", primaryArea: area }, guard(locations.project, ["projects.create"]));
    assert.equal(rejected.error.code, "invalid"); assert.equal(fake.tasks.size, before);
    assert.equal((await knowledge.projects.materials.append(project, { title: "Raw Task", content: "- [ ] Bypass", presentation: "inline" }, guard(locations.project, ["projects.materials.append"]))).error.code, "invalid");
    const task = await knowledge.tasks.create({ title: "Action", content: "", state: "todo", project }, guard(locations.project, ["tasks.create"]));
    const changed = await knowledge.tasks.update(task.value.created, { title: "Action #gpk/task/waiting" }, guard(locations.project, ["tasks.update"]));
    assert.equal(changed.error.code, "invalid"); assert.equal((await knowledge.tasks.read(task.value.created)).value.value.state, "todo");
    assert.equal((await knowledge.projects.update(project, { edits: [{ before: "Action", after: "Changed #gpk/task/waiting" }] }, guard(locations.project, ["projects.update"]))).error.code, "conflict");
    console.log("PASS: Project prose and Task renames cannot bypass Task creation or transitions");
  }
  const wiki = await knowledge.wikis.create({ title: "Wiki", content: "Budget evidence" }, guard(locations.wiki, ["wikis.create"]));
  {
    const bullet = await knowledge.wikis.create({ title: "Prose list", content: "- pending" }, guard(locations.wiki, ["wikis.create"]));
    const changed = await knowledge.wikis.update(bullet.value.created, { edits: [{ before: "pending", after: "[ ] Hidden task" }] }, guard(locations.wiki, ["wikis.update"]));
    assert.equal(changed.error.code, "invalid", "task syntax assembled across an edit boundary is still refused");
  }
  {
    const req = fake.connection.request;
    fake.connection.request = (method, path, body) => method === "POST" && path === "/blocks" && body?.markdown === "- First\n- Second"
      ? req(method, path, { ...body, markdown: "- First\n\n- Second" })
      : req(method, path, body);
    try {
      const bullets = await knowledge.wikis.create({ title: "Native list", content: "- First\n- Second" }, guard(locations.wiki, ["wikis.create"]));
      assert.equal(bullets.value.verified, true, JSON.stringify(bullets));
    } finally { fake.connection.request = req; }
  }
  {
    const pageId = "bbbbbbbb-0000-0000-0000-000000000001";
    fake.documents.get(wiki.value.created.id).body.push({ id: pageId, type: "page", markdown: "Nested", children: Array.from({ length: 61 }, (_, i) => ({ id: `bbbbbbbb-0000-0000-0000-${String(i + 2).padStart(12, "0")}`, type: "text", markdown: `Nested evidence ${i}` })) });
    const read = await knowledge.wikis.read(wiki.value.created);
    assert.equal(read.value.coverage, "complete"); assert.ok(read.value.value.content.includes("Nested evidence 60"));
    const forgedCapture = await knowledge.captures.read({ scope: SPACE.id, id: pageId, role: "capture", surface: { scope: SPACE.id, id: "inbox", role: "capture-surface" } });
    assert.equal(forgedCapture.error.code, "not-found", "forged CaptureRef cannot read blocks outside the capture surface");
    const dailyCaptureId = "bbbbbbbb-0000-0000-0000-000000000099";
    fake.daily.set("2026-10-15", [{ id: dailyCaptureId, type: "page", markdown: "Daily Nested", children: Array.from({ length: 61 }, (_, i) => ({ id: `bbbbbbbb-0000-0000-0001-${String(i + 1).padStart(12, "0")}`, type: "text", markdown: `Daily evidence ${i}` })) }]);
    const capture = await knowledge.captures.read({ scope: SPACE.id, id: dailyCaptureId, role: "capture", surface: { scope: SPACE.id, id: "daily-notes/2026-10-15", role: "capture-surface" } });
    assert.equal(capture.ok, true, JSON.stringify(capture));
    assert.ok(capture.value.value.content.includes("Daily evidence 60"));
    const originalReq = fake.connection.request;
    fake.connection.request = async (method, path, body) => { assert.ok(!(method === "GET" && path.startsWith("/documents/search")), "text predicates on enumerated folders must not depend on the search index"); return originalReq(method, path, body); };
    try {
      assert.equal((await knowledge.wikis.query({ text: "budget" })).value.items.length, 1);
      assert.equal((await knowledge.wikis.query({ text: "Budget" })).value.items.length, 1);
      assert.equal((await knowledge.wikis.query({ text: "nonexistent" })).value.items.length, 0);
      assert.equal((await knowledge.wikis.query({ text: "Nested evidence 60" })).value.items.length, 1);
    } finally { fake.connection.request = originalReq; }
    console.log("PASS: complete reads traverse nested child pages, captures verify surface membership, and text queries match case-insensitively");
  }
  {
    const folder = fake.seedFolder("New nested folder", 1, locations.source.id);
    const id = "dddddddd-0000-0000-0000-000000000001";
    fake.documents.set(id, { title: "Nested source", folderId: folder.id, location: "folder", body: [{ id: "dddddddd-0000-0000-0000-000000000002", type: "text", markdown: "Newly added evidence" }] });
    assert.equal((await knowledge.sources.query({ text: "Newly added evidence" })).value.items.length, 1, "new subfolders are included without a cache delay");
    folder.parentId = null;
    const writes = fake.calls.filter(([kind]) => kind === "write").length;
    const moved = await knowledge.sources.update({ kind: "Source", scope: SPACE.id, id }, { title: "Must not change" }, guard(locations.source, ["sources.update"]));
    assert.equal(moved.error.code, "not-found");
    assert.equal(fake.calls.filter(([kind]) => kind === "write").length, writes, "moving a subfolder out invalidates its write containment immediately");
  }
  {
    const task = fake.seed("Standalone", "todo", { kind: "daily-note", date: "2026-10-10" }, undefined, [`- [Wiki](block://${wiki.value.created.id}) — Evidence`]);
    assert.equal((await knowledge.links.query(wiki.value.created)).value.coverage, "partial");
    assert.equal((await knowledge.tasks.query({ relatedTo: wiki.value.created })).value.coverage, "partial");
    assert.equal((await knowledge.wikis.query({ relatedTo: { kind: "Task", scope: SPACE.id, id: task.id } })).value.coverage, "partial");
    console.log("PASS: incomplete link discovery propagates partial coverage into relatedTo queries");
  }
  {
    const req = fake.connection.request;
    fake.connection.request = async (method, path, body) => method === "POST" && path === "/blocks" && body?.markdown === "Dropped body"
      ? { ok: true, value: { items: [] }, limits: [] }
      : req(method, path, body);
    try {
      const creates = [
        () => knowledge.wikis.create({ title: "Dropped Wiki", content: "Dropped body" }, guard(locations.wiki, ["wikis.create"])),
        () => knowledge.areas.create({ title: "Dropped Area", content: "Dropped body", state: "active" }, guard(locations.area, ["areas.create"])),
        () => knowledge.projects.create({ title: "Dropped Project", content: "Dropped body", state: "planned", primaryArea: area }, guard(locations.project, ["projects.create"])),
        () => knowledge.tasks.create({ title: "Dropped Task", content: "Dropped body", state: "todo", project }, guard(locations.project, ["tasks.create"])),
      ];
      for (const create of creates) { const result = await create(); assert.equal(result.ok, false, JSON.stringify(result)); assert.equal(result.error.code, "partial"); assert.ok(result.error.affected.length); }
    } finally { fake.connection.request = req; }
    console.log("PASS: accepted but missing create bodies never produce a verified creation receipt");
  }
  {
    const first = await knowledge.projects.materials.append(project, { title: "First material", content: "First body", presentation: "inline" }, guard(locations.project, ["projects.materials.append"]));
    await knowledge.projects.materials.append(project, { title: "Next material", content: "Next body", presentation: "inline" }, guard(locations.project, ["projects.materials.append"]));
    const before = await knowledge.projects.materials.read(first.value.created);
    assert.equal(before.value.value.presentation, "inline"); assert.equal(before.value.value.content, "First body");
    const changed = await knowledge.projects.materials.update(first.value.created, { title: "Renamed material", edits: [{ before: "First body", after: "Updated body" }] }, { ...guard(locations.project, ["projects.materials.update"]), expected: before.value.version });
    assert.equal(changed.value.verified, true, JSON.stringify(changed));
    const after = await knowledge.projects.materials.read(first.value.created);
    assert.equal(after.value.value.content, "Updated body"); assert.equal(after.value.value.title, "Renamed material");
    assert.ok((await knowledge.projects.read(project)).value.value.content.includes("Next body"));
    console.log("PASS: inline material references read and update only their bounded section");
  }
  {
    const root = path.join(temporary, "timezone-override"); fs.mkdirSync(root);
    const configured = structuredClone(settings); configured.preferences.timezone = "America/Los_Angeles"; configured.knowledgeBackend.configurations[0].layout.locations = locations;
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify(configured));
    fs.writeFileSync(path.join(root, "grants.json"), JSON.stringify({ schemaVersion: 1, grants: [{ id: "daily", backendId: "primary", root: { scope: SPACE.id, id: "daily-notes" }, operations: ["tasks.create"], unattended: false }] }));
    const runtime = bootstrap({ env: { GPK_CONTROL_ROOT: root, HOME: temporary }, secrets: memorySecretStore(), createConnection: () => fake.connection });
    const RealDate = globalThis.Date;
    globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : ["2026-01-01T23:30:00Z"])); } };
    try {
      const task = await runtime.operations.tasksCreate({ title: "Timezone placement", content: "", state: "todo" });
      assert.equal(task.ok, true, JSON.stringify(task)); assert.equal(fake.tasks.get(task.value.created.id).container.date, "2026-01-01");
      assert.equal((await runtime.operations.reviewInventory("daily")).value.today, "2026-01-01");
    } finally { globalThis.Date = RealDate; await runtime.close(); }
    console.log("PASS: the configured timezone controls both Task placement and the review date");
  }
  for (const failed of ["Areas", "Projects", "Paused", "Sources", "Wikis", "Outputs"]) {
    const backend = fakeCraft(); const req = backend.connection.request; let once = true;
    const stepRoot = path.join(temporary, `resume-setup-${failed}`);
    backend.connection.request = async (method, path, body) => {
      const matchFolder = method === "POST" && path === "/folders" && body?.folders?.[0]?.name === failed;
      if (once && matchFolder) { once = false; return { ok: false, error: { code: "unavailable", message: "Transient failure", affected: [], next: "Inspect and retry" } }; }
      return req(method, path, body);
    };
    const first = createCraftAdapter({ connection: backend.connection, backendId: "primary", controlRoot: stepRoot });
    assert.equal((await first.workspace.establish(plan)).error.code, "partial");
    // A fresh adapter uses the persisted local setup log in `.gpk` verified against Craft, not an in-memory recovery map or a Craft system document.
    const second = createCraftAdapter({ connection: backend.connection, backendId: "primary", controlRoot: stepRoot });
    const resumed = await second.workspace.establish(plan); assert.equal(resumed.ok, true, JSON.stringify(resumed));
    assert.equal([...backend.folders.values()].filter(f => f.name === "Review").length, 1);
    assert.equal([...backend.folders.values()].filter(f => f.name === "Areas").length, 1);
    assert.equal([...backend.folders.values()].filter(f => f.name === "Projects").length, 1);
    assert.equal([...backend.folders.values()].filter(f => f.parentId === resumed.value.locations.project.id).length, 5);
    assert.equal(backend.documents.size, 0, "no system or collection host documents are created when templates: false");
    assert.equal(backend.collections.size, 0);
  }
  console.log("PASS: Setup resumes each interrupted creation step from local .gpk logs and Craft verification without GPK System documents or duplicates");
  {
    const req = fake.connection.request; let pages = 0;
    fake.connection.request = async (method, path, body) => method === "GET" && path.startsWith(`/documents?folderId=${locations.area.id}`)
      ? { ok: true, value: { items: [], nextCursor: String(++pages) }, limits: [] }
      : req(method, path, body);
    try { assert.equal((await knowledge.areas.query({})).error.code, "unavailable"); assert.equal(pages, 50); }
    finally { fake.connection.request = req; }
    console.log("PASS: a folder listing page cap fails explicitly instead of claiming complete coverage");
  }
  {
    const script = fs.readFileSync(path.join(repo, "src/onboarding/page.html"), "utf8").match(/<script>([\s\S]*)<\/script>/)[1].replace(/\nstartConsole\(\);\s*$/, "");
    const context = vm.createContext({ location: { pathname: "/sources" }, navigator: { language: "en" }, setInterval, clearInterval });
    vm.runInContext(script, context);
    vm.runInContext(`
      h = (tag, props, ...children) => ({ tag, props: props || {}, children: children.flat(), value: props?.value || "", replaceChildren(...next) { this.children = next.flat(); }, setAttribute() {}, addEventListener() {} });
      svgIcon = kind => ({ tag: "svg", kind });
      const missing = missingGrantSelections(
        [{ backendId: "primary", root: { scope: "s", id: "inbox" }, operations: ["tasks.update", "links.add"] }],
        [{ backendId: "primary", root: { scope: "s", id: "inbox" }, operations: ["tasks.update"] }],
        "primary",
      );
      const params = extractSchemaParams({
        type: "object",
        required: ["cadence"],
        properties: {
          cadence: { type: "string", enum: ["daily", "weekly", "monthly"] },
          horizonDays: { type: "integer" },
        },
      });
      const explorer = toolsView([
        { name: "gpk_review_inventory", description: "Snapshot review", annotations: { readOnlyHint: true }, inputSchema: { type: "object", required: ["cadence"], properties: { cadence: { type: "string", enum: ["daily", "weekly", "monthly"] } } } },
      ]);
      state = { ingestion: { enabled: false, origins: [] }, hosts: { codex: { installed: false, blockingQuestionPanel: false } } };
      const sessionCard = JSON.stringify(conversationsView());
      const hiddenCodexCard = codexPanelCard();
      state.hosts = { codex: { installed: true, blockingQuestionPanel: false, enableCommand: "codex features enable default_mode_request_user_input" } };
      const warnCodexCard = JSON.stringify(codexPanelCard());
      state.hosts = { codex: { installed: true, blockingQuestionPanel: true, enableCommand: "codex features enable default_mode_request_user_input" } };
      const quietEnabledCard = codexPanelCard();
      codexJustEnabled = true;
      const freshEnabledCard = JSON.stringify(codexPanelCard());
      form = { workspace: "dedicated", metadataLanguage: "zh-CN", timezone: "", names: { host: "GPK", areas: "领域", projects: "项目", sources: "来源", wikis: "知识", outputs: "产出" }, adopt: {} };
      const dedicatedPlan = JSON.stringify(planContent());
      form.workspace = "shared";
      const sharedPlan = JSON.stringify(planContent());
      globalThis.__missing = missing;
      globalThis.__params = params;
      globalThis.__skillsCount = SKILLS_CATALOG.length;
      globalThis.__currentPath = currentPath;
      globalThis.__explorerTag = explorer.tag;
      globalThis.__hasSessionDepth = sessionCard.includes("session-depth");
      globalThis.__hiddenCodexCard = hiddenCodexCard;
      globalThis.__warnCodexCard = warnCodexCard;
      globalThis.__quietEnabledCard = quietEnabledCard;
      globalThis.__freshEnabledCard = freshEnabledCard;
      globalThis.__dedicatedPlan = dedicatedPlan;
      globalThis.__sharedPlan = sharedPlan;
    `, context);
    assert.equal(context.__currentPath, "/config", "/sources redirects cleanly into Configuration");
    assert.deepEqual(JSON.parse(JSON.stringify(context.__missing)), [{ root: "inbox", operations: ["links.add"] }]);
    assert.equal(context.__skillsCount, 6);
    assert.equal(context.__params[0].name, "cadence");
    assert.equal(context.__params[0].required, true);
    assert.match(context.__params[0].type, /daily.*weekly.*monthly/);
    assert.equal(context.__params[1].required, false);
    assert.equal(context.__explorerTag, "div");
    assert.equal(context.__hasSessionDepth, false, "Configuration session retention omits legacy depth dropdown");
    assert.equal(context.__hiddenCodexCard, null, "Codex banner stays hidden when Codex is not installed");
    assert.match(context.__warnCodexCard, /codex features enable default_mode_request_user_input/);
    assert.equal(context.__quietEnabledCard, null, "Codex banner stays hidden once already enabled across prior sessions");
    assert.match(context.__freshEnabledCard, /new Codex session|fresh Codex session/i, "Newly enabled Codex banner reminds user to start a fresh session");
    assert.doesNotMatch(context.__dedicatedPlan, /"GPK"/, "Dedicated preview puts all five entity folders directly at top level without a GPK wrapper folder");
    assert.match(context.__dedicatedPlan, /"领域".*"项目".*"来源".*"知识".*"产出"/, "Dedicated preview lists all five entity folders");
    assert.match(context.__sharedPlan, /"GPK".*"领域".*"项目".*"来源"/, "Shared preview nests all five entity folders inside one GPK folder");
    console.log("PASS: Console auto-detects missing workspace grants and renders Skill-to-MCP structured explorer");
  }
  {
    const isolatedHome = path.join(temporary, "codex-panel-home");
    const isolatedRoot = path.join(temporary, "codex-panel-control");
    fs.mkdirSync(isolatedHome, { recursive: true });
    const booted = bootstrap({
      env: { GPK_CONTROL_ROOT: isolatedRoot, HOME: isolatedHome, PATH: "" },
      secrets: memorySecretStore(),
      createConnection: () => fakeCraft().connection,
      openBrowser: async () => false,
    });
    try {
      const opened = await booted.onboarding.open("console");
      assert.equal(opened.ok, true);
      const launchRes = await fetch(opened.value.url, { redirect: "manual" });
      assert.equal(launchRes.status, 303);
      const cookie = launchRes.headers.get("set-cookie").split(";")[0];
      const baseOrigin = new URL(opened.value.url).origin;
      const getLocal = async () => (await fetch(`${baseOrigin}/api/local`, { headers: { cookie } })).json();
      const postEnable = async (headers = {}, body = { enable: true }) => fetch(`${baseOrigin}/api/host/codex-panel`, {
        method: "POST",
        headers: { cookie, origin: baseOrigin, "sec-fetch-site": "same-origin", "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });

      const beforeInstall = await getLocal();
      assert.equal(beforeInstall.ok, true);
      assert.deepEqual(beforeInstall.value.hosts.codex, {
        installed: false,
        blockingQuestionPanel: false,
        enableCommand: "codex features enable default_mode_request_user_input",
      });

      const codexDir = path.join(isolatedHome, ".codex");
      const configPath = path.join(codexDir, "config.toml");
      fs.mkdirSync(codexDir, { recursive: true });
      fs.writeFileSync(configPath, [
        "# default_mode_request_user_input = true",
        'model = "gpt-5.4"',
        "",
        "[features]",
        "unified_exec = true # keep comment",
        "default_mode_request_user_input = false # flip me",
        "",
        '[projects."/tmp/example"]',
        'trust_level = "trusted"',
        "",
      ].join("\n"));

      const unconfigured = await getLocal();
      assert.equal(unconfigured.value.hosts.codex.installed, true);
      assert.equal(unconfigured.value.hosts.codex.blockingQuestionPanel, false);

      // Same-origin browser markers remain mandatory for host configuration changes.
      const forged = await fetch(`${baseOrigin}/api/host/codex-panel`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ enable: true }),
      });
      assert.equal(forged.status, 403);

      // Symlinked config.toml is refused fail-closed without mutating the target.
      const outside = path.join(temporary, "outside-codex.toml");
      fs.writeFileSync(outside, "outside = true\n");
      fs.unlinkSync(configPath);
      fs.symlinkSync(outside, configPath);
      const symlinkAttempt = await (await postEnable()).json();
      assert.equal(symlinkAttempt.ok, false);
      assert.equal(symlinkAttempt.error.code, "invalid");
      assert.equal(fs.readFileSync(outside, "utf8"), "outside = true\n");

      // Restore real config.toml and verify surgical atomic enablement preserves comments & sections.
      fs.unlinkSync(configPath);
      fs.writeFileSync(configPath, [
        "# default_mode_request_user_input = true",
        'model = "gpt-5.4"',
        "",
        "[features]",
        "unified_exec = true # keep comment",
        "default_mode_request_user_input = false # flip me",
        "",
        '[projects."/tmp/example"]',
        'trust_level = "trusted"',
        "",
      ].join("\n"));
      const enabledRes = await (await postEnable()).json();
      assert.equal(enabledRes.ok, true, JSON.stringify(enabledRes));
      assert.equal(enabledRes.value.blockingQuestionPanel, true);
      const written = fs.readFileSync(configPath, "utf8");
      assert.match(written, /suppress_unstable_features_warning = true/);
      assert.match(written, /model = "gpt-5\.4"/);
      assert.match(written, /unified_exec = true # keep comment/);
      assert.match(written, /default_mode_request_user_input = true # flip me/);
      assert.match(written, /\[projects\."\/tmp\/example"\]/);
      assert.equal((await getLocal()).value.hosts.codex.blockingQuestionPanel, true);

      // Also handles inline features table (including trailing comma + brace in comment), multiline strings, and [[array_of_tables]].
      fs.writeFileSync(configPath, [
        'prompt = """',
        "[features]",
        "default_mode_request_user_input = true",
        '"""',
        "features = { unified_exec = true, } # keep } in comment",
        "",
        "[[mcp_servers]]",
        'name = "demo"',
        "",
      ].join("\n"));
      assert.equal((await getLocal()).value.hosts.codex.blockingQuestionPanel, false, "multiline string [features] is not misparsed as real table");
      assert.equal((await (await postEnable()).json()).ok, true);
      const complexToml = fs.readFileSync(configPath, "utf8");
      assert.doesNotMatch(complexToml, /,,/, "trailing comma in inline table does not produce double comma");
      assert.match(complexToml, /# keep \} in comment/, "inline comment with brace is preserved intact");
      assert.ok(complexToml.indexOf("suppress_unstable_features_warning = true") < complexToml.indexOf('prompt = """') || complexToml.indexOf("suppress_unstable_features_warning = true") < complexToml.indexOf("[[mcp_servers]]"), "top-level warning flag is placed before first real table header, never inside multiline string");
      assert.equal((await getLocal()).value.hosts.codex.blockingQuestionPanel, true);
    } finally {
      await booted.close();
    }
    console.log("PASS: Console detects Codex blocking-panel readiness and enables it safely with same-origin and symlink guards");
  }
  {
    // Legacy settings.json containing `depth` and Craft spaces holding unmodified v1 templates upgrade seamlessly.
    const legacyRoot = path.join(temporary, "legacy-template-compat");
    fs.mkdirSync(legacyRoot, { recursive: true });
    const fake = fakeCraft();
    let locations = null;
    const knowledge = createCraftAdapter({ connection: fake.connection, backendId: "craft", layout: async () => ({ ok: true, value: locations, limits: [] }) });
    const established = await knowledge.workspace.establish({ ...plan, templates: true });
    assert.equal(established.ok, true);
    locations = established.value.locations;
    const areaTemplate = established.value.templateBindings.area;
    const projectTemplate = established.value.templateBindings.project;
    const sourceTemplate = established.value.templateBindings.source;
    const wikiTemplate = established.value.templateBindings.wiki;
    const outputTemplate = established.value.templateBindings.output;
    fake.documents.get(areaTemplate.id).body = [
      "## Vision & Responsibilities",
      "- Vision: {{long_term_direction_and_why_it_matters}}",
      "- Responsibilities: {{continuing_commitments_standards_and_bottom_lines}}",
      "## Current Context",
      "{{relevant_circumstances_constraints_and_evidence}}",
      "## Strategy & Possible Actions",
      "{{current_strategy_possible_stages_and_project_or_task_candidates}}",
      "## Operating & Review Guidance",
      "- Information intake: {{what_is_relevant_and_when_to_prepare_ingest_or_act}}",
      "- Review: {{useful_cadence_questions_standards_and_evidence}}",
      "- Calibration: {{when_to_reconsider_priorities_or_propose_new_actions}}",
      "## Related Work & Knowledge",
      "{{verified_useful_references}}",
      "## Review Observations",
      "{{observed_changes_evidence_decisions_and_reasons}}",
    ].map((markdown, i) => ({ id: `v1-a-${i}`, type: "text", markdown }));
    fake.documents.get(projectTemplate.id).body = [
      "- Expected horizon: {{expected_horizon}}",
      "## Plan & Actions",
      "- ☐ {{accepted_action}}",
      "   - Done when: {{completion_condition}}",
      "   - Materials: {{verified_material_references}}",
      "   - Planned attention: {{single_optional_time}}",
      "## Objective",
      "{{intended_change_and_why_it_matters}}",
      "## Key Results & Evidence",
      "- **{{outcome}}**",
      "  - Evidence / acceptance: {{observable_evidence_and_success_condition}}",
      "  - Current evidence: {{known_baseline_or_explicit_gap}}",
      "## Scope & Constraints",
      "- In scope: {{included_work}}",
      "- Out of scope: {{excluded_work}}",
      "- Constraints: {{capacity_prerequisites_and_fixed_commitments}}",
      "- Open questions: {{material_unknowns}}",
      "## Process & Knowledge",
      "{{useful_process_content_and_source_wiki_artifact_references}}",
      "## Results & Review",
      "{{actual_results_kr_evidence_decisions_and_remaining_task_disposition}}",
    ].map((markdown, i) => ({ id: `v1-p-${i}`, type: "text", markdown }));
    fake.documents.get(outputTemplate.id).body = [
      "- Artifact: {{authoritative_body_or_verified_artifact_reference}}",
      "- Intended use: {{purpose_and_intended_audience}}",
      "- Produced by: {{actual_project_task_or_independent_context}}",
      "## Summary",
      "{{what_the_artifact_provides_and_why_it_is_retained}}",
      "## Artifact Content",
      "{{authoritative_artifact_content}}",
      "## Use, Evidence & Limits",
      "{{actual_use_validation_and_limits}}",
      "## Related References",
      "{{verified_source_wiki_producer_and_artifact_references}}",
    ].map((markdown, i) => ({ id: `v1-o-${i}`, type: "text", markdown }));
    fake.documents.get(sourceTemplate.id).body = [
      { id: "v1-s-1", type: "text", markdown: "- Origin: {{work_creator_and_original_locator_when_known}}" },
      { id: "v1-s-2", type: "text", markdown: "- Accessed input: {{actual_input_locator_version_and_access_boundary}}" },
      { id: "v1-s-3", type: "text", markdown: "## Summary & Coverage" },
      { id: "v1-s-4", type: "text", markdown: "{{summary_of_material_actually_read_and_explicit_coverage_limits}}" },
      { id: "v1-s-5", type: "text", markdown: "## Prepared Material" },
      { id: "v1-s-6", type: "text", markdown: "- Purpose: {{intended_use_and_requested_preparation}}" },
      { id: "v1-s-7", type: "text", markdown: "- Material: {{prepared_content_or_verified_retained_reference}}" },
      { id: "v1-s-8", type: "text", markdown: "- Limits: {{remaining_access_preparation_or_verification_gaps}}" },
      { id: "v1-s-9", type: "text", markdown: "## References & Variants" },
      { id: "v1-s-10", type: "text", markdown: "{{verified_original_variant_and_citation_references_with_context}}" },
      { id: "v1-s-11", type: "text", markdown: "## Uses & Related Work" },
      { id: "v1-s-12", type: "text", markdown: "{{actual_uses_supported_proposals_and_project_task_wiki_references}}" },
    ];
    fake.documents.get(wikiTemplate.id).body = [
      { id: "v1-w-1", type: "text", markdown: "## Summary & Scope" },
      { id: "v1-w-2", type: "text", markdown: "{{independently_useful_subject_question_or_entity_and_scope}}" },
      { id: "v1-w-3", type: "text", markdown: "## Explanation" },
      { id: "v1-w-4", type: "text", markdown: "{{coherent_explanation_with_nearby_source_citations}}" },
      { id: "v1-w-5", type: "text", markdown: "## Evidence, Limits & Disagreements" },
      { id: "v1-w-6", type: "text", markdown: "{{support_contradictions_qualifications_uncertainty_and_attributed_inferences}}" },
      { id: "v1-w-7", type: "text", markdown: "## Open Questions" },
      { id: "v1-w-8", type: "text", markdown: "{{meaningful_unresolved_questions}}" },
      { id: "v1-w-9", type: "text", markdown: "## Related Knowledge & Uses" },
      { id: "v1-w-10", type: "text", markdown: "{{verified_wiki_source_project_and_use_references}}" },
    ];
    fs.writeFileSync(path.join(legacyRoot, "settings.json"), JSON.stringify({
      ...settings,
      knowledgeBackend: { activeId: "craft", configurations: [{ id: "craft", adapter: "craft", instance: SPACE.id, connection: { kind: "mcp", transport: "http", endpoint: { kind: "public-url", url: "https://mcp.craft.do/my/mcp" } }, layout: { locations } }] },
      templates: { ...established.value.templateBindings, task: null },
      ingestion: { automatic: { enabled: false, retention: "summary", depth: "save", instructions: "", origins: [] } },
      files: { roots: [] },
    }, null, 2));
    fs.writeFileSync(path.join(legacyRoot, "grants.json"), JSON.stringify({
      schemaVersion: 1,
      grants: [{ id: "g-1", backendId: "craft", root: locations.source, operations: ["sources.create"], unattended: false }],
    }, null, 2));
    const booted = bootstrap({
      env: { GPK_CONTROL_ROOT: legacyRoot, HOME: temporary },
      secrets: memorySecretStore(),
      createConnection: () => fake.connection,
    });
    const status = await booted.operations.status(["templates"]);
    assert.equal(status.ok, true, JSON.stringify(status));
    assert.equal(status.value.settings, "ready");
    assert.equal(status.value.uploads, "connected");
    assert.equal(status.value.templates.area.customized, false, "unmodified v1 Craft Area template falls back to streamlined bundled default");
    assert.match(status.value.templates.area.content, /## Strategy & Current Focus/, "non-customized status template exposes current bundled blueprint instead of stale v1 headings");
    assert.doesNotMatch(status.value.templates.area.content, /## Operating & Review Guidance/);
    assert.equal(status.value.templates.project.customized, false, "unmodified v1 Craft Project template falls back to streamlined bundled default");
    assert.match(status.value.templates.project.content, /## Objective & Outcomes[\s\S]*## Plan & Actions/);
    assert.equal(status.value.templates.source.customized, false, "unmodified v1 Craft Source template falls back to streamlined bundled default");
    assert.equal(status.value.templates.wiki.customized, false, "unmodified v1 Craft Wiki template falls back to streamlined bundled default");
    assert.equal(status.value.templates.output.customized, false, "unmodified v1 Craft Output template falls back to streamlined bundled default");
    assert.equal(status.value.customTemplates, undefined);

    // Appending new sections or transition notes to records that already have `## Links` keeps `## Links` at the bottom.
    const linkGuard = [
      { backendId: "craft", root: locations.wiki, operations: ["wikis.create", "wikis.update", "links.add"], unattended: false },
      { backendId: "craft", root: locations.source, operations: ["sources.create"], unattended: false },
      { backendId: "craft", root: locations.area, operations: ["areas.create", "areas.update", "areas.transition", "links.add"], unattended: false },
      { backendId: "craft", root: locations.project, operations: ["projects.create", "projects.update", "projects.transition", "links.add"], unattended: false },
    ];
    const srcForLink = await knowledge.sources.create({ title: "Ref Source", content: "Core claim." }, { grants: linkGuard });
    const wikiWithLinks = await knowledge.wikis.create({ title: "Agent Loop Patterns", content: "## Initial Section\n\nFirst synthesis." }, { grants: linkGuard });
    await knowledge.links.add({ from: wikiWithLinks.value.created, to: srcForLink.value.created, context: "Initial citation" }, { grants: linkGuard });
    const appendedWiki = await knowledge.wikis.update(wikiWithLinks.value.created, { append: "## Second Section\n\nFollow-up synthesis." }, { grants: linkGuard });
    assert.equal(appendedWiki.ok, true);
    const wikiBack = (await knowledge.wikis.read(wikiWithLinks.value.created)).value.value.content;
    assert.ok(wikiBack.indexOf("## Second Section") < wikiBack.indexOf("## Links"), `Wiki append stays above ## Links: ${wikiBack}`);

    const areaWithLinks = await knowledge.areas.create({ title: "AI Engineering", content: "## Vision & Responsibilities\n\nBuild reliable agents.", state: "active" }, { grants: linkGuard });
    await knowledge.links.add({ from: areaWithLinks.value.created, to: srcForLink.value.created, context: "Area reference" }, { grants: linkGuard });
    await knowledge.areas.update(areaWithLinks.value.created, { append: "## Strategy & Current Focus\n\nShip v0.1 first." }, { grants: linkGuard });
    const areaBack = (await knowledge.areas.read(areaWithLinks.value.created)).value.value.content;
    assert.ok(areaBack.indexOf("## Strategy & Current Focus") < areaBack.indexOf("## Links"), `Area append stays above ## Links: ${areaBack}`);

    const projWithLinks = await knowledge.projects.create({ title: "Agent Runtime v0.1", content: "## Objective & Outcomes\n\nVerify checkpoint latency.", state: "planned", primaryArea: areaWithLinks.value.created }, { grants: linkGuard });
    await knowledge.links.add({ from: projWithLinks.value.created, to: srcForLink.value.created, context: "Project reference" }, { grants: linkGuard });
    await knowledge.projects.transition(projWithLinks.value.created, "active", "Committed for current sprint", { grants: linkGuard });
    await knowledge.projects.update(projWithLinks.value.created, { append: "## Results & Review\n\n2026-11-22: Latency verified." }, { grants: linkGuard });
    const projBack = (await knowledge.projects.read(projWithLinks.value.created)).value.value.content;
    assert.ok(projBack.indexOf("active (") < projBack.indexOf("## Links") && projBack.indexOf("## Results & Review") < projBack.indexOf("## Links"), `Project transition & append stay above ## Links: ${projBack}`);

    // Chinese Plan heading ("## 计划与行动") places initial Tasks directly under the Plan section, above trailing sections.
    const zhGuard = [{ backendId: "craft", root: locations.area, operations: ["areas.create"], unattended: false }, { backendId: "craft", root: locations.project, operations: ["projects.create", "tasks.create"], unattended: false }];
    const zhArea = await knowledge.areas.create({ title: "产品方向", content: "## 方向与标准\n\n聚焦高频真实痛点。", state: "active" }, { grants: zhGuard });
    assert.equal(zhArea.ok, true);
    const zhProject = await knowledge.projects.create({
      title: "博客迁移",
      content: "## 目标与验收\n\n两周内完成域名切换且历史链接不断。\n\n## 计划与行动\n\n## 约束与边界\n\n月底前原主机到期。",
      state: "active",
      primaryArea: zhArea.value.created,
      initialTasks: undefined,
    }, { grants: zhGuard });
    assert.equal(zhProject.ok, true);
    const zhTask = await knowledge.tasks.create({ title: "配置 DNS 解析", content: "", state: "todo", project: zhProject.value.created }, { grants: zhGuard });
    assert.equal(zhTask.ok, true);
    const readZhProject = await knowledge.projects.read(zhProject.value.created);
    assert.equal(readZhProject.ok, true);
    const planPos = readZhProject.value.value.content.indexOf("## 计划与行动");
    const taskPos = readZhProject.value.value.content.indexOf("配置 DNS 解析");
    const constraintPos = readZhProject.value.value.content.indexOf("## 约束与边界");
    assert.ok(planPos >= 0 && taskPos > planPos && constraintPos > taskPos, `Chinese Plan heading positions task before trailing section: ${readZhProject.value.value.content}`);
    fake.documents.get(sourceTemplate.id).body.push({ id: "user-edit", type: "text", markdown: "## My Custom Takeaway" });
    const edited = await booted.operations.status(["templates"]);
    assert.equal(edited.ok, true);
    // Cache invalidated on template binding update or fresh boot; verify fresh boot sees real user edit as customized.
    const freshBoot = bootstrap({
      env: { GPK_CONTROL_ROOT: legacyRoot, HOME: temporary },
      secrets: memorySecretStore(),
      createConnection: () => fake.connection,
    });
    const freshStatus = await freshBoot.operations.status(["templates"]);
    assert.equal(freshStatus.ok, true);
    assert.equal(freshStatus.value.templates.source.customized, true, "genuine user edit in Craft Templates is preserved as customized");
    assert.match(freshStatus.value.customTemplates?.source ?? "", /My Custom Takeaway/);
    console.log("PASS: legacy settings.json depth compatibility and unmodified v1 Craft template fallback");
    await booted.close();
    await freshBoot.close();
  }
  {
    // Deep review regressions:
    // 1) Multi-task Project listTasks() containerHints refinement (no false unauthorized or lost project ref)
    // 2) UUID spaceId in craftdocs://open?spaceId=...&blockId=... (extracts blockId and rejects foreign spaceId)
    // 3) External Craft folder drag-and-drop visibility after 1.5s burst TTL + stateless root Project partial query disclosure
    // 4) Leading `# <Title>` + `- Status:` + `- Primary Area:` stripping, bracketed Area titles, and Primary Area prose guard
    // 5) Multi-line <callout> & fenced HTML comments in templates, and local media upload inserted above `## Links`
    // 6) 0600 file modes on .gpk files, sessionsConfigureSimple preserving origins + settingsVersion, and setupGrant consolidation
    const uuidSpace = { id: "11111111-2222-3333-4444-555555555555", name: "UUID Space", timezone: "UTC" };
    const baseFake = fakeCraft();
    const uuidConnection = {
      ...baseFake.connection,
      space: async () => ({ ok: true, value: uuidSpace, limits: [] }),
      status: async () => ({ configured: true, endpoint: "https://connect.craft.do/links/***/api/v1", tokens: "verified", space: uuidSpace }),
      peekStatus: async () => ({ configured: true, endpoint: "https://connect.craft.do/links/***/api/v1", tokens: "verified", space: uuidSpace }),
      request: async (method, reqPath, body) => reqPath === "/connection"
        ? { ok: true, value: { space: uuidSpace }, limits: [] }
        : baseFake.connection.request(method, reqPath, body),
    };
    const mediaDir = path.join(temporary, "deep-review-media");
    fs.mkdirSync(mediaDir, { recursive: true });
    const imgPath = path.join(mediaDir, "diagram.png");
    fs.writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    let uuidLocations = null;
    const uuidAdapter = createCraftAdapter({
      connection: uuidConnection,
      backendId: "primary",
      layout: async () => ({ ok: true, value: uuidLocations, limits: [] }),
      files: async () => ({ ok: true, value: { roots: [mediaDir], unrestricted: false }, limits: [] }),
    });
    const established = await uuidAdapter.workspace.establish({
      areas: { name: "Areas" },
      projects: { name: "Projects" },
      sources: { name: "Sources" },
      wikis: { name: "Wikis" },
      outputs: { name: "Outputs" },
      templates: true,
    });
    assert.equal(established.ok, true, JSON.stringify(established));
    uuidLocations = established.value.locations;
    const fullGrants = [
      { backendId: "primary", root: uuidLocations.area, operations: ["areas.create", "areas.update", "areas.transition", "links.add"], unattended: false },
      { backendId: "primary", root: uuidLocations.project, operations: ["projects.create", "projects.update", "projects.transition", "projects.assignArea", "tasks.create", "tasks.update", "tasks.transition", "links.add"], unattended: false },
      { backendId: "primary", root: uuidLocations.source, operations: ["sources.create", "sources.update", "links.add"], unattended: false },
    ];

    // Leading `# <Title>` + `- Status:` + `- Primary Area:` stripping + bracketed Area title `[2026]`
    const bracketArea = await uuidAdapter.areas.create({
      title: "Systems [2026]",
      content: "# Systems [2026]\n\n- Status: active\n\n## Vision\n\nReliable infrastructure.",
      state: "active",
    }, { grants: fullGrants });
    assert.equal(bracketArea.ok, true, JSON.stringify(bracketArea));
    const readBracketArea = await uuidAdapter.areas.read(bracketArea.value.created);
    assert.equal(readBracketArea.value.value.content, "## Vision\n\nReliable infrastructure.");

    const multiTaskProj = await uuidAdapter.projects.create({
      title: "Kernel Benchmark",
      content: `# Kernel Benchmark\n\n- Status: active\n- Primary Area: [Systems [2026]](block://${bracketArea.value.created.id})\n\n## Objective & Outcomes\n\nMeasure latency.\n\n## Plan & Actions`,
      state: "active",
      primaryArea: bracketArea.value.created,
    }, { grants: fullGrants });
    assert.equal(multiTaskProj.ok, true, JSON.stringify(multiTaskProj));
    const readProj = await uuidAdapter.projects.read(multiTaskProj.value.created);
    assert.equal(readProj.value.value.primaryArea?.id, bracketArea.value.created.id, "bracketed Area title parses primaryArea cleanly");
    assert.ok(!readProj.value.value.content.includes("# Kernel Benchmark") && !readProj.value.value.content.includes("Status:") && !readProj.value.value.content.includes("Primary Area:"), `leading title and system lines stripped: ${readProj.value.value.content}`);

    // Prose edits/appends cannot spoof `- Primary Area:` without projects.assignArea
    const spoofAppend = await uuidAdapter.projects.update(
      multiTaskProj.value.created,
      { append: `- Primary Area: [Spoof](block://${bracketArea.value.created.id})` },
      { grants: fullGrants },
    );
    assert.equal(spoofAppend.ok, false);
    assert.equal(spoofAppend.error.code, "invalid");

    // Create two Tasks in the Project, then use a FRESH adapter instance (empty containerHints!) to read taskA via space-wide listTasks(),
    // which caches taskB's raw document container hint; verify taskB still resolves to kind: "project" on read and update!
    const taskA = await uuidAdapter.tasks.create({ title: "First benchmark task", content: "", state: "todo", project: multiTaskProj.value.created }, { grants: fullGrants });
    const taskB = await uuidAdapter.tasks.create({ title: "Second benchmark task", content: "", state: "todo", project: multiTaskProj.value.created }, { grants: fullGrants });
    assert.equal(taskA.ok && taskB.ok, true);

    const coldAdapter = createCraftAdapter({
      connection: uuidConnection,
      backendId: "primary",
      layout: async () => ({ ok: true, value: uuidLocations, limits: [] }),
    });
    const readTaskA = await coldAdapter.tasks.read(taskA.value.created);
    assert.equal(readTaskA.ok, true, JSON.stringify(readTaskA));
    assert.equal(readTaskA.value.value.project?.id, multiTaskProj.value.created.id);
    const readTaskB = await coldAdapter.tasks.read(taskB.value.created);
    assert.equal(readTaskB.ok, true, JSON.stringify(readTaskB));
    assert.equal(readTaskB.value.value.project?.id, multiTaskProj.value.created.id, "sibling Project Task retains project ownership after listTasks hint caching");
    const updateTaskB = await coldAdapter.tasks.update(taskB.value.created, { append: "Recorded latency numbers." }, { grants: fullGrants });
    assert.equal(updateTaskB.ok, true, `sibling Project Task update succeeds under Project grant: ${JSON.stringify(updateTaskB)}`);

    // UUID spaceId in craftdocs://open?spaceId=...&blockId=... extracts blockId (not spaceId!) and rejects foreign spaceId
    const validDeepLink = `craftdocs://open?spaceId=${uuidSpace.id}&blockId=${multiTaskProj.value.created.id}`;
    const foreignDeepLink = `craftdocs://open?spaceId=99999999-8888-7777-6666-555555555555&blockId=${multiTaskProj.value.created.id}`;
    const resolvedProj = await uuidAdapter.projects.resolve(validDeepLink);
    assert.equal(resolvedProj.ok, true, JSON.stringify(resolvedProj));
    assert.equal(resolvedProj.value.id, multiTaskProj.value.created.id);
    assert.equal((await uuidAdapter.projects.resolve(foreignDeepLink)).error.code, "invalid");
    assert.equal((await uuidAdapter.tasks.resolve(`craftdocs://open?spaceId=${uuidSpace.id}&blockId=${taskB.value.created.id}`)).value.id, taskB.value.created.id);
    assert.equal((await uuidAdapter.tasks.resolve(`craftdocs://open?spaceId=99999999-8888-7777-6666-555555555555&blockId=${taskB.value.created.id}`)).error.code, "invalid");

    // External Craft folder drag-and-drop updates projects.read after the 1.5s burst TTL, and stateless root Project marks state query partial
    const pausedFolder = [...baseFake.folders.values()].find(folder => folder.parentId === uuidLocations.project.id && folder.name === "Paused");
    baseFake.documents.get(multiTaskProj.value.created.id).folderId = pausedFolder.id;
    const realDateNow = Date.now;
    try {
      Date.now = () => realDateNow() + 5_000;
      const afterDrag = await uuidAdapter.projects.read(multiTaskProj.value.created);
      assert.equal(afterDrag.ok, true);
      assert.equal(afterDrag.value.value.state, "paused", "external Craft sidebar folder move is reflected on read after burst TTL");
    } finally {
      Date.now = realDateNow;
    }

    const rootStatelessId = "cccccccc-1111-2222-3333-444444444444";
    baseFake.documents.set(rootStatelessId, {
      title: "Unfiled Root Project",
      folderId: uuidLocations.project.id,
      location: "folder",
      body: [{ id: "cccccccc-1111-2222-3333-444444444445", type: "text", markdown: "Sitting directly in Projects/ root." }],
    });
    const stateFiltered = await uuidAdapter.projects.query({ states: ["paused"] });
    assert.equal(stateFiltered.ok, true);
    assert.equal(stateFiltered.value.coverage, "partial", "stateless Project in Projects/ root prevents false complete coverage on state query");
    assert.ok(stateFiltered.value.gaps?.some(g => g.id === rootStatelessId));

    // Multi-line <callout> and HTML comments inside fenced code blocks survive template read-back; local media upload stays above ## Links
    const wikiTplId = established.value.templateBindings.wiki.id;
    baseFake.documents.get(wikiTplId).body = [
      { id: "wt-1", type: "text", markdown: "<callout>Line one\nLine two</callout>" },
      { id: "wt-2", type: "code", markdown: "```html\n<!-- keep comment inside code fence -->\n```" },
      { id: "wt-3", type: "text", markdown: "<!-- strip authoring comment outside fence -->\n## Core Explanation" },
    ];
    const readWikiTpl = await uuidAdapter.templates.read({ scope: uuidSpace.id, id: wikiTplId });
    assert.equal(readWikiTpl.ok, true);
    assert.ok(readWikiTpl.value.value.content.includes("<callout>Line one\nLine two</callout>"), `multi-line callout has no injected blank line: ${readWikiTpl.value.value.content}`);
    assert.ok(readWikiTpl.value.value.content.includes("<!-- keep comment inside code fence -->"), "HTML comment inside fenced code block is preserved");
    assert.ok(!readWikiTpl.value.value.content.includes("strip authoring comment outside fence"), "HTML comment outside fenced code block is stripped");

    const srcWithLinks = await uuidAdapter.sources.create({ title: "# Source Title", content: "# # Source Title\n\nInitial takeaway." }, { grants: fullGrants });
    assert.equal(srcWithLinks.ok, true);
    await uuidAdapter.links.add({ from: srcWithLinks.value.created, to: bracketArea.value.created, context: "Governing area" }, { grants: fullGrants });
    const imgUrl = `file://${imgPath}`;
    const appendedMedia = await uuidAdapter.sources.update(srcWithLinks.value.created, { append: `![diagram](${imgUrl})` }, { grants: fullGrants });
    assert.equal(appendedMedia.ok, true, JSON.stringify(appendedMedia));
    const rawBlocks = baseFake.documents.get(srcWithLinks.value.created.id).body;
    const imgIdx = rawBlocks.findIndex(b => b.type === "image");
    const linksIdx = rawBlocks.findIndex(b => /^##\s+Links\b/.test(b.markdown ?? ""));
    assert.ok(imgIdx >= 0 && linksIdx > imgIdx, "uploaded media block is inserted above ## Links");

    // Control file 0600 permissions, sessionsConfigureSimple origin preservation + settingsVersion, and setupGrant consolidation
    const permRoot = path.join(temporary, "control-perms-and-sessions");
    const sessionDir = path.join(temporary, "custom-session-origin");
    fs.mkdirSync(sessionDir, { recursive: true });
    const permRuntime = bootstrap({
      env: { GPK_CONTROL_ROOT: permRoot, HOME: temporary },
      secrets: memorySecretStore(),
      createConnection: () => uuidConnection,
    });
    try {
      const est = await permRuntime.operations.setupEstablish({
        areas: { id: uuidLocations.area.id },
        projects: { id: uuidLocations.project.id },
        sources: { id: uuidLocations.source.id },
        wikis: { id: uuidLocations.wiki.id },
        outputs: { id: uuidLocations.output.id },
      });
      assert.equal(est.ok, true, JSON.stringify(est));
      // Grant a partial operation first, then full operations via setupGrant -> consolidated to 1 grant per root, never duplicated
      assert.equal((await permRuntime.operations.setupGrant([{ root: uuidLocations.source.id, operations: ["sources.create"] }])).ok, true);
      assert.equal((await permRuntime.operations.setupGrant([{ root: uuidLocations.source.id, operations: ["sources.create", "sources.update", "links.add"] }])).ok, true);
      const listedGrants = await permRuntime.operations.grantsList();
      assert.equal(listedGrants.value.items.filter(g => g.value.root.id === uuidLocations.source.id).length, 1, "superseded partial grant is consolidated rather than duplicated");

      assert.equal((await permRuntime.operations.checkpointsManage({ action: "save", key: "ingest/perm-check", content: "ok" })).ok, true);
      if (process.platform !== "win32") {
        assert.equal(fs.statSync(path.join(permRoot, "settings.json")).mode & 0o777, 0o600);
        assert.equal(fs.statSync(path.join(permRoot, "grants.json")).mode & 0o777, 0o600);
      }

      const configuredOrigins = await permRuntime.operations.sessionsConfigure(true, [{
        id: "codex-custom",
        reader: "codex",
        location: sessionDir,
        exclusions: ["tmp/"],
        retention: "summary",
        instructions: "initial",
      }]);
      assert.equal(configuredOrigins.ok, true, JSON.stringify(configuredOrigins));
      const toggledSimple = await permRuntime.operations.sessionsConfigureSimple({ enabled: true, retention: "excerpts", instructions: "keep code" });
      assert.equal(toggledSimple.ok, true, JSON.stringify(toggledSimple));
      assert.equal(toggledSimple.value.origins.length, 1, "sessionsConfigureSimple preserves configured origins");
      assert.equal(toggledSimple.value.origins[0].retention, "excerpts");
      assert.deepEqual(toggledSimple.value.origins[0].exclusions, ["tmp/"]);
      assert.ok(typeof toggledSimple.value.settingsVersion === "string" && toggledSimple.value.settingsVersion.startsWith("sha256:"));
    } finally {
      await permRuntime.close();
    }
    console.log("PASS: multi-task Project hints, UUID spaceId deep links, burst-TTL external moves, Primary Area guards, media placement, 0600 control files and session origin preservation");
  }

  // Multi-level Propositional Outlines (indentationLevel 0..4) round-trip across create, read, verify, and TextEdit.
  {
    const outlineBody = [
      "Self-contained opening definition with $O(1)$ path length.",
      "",
      "## Core Mechanisms",
      "",
      "- **Variance stabilization**: $1/\\sqrt{d_k}$ keeps logit variance at `1.00`",
      "  - **Unscaled failure**: std grows as $\\sqrt{d_k}$, collapsing entropy to `0.199` nats at $d_k=512$",
      "    - **Apple MPS caveat**: `fp16` backward retains `~fp32` $O(T^2)$ state (`2,160 MiB` at $T=4096$)",
      "  + **Toggle proof**: verified within `3.58e-7` max abs diff",
      "1. **Stage 1**: local MPS verification",
      "  1. **Step 1a**: `torch.no_grad()` prefill baseline",
    ].join("\n");
    const wikiGuard = guard(locations.wiki, ["wikis.create", "wikis.update"]);
    const outGuard = guard(locations.output, ["outputs.create", "outputs.update"]);
    const createdWiki = await knowledge.wikis.create({ title: "Multi-Level Outline Wiki", content: outlineBody }, wikiGuard);
    assert.equal(createdWiki.ok, true, JSON.stringify(createdWiki));
    assert.equal(createdWiki.value.verified, true, "3-level outline verifies on creation");
    const rawBlocks = fake.documents.get(createdWiki.value.created.id).body;
    const listBlocks = rawBlocks.filter(b => b.listStyle);
    assert.deepEqual(
      listBlocks.map(b => [b.listStyle, b.indentationLevel ?? 0]),
      [
        ["bullet", 0],
        ["bullet", 1],
        ["bullet", 2],
        ["toggle", 1],
        ["numbered", 0],
        ["numbered", 1],
      ],
      "4+ space nested list items never turn into code blocks and preserve exact indentationLevel 0..2",
    );
    assert.equal(rawBlocks.some(b => b.type === "code"), false, "deeply indented outline items are never misparsed as code blocks");

    const readBack = await knowledge.wikis.read(createdWiki.value.created);
    assert.equal(readBack.ok, true);
    assert.ok(readBack.value.value.content.includes("\n\n  - **Unscaled failure**:"));
    assert.ok(readBack.value.value.content.includes("\n\n    - **Apple MPS caveat**:"));
    assert.ok(readBack.value.value.content.includes("\n\n  + **Toggle proof**:"));

    // In-place TextEdit preserves indentationLevel, can re-indent a bullet, and can split a nested bullet into deeper children.
    const editedOutline = await knowledge.wikis.update(
      createdWiki.value.created,
      {
        edits: [
          { before: "collapsing entropy to `0.199` nats", after: "collapsing entropy to `0.199` nats (verified)" },
          {
            before: "  1. **Step 1a**: `torch.no_grad()` prefill baseline",
            after: "    1. **Step 1a**: `torch.no_grad()` prefill baseline\n      - **Metric**: `torch.mps.current_allocated_memory()`",
          },
        ],
      },
      { ...wikiGuard, expected: readBack.value.version },
    );
    assert.equal(editedOutline.ok, true, JSON.stringify(editedOutline));
    assert.equal(editedOutline.value.verified, true, "outline TextEdit verifies preserved, changed, and split indentation levels");
    assert.notEqual(editedOutline.value.version, readBack.value.version);

    const afterEdit = await knowledge.wikis.read(createdWiki.value.created);
    assert.ok(afterEdit.value.value.content.includes("  - **Unscaled failure**: std grows as $\\sqrt{d_k}$, collapsing entropy to `0.199` nats (verified)"));
    assert.ok(afterEdit.value.value.content.includes("    1. **Step 1a**: `torch.no_grad()` prefill baseline"));
    assert.ok(afterEdit.value.value.content.includes("      - **Metric**: `torch.mps.current_allocated_memory()`"));

    const outputOutline = await knowledge.outputs.create({
      title: "Video Walkthrough Outline",
      content: [
        "- **Artifact**: Final 12-min video cut (`https://example.com/video/attention`)",
        "- **Purpose & Audience**: Engineering team onboarding",
        "- **Produced by**: Stage 1 profiling",
        "",
        "## Storyboard & Act Outline",
        "",
        "- **Act 1 (00:00–03:30)**: Why unscaled dot products saturate softmax",
        "  - **Visual**: Entropy drop from `4.37` to `0.20` nats at $d_k=512$",
      ].join("\n"),
    }, outGuard);
    assert.equal(outputOutline.ok, true);
    assert.equal(outputOutline.value.verified, true);
    const readOut = await knowledge.outputs.read(outputOutline.value.created);
    assert.ok(readOut.value.value.content.includes("  - **Visual**: Entropy drop from `4.37` to `0.20` nats at $d_k=512$"));
    console.log("PASS: multi-level Propositional Outlines and Output artifact outlines round-trip indentationLevel 0..3 across create, read, verify and TextEdit");
  }
  await craftRestApiRegression({ createCraftConnection, bootstrap, memorySecretStore, temporary, locations, settings, SPACE });
}

async function craftRestApiRegression({ createCraftConnection, bootstrap, memorySecretStore, temporary, locations, settings, SPACE }) {
  let origin;
  let expectedKey = "pdk_live_key";
  const uploaded = [];
  const server = http.createServer(async (request, response) => {
    const json = (status, value) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (request.headers.authorization !== `Bearer ${expectedKey}`) {
      return json(401, { error: "Unauthorized" });
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const raw = Buffer.concat(chunks);
    const u = new URL(request.url, origin);
    if (request.method === "GET" && u.pathname.endsWith("/connection")) {
      return json(200, { space: { id: SPACE.id, name: SPACE.name, timezone: SPACE.timezone } });
    }
    if (request.method === "POST" && u.pathname.endsWith("/upload")) {
      uploaded.push({
        fileName: u.searchParams.get("fileName"),
        pageId: u.searchParams.get("pageId"),
        type: request.headers["content-type"],
        size: raw.length,
      });
      return json(200, { blockId: "eeeeeeee-0000-0000-0000-000000000001", assetUrl: "https://r.craft.do/eeeeeeee-0000-0000-0000-000000000001" });
    }
    return json(404, { message: "not found" });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const apiUrl = `${origin}/links/capSecret77/api/v1`;
  const secrets = memorySecretStore();
  const connection = createCraftConnection({ secretKey: "gpk:craft:local", secrets, intervalMs: 0, sleep: async () => {} });
  try {
    assert.equal((await connection.request("GET", "/connection")).error.code, "unauthorized", "unconnected client fails unauthorized");
    const badKey = await connection.connect({ url: apiUrl, key: "wrong_key" });
    assert.equal(badKey.ok, false);
    assert.equal(badKey.error.code, "unauthorized");
    assert.equal(await secrets.read("gpk:craft:local"), null, "failed verification writes nothing to SecretStore");

    const connected = await connection.connect({ url: apiUrl, key: "pdk_live_key" }, SPACE.id);
    assert.equal(connected.ok, true, JSON.stringify(connected));
    assert.equal(connected.value.id, SPACE.id);
    const st = await connection.status();
    assert.equal(st.tokens, "verified");
    assert.equal(st.endpoint, `${origin}/links/***/api/v1`, "capability link ID is masked in status");

    const wrongSpace = await connection.connect({ url: apiUrl, key: "pdk_live_key" }, "different-space");
    assert.equal(wrongSpace.error.code, "invalid");

    const up = await connection.upload({ bytes: Buffer.from("PNGDATA"), contentType: "image/png", fileName: "shot.png" }, { pageId: "doc-1", position: "end" });
    assert.equal(up.ok, true, JSON.stringify(up));
    assert.equal(uploaded.length, 1);
    assert.deepEqual(uploaded[0], { fileName: "shot.png", pageId: "doc-1", type: "image/png", size: 7 });

    // Rotating the key in Craft invalidates spaceCache on 401 so status() stops claiming "verified" until reconnected.
    expectedKey = "pdk_rotated_key";
    assert.equal((await connection.request("GET", "/documents")).error.code, "unauthorized");
    const revokedStatus = await connection.status();
    assert.equal(revokedStatus.tokens, "stored", "401 clears verified spaceCache");
    assert.ok(revokedStatus.authorizationError);
    expectedKey = "pdk_live_key";
    const recoveredStatus = await connection.status();
    assert.equal(recoveredStatus.tokens, "verified", "status() re-probes /connection once authorizationError was set");

    // Legacy MCP + craft-uploads control root seamlessly reuses stored upload API credentials and upgrades settings.json on reconnect.
    const upgradeRoot = path.join(temporary, "legacy-mcp-cutover");
    fs.mkdirSync(upgradeRoot, { recursive: true });
    const upgradeSecrets = memorySecretStore();
    await upgradeSecrets.write("gpk:craft-uploads:craft", JSON.stringify({ url: apiUrl, key: "pdk_live_key" }));
    // Even if legacy OAuth JSON is still sitting under the primary key, parseCraftApiCredentials ignores it and falls back to gpk:craft-uploads:craft!
    await upgradeSecrets.write("gpk:craft:craft", JSON.stringify({ tokens: { access_token: "old-oauth" }, client: { client_id: "c1" } }));
    fs.writeFileSync(path.join(upgradeRoot, "settings.json"), JSON.stringify({
      ...settings,
      knowledgeBackend: {
        activeId: "craft",
        configurations: [{
          id: "craft",
          adapter: "craft",
          instance: SPACE.id,
          connection: { kind: "mcp", transport: "http", endpoint: { kind: "public-url", url: "https://mcp.craft.do/my/mcp" }, credentialsRef: "gpk:craft:craft" },
          uploads: { kind: "api", endpoint: { kind: "secret-reference", ref: "gpk:craft-uploads:craft" } },
          layout: { locations },
        }],
      },
    }, null, 2));
    fs.writeFileSync(path.join(upgradeRoot, "grants.json"), JSON.stringify({
      schemaVersion: 1,
      grants: [{ id: "g-1", backendId: "craft", root: locations.source, operations: ["sources.create"], unattended: false }],
    }, null, 2));
    const upgradedRuntime = bootstrap({
      env: { GPK_CONTROL_ROOT: upgradeRoot, HOME: temporary },
      secrets: upgradeSecrets,
    });
    try {
      const runtimeSt = await upgradedRuntime.operations.runtimeStatus();
      assert.equal(runtimeSt.ok, true, JSON.stringify(runtimeSt));
      assert.equal(runtimeSt.value.connection.tokens, "verified", "legacy craft-uploads API secret seamlessly powers the unified Craft REST client");
      assert.equal(runtimeSt.value.uploads, "connected");
      const reconnected = await upgradedRuntime.operations.connectionConnect(apiUrl, "pdk_live_key");
      assert.equal(reconnected.ok, true, JSON.stringify(reconnected));
      const migratedSettings = JSON.parse(fs.readFileSync(path.join(upgradeRoot, "settings.json"), "utf8"));
      assert.deepEqual(migratedSettings.knowledgeBackend.configurations[0].connection, {
        kind: "api",
        endpoint: { kind: "secret-reference", ref: "gpk:craft:craft" },
      });
      assert.equal("uploads" in migratedSettings.knowledgeBackend.configurations[0], false, "legacy separate uploads entry is cleaned up on reconnect");
      assert.equal(await upgradeSecrets.read("gpk:craft-uploads:craft"), null, "legacy upload secret entry is cleaned up");
    } finally {
      await upgradedRuntime.close();
    }
    console.log("PASS: Craft Space REST API v1 verifies Bearer keys, masks capability URLs, uploads binary assets and upgrades legacy MCP + upload roots");
  } finally {
    await connection.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
