/** CommonMark fence opener/closer check shared by Craft prose validators and normalizers. */
export function nextFenceState(fence: string, rawLine: string): { insideFence: boolean; nextFence: string } {
  const match = rawLine.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
  const delimiter = match?.[1];
  const rest = match?.[2] ?? "";
  if (fence) {
    if (delimiter && delimiter[0] === fence[0] && delimiter.length >= fence.length && rest.trim() === "") {
      return { insideFence: true, nextFence: "" };
    }
    return { insideFence: true, nextFence: fence };
  }
  if (delimiter && (delimiter[0] !== "`" || !rest.includes("`"))) {
    return { insideFence: true, nextFence: delimiter };
  }
  return { insideFence: false, nextFence: "" };
}

const LIST_LINE_RE = /^([ \t]*)((?:[-+*]|[·•]|\d+[.)])\s+[\s\S]*)$/;

export function parseListLineIndent(rawLine: string): { level: number; unindented: string } | null {
  const match = LIST_LINE_RE.exec(rawLine);
  if (!match) return null;
  let spaces = 0;
  for (const ch of match[1]!) spaces += ch === "\t" ? 2 : 1;
  const level = Math.min(4, Math.floor(spaces / 2));
  const unindented = match[2]!.replace(/^[·•] /, "- ");
  return { level, unindented };
}

export type PreparedCraftBlock = {
  /** Block markdown safe for `POST /blocks` (`0` leading spaces on list items so 4+ spaces never become code blocks). */
  markdown: string;
  /** Canonical rendered markdown including `2 * indent` leading spaces for nested outline items. */
  rendered: string;
  /** Craft `indentationLevel` (`0..4`). */
  indent: number;
};

/**
 * Split body Markdown into native Craft block chunks while preserving multi-level
 * outline indentation (`0..4` levels, 2 spaces or 1 tab per level), multi-line
 * `<callout>` blocks, fenced code blocks, tables, and Craft's `h4` heading ceiling.
 */
export function craftBodyBlocks(input: string): PreparedCraftBlock[] {
  if (!input.trim()) return [];
  const blocks: PreparedCraftBlock[] = [];
  let paragraphBuf: string[] = [];
  let specialBuf: string[] = [];
  let fence = "";
  let insideCallout = false;

  const flushParagraph = () => {
    if (!paragraphBuf.length) return;
    const joined = paragraphBuf.join("\n");
    blocks.push({ markdown: joined, rendered: joined, indent: 0 });
    paragraphBuf = [];
  };

  for (const raw of input.split(/\r?\n/)) {
    const state = nextFenceState(fence, raw);
    if (state.insideFence && !insideCallout) {
      if (!fence) flushParagraph();
      specialBuf.push(raw);
      fence = state.nextFence;
      if (!fence) {
        const joined = specialBuf.join("\n");
        blocks.push({ markdown: joined, rendered: joined, indent: 0 });
        specialBuf = [];
      }
      continue;
    }

    const trimmed = raw.trim();
    const opensCallout = /^<callout(?:\s|>)/i.test(trimmed);
    const closesCallout = /<\/callout>\s*$/i.test(trimmed);
    if (opensCallout && !insideCallout) {
      flushParagraph();
      if (closesCallout) {
        blocks.push({ markdown: raw, rendered: raw, indent: 0 });
      } else {
        insideCallout = true;
        specialBuf.push(raw);
      }
      continue;
    }
    if (insideCallout) {
      specialBuf.push(raw);
      if (closesCallout) {
        const joined = specialBuf.join("\n");
        blocks.push({ markdown: joined, rendered: joined, indent: 0 });
        specialBuf = [];
        insideCallout = false;
      }
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    if (/^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(raw)) {
      flushParagraph();
      blocks.push({ markdown: "---", rendered: "---", indent: 0 });
      continue;
    }

    const headingLine = raw.replace(/^ {0,3}#{5,6}\s+/, "#### ");
    if (/^ {0,3}#{1,4}\s/.test(headingLine)) {
      flushParagraph();
      const cleanHeading = headingLine.trimStart();
      blocks.push({ markdown: cleanHeading, rendered: cleanHeading, indent: 0 });
      continue;
    }

    const list = parseListLineIndent(raw);
    if (list) {
      flushParagraph();
      blocks.push({
        markdown: list.unindented,
        rendered: `${"  ".repeat(list.level)}${list.unindented}`,
        indent: list.level,
      });
      continue;
    }

    paragraphBuf.push(raw);
  }

  if (specialBuf.length) {
    const joined = specialBuf.join("\n");
    blocks.push({ markdown: joined, rendered: joined, indent: 0 });
  }
  flushParagraph();
  return blocks;
}

/** Canonical rendered Markdown with block separation and preserved 2-space outline indentation. */
export function craftBodyMarkdown(input: string): string {
  return craftBodyBlocks(input).map(b => b.rendered).join("\n\n");
}
