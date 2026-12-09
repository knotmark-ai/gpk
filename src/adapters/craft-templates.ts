import areaEn from "../../plugin/assets/templates/area.md";
import dailyNoteEn from "../../plugin/assets/templates/daily-note.md";
import outputEn from "../../plugin/assets/templates/output.md";
import projectEn from "../../plugin/assets/templates/project.md";
import sourceEn from "../../plugin/assets/templates/source.md";
import taskEn from "../../plugin/assets/templates/task.md";
import wikiEn from "../../plugin/assets/templates/wiki.md";
import { nextFenceState } from "./craft-markdown.js";
import type { TemplateRole } from "../domain/user-control-port.js";

/**
 * Entity templates for Craft's native Templates area and bundled fallback authoring.
 *
 * Setup installs the five document templates into Craft's native `templates`
 * location so people can use Craft's "New from Template" / `/template` UI and edit
 * them directly in Craft. Task stays an inline fragment. Area and Project status
 * follow folder placement (`Areas/` vs `Areas/Inactive/`, and `Projects/<State>/`),
 * while Project ownership uses a compact `- Primary Area:` block link at the top.
 */
export type TemplateLanguage = "en" | "zh-CN";
export type CraftTemplateRole = "area" | "project" | "source" | "wiki" | "output";

const BUNDLED: Record<TemplateRole, string> = {
  area: areaEn,
  project: projectEn,
  task: taskEn,
  source: sourceEn,
  wiki: wikiEn,
  output: outputEn,
};

export const CRAFT_TEMPLATE_ROLES: readonly CraftTemplateRole[] = ["area", "project", "source", "wiki", "output"];
export const CRAFT_DAILY_NOTE_TEMPLATE_TITLE = "GPK Daily Note";

export function craftTemplateTitle(role: CraftTemplateRole): string {
  return `GPK ${role.charAt(0).toUpperCase()}${role.slice(1)}`;
}

export function craftDailyNoteTemplateBody(): string {
  const body = dailyNoteEn
    .replace(/<!--[\s\S]*?-->\n?/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const note = "GPK Daily Note template (domain 0.4). Apply to a Daily Note or let GPK create Today's Ingestions and Today's Progress sections automatically.";
  return `<callout>${note}</callout>\n\n${body}`;
}

export function craftTemplateBody(role: CraftTemplateRole): string {
  const stateful = role === "area" || role === "project";
  const lines = BUNDLED[role]
    .replace(/<!--[\s\S]*?-->\n?/g, "")
    .split("\n")
    .filter(line => !/^# /.test(line))
    .filter(line => !(stateful && /^- (Status|Primary Area)[:：]/.test(line)));
  const body = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const note = `GPK ${role} template (domain 0.4). ${stateful ? "Status follows folder placement; Project ownership is recorded automatically in Primary Area. " : ""}Replace the {{slots}}, then delete this note and unused optional sections.`;
  return `<callout>${note}</callout>\n\n${body}`;
}

/**
 * Sanitize a template read from Craft's native Templates area while preserving
 * user-authored Craft dialect blocks (custom `<callout>`s, dividers, headings, lists).
 * - Strips only GPK's own onboarding instruction banner and HTML comments.
 * - Converts non-fenced native task checkboxes (`[ ]` / `[x]`) on non-Task templates
 *   to `☐` / `☑` so body creation does not spawn unmanaged native Task blocks.
 */
export function sanitizeCraftTemplate(raw: string, role: TemplateRole): { content: string; limits: string[] } {
  const limits: string[] = [];
  const withoutBanner = raw
    .replace(/^\s*<callout>\s*GPK\s+[\w ]+\s+template\s*\(domain[^<]*<\/callout>\s*/i, "")
    .replace(/\\n(?=\s*(?:[-*+]|\d+[.)]|#{1,6}\s|<))/g, "\n");
  // Strip HTML comments only outside fenced code blocks so fenced examples stay intact.
  let fence = "";
  let inComment = false;
  const uncommented: string[] = [];
  for (const line of withoutBanner.split(/\r?\n/)) {
    const state = nextFenceState(fence, line);
    if (state.insideFence && !inComment) {
      fence = state.nextFence;
      uncommented.push(line);
      continue;
    }
    let rest = line;
    let out = "";
    let touchedComment = false;
    while (rest.length > 0) {
      if (inComment) {
        touchedComment = true;
        const end = rest.indexOf("-->");
        if (end < 0) { rest = ""; break; }
        rest = rest.slice(end + 3);
        inComment = false;
      } else {
        const start = rest.indexOf("<!--");
        if (start < 0) { out += rest; break; }
        touchedComment = true;
        out += rest.slice(0, start);
        rest = rest.slice(start + 4);
        inComment = true;
      }
    }
    if (!touchedComment || out.trim().length > 0) uncommented.push(out);
  }
  fence = "";
  let convertedCheckboxes = false;
  const lines: string[] = [];
  for (const line of uncommented) {
    const state = nextFenceState(fence, line);
    if (state.insideFence) {
      fence = state.nextFence;
      lines.push(line);
      continue;
    }
    if (role !== "task") {
      const taskMatch = line.match(/^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[([ xX-])\]\s*(.*)$/);
      if (taskMatch) {
        convertedCheckboxes = true;
        const symbol = taskMatch[2] === " " ? "☐" : "☑";
        lines.push(`${taskMatch[1]}${symbol} ${taskMatch[3]}`);
        continue;
      }
    }
    lines.push(line);
  }
  if (convertedCheckboxes && role !== "project") {
    limits.push("Native task checkboxes in the template were converted to ☐/☑ so body prose does not create unmanaged Task blocks.");
  }
  const content = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { content, limits };
}
