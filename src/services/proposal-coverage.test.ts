// The list shows every change (decision 0044, "The list"): propose refuses, with a plain internal error, a list that
// would write a column it doesn't show. This walks every record action with each of its optional fields set, so a new
// field the list forgets fails here rather than reaching the owner.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFixtureSeed } from "../../tests/helpers/fixture-seed.ts";
import { WORK_TYPES_SQL } from "../../tests/helpers/time-seed.ts";
import { createTestDb } from "../db/sqlite-d1.ts";
import { DEFAULT_TZ } from "../time.ts";
import type { ChangeInput, Ctx, Row } from "./change.ts";
import { isConfigAction, isRuleAction, PROPOSAL_ACTIONS, type ProposalActionName, type RecordAction, recordActionSchema } from "./proposal-actions.ts";
import { checkListShows, proposeChanges } from "./proposals.ts";
import { shownList } from "./proposal-text.ts";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const DEPS = { extraOwnerEmails: [] };

const SETUP = [
  "UPDATE settings SET time_tracking = 1, projects = 1, campaigns = 1",
  "INSERT INTO projects (id, name, contact_id, status_key) VALUES ('pj_seed01', 'Retrofit', 'ct_seed01', 'active')",
  WORK_TYPES_SQL,
  "INSERT INTO field_defs (id, entity, key, label, type) VALUES ('fd_budget', 'deal', 'budget', 'Budget', 'number'), " +
    "('fd_size', 'contact', 'size', 'Team size', 'text'), ('fd_scope', 'project', 'scope', 'Scope', 'text')",
  // Sam is a lead, with a lost deal and no open one.
  "UPDATE contacts SET person_status = 'lead', sub_status = 'new', lead_status = 'new', lead_status_at = '2026-11-19T18:00:00.000Z' WHERE id = 'ct_seed08'",
  // A finished hour on Pat's deal and task.
  "INSERT INTO time_entries (id, contact_id, deal_id, task_id, started_at, ended_at, minutes, work_type_id, billable, rate, notes) VALUES " +
    "('te_done', 'ct_seed01', 'dl_seed01', 'tk_seed01', '2026-11-18T17:00:00.000Z', '2026-11-18T18:00:00.000Z', 60, 'wt_design', 1, 95, 'Wireframes.')",
].join("; ");

/** A timer on Pat's deal since 8:30 AM. */
const RUNNING_ON_PAT =
  "INSERT INTO time_entries (id, contact_id, deal_id, started_at, work_type_id, billable) VALUES ('te_run', 'ct_seed01', 'dl_seed01', '2026-11-19T16:30:00.000Z', 'wt_design', 1)";
/** A timer for no person or deal since 8:30 AM. */
const RUNNING_ALONE = "INSERT INTO time_entries (id, started_at, billable) VALUES ('te_run', '2026-11-19T16:30:00.000Z', 0)";

/** A finished half hour on the project, with its own task. */
const ENTRY_ON_PROJECT =
  "INSERT INTO tasks (id, contact_id, project_id, title) VALUES ('tk_proj', 'ct_seed01', 'pj_seed01', 'Order anchors'); " +
  "INSERT INTO time_entries (id, contact_id, project_id, started_at, ended_at, minutes, billable) VALUES ('te_proj', 'ct_seed01', 'pj_seed01', '2026-11-18T17:00:00.000Z', '2026-11-18T17:30:00.000Z', 30, 0)";

/** An open task on the won deal, for a project that moves it. */
const OPEN_TASK_ON_WON_DEAL = "INSERT INTO tasks (id, deal_id, contact_id, title) VALUES ('tk_won', 'dl_seed07', 'ct_seed07', 'Hang the sign')";
/** The seeded project, with dates and notes to clear. */
const PROJECT_WITH_DATES =
  "UPDATE projects SET start_at = '2026-12-01T08:00:00.000Z', target_at = '2027-01-30T08:00:00.000Z', notes = 'Phase one.' WHERE id = 'pj_seed01'";

/** A template with a nested task, due days and a work type. */
const TEMPLATE_KIT =
  "INSERT INTO project_templates (id, name, description) VALUES ('tp_kit', 'Kitchen kit', 'The usual.'); " +
  "INSERT INTO template_tasks (id, template_id, parent_id, position, title, due_days, work_type_id) VALUES " +
  "('tt_a', 'tp_kit', NULL, 1, 'Survey', 3, 'wt_design'), ('tt_b', 'tp_kit', 'tt_a', 1, 'Measure', NULL, NULL)";

/** Casey's task, Blocked with a reason, a description and a due date to clear. */
const BLOCKED_SEED02 =
  "UPDATE tasks SET status = 'blocked', blocked_reason = 'Waiting on the owner', description = 'Ring twice.', due_at = '2026-11-24T17:00:00.000Z' WHERE id = 'tk_seed02'";
const KID_OF_PROJ = "INSERT INTO tasks (id, contact_id, project_id, parent_id, position, title) VALUES ('tk_kid', 'ct_seed01', 'pj_seed01', 'tk_proj', 1, 'Check anchors')";

/** A lead rule and a stage-entry rule to edit. */
const MORE_RULES =
  "INSERT INTO rules (id, type, params, description, active, created_by) VALUES " +
  "('ru_lead', 'lead_followup', '{\"type\":\"lead_followup\",\"status\":\"new\",\"days\":3}', 'When a lead has been New for 3 days with no contact logged, add a follow-up task.', 1, 'owner'), " +
  "('ru_enter', 'on_stage_enter', '{\"type\":\"on_stage_enter\",\"stage\":\"call_done\",\"title\":\"Send notes\",\"dueInDays\":1}', 'When a deal enters Call done, add the task \"Send notes\", due 1 day later.', 1, 'owner')";

/** An open stage and a project status no deal or project has, to archive. */
const SPARE_STAGE = "INSERT INTO stages (key, label, position, kind) VALUES ('spare', 'Spare', 9, 'open')";
const SPARE_PROJECT_STATUS = "INSERT INTO project_statuses (key, label, position, kind) VALUES ('spare', 'Spare', 4, 'open')";

const SPARE_PERSON_STATUS = "INSERT INTO person_statuses (key, label, position, sub_label) VALUES ('spare', 'Spare', 4, 'Sub-status')";
const SPARE_PERSON_STATUS_ARCHIVED = "INSERT INTO person_statuses (key, label, position, sub_label, archived) VALUES ('gone', 'Gone', 4, 'Sub-status', 1)";
const SPARE_SUB_STATUS = "INSERT INTO person_substatuses (id, status_key, key, label, position) VALUES ('partner.spare', 'partner', 'spare', 'Spare', 1)";
const SPARE_SUB_STATUS_ARCHIVED = "INSERT INTO person_substatuses (id, status_key, key, label, position, archived) VALUES ('partner.gone', 'partner', 'gone', 'Gone', 1, 1)";
const SIZE_FIELD = "INSERT INTO field_defs (id, entity, key, label, type, choices) VALUES ('fd_pick', 'deal', 'pick', 'Pick', 'choice', '[\"Small\",\"Medium\"]')";
const SIZE_FIELD_TWO = "INSERT INTO field_defs (id, entity, key, label, type, choices) VALUES ('fd_size2', 'deal', 'size2', 'Size two', 'text', NULL)";
const SIZE_FIELD_ARCHIVED = "INSERT INTO field_defs (id, entity, key, label, type, choices, archived) VALUES ('fd_old', 'deal', 'old', 'Old', 'choice', '[\"Small\"]', 1)";

const TWO_VIEWS =
  "INSERT INTO views (id, name, module, filters, sort, layout, columns, position) VALUES " +
  "('vw_one', 'Partners', 'people', '{\"person_status\":\"partner\"}', 'name-asc', 'cards', '[\"name\",\"business\"]', 1), " +
  "('vw_two', 'Allies', 'people', '{\"source\":\"referral\"}', 'name-asc', 'table', '[\"name\"]', 2)";

const OLD_WORK_TYPE = "INSERT INTO work_types (id, name, hourly_rate, billable_default, position, archived) VALUES ('wt_old', 'Old', 60, 1, 3, 1)";
const PAT_RATE = "INSERT INTO client_rates (id, work_type_id, contact_id, hourly_rate) VALUES ('cr_pat', 'wt_design', 'ct_seed01', 80)";

/** A campaign draft with a button and a suggested send time, to edit. */
const DRAFT =
  "INSERT INTO campaigns (id, name, audience, first_name_fallback, suggested_send_at) VALUES ('cp_draft', 'Open house', '{\"kind\":\"status\",\"status\":\"partner\"}', 'there', '2026-12-01T17:00:00.000Z'); " +
  "INSERT INTO campaign_steps (id, campaign_id, position, subject, body, button_label, button_url) VALUES ('cs_draft', 'cp_draft', 1, 'Come by', 'Hi there,\nCome by on Friday.', 'RSVP', 'https://example.com/rsvp')";

type Variant = { input: Record<string, unknown>; setup?: string };

/** Each record action with each optional field set at least once, in inputs the service accepts. */
const VARIANTS: Record<ProposalActionName, Variant[]> = {
  add_lead: [
    { input: { name: "Lee Example", business: "Lee Example Signs", email: "lee@example.com", phone: "+1 555 0101", source: "drove past", notes: "Wants a sign.", contactFields: { size: "5" } } },
    { input: { business: "Example Sample Signs", allowDuplicate: true } },
  ],
  add_deal: [
    {
      input: {
        name: "Kim Example", email: "kim@example.com", phone: "+1 555 0102", business: "Kim Example Florist", source: "referral",
        notes: "Wants a site.", dealTitle: "Florist site", value: 900, nextStep: "Send a quote", nextAt: "2026-11-25T10:00",
        fields: { budget: 900 }, contactFields: { size: "3" },
      },
    },
    { input: { contact: "ct_seed08", dealTitle: "Brake service page" } },
  ],
  add_contact: [
    { input: { name: "Ray Example", email: "ray@example.com", phone: "+1 555 0103", business: "Ray Example Print", source: "referral", notes: "A printer.", personStatus: "contact", subStatus: "client", fields: { size: "2" } } },
    { input: { name: "Pat Example", business: "Example Plumbing", personStatus: "partner", allowDuplicate: true } },
  ],
  update_contact: [
    { input: { contact: "ct_seed03", name: "Casey Q Placeholder", email: "casey@example.com", phone: "+1 555 0104", business: "Placeholder Gardens", source: "referral", notes: "Likes ferns.", fields: { size: "4" } } },
    { input: { contact: "ct_seed03", email: null, phone: null, business: null, source: null, notes: null } },
    { input: { contact: "ct_seed07", leadStatus: "not_now", followUpDate: "2026-12-01" } },
    { input: { contact: "ct_seed03", personStatus: "contact", subStatus: "client" } },
    { input: { contact: "ct_seed07", personStatus: "partner", subStatus: null } },
  ],
  update_deal: [
    { input: { deal: "dl_seed01", stage: "Proposal sent", title: "Booking site for Example Plumbing", value: 1700, nextStep: "Wait for the yes", nextAt: "2026-11-24", fields: { budget: 1700 } } },
    { input: { deal: "dl_seed01", value: null, nextStep: null, nextAt: null } },
    { input: { deal: "dl_seed05", status: "won" } },
  ],
  archive_deal: [{ input: { deal: "dl_seed01" } }, { input: { deal: "dl_seed07" }, setup: OPEN_TASK_ON_WON_DEAL }],
  unarchive_deal: [
    { input: { deal: "dl_seed01" }, setup: "UPDATE deals SET archived = 1 WHERE id = 'dl_seed01'" },
    {
      input: { deal: "dl_seed01" },
      setup:
        "UPDATE deals SET archived = 1 WHERE id = 'dl_seed01'; UPDATE contacts SET person_status = 'lead', sub_status = 'new', lead_status = 'new', lead_status_at = '2026-11-19T18:00:00.000Z' WHERE id = 'ct_seed01'",
    },
  ],
  qualify_lead: [
    { input: { contact: "ct_seed08", stage: "Call booked", dealTitle: "Repair shop site", value: 800, nextStep: "Call Sam", nextAt: "2026-11-23" } },
    { input: { contact: "ct_seed08", createDeal: false } },
  ],
  return_to_lead: [{ input: { deal: "dl_seed03" } }, { input: { deal: "dl_seed03", status: "not_now" } }],
  log_activity: [
    { input: { deal: "dl_seed01", type: "call", summary: "Pat called back.", occurredAt: "2026-11-19T09:15" } },
    { input: { contact: "ct_seed06", type: "note", summary: "Morgan wrote in." } },
    { input: { project: "Retrofit", type: "call", summary: "Pat approved the anchors." } },
  ],
  add_task: [
    { input: { deal: "dl_seed01", title: "Send the examples", dueAt: "2026-11-21" } },
    { input: { contact: "ct_seed06", title: "Find the card" } },
    { input: { project: "pj_seed01", title: "Order anchors", dueAt: "2026-11-21" } },
    { input: { project: "pj_seed01", title: "Order bolts", description: "Ask for the stainless ones.\nCheck the length." } },
    { input: { parent: "tk_proj", title: "Check the anchors", dueAt: "2026-11-22" }, setup: ENTRY_ON_PROJECT },
  ],
  complete_task: [
    { input: { task: "tk_seed01" } },
    { input: { task: "tk_proj", subTasks: "complete" }, setup: `${ENTRY_ON_PROJECT}; INSERT INTO tasks (id, contact_id, project_id, parent_id, position, title) VALUES ('tk_kid', 'ct_seed01', 'pj_seed01', 'tk_proj', 1, 'Check anchors')` },
    { input: { task: "tk_proj", subTasks: "leave" }, setup: `${ENTRY_ON_PROJECT}; INSERT INTO tasks (id, contact_id, project_id, parent_id, position, title) VALUES ('tk_kid', 'ct_seed01', 'pj_seed01', 'tk_proj', 1, 'Check anchors')` },
  ],
  snooze_task: [{ input: { task: "tk_seed02", until: "2026-11-22" } }],
  update_task: [
    { input: { task: "tk_seed02", title: "Call Casey back", description: "Ring twice.", dueAt: "2026-11-24" } },
    { input: { task: "tk_seed02", description: null, dueAt: null }, setup: BLOCKED_SEED02 },
    { input: { task: "tk_seed02", status: "blocked", blockedReason: "Waiting on the quote" } },
    { input: { task: "tk_seed02", blockedReason: null }, setup: BLOCKED_SEED02 },
    { input: { task: "tk_seed02", status: "in_progress" } },
    { input: { task: "tk_seed02", status: "completed" }, setup: BLOCKED_SEED02 },
    { input: { task: "tk_seed02", status: "archived" } },
    { input: { task: "tk_proj", status: "completed", subTasks: "complete" }, setup: `${ENTRY_ON_PROJECT}; ${KID_OF_PROJ}` },
    { input: { task: "tk_seed06", status: "not_started", title: "Send Alex the pack again", dueAt: "2026-11-30" } },
  ],
  start_timer: [
    { input: { deal: "dl_seed01", workType: "Design" } },
    { input: { contact: "ct_seed03" } },
    { input: { task: "tk_seed03", workType: "Admin" } },
    { input: { project: "Retrofit", workType: "Design" } },
  ],
  stop_timer: [
    { input: { notes: "Homepage draft done.", nextStepDate: "2026-11-21" }, setup: RUNNING_ON_PAT },
    { input: { workType: "Admin", billable: true, startedAt: "2026-11-19T08:00", endedAt: "2026-11-19T09:45" }, setup: RUNNING_ON_PAT },
    { input: { notes: "Sorted the receipts." }, setup: RUNNING_ALONE },
    { input: { startedAt: "2026-11-19T09:00" }, setup: RUNNING_ALONE },
  ],
  cancel_timer: [{ input: {}, setup: RUNNING_ON_PAT }, { input: {}, setup: RUNNING_ALONE }],
  add_time_entry: [
    { input: { deal: "dl_seed01", startedAt: "2026-11-19T07:30", endedAt: "2026-11-19T09:00", workType: "Design", notes: "Booking mock-up." } },
    { input: { contact: "ct_seed03", startedAt: "2026-11-19T07:30", minutes: 45, billable: false } },
    { input: { task: "tk_seed03", startedAt: "2026-11-19T07:30", minutes: 20 } },
    { input: { project: "Retrofit", startedAt: "2026-11-19T07:30", minutes: 20, workType: "Design" } },
    { input: { task: "tk_proj", startedAt: "2026-11-19T07:30", minutes: 20 }, setup: ENTRY_ON_PROJECT },
  ],
  update_time_entry: [
    { input: { entry: "te_done", contact: "ct_seed03", deal: null, task: null } },
    { input: { entry: "te_done", deal: "dl_seed04", task: "tk_seed03" } },
    { input: { entry: "te_done", startedAt: "2026-11-18T08:30", notes: "Wireframes, both pages." } },
    { input: { entry: "te_done", endedAt: "2026-11-18T10:30" } },
    { input: { entry: "te_done", minutes: 30, workType: "Admin", billable: true } },
    { input: { entry: "te_done", workType: null, notes: null } },
    { input: { entry: "te_done", archived: true } },
    { input: { entry: "te_done", archived: true, notes: "Duplicate of Tuesday's.", minutes: 45 } },
    { input: { entry: "te_done", project: "pj_seed01", task: null } },
    { input: { entry: "te_proj", project: null }, setup: ENTRY_ON_PROJECT },
  ],
  add_project: [
    {
      input: { deal: "dl_seed07", name: "Salon launch", status: "On hold", startAt: "2026-12-01", targetAt: "2027-01-30", notes: "Phase one.", moveOpenTasks: true },
      setup: OPEN_TASK_ON_WON_DEAL,
    },
    { input: { contact: "ct_seed03", name: "Garden path" } },
    { input: { deal: "dl_seed07" } },
    { input: { name: "Office move" } },
    { input: { deal: "dl_seed07", name: "Salon launch", completeOpenTasks: true }, setup: OPEN_TASK_ON_WON_DEAL },
    { input: { deal: "dl_seed07", name: "Salon launch", moveOpenTasks: true, completeOpenTasks: true }, setup: OPEN_TASK_ON_WON_DEAL },
    { input: { name: "Office move", fields: { scope: "Two floors" } } },
    { input: { name: "Kitchen job", template: "Kitchen kit" }, setup: TEMPLATE_KIT },
    { input: { name: "Kitchen job", template: "tp_kit", startAt: "2026-12-01", moveOpenTasks: true, deal: "dl_seed07" }, setup: `${TEMPLATE_KIT}; ${OPEN_TASK_ON_WON_DEAL}` },
  ],
  add_task_plan: [
    {
      input: {
        project: "Retrofit",
        under: "tk_proj",
        tasks: [{ title: "Survey", dueDays: 3, workType: "Design", description: "Bring a tape." }, { title: "Measure", under: 1, due: "2026-12-05" }, { title: "Order" }],
      },
      setup: `${ENTRY_ON_PROJECT}; UPDATE projects SET start_at = '2026-12-01T08:00:00.000Z' WHERE id = 'pj_seed01'`,
    },
  ],
  add_template: [
    { input: { name: "Retrofit kit", description: "For retrofits.", tasks: [{ title: "Survey", dueDays: 3, workType: "Design", description: "Bring a tape." }, { title: "Measure", under: 1 }, { title: "Order" }] } },
    { input: { name: "Bare kit", tasks: [{ title: "One" }] } },
  ],
  update_template: [
    { input: { template: "tp_kit", name: "Kitchen kit 2", description: "Changed." }, setup: TEMPLATE_KIT },
    { input: { template: "Kitchen kit", description: null }, setup: TEMPLATE_KIT },
    { input: { template: "tp_kit", archived: true }, setup: TEMPLATE_KIT },
    { input: { template: "tp_kit", tasks: [{ title: "Fresh survey", dueDays: 1, workType: "Admin", description: "Check the site first." }, { title: "Sub", under: 1 }] }, setup: TEMPLATE_KIT },
  ],
  save_project_as_template: [
    { input: { project: "pj_seed01", name: "Saved kit", description: "From Retrofit." }, setup: `${ENTRY_ON_PROJECT}; UPDATE projects SET start_at = '2026-12-01T08:00:00.000Z' WHERE id = 'pj_seed01'; UPDATE tasks SET due_at = '2026-12-04T08:00:00.000Z', work_type_id = 'wt_design' WHERE id = 'tk_proj'` },
  ],
  update_project: [
    { input: { project: "Retrofit", name: "Retrofit phase 2", status: "done", startAt: "2026-12-02", targetAt: "2027-02-01", notes: "Anchors ordered." } },
    { input: { project: "pj_seed01", startAt: null, targetAt: null, notes: null }, setup: PROJECT_WITH_DATES },
    { input: { project: "pj_seed01", fields: { scope: "Three floors" } } },
    { input: { project: "pj_seed01", archived: true } },
    { input: { project: "pj_seed01", status: "on_hold", archived: false } },
  ],
  // Rule actions are only proposed while the owner approves on the board only (decision 0061).
  add_rule: [
    { input: { type: "stage_followup", stage: "call_done", days: 3, title: "Check in with {contact}", description: "Nudge after a call." } },
    { input: { type: "on_stage_enter", stage: "Call done", title: "Send the notes for {deal}", dueInDays: 1 } },
    { input: { type: "gone_quiet", days: 7 } },
    { input: { type: "lead_followup", status: "contacted", days: 4, title: "Ring {contact}" } },
  ],
  update_rule: [
    { input: { rule: "ru_seed01", days: 9 } },
    { input: { rule: "ru_seed02", stage: "Call done", days: 4, title: null, description: "Chase quiet calls." } },
    { input: { rule: "ru_lead", status: "contacted", days: 6 }, setup: MORE_RULES },
    { input: { rule: "ru_enter", stage: "Proposal sent", title: "Send the plan", dueInDays: 2 }, setup: MORE_RULES },
  ],
  pause_rule: [{ input: { rule: "ru_seed01" } }],
  resume_rule: [{ input: { rule: "ru_seed02" } }],
  update_rulebook: [
    { input: { name: "voice", markdown: "Warm and short.\n\nSign off with the first name." } },
    { input: { name: "pricing", markdown: "Quote in dollars." } },
  ],
  add_stage: [
    { input: { label: "Demo booked", kind: "open", after: "Call done" } },
    { input: { label: "No fit", kind: "lost" } },
  ],
  update_stage: [
    { input: { stage: "call_done", label: "Call finished", position: 2 } },
    { input: { stage: "Proposal sent", position: 1 } },
  ],
  archive_stage: [{ input: { stage: "spare" }, setup: SPARE_STAGE }],
  add_project_status: [
    { input: { label: "Waiting on client", kind: "open", position: 2 } },
    { input: { label: "Cancelled", kind: "closed" } },
  ],
  update_project_status: [
    { input: { key: "on_hold", label: "Paused", kind: "closed", position: 1 } },
    { input: { key: "Done", position: 1 } },
  ],
  archive_project_status: [{ input: { key: "spare" }, setup: SPARE_PROJECT_STATUS }],
  add_person_status: [
    { input: { label: "Supplier", subLabel: "Supplier type", position: 2 } },
    { input: { label: "Vendor" } },
  ],
  update_person_status: [
    { input: { status: "partner", label: "Allies", subLabel: "Ally type", position: 1 } },
    { input: { status: "spare", archived: true }, setup: SPARE_PERSON_STATUS },
    { input: { status: "gone", archived: false }, setup: SPARE_PERSON_STATUS_ARCHIVED },
  ],
  add_sub_status: [{ input: { status: "partner", label: "Wholesale" } }],
  update_sub_status: [
    { input: { status: "lead", subStatus: "bad", label: "Spam", position: 1 } },
    { input: { status: "partner", subStatus: "spare", archived: true }, setup: SPARE_SUB_STATUS },
    { input: { status: "partner", subStatus: "gone", archived: false }, setup: SPARE_SUB_STATUS_ARCHIVED },
  ],
  add_field: [
    { input: { entity: "deal", label: "Spend", type: "choice", choices: ["Small", "Medium", "Large"] } },
    { input: { entity: "contact", label: "Birthday", type: "date" } },
  ],
  update_field: [
    { input: { field: "pick", entity: "deal", label: "Pick one", choices: ["Small", "Medium", "Large"] }, setup: SIZE_FIELD },
    { input: { field: "size2", archived: true }, setup: SIZE_FIELD_TWO },
    { input: { field: "old", archived: false }, setup: SIZE_FIELD_ARCHIVED },
  ],
  add_view: [
    {
      input: {
        name: "Allies",
        module: "people",
        filters: { personStatus: "partner", source: "referral", q: "plumb" },
        sort: "created",
        direction: "asc",
        layout: "table",
        columns: ["name", "email", "person_status"],
        position: 1,
      },
    },
    { input: { name: "Big deals", module: "deals", filters: { stage: "proposal_sent" }, sort: "value" } },
    { input: { name: "Running", module: "projects", filters: { status: "open" }, layout: "cards" } },
  ],
  update_view: [
    {
      input: {
        view: "vw_one",
        name: "Best partners",
        filters: { source: "referral" },
        sort: "created",
        direction: "asc",
        layout: "table",
        columns: ["name", "source"],
        position: 2,
      },
      setup: TWO_VIEWS,
    },
    { input: { view: "Allies", filters: {} }, setup: TWO_VIEWS },
  ],
  archive_view: [{ input: { view: "vw_one" }, setup: TWO_VIEWS }],
  add_work_type: [
    { input: { name: "Drawings", hourlyRate: 110, billableDefault: false } },
    { input: { name: "Site visit", hourlyRate: null } },
  ],
  update_work_type: [
    { input: { workType: "wt_design", name: "Design work", hourlyRate: 110, billableDefault: false, archived: true } },
    { input: { workType: "wt_admin", hourlyRate: null, billableDefault: true } },
    { input: { workType: "Old", archived: false }, setup: OLD_WORK_TYPE },
  ],
  set_client_rate: [
    { input: { workType: "Design", contact: "ct_seed01", hourlyRate: 80 } },
    { input: { workType: "wt_design", contact: "ct_seed01", hourlyRate: 120 }, setup: PAT_RATE },
    { input: { workType: "wt_design", contact: "ct_seed01", hourlyRate: null }, setup: PAT_RATE },
  ],
  add_campaign_draft: [
    {
      input: {
        name: "Open house",
        recipients: { kind: "status", status: "partner" },
        subject: "Come by",
        body: "Hi {{first_name}},\n\nCome by on Friday.",
        buttonLabel: "RSVP",
        buttonUrl: "https://example.com/rsvp",
        firstNameFallback: "friend",
        suggestedSendAt: "2026-12-01T09:00",
      },
    },
    { input: { name: "Open house", recipients: { kind: "view", view: "vw_one" }, subject: "Come by", body: "See you." }, setup: TWO_VIEWS },
    { input: { name: "Open house", recipients: { kind: "people", people: ["ct_seed01", "ct_seed02"] }, subject: "Come by", body: "See you." } },
  ],
  update_campaign_draft: [
    {
      input: {
        id: "cp_draft",
        name: "Open house 2",
        recipients: { kind: "view", view: "vw_one" },
        subject: "Come by soon",
        body: "Hi {{first_name}},\n\nCome by on Saturday.",
        buttonLabel: "Reserve",
        buttonUrl: "https://example.com/reserve",
        firstNameFallback: "friend",
        suggestedSendAt: "2026-12-02T10:00",
      },
      setup: `${TWO_VIEWS}; ${DRAFT}`,
    },
    { input: { id: "cp_draft", recipients: { kind: "people", people: ["ct_seed01"] }, buttonLabel: null, buttonUrl: null, suggestedSendAt: null }, setup: DRAFT },
    { input: { id: "cp_draft", recipients: { kind: "status", status: "lead" } }, setup: DRAFT },
  ],
};

const ctx = (db: Ctx["db"]): Ctx => ({ db, now: NOW, actor: "ai", tool: "propose_changes" });

async function proposeOne(variant: Variant, action: ProposalActionName) {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec(SETUP);
  if (variant.setup !== undefined) db.exec(variant.setup);
  if (isRuleAction({ action }) || isConfigAction({ action })) db.exec("UPDATE settings SET ai_approval = 'board'");
  const answer = await proposeChanges(ctx(db), { actions: [{ action, ...variant.input } as RecordAction] }, DEPS);
  assert.equal(answer.kind, "proposal", `${action} ${JSON.stringify(variant.input)}: ${JSON.stringify(answer)}`);
  return answer.kind === "proposal" ? answer : assert.fail();
}

test("every record and rule action with each optional field set proposes a list that shows every column it writes", async () => {
  for (const schema of recordActionSchema.options) {
    const action = schema.shape.action.value;
    const optional = Object.entries(schema.shape)
      .filter(([key, field]) => key !== "action" && (field as { safeParse: (v: unknown) => { success: boolean } }).safeParse(undefined).success)
      .map(([key]) => key);
    const variants = VARIANTS[action];
    const set = new Set(variants.flatMap((variant) => Object.keys(variant.input)));
    assert.deepEqual(optional.filter((key) => !set.has(key)), [], `${action}: every optional field is set in some variant`);
    for (const variant of variants) {
      try {
        await proposeOne(variant, action);
      } catch (error) {
        assert.fail(`${action} ${JSON.stringify(variant.input)}: ${String(error)}`);
      }
    }
  }
  assert.deepEqual(Object.keys(VARIANTS).sort(), [...PROPOSAL_ACTIONS].sort());
});

const timeLines = (text: string) => text.split("\n").filter((line) => line.startsWith("- Time") || line.startsWith("- Timer"));

test("an added entry shows its start and notes", async () => {
  const { text } = await proposeOne(VARIANTS.add_time_entry[0] as Variant, "add_time_entry");
  assert.deepEqual(timeLines(text), [
    '- Time 1 h 30 min, Design, billable at $95.00/h ($142.50), for "Website refresh for Example Plumbing" (Pat Example): started Thu Nov 19, 7:30 AM; notes Booking mock-up.',
  ]);
});

test("a stopped timer for no one shows its notes, and a stop that moves the start shows the start", async () => {
  const notes = await proposeOne(VARIANTS.stop_timer[2] as Variant, "stop_timer");
  assert.deepEqual(timeLines(notes.text), ["- Time 1 h 30 min, not billable: notes Sorted the receipts."]);
  assert.deepEqual(notes.list.notes, [], "no person, so no note is logged");
  const moved = await proposeOne(VARIANTS.stop_timer[3] as Variant, "stop_timer");
  assert.deepEqual(timeLines(moved.text), ["- Time 1 h, not billable: started Thu Nov 19, 8:30 AM -> Thu Nov 19, 9:00 AM"]);
});

test("a discarded timer reads as one line naming who it was for and when it started", async () => {
  const pat = await proposeOne(VARIANTS.cancel_timer[0] as Variant, "cancel_timer");
  assert.deepEqual(timeLines(pat.text).length, 0, "it is not a Time or Timer line");
  assert.deepEqual(pat.list.time.map((item) => item.record), ['Discard the running timer ("Website refresh for Example Plumbing" (Pat Example), started 8:30 AM)']);
  const alone = await proposeOne(VARIANTS.cancel_timer[1] as Variant, "cancel_timer");
  assert.deepEqual(alone.list.time.map((item) => item.record), ["Discard the running timer (started 8:30 AM)"]);
  assert.deepEqual(alone.list.time.map((item) => item.fields), [[]]);
});

test("an archive with other edits shows every edit beside it", async () => {
  const plain = await proposeOne(VARIANTS.update_time_entry[6] as Variant, "update_time_entry");
  assert.deepEqual(timeLines(plain.text), ['- Time 1 h, Design, billable at $95.00/h ($95.00), for "Website refresh for Example Plumbing" (Pat Example): archived']);
  const edited = await proposeOne(VARIANTS.update_time_entry[7] as Variant, "update_time_entry");
  const [line] = timeLines(edited.text);
  assert.match(line ?? "", /^- Time 45 min, Design, billable at \$95\.00\/h \(\$71\.25\), for .*: archived; was 1 h, Design, billable at \$95\.00\/h \(\$95\.00\), for .*; notes Wireframes\. -> Duplicate of Tuesday's\.$/);
});

test("a row column the list doesn't show refuses the list with the plain internal error", async () => {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec(SETUP);
  const entry = await db.prepare("SELECT * FROM time_entries WHERE id = 'te_done'").first<Row>();
  assert.ok(entry);
  // An entry pointed at a note the list doesn't hold, beside a notes edit it shows: the per-row check still refuses.
  const after = { ...entry, notes: "Wireframes, both pages.", activity_id: "ac_seed01", version: Number(entry.version) + 1 };
  const input: ChangeInput = { target: { table: "time_entries", id: "te_done" }, summary: "", changes: [{ table: "time_entries", id: "te_done", before: entry, after }] };
  const { list, unshown } = await shownList(db, input, DEFAULT_TZ, NOW);
  assert.equal(list.time.length, 1, "the notes edit shows");
  assert.deepEqual(unshown, ["time_entries:te_done activity_id"]);
  assert.throws(() => checkListShows(unshown), /^Error: This list would change records it doesn't show\. Nothing was proposed\.$/);
});

test("records on a project name it in the list, and every column they write shows", async () => {
  const task = await proposeOne(VARIANTS.add_task[2] as Variant, "add_task");
  assert.deepEqual(task.list.tasks.map((item) => [item.record, item.fields]), [
    ['New task "Order anchors"', [{ field: "for", to: 'project "Retrofit" (Pat Example)' }, { field: "due", to: "Sat Nov 21" }]],
  ]);
  const note = await proposeOne(VARIANTS.log_activity[2] as Variant, "log_activity");
  assert.deepEqual(note.list.notes.map((item) => item.record), ['Call with Pat Example about project "Retrofit"']);
  const time = await proposeOne(VARIANTS.add_time_entry[3] as Variant, "add_time_entry");
  assert.match(timeLines(time.text)[0] ?? "", /, for project "Retrofit" \(Pat Example\): started /);
  const cleared = await proposeOne(VARIANTS.update_time_entry[9] as Variant, "update_time_entry");
  assert.match(timeLines(cleared.text)[0] ?? "", /for Pat Example: was .*for project "Retrofit" \(Pat Example\)/);
});

test("a task that moves from a deal to a project shows one for line, and it counts as shown", async () => {
  const db = await createTestDb();
  db.exec(buildFixtureSeed(NOW, DEFAULT_TZ));
  db.exec(SETUP);
  const before = await db.prepare("SELECT * FROM tasks WHERE id = 'tk_seed01'").first<Row>();
  assert.ok(before);
  const after = { ...before, deal_id: null, project_id: "pj_seed01", version: Number(before.version) + 1 };
  const input: ChangeInput = { target: { table: "tasks", id: "tk_seed01" }, summary: "", changes: [{ table: "tasks", id: "tk_seed01", before, after }] };
  const { list, unshown } = await shownList(db, input, DEFAULT_TZ, NOW);
  assert.deepEqual(unshown, []);
  assert.deepEqual(list.tasks.map((item) => item.fields), [[{ field: "for", from: '"Website refresh for Example Plumbing" (Pat Example)', to: 'project "Retrofit" (Pat Example)' }]]);
});
