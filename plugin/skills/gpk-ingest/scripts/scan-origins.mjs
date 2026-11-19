#!/usr/bin/env node
/**
 * Deterministic multi-origin read-only scanner for `gpk-ingest` (vaults, exports, `$HOME/Downloads`, PDF/eBook dirs).
 *
 * Usage:
 *   node scan-origins.mjs --origin <id>=<absDir> [--origin <id2>=<absDir2> ...] --out <outDir> [--shard-size 120]
 *
 * Strictly read-only on all `--origin` directories; writes JSON inventory and prose shards only inside `--out`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const IGNORED_DIRS = new Set([".git", ".obsidian", ".trash", "node_modules", ".copilot"]);
const STANDALONE_DOC_EXTS = new Set([
  ".pdf", ".epub", ".mobi", ".azw3", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".rtf", ".csv", ".txt",
]);
const INSTALLER_OR_TEMP_EXTS = new Set([
  ".dmg", ".pkg", ".iso", ".exe", ".msi", ".deb", ".rpm", ".apk", ".ipa", ".crdownload", ".part", ".tmp", ".download",
]);
const CRAFT_UPLOADABLE_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".heif", ".tif", ".tiff", ".bmp", ".svg",
  ".epub", ".mobi", ".azw3", ".md", ".jsonl", ".json", ".pdf", ".txt", ".rtf", ".csv",
  ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".pages", ".numbers", ".zip",
  ".mp3", ".m4a", ".wav", ".mp4", ".mov", ".webm",
]);
const MAX_CRAFT_UPLOAD_BYTES = 100 * 1024 * 1024;
const TRACKING_PARAMS = new Set([
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "spm", "from", "isappinstalled", "chksm", "scene",
]);

function resolveRealTarget(targetPath) {
  const abs = path.resolve(targetPath);
  const tail = [];
  let cursor = abs;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    tail.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realBase = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
  return tail.length ? path.join(realBase, ...tail) : realBase;
}

function isSameOrInside(childPath, parentPath) {
  const rel = path.relative(parentPath, childPath);
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}

function nextArgValue(argv, index, flag) {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function parseArgs(argv) {
  const origins = [];
  let out = "";
  let shardSize = 120;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--origin") {
      const raw = nextArgValue(argv, i++, "--origin");
      const eq = raw.indexOf("=");
      if (eq <= 0 || eq === raw.length - 1) throw new Error(`Invalid --origin "${raw}"; expected <id>=<absPath>`);
      const id = raw.slice(0, eq).trim();
      const rawDir = path.resolve(raw.slice(eq + 1).trim());
      if (!/^[a-zA-Z0-9._-]+$/.test(id)) throw new Error(`Invalid origin id "${id}"`);
      if (!fs.existsSync(rawDir) || !fs.statSync(rawDir).isDirectory()) throw new Error(`Origin directory not found: ${rawDir}`);
      origins.push({ id, dir: fs.realpathSync(rawDir) });
    } else if (arg === "--out") {
      out = resolveRealTarget(nextArgValue(argv, i++, "--out"));
    } else if (arg === "--shard-size") {
      const rawSize = nextArgValue(argv, i++, "--shard-size");
      const parsed = Number(rawSize);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --shard-size "${rawSize}"; expected a positive integer`);
      }
      shardSize = Math.max(20, parsed);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  if (!origins.length || !out) {
    throw new Error("Usage: scan-origins.mjs --origin <id>=<absDir> [--origin ...] --out <outDir> [--shard-size 120]");
  }
  const ids = new Set(origins.map(o => o.id));
  if (ids.size !== origins.length) throw new Error("Duplicate --origin ids are not allowed");
  for (let i = 0; i < origins.length; i++) {
    const o = origins[i];
    if (isSameOrInside(out, o.dir) || isSameOrInside(o.dir, out)) {
      throw new Error(`--out (${out}) must not overlap with an --origin directory (${o.dir})`);
    }
    for (let j = i + 1; j < origins.length; j++) {
      const other = origins[j];
      if (isSameOrInside(o.dir, other.dir) || isSameOrInside(other.dir, o.dir)) {
        throw new Error(`Overlapping --origin directories are not allowed (${o.id}=${o.dir} vs ${other.id}=${other.dir})`);
      }
    }
  }
  return { origins, out, shardSize };
}

function detectDataless(dir) {
  if (process.platform !== "darwin") return [];
  try {
    const stdout = execFileSync("find", [dir, "-flags", "+dataless"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout.split(/\r?\n/).filter(Boolean).map(p => path.relative(dir, p));
  } catch {
    return [];
  }
}

function parseFrontmatter(raw) {
  if (!raw.startsWith("---\n") && !raw.startsWith("---\r\n")) return { fm: {}, body: raw };
  const normalized = raw.replace(/\r\n/g, "\n");
  const end = normalized.indexOf("\n---\n", 4);
  const tailEnd = end === -1 && normalized.endsWith("\n---") ? normalized.length - 4 : end;
  if (tailEnd === -1) return { fm: {}, body: normalized };
  const fmText = normalized.slice(4, tailEnd);
  const body = tailEnd + 5 <= normalized.length ? normalized.slice(tailEnd + 5) : "";
  const fm = {};
  let currentKey = null;
  for (const line of fmText.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^\s*-\s+/.test(line) && currentKey) {
      if (!Array.isArray(fm[currentKey])) fm[currentKey] = [];
      fm[currentKey].push(line.replace(/^\s*-\s+/, "").trim().replace(/^['"]|['"]$/g, ""));
      continue;
    }
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (match) {
      currentKey = match[1];
      const val = match[2].trim().replace(/^['"]|['"]$/g, "");
      fm[currentKey] = val === "[]" ? [] : val;
    }
  }
  return { fm, body };
}

function normalizeUrl(rawUrl) {
  try {
    const cleaned = rawUrl.replace(/[),.;>\]'"]+$/, "");
    const u = new URL(cleaned);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith("utm_")) {
        u.searchParams.delete(key);
      }
    }
    u.hash = "";
    const pathname = u.pathname.replace(/\/+$/, "") || "/";
    if (pathname === "/" && ![...u.searchParams.keys()].length) return null;
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${pathname}${u.search}`;
  } catch {
    return null;
  }
}

function normalizeTitle(title) {
  return title
    .replace(/\s+[0-9a-f]{32}$/i, "")
    .toLowerCase()
    .replace(/[\s\-_—–:：·.,，。!?！？()（）[\]【】'"“”‘’]+/g, "")
    .trim();
}

function extractExcalidrawText(body) {
  const marker = /##?\s*Text Elements\s*\n([\s\S]*?)(?:\n%%|\n##?\s*Drawing|$)/i.exec(body);
  if (!marker) return [];
  return marker[1]
    .split("\n")
    .map(l => l.replace(/\s*\^[A-Za-z0-9_-]+$/, "").trim())
    .filter(l => l && l !== "...");
}

function walkOrigin(origin, datalessSet) {
  const mdPaths = [];
  const binByRel = new Map();
  const binByBase = new Map();

  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === ".DS_Store" || entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      const rel = path.relative(origin.dir, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const st = fs.statSync(full);
      if (entry.name.toLowerCase().endsWith(".md")) {
        mdPaths.push({ full, rel, size: st.size, mtimeMs: Math.round(st.mtimeMs) });
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        const info = {
          rel,
          abs: full,
          ext,
          size: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          dataless: datalessSet.has(rel),
          oversizeUploadLimit: st.size > MAX_CRAFT_UPLOAD_BYTES,
          unsupportedCraftUpload: st.size > MAX_CRAFT_UPLOAD_BYTES || !CRAFT_UPLOADABLE_EXTS.has(ext),
        };
        binByRel.set(rel, info);
        const list = binByBase.get(entry.name) ?? [];
        list.push(info);
        binByBase.set(entry.name, list);
      }
    }
  }
  walk(origin.dir);

  const referencedBins = new Set();
  const items = [];
  const mdByTitle = new Map();

  for (const file of mdPaths) {
    const stem = path.basename(file.rel, path.extname(file.rel)).replace(/\s+[0-9a-f]{32}$/i, "");
    if (datalessSet.has(file.rel)) {
      items.push({
        origin: origin.id,
        kind: "markdown",
        rel: file.rel,
        abs: file.full,
        top: file.rel.split("/")[0],
        sub: file.rel.includes("/") ? file.rel.split("/").slice(0, 2).join("/") : "(root)",
        title: stem,
        fm: {},
        rawBytes: file.size,
        mtimeMs: file.mtimeMs,
        dataless: true,
        substantiveChars: 0,
        lineCount: 0,
        taskCount: 0,
        extUrls: [],
        normalizedUrls: [],
        notionIds: [],
        craftIds: [],
        media: [],
        excalidrawLabels: [],
        mechanicalReason: "",
        body: "",
      });
      continue;
    }

    const raw = fs.readFileSync(file.full, "utf8");
    const { fm, body } = parseFrontmatter(raw);
    const trimmed = body.trim();
    const lines = trimmed.split("\n");
    let inFence = false;
    let taskCount = 0;
    const substantiveLines = [];
    for (const rawLine of lines) {
      const t = rawLine.trim();
      if (/^(?:```|~~~)/.test(t)) {
        inFence = !inFence;
        substantiveLines.push(t);
        continue;
      }
      if (!inFence && /^[-*+]\s+\[[ xX-]\]\s+\S/.test(t)) taskCount += 1;
      if (!t) continue;
      if (t === `# ${stem}` || (typeof fm.title === "string" && t === `# ${fm.title}`)) continue;
      substantiveLines.push(t);
    }

    const allUrls = [...raw.matchAll(/https?:\/\/[^\s)\]>'"]+/g)].map(m => m[0]);
    const notionIds = [...new Set([...raw.matchAll(/notion\.(?:so|com)\/(?:[^\s)\]>'"]*?[-/])?([0-9a-f]{32})/gi)].map(m => m[1].toLowerCase()))];
    const craftIds = [...new Set([
      ...[...raw.matchAll(/block:\/\/([0-9a-fA-F-]{8,64})/g)].map(m => m[1].toLowerCase()),
      ...[...raw.matchAll(/craft\.do\/s\/([A-Za-z0-9_-]+)/g)].map(m => m[1]),
    ])];
    const extUrls = [...new Set(
      allUrls
        .filter(u => !/notion\.(?:so|com)|craft\.do|r\.craft\.do/i.test(u))
        .map(u => u.replace(/[),.;>\]'"]+$/, "")),
    )];

    const media = [];
    const seenMedia = new Set();
    const addCandidate = (candidateRaw) => {
      const clean = candidateRaw.trim().replace(/^<|>$/g, "").split("#")[0].trim();
      if (!clean || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clean)) return;
      let decoded = clean;
      try { decoded = decodeURIComponent(clean); } catch { /* keep raw */ }
      const ext = path.extname(decoded).toLowerCase();
      if (!ext || ext === ".md") return;
      const relNorm = path.posix.normalize(path.posix.join(path.posix.dirname(file.rel), decoded));
      const info = binByRel.get(relNorm) ?? binByRel.get(decoded) ?? (binByBase.get(path.posix.basename(decoded))?.[0] ?? null);
      const key = info ? info.rel : `missing:${decoded}`;
      if (seenMedia.has(key)) return;
      seenMedia.add(key);
      if (info) {
        referencedBins.add(info.rel);
        media.push({
          path: info.rel,
          abs: info.abs,
          size: info.size,
          oversizeUploadLimit: info.oversizeUploadLimit,
          unsupportedCraftUpload: info.unsupportedCraftUpload,
          missing: false,
        });
      } else {
        media.push({ path: decoded, abs: "", size: -1, oversizeUploadLimit: false, unsupportedCraftUpload: false, missing: true });
      }
    };

    for (const m of body.matchAll(/!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) addCandidate(m[1]);
    for (const m of body.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) addCandidate(m[1].trim().split(/\s+/)[0]);
    for (const m of body.matchAll(/(?:src|href)=["']([^"']+)["']/g)) addCandidate(m[1]);

    const lowerRel = file.rel.toLowerCase();
    const baseLower = path.posix.basename(lowerRel);
    const isExcalidraw = lowerRel.endsWith(".excalidraw.md") || Boolean(fm["excalidraw-plugin"]);
    const excalidrawLabels = isExcalidraw ? extractExcalidrawText(body) : [];
    const substantiveChars = substantiveLines.reduce((acc, l) => acc + l.length, 0);

    let mechanicalReason = "";
    if (/Errno::[A-Z]+|Traceback \(most recent call last\):/.test(trimmed) && trimmed.length < 3000 && /(?:from [^\n]+:\d+:in\b|File "[^"]+", line \d+)/.test(trimmed)) {
      mechanicalReason = "corrupted";
    } else if (
      lowerRel.includes("/templates/") || lowerRel.startsWith("_templates/") ||
      lowerRel.startsWith("_system/templates/") ||
      ["agents.md", "claude.md", "workflow.md"].includes(lowerRel)
    ) {
      mechanicalReason = "template-or-config";
    } else if (
      ["index.md", "home.md", "welcome.md"].includes(baseLower) ||
      (substantiveChars > 0 && substantiveChars < 500 && /^```(?:dataview|tasks|base)/m.test(trimmed) && taskCount === 0 && media.length === 0)
    ) {
      mechanicalReason = "index-shell";
    } else if (isExcalidraw) {
      mechanicalReason = excalidrawLabels.length > 0 ? "excalidraw-with-text" : "excalidraw-empty";
    } else if (substantiveChars === 0 && media.length === 0 && taskCount === 0) {
      mechanicalReason = "empty-shell";
    }

    const record = {
      origin: origin.id,
      kind: "markdown",
      rel: file.rel,
      abs: file.full,
      top: file.rel.split("/")[0],
      sub: file.rel.includes("/") ? file.rel.split("/").slice(0, 2).join("/") : "(root)",
      title: stem,
      fm,
      rawBytes: file.size,
      mtimeMs: file.mtimeMs,
      dataless: false,
      substantiveChars,
      lineCount: substantiveLines.length,
      taskCount,
      extUrls: extUrls.slice(0, 12),
      normalizedUrls: extUrls.map(normalizeUrl).filter(Boolean),
      notionIds,
      craftIds,
      media,
      excalidrawLabels,
      mechanicalReason,
      body: trimmed,
    };
    items.push(record);
    if (!mechanicalReason) mdByTitle.set(stem, record);
  }

  // Recover unreferenced `<NoteTitle>-N.ext` assets inside asset folders
  for (const [rel, info] of binByRel.entries()) {
    if (referencedBins.has(rel)) continue;
    const baseNoExt = path.posix.basename(rel, info.ext);
    const stem = baseNoExt.replace(/(?:-\d+|\(\d+\))$/, "").trim();
    const owner = mdByTitle.get(stem);
    if (owner) {
      referencedBins.add(rel);
      owner.media.push({
        path: info.rel,
        abs: info.abs,
        size: info.size,
        oversizeUploadLimit: info.oversizeUploadLimit,
        unsupportedCraftUpload: info.unsupportedCraftUpload,
        missing: false,
        recoveredByTitle: true,
      });
    }
  }

  // Surface unreferenced standalone documents (.pdf, .epub, .mobi, .docx, .xlsx, etc.)
  const orphanAssets = [];
  for (const [rel, info] of binByRel.entries()) {
    if (referencedBins.has(rel)) continue;
    const lower = rel.toLowerCase();
    if (INSTALLER_OR_TEMP_EXTS.has(info.ext)) {
      items.push({
        origin: origin.id,
        kind: "standalone-binary",
        rel: info.rel,
        abs: info.abs,
        top: info.rel.split("/")[0],
        sub: info.rel.includes("/") ? info.rel.split("/").slice(0, 2).join("/") : "(root)",
        title: path.posix.basename(info.rel),
        fm: {},
        rawBytes: info.size,
        mtimeMs: info.mtimeMs,
        dataless: info.dataless,
        substantiveChars: 0,
        lineCount: 0,
        taskCount: 0,
        extUrls: [],
        normalizedUrls: [],
        notionIds: [],
        craftIds: [],
        media: [],
        excalidrawLabels: [],
        mechanicalReason: "installer-or-temp",
        body: "",
      });
    } else if (STANDALONE_DOC_EXTS.has(info.ext) && !lower.includes("/attachments/")) {
      items.push({
        origin: origin.id,
        kind: "standalone-binary",
        rel: info.rel,
        abs: info.abs,
        top: info.rel.split("/")[0],
        sub: info.rel.includes("/") ? info.rel.split("/").slice(0, 2).join("/") : "(root)",
        title: path.posix.basename(info.rel, info.ext),
        fm: {},
        rawBytes: info.size,
        mtimeMs: info.mtimeMs,
        dataless: info.dataless,
        substantiveChars: 0,
        lineCount: 0,
        taskCount: 0,
        extUrls: [],
        normalizedUrls: [],
        notionIds: [],
        craftIds: [],
        media: [{
          path: info.rel,
          abs: info.abs,
          size: info.size,
          oversizeUploadLimit: info.oversizeUploadLimit,
          unsupportedCraftUpload: info.unsupportedCraftUpload,
          missing: false,
        }],
        excalidrawLabels: [],
        mechanicalReason: "",
        body: "",
      });
    } else {
      orphanAssets.push({ origin: origin.id, rel: info.rel, abs: info.abs, ext: info.ext, size: info.size, oversizeUploadLimit: info.oversizeUploadLimit });
    }
  }

  return { items, totalBinaries: binByRel.size, referencedBinaries: referencedBins.size, orphanAssets };
}

function buildCrossOriginClusters(allItems) {
  const active = allItems.filter(it => !it.mechanicalReason);
  const parent = active.map((_, i) => i);
  const find = x => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const unite = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[rb] = ra; };

  const byKey = new Map();
  const register = (key, idx, crossOriginOnly = false) => {
    const prev = byKey.get(key);
    if (prev === undefined) {
      byKey.set(key, idx);
    } else if (!crossOriginOnly || active[prev].origin !== active[idx].origin) {
      unite(prev, idx);
    }
  };

  for (let i = 0; i < active.length; i++) {
    const it = active[i];
    for (const u of it.normalizedUrls) register(`url:${u}`, i, false);
    for (const nid of it.notionIds) register(`notion:${nid}`, i, false);
    for (const cid of it.craftIds) register(`craft:${cid}`, i, false);
    const nt = normalizeTitle(it.title);
    if (nt.length >= 4) register(`title:${nt}`, i, true);
  }

  const groups = new Map();
  for (let i = 0; i < active.length; i++) {
    const r = find(i);
    const list = groups.get(r) ?? [];
    list.push(active[i]);
    groups.set(r, list);
  }

  const clusters = [];
  let cIdx = 1;
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const sorted = [...members].sort((a, b) => (b.substantiveChars - a.substantiveChars) || (b.mtimeMs - a.mtimeMs));
    const mediaOrigins = [...new Set(members.filter(m => m.media.some(x => !x.missing && x.size > 0)).map(m => m.origin))];
    clusters.push({
      clusterId: `C-${String(cIdx++).padStart(4, "0")}`,
      crossOrigin: new Set(members.map(m => m.origin)).size > 1,
      recommendedPrimary: `${sorted[0].origin}:${sorted[0].rel}`,
      intactMediaOrigins: mediaOrigins,
      members: sorted.map(m => ({
        origin: m.origin,
        rel: m.rel,
        title: m.title,
        substantiveChars: m.substantiveChars,
        intactMediaCount: m.media.filter(x => !x.missing && x.size > 0).length,
        missingMediaCount: m.media.filter(x => x.missing).length,
      })),
    });
  }
  return clusters;
}

const { origins, out, shardSize } = parseArgs(process.argv.slice(2));
fs.mkdirSync(path.join(out, "shards"), { recursive: true });

const allItems = [];
const originSummaries = [];
const allOrphanAssets = [];

for (const origin of origins) {
  const dataless = detectDataless(origin.dir);
  const { items, totalBinaries, referencedBinaries, orphanAssets } = walkOrigin(origin, new Set(dataless));
  allItems.push(...items);
  allOrphanAssets.push(...orphanAssets);
  originSummaries.push({
    id: origin.id,
    dir: origin.dir,
    markdownFiles: items.filter(i => i.kind === "markdown").length,
    standaloneDocBinaries: items.filter(i => i.kind === "standalone-binary").length,
    totalBinaries,
    referencedBinaries,
    orphanAssets: orphanAssets.length,
    datalessCount: dataless.length,
    datalessSample: dataless.slice(0, 20),
    mechanicalCounts: items.reduce((acc, it) => {
      if (it.mechanicalReason) acc[it.mechanicalReason] = (acc[it.mechanicalReason] ?? 0) + 1;
      return acc;
    }, {}),
    oversizeOrUnsupportedMediaItems: items.filter(i => i.media.some(m => m.oversizeUploadLimit || m.unsupportedCraftUpload)).length,
  });
}

const clusters = buildCrossOriginClusters(allItems);

// Write inventory without full bodies (clean index for accounting), and write prose shards for non-mechanical items
const inventory = allItems.map(({ body: _body, ...meta }, idx) => ({
  itemKey: `${meta.origin}:${meta.rel}`,
  seq: idx + 1,
  ...meta,
}));
fs.writeFileSync(path.join(out, "inventory.json"), JSON.stringify(inventory, null, 2) + "\n");
fs.writeFileSync(path.join(out, "cross_origin_clusters.json"), JSON.stringify(clusters, null, 2) + "\n");
fs.writeFileSync(path.join(out, "orphan_assets.json"), JSON.stringify(allOrphanAssets, null, 2) + "\n");

const substantive = allItems.filter(it => !it.mechanicalReason);
const shardsManifest = [];
for (let i = 0; i < substantive.length; i += shardSize) {
  const slice = substantive.slice(i, i + shardSize).map(it => {
    const body = it.body.length > 12000
      ? `${it.body.slice(0, 8500)}\n\n...[MIDDLE ${it.body.length - 11500} CHARS OMITTED IN SHARD; FULL=${it.body.length}]...\n\n${it.body.slice(-3000)}`
      : it.body;
    return {
      itemKey: `${it.origin}:${it.rel}`,
      origin: it.origin,
      kind: it.kind,
      rel: it.rel,
      abs: it.abs,
      sub: it.sub,
      title: it.title,
      fm: it.fm,
      substantiveChars: it.substantiveChars,
      taskCount: it.taskCount,
      extUrls: it.extUrls,
      mediaCount: it.media.length,
      oversizeOrSpecialMedia: it.media.filter(m => m.oversizeUploadLimit || m.unsupportedCraftUpload || m.missing),
      body,
    };
  });
  const shardId = `shard-${String(Math.floor(i / shardSize) + 1).padStart(3, "0")}`;
  const shardPath = path.join(out, "shards", `${shardId}.json`);
  fs.writeFileSync(shardPath, JSON.stringify(slice, null, 1) + "\n");
  shardsManifest.push({ shardId, path: shardPath, count: slice.length });
}
fs.writeFileSync(path.join(out, "shards_manifest.json"), JSON.stringify(shardsManifest, null, 2) + "\n");

const summary = {
  scannedAt: new Date().toISOString(),
  origins: originSummaries,
  totals: {
    inventoryItems: inventory.length,
    substantiveItemsInShards: substantive.length,
    mechanicalItems: inventory.length - substantive.length,
    crossOriginOrDuplicateClusters: clusters.length,
    crossOriginClusters: clusters.filter(c => c.crossOrigin).length,
    orphanAssets: allOrphanAssets.length,
    shardCount: shardsManifest.length,
  },
};
fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
