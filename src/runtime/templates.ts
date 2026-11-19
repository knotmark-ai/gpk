import areaEn from "../../plugin/assets/templates/area.md";
import outputEn from "../../plugin/assets/templates/output.md";
import projectEn from "../../plugin/assets/templates/project.md";
import sourceEn from "../../plugin/assets/templates/source.md";
import taskEn from "../../plugin/assets/templates/task.md";
import wikiEn from "../../plugin/assets/templates/wiki.md";
import type { TemplateRole } from "../domain/user-control-port.js";

const BUNDLED: Record<TemplateRole, string> = {
  area: areaEn,
  project: projectEn,
  task: taskEn,
  source: sourceEn,
  wiki: wikiEn,
  output: outputEn,
};

/**
 * Earlier unmodified bundled defaults installed by Setup before template revisions.
 * Treating unmodified legacy defaults as non-customized lets existing Craft workspaces
 * adopt streamlined bundled blueprints automatically while still preserving any
 * actual user edits made in Craft's Templates area.
 */
const LEGACY_BUNDLED: Partial<Record<TemplateRole, readonly string[]>> = {
  area: [
    `## Vision & Responsibilities\n\n- Vision: {{long_term_direction_and_why_it_matters}}\n- Responsibilities: {{continuing_commitments_standards_and_bottom_lines}}\n\n## Current Context\n\n{{relevant_circumstances_constraints_and_evidence}}\n\n## Strategy & Possible Actions\n\n{{current_strategy_possible_stages_and_project_or_task_candidates}}\n\n## Operating & Review Guidance\n\n- Information intake: {{what_is_relevant_and_when_to_prepare_ingest_or_act}}\n- Review: {{useful_cadence_questions_standards_and_evidence}}\n- Calibration: {{when_to_reconsider_priorities_or_propose_new_actions}}\n\n## Related Work & Knowledge\n\n{{verified_useful_references}}\n\n## Review Observations\n\n{{observed_changes_evidence_decisions_and_reasons}}`,
    `## Direction & Standards\n\n{{continuing_purpose_responsibilities_or_standards_in_1_to_3_lines}}\n\n## Current Focus\n\n{{current_context_and_focus_areas}}`,
    `## Vision & Responsibilities\n\n{{long_term_vision_goals_and_continuing_responsibilities_standards_or_scope_boundaries}}\n\n## Current Context\n\n{{current_baseline_circumstances_and_capacity_constraints}}\n\n## Strategy & Current Focus\n\n{{staged_strategy_current_focus_and_candidate_next_phases}}`,
  ],
  project: [
    `- Expected horizon: {{expected_horizon}}\n\n## Plan & Actions\n\n- ☐ {{accepted_action}}\n   - Done when: {{completion_condition}}\n   - Materials: {{verified_material_references}}\n   - Planned attention: {{single_optional_time}}\n\n## Objective\n\n{{intended_change_and_why_it_matters}}\n\n## Key Results & Evidence\n\n- **{{outcome}}**\n  - Evidence / acceptance: {{observable_evidence_and_success_condition}}\n  - Current evidence: {{known_baseline_or_explicit_gap}}\n\n## Scope & Constraints\n\n- In scope: {{included_work}}\n- Out of scope: {{excluded_work}}\n- Constraints: {{capacity_prerequisites_and_fixed_commitments}}\n- Open questions: {{material_unknowns}}\n\n## Process & Knowledge\n\n{{useful_process_content_and_source_wiki_artifact_references}}\n\n## Results & Review\n\n{{actual_results_kr_evidence_decisions_and_remaining_task_disposition}}`,
    `## Objective & Outcomes\n\n{{intended_change_and_why_it_matters_in_1_or_2_sentences}}\n\n- {{observable_outcome_or_acceptance_criterion_1_to_3_items}}\n\n## Plan & Actions\n\n## Context & Constraints\n\n{{material_constraints_deadlines_or_references}}`,
  ],
  source: [
    `- Origin: {{work_creator_and_original_locator_when_known}}\n- Accessed input: {{actual_input_locator_version_and_access_boundary}}\n\n## Summary & Coverage\n\n{{summary_of_material_actually_read_and_explicit_coverage_limits}}\n\n## Prepared Material\n\n- Purpose: {{intended_use_and_requested_preparation}}\n- Material: {{prepared_content_or_verified_retained_reference}}\n- Limits: {{remaining_access_preparation_or_verification_gaps}}\n\n## References & Variants\n\n{{verified_original_variant_and_citation_references_with_context}}\n\n## Uses & Related Work\n\n{{actual_uses_supported_proposals_and_project_task_wiki_references}}`,
    `- {{#topic_tag}}\n- {{original_source_link}}\n- Author: {{creator_if_known}}\n\n{{One short paragraph stating the central claim, the evidence behind it and why it matters.}}`,
    `- {{#topic_tag}}\n- {{original_source_link_and_creator}}\n\n{{One concise paragraph stating what this material is, its core takeaway and key evidence.}}`,
  ],
  wiki: [
    `## Summary & Scope\n\n{{independently_useful_subject_question_or_entity_and_scope}}\n\n## Explanation\n\n{{coherent_explanation_with_nearby_source_citations}}\n\n## Evidence, Limits & Disagreements\n\n{{support_contradictions_qualifications_uncertainty_and_attributed_inferences}}\n\n## Open Questions\n\n{{meaningful_unresolved_questions}}\n\n## Related Knowledge & Uses\n\n{{verified_wiki_source_project_and_use_references}}`,
    `## Summary & Scope\n\n{{what_the_subject_is_and_when_someone_would_use_it}}\n\n## {{section_heading}}\n\n{{coherent_explanation_with_nearby_source_citations}}\n\n## Evidence, Limits & Disagreements\n\n{{support_contradictions_qualifications_uncertainty_and_attributed_inferences}}\n\n## Open Questions\n\n{{meaningful_unresolved_questions}}\n\n## Related Knowledge & Uses\n\n{{verified_wiki_source_project_and_use_references}}`,
    `{{one_short_paragraph_defining_the_subject_and_when_it_matters}}\n\n## {{topic_heading}}\n\n{{coherent_explanation_or_comparison_with_nearby_source_citations}}\n\n## Limits & Open Questions\n\n{{material_disagreements_limits_or_open_questions}}`,
  ],
  output: [
    `- Artifact: {{authoritative_body_or_verified_artifact_reference}}\n- Intended use: {{purpose_and_intended_audience}}\n- Produced by: {{actual_project_task_or_independent_context}}\n\n## Summary\n\n{{what_the_artifact_provides_and_why_it_is_retained}}\n\n## Artifact Content\n\n{{authoritative_artifact_content}}\n\n## Use, Evidence & Limits\n\n{{actual_use_validation_and_limits}}\n\n## Related References\n\n{{verified_source_wiki_producer_and_artifact_references}}`,
    `- {{intended_use_and_producing_project_or_task_when_applicable}}\n\n{{authoritative_artifact_body_or_external_link_with_concise_summary}}`,
  ],
};

/** Clean bundled Markdown blueprint for an entity role, with authoring HTML comments removed. */
export function bundledTemplateMarkdown(role: TemplateRole): string {
  return BUNDLED[role]
    .replace(/<!--[\s\S]*?-->\n?/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeComparableLines(markdown: string, role: TemplateRole): string {
  const stateful = role === "area" || role === "project";
  return markdown
    .replace(/<!--[\s\S]*?-->\n?/g, "")
    .replace(/^\s*<callout>\s*GPK\s+\w+\s+template\s*\(domain[^<]*<\/callout>\s*/i, "")
    .replace(/\\n(?=\s*(?:[-*+]|\d+[.)]|#{1,6}\s|<))/g, "\n")
    .replace(/^---$/gm, "<pageBreak />")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .filter(line => !/^# /.test(line))
    .filter(line => !(stateful && /^- (Status|Primary Area)[:：]/.test(line)))
    .map(line => role === "task"
      ? line
      : line
          .replace(/^((?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[([ xX-])\]\s*/, (_, prefix: string, mark: string) => `${prefix}${mark === " " ? "☐" : "☑"} `)
          .replace(/^((?:>\s*)*)(?:[-*+]|\d+[.)])\s+(☐|☑)\s+/, "$1- $2 "))
    .join("\n");
}

/**
 * True when a sanitized backend template diverges from GPK's unmodified bundled
 * blueprints (current or legacy revisions), accounting for provider block spacing
 * and Collection-column header stripping.
 */
export function isCustomizedTemplate(role: TemplateRole, content: string): boolean {
  if (!content.trim()) return false;
  const candidate = normalizeComparableLines(content, role);
  if (candidate === normalizeComparableLines(BUNDLED[role], role)) return false;
  for (const legacy of LEGACY_BUNDLED[role] ?? []) {
    if (candidate === normalizeComparableLines(legacy, role)) return false;
  }
  return true;
}
