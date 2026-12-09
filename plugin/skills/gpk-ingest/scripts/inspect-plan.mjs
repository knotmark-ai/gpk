#!/usr/bin/env node
/**
 * Re-reads a single-file list-based Ingest Plan `<controlRoot>/ingest/<YYYY-MM-DD-slug>.md`
 * from disk (or lists all `.md` plan/audit files in `<controlRoot>/ingest/`), extracting:
 * - Plan status (`pending_review` / `待审阅`, `revised` / `已修订`, `approved` / `已确认`, `executing` / `执行中`, `completed` / `已完成`)
 * - All non-empty per-section `Review Notes` / `批注` and `§4 Overall Review Notes` / `全局审阅意见`
 * - Inline edits to `§1–§2` blueprint lines or `§3` numbered `[ID]` item blocks compared against
 *   `<controlRoot>/ingest/.scan/<slug>/baseline.json`
 * - 100% source-item accounting balance against `<controlRoot>/ingest/.scan/<slug>/inventory.json`
 *
 * Usage:
 *   node inspect-plan.mjs --plan <controlRoot>/ingest/<YYYY-MM-DD-slug>.md
 *   node inspect-plan.mjs --ingest-root <controlRoot>/ingest
 */
import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  let planFile = "";
  let ingestRoot = "";
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = argv[i + 1];
    if ((flag === "--plan" || flag === "--plan-dir") && next && !next.startsWith("--")) {
      planFile = path.resolve(argv[++i]);
    } else if ((flag === "--ingest-root" || flag === "--imports-root") && next && !next.startsWith("--")) {
      ingestRoot = path.resolve(argv[++i]);
    } else {
      throw new Error(`Unknown or incomplete argument: ${flag}`);
    }
  }
  if ((planFile ? 1 : 0) + (ingestRoot ? 1 : 0) !== 1) {
    throw new Error("Usage: inspect-plan.mjs --plan <file.md> | --ingest-root <dir>");
  }
  return { planFile, ingestRoot };
}

function nextFenceState(line, fence) {
  const match = /^\s*(`{3,}|~{3,})/.exec(line);
  if (!match) return fence;
  const marker = match[1];
  if (!fence) return { ch: marker[0], len: marker.length };
  if (marker[0] === fence.ch && marker.length >= fence.len && /^\s*(?:`+|~+)\s*$/.test(line)) return null;
  return fence;
}

function stripHtmlCommentsOutsideFences(text) {
  const out = [];
  let fence = null;
  let inComment = false;
  for (const rawLine of text.split("\n")) {
    const wasFenced = fence !== null;
    if (!inComment) fence = nextFenceState(rawLine, fence);
    if (wasFenced || fence !== null) {
      out.push(rawLine);
      continue;
    }
    let line = rawLine;
    let cleaned = "";
    while (line.length > 0) {
      if (inComment) {
        const close = line.indexOf("-->");
        if (close === -1) { line = ""; break; }
        line = line.slice(close + 3);
        inComment = false;
      } else {
        const open = line.indexOf("<!--");
        if (open === -1) { cleaned += line; break; }
        cleaned += line.slice(0, open);
        const close = line.indexOf("-->", open + 4);
        if (close === -1) { inComment = true; break; }
        line = line.slice(close + 3);
      }
    }
    if (!inComment || cleaned.trim()) out.push(cleaned);
  }
  return out.join("\n");
}

function normalizeStatus(rawStatus) {
  const s = rawStatus.trim().replace(/^`|`$/g, "").trim();
  const map = {
    pending_review: "pending_review",
    "待审阅": "pending_review",
    revised: "revised",
    "已修订": "revised",
    approved: "approved",
    "已确认": "approved",
    executing: "executing",
    "执行中": "executing",
    completed: "completed",
    "已完成": "completed",
  };
  return map[s.toLowerCase()] ?? map[s] ?? s;
}

function isReviewHeading(title) {
  return /^(?:(?:\d+(?:\.\d+)*\.?\s*)?(?:Overall\s+)?Review\s+Notes|(?:\d+(?:\.\d+)*\.?\s*)?(?:全局)?(?:审阅意见|批注))$/i.test(title);
}

function isExecutionLogHeading(title) {
  return /^(?:\d+\.?\s*)?(?:Revision\s*&\s*Execution\s+Log|Execution\s+Log|修订与执行记录|执行与修订记录|执行记录)$/i.test(title);
}

function isSourceDetailsHeading(title) {
  return /^(?:3\.?\s*)?(?:Source\s+Material\s+Details|原始内容处置明细)/i.test(title);
}

function parseSinglePlanFile(filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`Plan file does not exist: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  const cleanDoc = stripHtmlCommentsOutsideFences(raw);
  const lines = cleanDoc.split("\n");
  const slug = path.basename(filePath, path.extname(filePath));
  const scanDir = path.join(path.dirname(filePath), ".scan", slug);

  let status = "unknown";
  for (const line of lines.slice(0, 20)) {
    const m = /^[-*+]\s*(?:Status|状态)\s*[:：]\s*`?([^`\n]+?)`?\s*$/i.exec(line.trim());
    if (m) {
      status = normalizeStatus(m[1]);
      break;
    }
  }

  const reviewNotes = [];
  const items = new Map();
  const duplicateIds = [];
  const blueprintLines = [];
  let hasExecutionLog = false;

  let currentH2 = "(header)";
  let currentSection = "(header)";
  let inReviewBlock = false;
  let reviewHeadingTitle = "";
  let reviewStartLine = 0;
  let reviewBuf = [];
  let inSourceDetails = false;
  let inExecutionLog = false;
  let currentItem = null;

  const flushItem = () => {
    if (!currentItem) return;
    const rawBlock = currentItem.lines.map(l => l.trimEnd()).join("\n").trim();
    if (items.has(currentItem.id)) duplicateIds.push(currentItem.id);
    else items.set(currentItem.id, { id: currentItem.id, line: currentItem.line, section: currentItem.section, rawBlock });
    currentItem = null;
  };

  const flushReview = () => {
    if (!inReviewBlock) return;
    const notes = reviewBuf
      .map(l => l.trim())
      .filter(l => l && !/^[-*+]$/.test(l) && l !== "---");
    if (notes.length > 0) {
      reviewNotes.push({
        section: currentSection,
        heading: reviewHeadingTitle,
        line: reviewStartLine,
        notes,
      });
    }
    inReviewBlock = false;
    reviewBuf = [];
  };

  let fence = null;
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const nextFence = nextFenceState(line, fence);
    const insideFence = fence !== null || nextFence !== null;
    fence = nextFence;
    const h = insideFence ? null : /^(#{1,4})\s+(.+?)\s*$/.exec(line);
    if (h) {
      const level = h[1].length;
      const title = h[2].trim();
      flushItem();
      if (isReviewHeading(title)) {
        flushReview();
        inReviewBlock = true;
        reviewHeadingTitle = title;
        reviewStartLine = idx + 1;
        continue;
      }
      flushReview();
      if (level === 2) {
        currentH2 = title;
        inSourceDetails = isSourceDetailsHeading(title);
        inExecutionLog = isExecutionLogHeading(title);
      }
      currentSection = level <= 2 ? title : `${currentH2} > ${title}`;
      if (!inSourceDetails && !inExecutionLog && level >= 2) {
        blueprintLines.push(line.trim());
      }
      continue;
    }

    if (inReviewBlock) {
      reviewBuf.push(line);
      continue;
    }

    if (inExecutionLog) {
      if (/\S/.test(line)) hasExecutionLog = true;
      continue;
    }

    if (inSourceDetails) {
      const itemMatch = /^\s*\d+\.\s+`?\[([A-Za-z]+-\d+[A-Za-z0-9._-]*)\]`?\s+(.*)$/.exec(line);
      if (itemMatch) {
        flushItem();
        currentItem = { id: itemMatch[1], line: idx + 1, section: currentSection, lines: [line] };
      } else if (currentItem && (line.trim() === "" || /^\s{2,}/.test(line) || /^\t/.test(line))) {
        if (line.trim() !== "") currentItem.lines.push(line);
      } else if (line.trim() !== "") {
        flushItem();
      }
      continue;
    }

    // Inside header, §1 or §2: record non-blank lines for blueprint inline-edit detection
    if (line.trim() && !/^[-*+]\s*(?:Status|状态)\s*[:：]/i.test(line.trim())) {
      blueprintLines.push(line.trim());
    }
  }
  flushItem();
  flushReview();

  const inlineItemEdits = [];
  const blueprintEdits = [];
  let accounting = {
    checked: false,
    balanced: duplicateIds.length === 0,
    totalOriginItems: 0,
    coveredOriginItems: 0,
    missingOriginKeys: [],
    unknownBaselineKeys: [],
  };

  const baselinePath = path.join(scanDir, "baseline.json");
  if (fs.existsSync(baselinePath)) {
    const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    const baseItems = Array.isArray(baseline.items) ? baseline.items : [];
    const seenBaseIds = new Set();
    for (const b of baseItems) {
      seenBaseIds.add(b.id);
      const cur = items.get(b.id);
      if (!cur) {
        inlineItemEdits.push({ id: b.id, change: "item-removed", before: b.rawBlock });
      } else if (typeof b.rawBlock === "string" && cur.rawBlock !== b.rawBlock.trim()) {
        inlineItemEdits.push({ id: b.id, line: cur.line, section: cur.section, change: "item-modified", before: b.rawBlock.trim(), after: cur.rawBlock });
      }
    }
    for (const [id, cur] of items.entries()) {
      if (!seenBaseIds.has(id)) {
        inlineItemEdits.push({ id, line: cur.line, section: cur.section, change: "item-added", after: cur.rawBlock });
      }
    }
    if (Array.isArray(baseline.blueprintLines)) {
      const prevSet = new Set(baseline.blueprintLines);
      const curSet = new Set(blueprintLines);
      const added = blueprintLines.filter(l => !prevSet.has(l));
      const removed = baseline.blueprintLines.filter(l => !curSet.has(l));
      const reordered = added.length === 0 && removed.length === 0 && (
        blueprintLines.length !== baseline.blueprintLines.length ||
        blueprintLines.some((l, idx) => l !== baseline.blueprintLines[idx])
      );
      if (added.length || removed.length || reordered) {
        blueprintEdits.push({ added, removed, ...(reordered ? { reordered: true } : {}) });
      }
    }

    const invPath = path.join(scanDir, "inventory.json");
    if (fs.existsSync(invPath)) {
      const inv = JSON.parse(fs.readFileSync(invPath, "utf8"));
      const expectedKeys = new Set(inv.map(x => x.itemKey));
      const coveredKeys = new Set();
      for (const b of baseItems) {
        if (!items.has(b.id)) continue;
        const keys = Array.isArray(b.originKeys) ? b.originKeys : (b.itemKey ? [b.itemKey] : []);
        for (const k of keys) coveredKeys.add(k);
      }
      const missing = [...expectedKeys].filter(k => !coveredKeys.has(k));
      const unknown = [...coveredKeys].filter(k => !expectedKeys.has(k));
      accounting = {
        checked: true,
        balanced: missing.length === 0 && unknown.length === 0 && duplicateIds.length === 0,
        totalOriginItems: expectedKeys.size,
        coveredOriginItems: coveredKeys.size - unknown.length,
        missingCount: missing.length,
        missingOriginKeys: missing.slice(0, 50),
        unknownBaselineKeys: unknown.slice(0, 50),
      };
    }
  }

  const hasPendingFeedback = reviewNotes.length > 0 || inlineItemEdits.length > 0 || blueprintEdits.length > 0;

  return {
    planId: slug,
    planFile: filePath,
    scanDir: fs.existsSync(scanDir) ? scanDir : null,
    status,
    hasExecutionLog,
    hasPendingFeedback,
    parsedItemCount: items.size,
    duplicateIds,
    reviewNotesCount: reviewNotes.length,
    reviewNotes,
    inlineItemEditsCount: inlineItemEdits.length,
    inlineItemEdits,
    blueprintEditsCount: blueprintEdits.length,
    blueprintEdits,
    accounting,
  };
}

const { planFile, ingestRoot } = parseArgs(process.argv.slice(2));
if (ingestRoot) {
  if (!fs.existsSync(ingestRoot)) {
    console.log(JSON.stringify({ ingestRoot, plans: [] }, null, 2));
    process.exit(0);
  }
  const plans = fs.readdirSync(ingestRoot, { withFileTypes: true })
    .filter(e => e.isFile() && e.name.endsWith(".md"))
    .sort((a, b) => b.name.localeCompare(a.name))
    .map(e => {
      const full = path.join(ingestRoot, e.name);
      const r = parseSinglePlanFile(full);
      return {
        planId: r.planId,
        planFile: r.planFile,
        status: r.status,
        hasExecutionLog: r.hasExecutionLog,
        hasPendingFeedback: r.hasPendingFeedback,
        parsedItemCount: r.parsedItemCount,
      };
    });
  console.log(JSON.stringify({ ingestRoot, plans }, null, 2));
} else {
  console.log(JSON.stringify(parseSinglePlanFile(planFile), null, 2));
}
