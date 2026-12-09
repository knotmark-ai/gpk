<!-- GPK default Ingest Plan template, revision 2, domain 0.4.
Used for ALL interactive gpk-ingest runs:
- Small tasks (fits cleanly in chat): render directly in the conversation (omitting empty sections and §3/§4/§5 when §2 already covers the 1-5 items), then confirm before writing.
- Large tasks (exceeds chat clarity): save as ONE self-contained Markdown file at <controlRoot>/ingest/<YYYY-MM-DD-slug>.md for in-editor review, and append execution results into §5 upon completion as a permanent audit log.
Render headings, status labels, and prose in preferences.contentLanguage (or the conversation language). Use nested bulleted/numbered lists throughout—avoid wide Markdown tables—and omit any unused optional sections. -->
# {{plan_title}}

- Status: `{{pending_review}}` <!-- pending_review | revised | approved | executing | completed -->
- Origins: {{origins_paths_urls_or_time_window}}
- Source Overview: Scanned {{total_scanned}} items — {{included_count}} to process ({{retain_private_count}} full private rewrite · {{distill_public_count}} public summary/distillation · {{merge_count}} merged into other records), {{clarify_count}} needing clarification, {{discard_count}} to discard
- Target Changes: {{create_count}} to create · {{update_count}} to update · {{remove_count}} to archive/remove

## 1. Items Needing Clarification

<!-- Omit when nothing is ambiguous. Surface uncertain ownership, corrupted files, cloud-evicted (dataless) files, or oversize/unsupported attachments (> 100 MB, .key, .base, .canvas, unexported .excalidraw) first so the reviewer sees blockers immediately. -->

1. **{{question_or_exception_summary}}**
   - Origin: [{{item_title}}](file:///{{origin_path}})
   - Default proposal: {{proposed_fallback_if_unanswered}}

#### Review Notes
<!-- Reply or override directly under any item above, or add notes below. Leave blank if OK. -->
- 

## 2. Target GPK Changes (Where Material Goes)

<!-- Primary blueprint ordered by domain structure. Omit any entity group with zero changes. -->

### Areas
- **Create**
  1. **{{area_title}}** (`{{active_or_inactive}}`) — {{responsibility_scope_and_consolidated_legacy_tags}}
- **Update**
  1. **[{{existing_area_title}}](craftdocs://open?spaceId={{scope}}&blockId={{id}})** — {{planned_revision}}

#### Review Notes
- 

### Projects & Tasks
- **Create**
  1. **{{project_title}}** (`{{project_state}}` · Primary Area: `{{area_title}}`) — {{objective_krs_task_count_child_materials_and_genuine_date}}
     - From: [{{origin_title}}](file:///{{origin_path}})
- **Update**
  1. **[{{existing_project_title}}](craftdocs://open?spaceId={{scope}}&blockId={{id}})** — {{planned_task_material_or_progress_update}}

#### Review Notes
- 

### Wikis
- **Create**
  1. **{{canonical_wiki_title}}** ({{domain_or_area}}) — {{self_contained_definition_and_synthesis_scope}}
     - Synthesizes: {{merged_stubs_chapters_and_supporting_sources}}
- **Update**
  1. **[{{existing_wiki_title}}](craftdocs://open?spaceId={{scope}}&blockId={{id}})** — {{claims_or_sections_to_revise_and_citing_sources}}

#### Review Notes
- 

### Outputs
- **Create / Update**
  1. **{{output_title}}** — {{intended_use_and_linked_producers}} (From: [{{origin_title}}](file:///{{origin_path}}))

#### Review Notes
- 

### Sources & Daily Notes
<!-- When rendered inline in chat for 1-5 items, list each Source / Daily Note change directly here (with its 1-line takeaway) and omit §3. On file-based batch plans, summarize folder/timeline counts here and put the exhaustive item-by-item lists in §3. -->
- **Sources** ({{sources_create_count}} new · {{sources_update_count}} updated)
  - `Sources/{{subfolder}}`: {{count_and_topic_summary}}
- **Daily Notes & Dated Tasks** ({{daily_dates_count}} dates)
  - {{daily_progress_task_and_notes_source_summary}}
- **Archive / Remove** *(omit when none; GPK transitions Areas to `inactive` and Projects/Tasks to `canceled` without deleting documents—list any manual cleanup for the user explicitly)*
  1. {{target_record_and_reason}}

#### Review Notes
- 

## 3. Source Material Details

<!-- Omit on compact in-chat plans already covered in §2. On file-based plans, account for every scanned item in review-priority order so nothing is silently dropped. Reviewers may indent a note under any numbered item or write in each subsection's Review Notes. -->

### 3.1 Suggested Discards (Case-by-Case Review)
<!-- Unannotated low-value/outdated clippings, automated digest wrappers, trivial routine logs, or temporary downloads—review these first to prevent false-positive drops. -->
1. `[S-0001]` [{{item_title}}](file:///{{origin_path}}) ({{content_signals}})
   - Summary: {{one_line_digest_from_actual_content}}
   - Action: Discard — {{semantic_reason}}

#### Review Notes
- 

### 3.2 Retain & Rewrite in Full (Private / First-Hand Material)
<!-- Internal specs/reviews/meetings, personal life/finance/property/travel records, dead/missing-URL notes, and local attachments/photos: preserve 100% of facts and transferable media in GPK format. -->
1. `[S-0002]` [{{item_title}}](file:///{{origin_path}}) ({{content_signals}})
   - Summary: {{one_line_digest_from_actual_content}}
   - Destination: Create/Update `Sources/{{subfolder}}` "{{target_title}}" → link {{target_wiki_or_project}}

#### Review Notes
- 

### 3.3 Summarize & Distill (Publicly Retrievable Material)
<!-- Live-URL articles, papers, docs, courses, or verbatim translations: distill core claims & structured evidence + canonical link, while keeping 100% of personal commentary. -->
1. `[S-0003]` [{{item_title}}](file:///{{origin_path}}) ({{content_signals}})
   - Summary: {{one_line_digest_from_actual_content}}
   - Destination: Create/Update `Sources/{{subfolder}}` "{{target_title}}" → cite in Wiki `{{canonical_wiki_title}}`

#### Review Notes
- 

### 3.4 Merge & Fold (No Separate Source Created)
<!-- Thin concept/entity stubs, project-specific working docs, or chat/commit progress folded directly into a Wiki, Project child material, Task result, or Daily Note. -->
1. `[M-0001]` [{{item_title}}](file:///{{origin_path}}) ({{content_signals}})
   - Summary: {{one_line_digest_from_actual_content}}
   - Destination: Fold into {{target_entity_kind_and_title}}

#### Review Notes
- 

### 3.5 Historical Logs & Timeline Items
<!-- Omit when input has no dated daily notes, chat streams, or commit logs. -->
1. `[L-0001]` [{{date_or_log_title}}](file:///{{origin_path}}) ({{content_signals}})
   - Summary: {{one_line_digest_from_actual_content}}
   - Destination: {{daily_progress_or_dated_tasks_or_notes_source_or_discard}}

#### Review Notes
- 

### 3.6 Mechanical Discards (Empty Shells, Indexes, Templates, Installers & Duplicates)
1. `[D-0001]` [{{item_title}}](file:///{{origin_path}}) — {{empty_index_template_installer_or_superseded_by_primary}}

#### Review Notes
- 

## 4. Overall Review Notes

<!-- Global instructions or approval sign-off across the whole plan. Leave blank if ready to execute. -->
- 

## 5. Revision & Execution Log

<!-- Omit on initial draft. Append revision summaries during review, and record final execution results & craftdocs:// links here upon completion so this single file serves permanently as the audit log. -->
- Revisions:
  - `{{YYYY-MM-DD HH:mm}}`: {{applied_review_adjustments}}
- Execution Summary:
  - Completed: `{{YYYY-MM-DD HH:mm}}` · Created {{actual_created}} · Updated {{actual_updated}} · Discarded {{actual_discarded}} · Skipped Media {{skipped_media}}
  - Checkpoint / Watermark: `{{checkpoint_key}}`
  - Record Ledger:
    1. `[{{item_id}}]` {{origin_locator}} → [{{record_title}}](craftdocs://open?spaceId={{scope}}&blockId={{id}})
