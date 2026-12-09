/** Observed Craft Space REST API v1 surface, shared by adapter and runtime regression scenarios. */
export function fakeCraft(SPACE) {
  const tasks = new Map();
  const daily = new Map();
  const calls = [];
  const collections = new Map();
  const folders = new Map();
  const documents = new Map();
  let nextId = 1;
  const id = () => `aaaaaaaa-0000-0000-0000-${String(nextId++).padStart(12, "0")}`;
  const stamp = () => `2026-10-11T00:01:${String(nextId++).padStart(2, "0")}.000+08:00`;
  const ok = value => ({ ok: true, value, limits: [] });
  const fail = (code, message) => ({ ok: false, error: { code, message, affected: [], next: "" } });

  const lineOf = task => task.state === "canceled" ? `- [ ] ~${task.line}~` : `- [${task.state === "done" ? "x" : " "}] ${task.line}`;
  const touch = task => { task.modified = `2026-10-10T00:00:${String(nextId++).padStart(2, "0")}.000+08:00`; };

  const seed = (line, state, container, scheduleDate, children = []) => {
    const task = {
      id: id(),
      line,
      state,
      container,
      scheduleDate,
      children: children.map(markdown => ({ id: id(), type: "text", markdown })),
      modified: "2026-10-09T00:00:00.000+08:00",
    };
    tasks.set(task.id, task);
    return task;
  };

  const splitBlocks = markdown => markdown.split(/\n\s*\n/).filter(Boolean).map(text => {
    const normalized = /^```(?:text|ts|c|other)\r?\n/.test(text) ? text.replace(/^```(?:text|ts|c|other)/, "```") : text;
    return {
      id: id(),
      type: normalized.trim() === "---" ? "line" : /^```/.test(normalized) ? "code" : /^\|.*\n\|[-: |]+\|/.test(normalized) ? "table" : "text",
      markdown: normalized,
      ...(/^#{1,4} /.test(normalized) ? { textStyle: "h" + normalized.match(/^#+/)[0].length } : {}),
      ...(/^\s*\+ /.test(normalized) ? { listStyle: "toggle" } : /^\s*[-*] /.test(normalized) ? { listStyle: "bullet" } : /^\s*\d+[.)] /.test(normalized) ? { listStyle: "numbered" } : {}),
    };
  });

  const extractArea = raw => {
    if (!raw) return undefined;
    if (typeof raw === "string") return raw;
    if (Array.isArray(raw)) return typeof raw[0] === "string" ? raw[0] : raw[0]?.blockId;
    if (Array.isArray(raw.relations)) return typeof raw.relations[0] === "string" ? raw.relations[0] : raw.relations[0]?.blockId;
    return undefined;
  };

  const rowOf = itemId => {
    for (const c of collections.values()) {
      const row = (c.rows ?? []).find(r => r.id === itemId);
      if (row) return { c, row };
    }
    return null;
  };

  const pageInTree = (list, blockId) => {
    for (const b of list ?? []) {
      if (b.type === "page") {
        if (b.id === blockId) return b;
        const inner = pageInTree(b.children, blockId);
        if (inner) return inner;
      }
    }
    return null;
  };

  const pageOf = blockId => {
    for (const c of collections.values()) {
      for (const row of c.rows ?? []) {
        const page = pageInTree(row.children, blockId);
        if (page) return page;
      }
    }
    return null;
  };

  const nestedPageOf = blockId => {
    for (const doc of documents.values()) {
      const page = pageInTree(doc.body, blockId);
      if (page) return page;
    }
    return null;
  };

  const dailyBlockOf = blockId => {
    for (const entries of daily.values()) {
      for (const b of entries) {
        if (b.id === blockId) return b;
        const inner = pageInTree(b.children, blockId);
        if (inner) return inner;
      }
    }
    return null;
  };

  const findInTree = (holder, list, blockId, rootDocId = null) => {
    if ((list ?? []).some(b => (b.taskId ?? b.id) === blockId)) {
      return { list, rootDocId, touch: () => { holder.modified = stamp(); } };
    }
    for (const page of (list ?? []).filter(b => b.type === "page")) {
      const found = findInTree(page, page.children, blockId, rootDocId);
      if (found) return found;
    }
    return null;
  };

  const ownerOfBlock = blockId => {
    for (const [docId, doc] of documents.entries()) {
      const found = findInTree(doc, doc.body, blockId, docId);
      if (found) return found;
    }
    for (const [, list] of daily) {
      const found = findInTree({}, list, blockId);
      if (found) return found;
    }
    for (const c of collections.values()) {
      for (const row of c.rows ?? []) {
        const found = findInTree(row, row.children, blockId);
        if (found) return found;
      }
    }
    for (const task of tasks.values()) {
      if (task.children.some(ch => ch.id === blockId)) {
        return { list: task.children, rootDocId: null, touch: () => touch(task) };
      }
    }
    return null;
  };

  const serializeChild = (b, depth) => {
    if (b.taskId) return blockJson(tasks.get(b.taskId), depth);
    if (b.type === "page") return pageJson(b, depth);
    return {
      id: b.id,
      type: b.type ?? "text",
      markdown: b.markdown,
      ...(b.listStyle ? { listStyle: b.listStyle } : {}),
      ...(b.indentationLevel ? { indentationLevel: b.indentationLevel } : {}),
      ...(b.textStyle ? { textStyle: b.textStyle } : {}),
      ...(b.properties ? { properties: b.properties } : {}),
      ...(b.taskInfo ? { taskInfo: b.taskInfo } : {}),
    };
  };

  const sliceChildren = (parentId, list, depth) => {
    const mapped = (list ?? []).map(ch => serializeChild(ch, depth - 1));
    if (mapped.length > 50) {
      return { content: mapped.slice(0, 50), nextCursor: `50:${parentId}` };
    }
    return { content: mapped };
  };

  const blockJson = (task, depth) => ({
    id: task.id,
    type: task.children.length ? "page" : "text",
    listStyle: "task",
    taskInfo: {
      state: task.state === "doing" || task.state === "waiting" ? "todo" : task.state,
      ...(task.scheduleDate ? { scheduleDate: task.scheduleDate } : {}),
    },
    metadata: { lastModifiedAt: task.modified },
    markdown: lineOf(task),
    ...(depth > 0 ? sliceChildren(task.id, task.children, depth) : {}),
  });

  const pageJson = (page, depth) => ({
    id: page.id,
    type: page.type ?? "page",
    markdown: page.markdown,
    metadata: { lastModifiedAt: page.modified ?? "2026-10-11T00:00:00.000+08:00" },
    ...(depth > 0 ? sliceChildren(page.id, page.children, depth) : {}),
  });

  const docJson = (rootId, doc, depth) => ({
    id: rootId,
    type: "page",
    textStyle: "page",
    title: doc.title,
    markdown: doc.title,
    metadata: { lastModifiedAt: doc.modified ?? "2026-10-11T00:00:00.000+08:00" },
    ...(depth > 0 ? sliceChildren(rootId, doc.body, depth) : {}),
  });

  const rowJson = (row, depth) => ({
    id: row.id,
    type: "collectionItem",
    title: row.title,
    markdown: row.title,
    properties: {
      status: row.properties.status,
      ...(row.properties.area ? { area: { relations: [{ blockId: row.properties.area }] } } : {}),
    },
    metadata: { lastModifiedAt: row.modified ?? "2026-10-11T00:00:00.000+08:00" },
    ...(depth > 0 ? sliceChildren(row.id, row.children, depth) : {}),
  });

  const fullBlockFor = (targetId, depth) => {
    const task = tasks.get(targetId);
    if (task) return { allChildren: task.children, build: () => blockJson(task, depth) };
    const found = rowOf(targetId);
    if (found) return { allChildren: found.row.children, build: () => rowJson(found.row, depth) };
    const page = pageOf(targetId);
    if (page) return { allChildren: page.children ?? [], build: () => pageJson(page, depth) };
    const doc = documents.get(targetId);
    if (doc) return { allChildren: doc.body ?? [], build: () => docJson(targetId, doc, depth) };
    const nested = nestedPageOf(targetId) ?? dailyBlockOf(targetId);
    if (nested) return { allChildren: nested.children ?? [], build: () => pageJson(nested, depth) };
    const col = collections.get(targetId);
    if (col) {
      return {
        allChildren: [],
        build: () => ({
          id: col.id,
          type: "collection",
          markdown: col.name,
          items: (col.rows ?? []).map(row => rowJson(row, 0)),
        }),
      };
    }
    return null;
  };

  const addToRow = (row, markdown, position = "end", siblingId = null) => {
    const taskLine = markdown.match(/^- \[([ x])\] (.*)$/);
    if (taskLine) {
      const task = seed(taskLine[2], taskLine[1] === "x" ? "done" : "todo", { kind: "project", itemId: row.id, rootId: rowOf(row.id).c.documentId }, undefined);
      const child = { id: task.id, taskId: task.id };
      if (siblingId) {
        const i = row.children.findIndex(ch => (ch.taskId ?? ch.id) === siblingId);
        row.children.splice(position === "before" ? i : i + 1, 0, child);
      } else if (position === "start") {
        row.children.unshift(child);
      } else {
        row.children.push(child);
      }
      row.modified = stamp();
      return [child];
    }
    const blocks = splitBlocks(markdown);
    if (siblingId) {
      const i = row.children.findIndex(ch => (ch.taskId ?? ch.id) === siblingId);
      row.children.splice(position === "before" ? i : i + 1, 0, ...blocks);
    } else if (position === "start") {
      row.children.unshift(...blocks);
    } else {
      row.children.push(...blocks);
    }
    row.modified = stamp();
    return blocks;
  };

  const detachTask = taskId => {
    for (const doc of documents.values()) {
      const i = (doc.body ?? []).findIndex(ch => ch.taskId === taskId);
      if (i >= 0) {
        doc.body.splice(i, 1);
        doc.modified = stamp();
        return doc;
      }
    }
    for (const c of collections.values()) {
      for (const row of c.rows ?? []) {
        const i = row.children.findIndex(ch => ch.taskId === taskId);
        if (i >= 0) {
          row.children.splice(i, 1);
          return row;
        }
      }
    }
    return null;
  };

  const taskLocation = task => task.container.kind === "inbox"
    ? { type: "inbox" }
    : task.container.kind === "daily-note"
    ? { type: "dailyNote", date: task.container.date }
    : { type: "document", documentId: task.container.rootId };

  const taskItemJson = task => ({
    id: task.id,
    markdown: lineOf(task),
    taskInfo: {
      state: task.state === "doing" || task.state === "waiting" ? "todo" : task.state,
      ...(task.scheduleDate ? { scheduleDate: task.scheduleDate } : {}),
    },
    location: taskLocation(task),
  });

  const applySingleBlockUpdate = update => {
    if (update.taskInfo !== undefined) {
      const task = tasks.get(update.id);
      if (!task) return fail("not-found", "Failed: task not found");
      if ("scheduleDate" in update.taskInfo) task.scheduleDate = update.taskInfo.scheduleDate ?? undefined;
      if (update.taskInfo.state !== undefined) task.state = update.taskInfo.state;
      if (update.markdown !== undefined) task.line = update.markdown;
      touch(task);
      return ok({ id: task.id });
    }
    const md = update.markdown ?? "";
    for (const task of tasks.values()) {
      const child = task.children.find(c => c.id === update.id);
      if (child) {
        if (update.indentationLevel !== undefined) child.indentationLevel = update.indentationLevel;
        if (update.markdown !== undefined) child.markdown = md;
        touch(task);
        return ok({ id: update.id });
      }
    }
    if (documents.get(update.id)) {
      documents.get(update.id).title = md;
      documents.get(update.id).modified = stamp();
      return ok({ id: update.id });
    }
    const docOwner = ownerOfBlock(update.id);
    if (docOwner && !rowOf(update.id)) {
      const index = docOwner.list.findIndex(b => b.id === update.id);
      const block = docOwner.list[index];
      if (block && !block.taskId) {
        if (update.indentationLevel !== undefined) block.indentationLevel = update.indentationLevel;
        if (update.markdown !== undefined) {
          const paragraphs = splitBlocks(md);
          if (paragraphs.length) {
            paragraphs[0].id = block.id;
            if (block.listStyle && !paragraphs[0].listStyle) {
              paragraphs[0].listStyle = block.listStyle;
              const prefix = block.markdown?.match(/^(?:[-+*]|\d+[.)])\s+/)?.[0]
                ?? (block.listStyle === "toggle" ? "+ " : block.listStyle === "numbered" ? "1. " : "- ");
              if (paragraphs[0].markdown && !/^(?:[-+*]|\d+[.)])\s+/.test(paragraphs[0].markdown)) {
                paragraphs[0].markdown = `${prefix}${paragraphs[0].markdown}`;
              }
            }
            if (block.indentationLevel !== undefined) paragraphs[0].indentationLevel = block.indentationLevel;
            docOwner.list.splice(index, 1, ...paragraphs);
          } else {
            block.markdown = "";
          }
        }
        docOwner.touch();
        return ok({ id: update.id });
      }
    }
    return fail("not-found", "Failed: block not found");
  };

  const connection = {
    space: async () => ({ ok: true, value: SPACE, limits: [] }),
    status: async () => ({ endpoint: "https://connect.craft.do/links/***/api/v1", secretStore: "memory", registered: true, tokens: "verified", space: SPACE }),
    peekStatus: async () => ({ endpoint: "https://connect.craft.do/links/***/api/v1", secretStore: "memory", registered: true, tokens: "verified", space: SPACE }),
    connect: async (credentials, expectedSpaceId) => {
      const url = typeof credentials?.url === "string" ? credentials.url.trim() : "";
      if (!/^https:\/\/connect\.craft\.do\/links?\/[A-Za-z0-9_-]+\/api\/v1\/?$/.test(url) && !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+(?:\/links?\/[A-Za-z0-9_-]+)?\/api\/v1\/?$/.test(url)) {
        return fail("invalid", "Invalid Craft API URL");
      }
      if (expectedSpaceId && expectedSpaceId !== SPACE.id) {
        return fail("invalid", "Different Craft space");
      }
      return ok(SPACE);
    },
    disconnect: async () => ok(undefined),
    close: async () => undefined,

    async upload(file, target) {
      calls.push(["upload", file.fileName, target]);
      const blockId = id();
      const type = file.contentType.startsWith("image/") ? "image" : file.contentType.startsWith("video/") ? "video" : "file";
      const uploadedBlock = { id: blockId, type, markdown: `![](https://r.craft.do/${blockId})` };
      if (typeof target === "object" && target !== null && "siblingId" in target) {
        const docOwner = ownerOfBlock(target.siblingId);
        if (!docOwner) return fail("not-found", "Target sibling not found");
        const at = docOwner.list.findIndex(b => (b.taskId ?? b.id) === target.siblingId);
        docOwner.list.splice(target.position === "before" ? at : at + 1, 0, uploadedBlock);
        docOwner.touch();
        return ok({ blockId, assetUrl: `https://r.craft.do/${blockId}` });
      }
      const pageId = typeof target === "string" ? target : target.pageId;
      const doc = documents.get(pageId) ?? nestedPageOf(pageId) ?? pageOf(pageId) ?? dailyBlockOf(pageId) ?? rowOf(pageId)?.row;
      if (!doc) return fail("not-found", "Target page not found");
      const list = doc.children ?? doc.body;
      if (typeof target === "object" && target !== null && target.position === "start") list.unshift(uploadedBlock);
      else list.push(uploadedBlock);
      doc.modified = stamp();
      return ok({ blockId, assetUrl: `https://r.craft.do/${blockId}` });
    },

    async request(method, path, body) {
      if (method === "GET") {
        calls.push(["read", `GET ${path}`]);
        const u = new URL(path, "http://fake.local");
        const p = u.pathname;
        const q = u.searchParams;
        let m;

        if (p === "/connection") return ok({ space: SPACE });

        if (p === "/collections") {
          return ok({
            items: [...collections.values()].map(c => ({
              id: c.id,
              name: c.name || "Collection",
              itemCount: c.items ?? (c.rows?.length ?? 0),
              documentId: c.documentId,
            })),
          });
        }

        if ((m = p.match(/^\/collections\/([^/]+)\/views$/))) {
          const c = collections.get(decodeURIComponent(m[1]));
          if (!c) return fail("invalid", "Failed: collection not found");
          const views = [{ id: id(), name: "Table", type: "table" }, ...(c.views ?? []).map(v => ({ id: v.id ?? id(), name: v.name, type: v.type }))];
          return ok({ collectionBlockId: c.id, views });
        }

        if ((m = p.match(/^\/collections\/([^/]+)\/schema$/))) {
          const c = collections.get(decodeURIComponent(m[1]));
          if (!c) return fail("invalid", "Failed: collection not found");
          if (q.get("format") === "json-schema-items") {
            return ok({
              properties: {
                items: {
                  items: {
                    properties: {
                      properties: {
                        properties: Object.fromEntries(c.columns.map(col => [
                          col.key,
                          col.type === "relation"
                            ? { type: "object", properties: { relations: { type: "array", items: { type: "object", properties: { blockId: { type: "string" } } } } } }
                            : { type: "string", enum: col.options ?? [] },
                        ])),
                      },
                    },
                  },
                },
              },
            });
          }
          return ok({
            name: c.name,
            contentPropDetails: { key: c.title.toLowerCase(), name: c.title },
            properties: c.columns.map(col => ({
              key: col.key,
              name: col.name,
              type: col.type,
              ...(col.options ? { options: col.options } : {}),
              ...(col.target ? { targetCollectionId: col.target } : {}),
            })),
          });
        }

        if ((m = p.match(/^\/collections\/([^/]+)\/items$/))) {
          const c = collections.get(decodeURIComponent(m[1]));
          if (!c) return fail("not-found", "Failed: collection not found");
          const rawDepth = Number(q.get("maxDepth") ?? 0);
          const depth = rawDepth < 0 ? 10 : rawDepth;
          return ok({ items: (c.rows ?? []).map(row => rowJson(row, depth)) });
        }

        if (p === "/folders") {
          const liveDocsIn = folderId => [...documents.values()].filter(d => d.folderId === folderId && d.location !== "trash").length;
          const buildTree = parentId => [...folders.values()]
            .filter(f => (f.parentId ?? null) === parentId)
            .map(f => ({
              id: f.id,
              name: f.name,
              documentCount: Math.max(f.documents ?? 0, liveDocsIn(f.id)),
              folders: buildTree(f.id),
            }));
          return ok({
            items: [
              { id: "unsorted", name: "Unsorted", documentCount: 0, folders: [] },
              { id: "templates", name: "Templates", documentCount: 0, folders: [] },
              { id: "daily_notes", name: "Daily Notes", documentCount: 0, folders: [] },
              { id: "trash", name: "Trash", documentCount: 0, folders: [] },
              ...buildTree(null),
            ],
          });
        }

        if (p === "/documents") {
          if (q.has("folderId")) {
            const folderId = q.get("folderId");
            const items = [...documents.entries()]
              .filter(([, d]) => d.folderId === folderId && d.location !== "trash")
              .map(([docId, d]) => ({ id: docId, title: d.title, isDeleted: false }));
            return ok({ items });
          }
          if (q.has("location")) {
            const loc = q.get("location");
            const items = [...documents.entries()]
              .filter(([, d]) => d.location === loc)
              .map(([docId, d]) => ({ id: docId, title: d.title, isDeleted: loc === "trash" }));
            return ok({ items });
          }
          return ok({ items: [] });
        }

        if (p === "/documents/search") {
          const needle = (q.get("include") ?? "").toLowerCase();
          const folderFilter = q.getAll("folderIds");
          const hits = new Map();
          const hit = (documentId, blockId) => {
            if (!hits.has(documentId)) hits.set(documentId, []);
            hits.get(documentId).push(blockId);
          };
          const walk = (documentId, list) => {
            for (const b of list ?? []) {
              if (b.taskId) {
                const t = tasks.get(b.taskId);
                const text = t ? [t.line, ...t.children.map(x => x.markdown ?? "")].join("\n") : "";
                if (text.toLowerCase().includes(needle)) hit(documentId, b.id);
                continue;
              }
              if ((b.markdown ?? "").toLowerCase().includes(needle)) hit(documentId, b.id);
              if (b.children) walk(documentId, b.children);
            }
          };
          for (const [rootId, doc] of documents) {
            if (doc.location === "trash") continue;
            if (folderFilter.length && !folderFilter.includes(doc.folderId)) continue;
            if (doc.title.toLowerCase().includes(needle)) hit(rootId, rootId);
            walk(rootId, doc.body);
          }
          if (!folderFilter.length) {
            for (const c of collections.values()) {
              for (const row of c.rows ?? []) {
                if (row.title.toLowerCase().includes(needle)) hit(c.documentId, row.id);
                for (const child of row.children) {
                  const text = child.taskId
                    ? [tasks.get(child.taskId).line, ...tasks.get(child.taskId).children.map(x => x.markdown)].join("\n")
                    : child.markdown ?? "";
                  if (text.toLowerCase().includes(needle)) hit(c.documentId, child.id);
                }
              }
            }
          }
          return ok({
            items: [...hits.entries()].map(([documentId, blockIds]) => ({ documentId, blockIds, markdown: "" })),
          });
        }

        if (p === "/tasks") {
          const scope = q.get("scope") ?? "all";
          if (scope === "all") return ok({ items: [...tasks.values()].map(taskItemJson) });
          if (scope === "inbox") return ok({ items: [...tasks.values()].filter(t => t.container.kind === "inbox").map(taskItemJson) });
          if (scope === "active" || scope === "upcoming") {
            const today = new Intl.DateTimeFormat("en-CA", { timeZone: SPACE.timezone }).format(new Date());
            const open = [...tasks.values()].filter(t => t.state !== "done" && t.state !== "canceled" && t.scheduleDate);
            const chosen = scope === "active" ? open.filter(t => t.scheduleDate <= today) : open.filter(t => t.scheduleDate > today);
            return ok({ items: chosen.map(taskItemJson) });
          }
          if (scope === "document") {
            const docId = q.get("documentId") ?? "";
            const date = docId.replace(/^daily-/, "");
            const inDoc = [...tasks.values()].filter(t => (t.container.kind === "daily-note" && t.container.date === date) || t.container.rootId === docId);
            return ok({ items: inDoc.map(taskItemJson) });
          }
          return fail("invalid", `Unknown task scope ${scope}`);
        }

        if (p === "/blocks") {
          const rawDepth = Number(q.get("maxDepth") ?? -1);
          const depth = rawDepth < 0 ? 10 : rawDepth;
          const cursorMatch = (q.get("cursor") ?? "").match(/^(\d+):/);
          const offset = cursorMatch ? Number(cursorMatch[1]) : 0;

          if (q.has("date")) {
            const date = q.get("date");
            if (depth === 0) {
              return ok({ id: `daily-${date}`, type: "page", markdown: date.replaceAll("-", ".") });
            }
            if (!daily.has(date)) return ok({});
            const all = (daily.get(date) ?? []).map(ch => serializeChild(ch, depth - 1));
            const pageSlice = all.slice(offset, offset + 50);
            return ok({
              id: `daily-${date}`,
              type: "page",
              content: pageSlice,
              ...(offset + 50 < all.length ? { nextCursor: `${offset + 50}:daily-${date}` } : {}),
            });
          }

          const targetId = q.get("id");
          const resolved = targetId ? fullBlockFor(targetId, depth) : null;
          if (!resolved) return fail("not-found", "Failed to read block: not found");
          const built = resolved.build();
          if (depth > 0 && resolved.allChildren.length > 0 && (resolved.allChildren.length > 50 || offset > 0)) {
            const allMapped = resolved.allChildren.map(ch => serializeChild(ch, depth - 1));
            built.content = allMapped.slice(offset, offset + 50);
            if (offset + 50 < allMapped.length) built.nextCursor = `${offset + 50}:${built.id}`;
            else delete built.nextCursor;
          }
          return ok(built);
        }

        throw new Error(`unexpected GET ${path}`);
      }

      calls.push(["write", `${method} ${path}`, body]);
      const u = new URL(path, "http://fake.local");
      const p = u.pathname;
      let m;

      if (method === "POST" && p === "/documents") {
        const title = body.documents[0].title;
        const folderId = body.destination?.folderId ?? null;
        const location = body.destination?.destination ?? (folderId ? "folder" : "unsorted");
        const root = id();
        documents.set(root, { title, folderId, location, body: [] });
        return ok({ items: [{ id: root, title }] });
      }

      if (method === "PUT" && p === "/documents/move") {
        const docIds = body.documentIds ?? [];
        const folderId = body.destination?.folderId ?? null;
        const location = body.destination?.destination ?? (folderId ? "folder" : "unsorted");
        for (const docId of docIds) {
          const doc = documents.get(docId);
          if (!doc) return fail("not-found", "Failed: document not found");
          doc.folderId = folderId;
          doc.location = location;
          doc.modified = stamp();
        }
        return ok({ items: docIds.map(docId => ({ id: docId })) });
      }

      if (method === "POST" && p === "/folders") {
        const spec = body.folders[0];
        const f = { id: id(), name: spec.name, documents: 0, parentId: spec.parentFolderId ?? null };
        folders.set(f.id, f);
        return ok({ items: [{ id: f.id, name: f.name, ...(f.parentId ? { parentFolderId: f.parentId } : {}) }] });
      }

      if (method === "POST" && p === "/collections") {
        const title = body.schema?.contentPropDetails?.name ?? "Title";
        const columns = (body.schema?.properties ?? []).map(prop => prop.type === "relation"
          ? { key: prop.name.toLowerCase(), name: prop.name, type: "relation", target: prop.targetCollectionId }
          : { key: prop.name.toLowerCase(), name: prop.name, type: "singleSelect", options: (prop.options ?? []).map(o => typeof o === "string" ? o : o.name) });
        const c = {
          id: id(),
          name: body.schema.name,
          title,
          items: 0,
          documentId: body.position.pageId,
          columns,
        };
        collections.set(c.id, c);
        return ok({ collectionBlockId: c.id, name: c.name });
      }

      if (method === "POST" && (m = p.match(/^\/collections\/([^/]+)\/views$/))) {
        const c = collections.get(decodeURIComponent(m[1]));
        if (!c) return fail("invalid", "Failed: collection not found");
        const viewId = id();
        (c.views ??= []).push({ id: viewId, name: body.view.name, type: body.view.type });
        return ok({ id: viewId, name: body.view.name, type: body.view.type });
      }

      if (method === "POST" && (m = p.match(/^\/collections\/([^/]+)\/items$/))) {
        const c = collections.get(decodeURIComponent(m[1]));
        if (!c) return fail("invalid", "Failed: collection not found");
        const item = body.items[0];
        const area = extractArea(item.properties?.area ?? item.properties?.Area);
        const row = {
          id: id(),
          title: item.title,
          properties: {
            status: item.properties?.status ?? item.properties?.Status,
            ...(area ? { area } : {}),
          },
          children: [],
        };
        (c.rows ??= []).push(row);
        c.items = c.rows.length;
        return ok({ items: [{ id: row.id, title: row.title }] });
      }

      if (method === "PUT" && (m = p.match(/^\/collections\/([^/]+)\/items$/))) {
        const c = collections.get(decodeURIComponent(m[1]));
        for (const uItem of body.itemsToUpdate ?? []) {
          const row = (c?.rows ?? []).find(r => r.id === uItem.id);
          if (!row) return fail("invalid", "Failed: item not found");
          if (uItem.title !== undefined) row.title = uItem.title;
          if (uItem.properties) {
            if ("status" in uItem.properties || "Status" in uItem.properties) {
              row.properties.status = uItem.properties.status ?? uItem.properties.Status;
            }
            if ("area" in uItem.properties || "Area" in uItem.properties) {
              row.properties.area = extractArea(uItem.properties.area ?? uItem.properties.Area);
            }
          }
          row.modified = stamp();
        }
        return ok({ items: (body.itemsToUpdate ?? []).map(uItem => ({ id: uItem.id })) });
      }

      if (method === "POST" && p === "/tasks") {
        const spec = body.tasks[0];
        const date = spec.location.date;
        const task = seed(spec.markdown, spec.taskInfo?.state ?? "todo", { kind: "daily-note", date }, spec.taskInfo?.scheduleDate ?? date);
        return ok({ items: [{ id: task.id }] });
      }

      if (method === "PUT" && p === "/tasks") {
        for (const uTask of body.tasksToUpdate ?? []) {
          const task = tasks.get(uTask.id);
          if (!task) return fail("not-found", "Failed: task not found");
          if (uTask.markdown !== undefined) task.line = uTask.markdown;
          if (uTask.taskInfo) {
            if (uTask.taskInfo.state !== undefined) task.state = uTask.taskInfo.state;
            if ("scheduleDate" in uTask.taskInfo) task.scheduleDate = uTask.taskInfo.scheduleDate ?? undefined;
          }
          touch(task);
        }
        return ok({ items: (body.tasksToUpdate ?? []).map(uTask => ({ id: uTask.id })) });
      }

      if (method === "POST" && p === "/blocks") {
        const pos = body.position;
        if (Array.isArray(body.blocks)) {
          const targetId = pos.pageId;
          const created = [];
          for (const payload of body.blocks) {
            const page = {
              id: id(),
              type: payload.type ?? "page",
              markdown: payload.markdown,
              children: (payload.content ?? []).map(b => ({
                id: id(),
                type: b.type ?? "text",
                markdown: b.markdown,
                ...(b.listStyle ? { listStyle: b.listStyle } : {}),
                ...(b.textStyle ? { textStyle: b.textStyle } : {}),
              })),
            };
            const found = rowOf(targetId);
            if (found) {
              found.row.children.push(page);
              found.row.modified = stamp();
            } else if (documents.get(targetId)) {
              (documents.get(targetId).body ??= []).push(page);
              documents.get(targetId).modified = stamp();
            } else if (nestedPageOf(targetId) ?? pageOf(targetId)) {
              const np = nestedPageOf(targetId) ?? pageOf(targetId);
              (np.children ??= []).push(page);
              np.modified = stamp();
            } else {
              return fail("not-found", "Failed: no such block");
            }
            created.push({ id: page.id, type: page.type, markdown: page.markdown });
          }
          return ok({ items: created });
        }

        const md = body.markdown ?? "";
        if ("date" in pos) {
          const entries = daily.get(pos.date) ?? [];
          const blocks = splitBlocks(md);
          if (pos.position === "start") entries.unshift(...blocks);
          else entries.push(...blocks);
          daily.set(pos.date, entries);
          return ok({ items: blocks });
        }
        if ("siblingId" in pos) {
          const owner = [...collections.values()].flatMap(c => c.rows ?? []).find(row => row.children.some(ch => (ch.taskId ?? ch.id) === pos.siblingId));
          if (owner) {
            const created = addToRow(owner, md, pos.position, pos.siblingId);
            return ok({ items: created.map(ch => ({ id: ch.id })) });
          }
          const docOwner = ownerOfBlock(pos.siblingId);
          if (!docOwner) return fail("not-found", "Failed: no such sibling");
          const at = docOwner.list.findIndex(b => (b.taskId ?? b.id) === pos.siblingId);
          const taskLine = docOwner.rootDocId ? md.match(/^- \[([ x])\] (.*)$/) : null;
          if (taskLine) {
            const task = seed(taskLine[2], taskLine[1] === "x" ? "done" : "todo", { kind: "document", rootId: docOwner.rootDocId }, undefined);
            const child = { id: task.id, taskId: task.id };
            docOwner.list.splice(pos.position === "before" ? at : at + 1, 0, child);
            docOwner.touch();
            return ok({ items: [{ id: child.id }] });
          }
          const blocks = splitBlocks(md);
          docOwner.list.splice(pos.position === "before" ? at : at + 1, 0, ...blocks);
          docOwner.touch();
          return ok({ items: blocks });
        }
        if ("pageId" in pos) {
          const targetId = pos.pageId;
          const task = tasks.get(targetId);
          if (task) {
            const blocks = splitBlocks(md);
            if (pos.position === "start") task.children.unshift(...blocks);
            else task.children.push(...blocks);
            touch(task);
            return ok({ items: blocks });
          }
          const found = rowOf(targetId);
          if (found) {
            const created = addToRow(found.row, md, pos.position);
            return ok({ items: created.map(ch => ({ id: ch.id })) });
          }
          if (documents.has(targetId)) {
            const doc = documents.get(targetId);
            const list = (doc.body ??= []);
            const taskLine = md.match(/^- \[([ x])\] (.*)$/);
            if (taskLine) {
              const createdTask = seed(taskLine[2], taskLine[1] === "x" ? "done" : "todo", { kind: "document", rootId: targetId }, undefined);
              const child = { id: createdTask.id, taskId: createdTask.id };
              if (pos.position === "start") list.unshift(child);
              else list.push(child);
              doc.modified = stamp();
              return ok({ items: [{ id: child.id }] });
            }
            const blocks = splitBlocks(md);
            if (pos.position === "start") list.unshift(...blocks);
            else list.push(...blocks);
            doc.modified = stamp();
            return ok({ items: blocks });
          }
          const doc = collections.get(targetId) ?? nestedPageOf(targetId) ?? pageOf(targetId);
          if (!doc) return fail("not-found", "Failed: no such block");
          const blocks = splitBlocks(md);
          const list = (doc.children !== undefined || nestedPageOf(targetId) || pageOf(targetId)) ? (doc.children ??= []) : (doc.body ??= []);
          if (pos.position === "start") list.unshift(...blocks);
          else list.push(...blocks);
          doc.modified = stamp();
          return ok({ items: blocks });
        }
        return fail("invalid", "Unsupported position");
      }

      if (method === "PUT" && p === "/blocks") {
        const updates = body.blocks ?? [];
        if (updates.length > 1) {
          if (updates.some(uItem => /\n\s*\n/.test(uItem.markdown ?? ""))) {
            return fail("invalid", "error(MARKDOWN_PARSING_ERROR): Expected markdown to yield a single block");
          }
          for (const uItem of updates) {
            const res = applySingleBlockUpdate(uItem);
            if (!res.ok) return res;
          }
          connection.jsonBatches = (connection.jsonBatches ?? 0) + 1;
          return ok({ items: updates.map(uItem => ({ id: uItem.id })) });
        }
        if (updates.length === 1) {
          const res = applySingleBlockUpdate(updates[0]);
          if (!res.ok) return res;
          return ok({ items: [{ id: updates[0].id }] });
        }
        return ok({ items: [] });
      }

      if (method === "DELETE" && p === "/blocks") {
        const ids = body.blockIds ?? [];
        for (const blockId of ids) {
          const owner = ownerOfBlock(blockId);
          if (!owner) return fail("not-found", "Failed: no such block");
          owner.list.splice(owner.list.findIndex(b => (b.taskId ?? b.id) === blockId), 1);
          owner.touch();
        }
        return ok({ items: ids.map(blockId => ({ id: blockId })) });
      }

      if (method === "PUT" && p === "/blocks/move") {
        const ids = body.blockIds ?? [];
        const pos = body.position;
        for (const blockId of ids) {
          const task = tasks.get(blockId);
          if (!task) return fail("not-found", "Failed: no such block");
          detachTask(task.id);
          if ("date" in pos) {
            task.container = { kind: "daily-note", date: pos.date };
          } else if ("pageId" in pos && documents.has(pos.pageId)) {
            const doc = documents.get(pos.pageId);
            task.container = { kind: "document", rootId: pos.pageId };
            const child = { id: task.id, taskId: task.id };
            const list = (doc.body ??= []);
            if (pos.position === "start") list.unshift(child);
            else list.push(child);
            doc.modified = stamp();
          } else if ("siblingId" in pos && [...documents.entries()].some(([, doc]) => (doc.body ?? []).some(ch => (ch.taskId ?? ch.id) === pos.siblingId))) {
            const [docId, doc] = [...documents.entries()].find(([, d]) => (d.body ?? []).some(ch => (ch.taskId ?? ch.id) === pos.siblingId));
            task.container = { kind: "document", rootId: docId };
            const child = { id: task.id, taskId: task.id };
            const i = doc.body.findIndex(ch => (ch.taskId ?? ch.id) === pos.siblingId);
            doc.body.splice(pos.position === "before" ? i : i + 1, 0, child);
            doc.modified = stamp();
          } else {
            const target = "pageId" in pos
              ? rowOf(pos.pageId)?.row
              : [...collections.values()].flatMap(c => c.rows ?? []).find(row => row.children.some(ch => (ch.taskId ?? ch.id) === pos.siblingId));
            if (!target) return fail("not-found", "Failed: no such target");
            task.container = { kind: "project", itemId: target.id, rootId: rowOf(target.id).c.documentId };
            const child = { id: task.id, taskId: task.id };
            if ("pageId" in pos) {
              if (pos.position === "start") target.children.unshift(child);
              else target.children.push(child);
            } else {
              const i = target.children.findIndex(ch => (ch.taskId ?? ch.id) === pos.siblingId);
              target.children.splice(pos.position === "before" ? i : i + 1, 0, child);
            }
          }
          touch(task);
        }
        return ok({ items: ids.map(blockId => ({ id: blockId })) });
      }

      throw new Error(`unexpected ${method} ${path}`);
    },
  };

  const seedFolder = (name, docCount = 0, parentId = null) => {
    const f = { id: id(), name, documents: docCount, parentId };
    folders.set(f.id, f);
    return f;
  };

  return { connection, tasks, daily, calls, seed, seedFolder, collections, folders, documents };
}
