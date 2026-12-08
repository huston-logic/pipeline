// The database type every module takes, and one row type per table in migrations/. SQLite has no boolean or JSON
// column types: flags are INTEGER 0/1 and JSON is TEXT (parse it where it is used). Times are UTC ISO strings.

import type { LeadStatus } from "./lead-status.ts";
import type { TaskStatus } from "./task-status.ts";

/** The part of D1 the code uses, so tests can pass the node:sqlite shim (src/db/sqlite-d1.ts). */
export type Db = Pick<D1Database, "prepare" | "batch">;

export const TABLE_NAMES = [
  "settings",
  "stages",
  "field_defs",
  "contacts",
  "deals",
  "activities",
  "tasks",
  "rules",
  "rule_firings",
  "rulebook",
  "audit_log",
  "audit_parts",
  "write_guard",
  "briefs",
  "push_subscriptions",
  "email_log",
  "intake_keys",
  "import_drafts",
  "import_draft_parts",
  "person_statuses",
  "person_substatuses",
  "views",
  "proposals",
  "work_types",
  "client_rates",
  "time_entries",
  "campaigns",
  "campaign_steps",
  "campaign_batches",
  "campaign_recipients",
  "email_suppressions",
  "project_statuses",
  "projects",
  "project_templates",
  "template_tasks",
] as const;

export type TableName = (typeof TABLE_NAMES)[number];

export type Flag = 0 | 1;
export type Actor = "owner" | "ai" | "system";
export type StageKind = "open" | "won" | "lost" | "not_now";
export type DealStatus = StageKind;
export const FIELD_ENTITIES = ["contact", "deal", "project"] as const;
export const FIELD_TYPES = ["text", "number", "date", "choice"] as const;
export type FieldEntity = (typeof FIELD_ENTITIES)[number];
export type FieldType = (typeof FIELD_TYPES)[number];
export type ActivityType = "form" | "email" | "call" | "meeting" | "note" | "stage_change" | "system";
export type RuleType = "stage_followup" | "on_stage_enter" | "gone_quiet" | "lead_followup";

export type SettingsRow = {
  id: 1;
  timezone: string;
  brief_hour: number;
  brief_email: string | null;
  brief_enabled: Flag;
  /** JSON array of email addresses. */
  owner_emails: string;
  last_brief_at: string | null;
  version: number;
  updated_at: string;
  /** Shown in the board's app bar and page titles; null shows "Pipeline" (migration 0004). */
  business_name: string | null;
  /** The board's accent, "#rrggbb" in lower case; null uses the default green (migration 0004). */
  accent_color: string | null;
  /** "review" (Review first) or "small" (Apply small changes): how the AI app's record tools write (migration 0015). */
  ai_edits: "review" | "small";
  /** 1: the time tools and pages are on (migration 0018, decision 0049); 0, the default, refuses them. */
  time_tracking: Flag;
  /** 1: campaigns are on (migration 0019); 0, the default, makes every campaign path and tool refuse. */
  campaigns: Flag;
  /** Printed in every campaign email, 1 to 300 characters; null until the owner adds it. */
  postal_address: string | null;
  /** Emails a day the campaign cron may send, 1 to 5,000 (default 90). */
  campaign_daily_limit: number;
  /** 1: projects are on (migration 0020); 0, the default, makes every project path and tool refuse. */
  projects: Flag;
  /** 1: the daily brief is on (migration 0028); 0, the default, means no brief page, composing, email or push. */
  brief: Flag;
  /** "chat" (the AI app asks for a yes, then apply_changes) or "board" (only the board approves; migration 0025). */
  ai_approval: "chat" | "board";
  /** JSON array of project fact keys, in order; null shows the default list (migration 0027). */
  project_facts: string | null;
};

export type StageRow = {
  key: string;
  label: string;
  position: number;
  kind: StageKind;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

/** One person status (migration 0011, decision 0040). The key is the slug of its first label and never changes. */
export type PersonStatusRow = {
  key: string;
  label: string;
  position: number;
  /** What the sub-status field is called for this status. */
  sub_label: string;
  /** 1: can be renamed and moved but never archived (Lead and Contact). */
  locked: Flag;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

/** One value of a status's sub-status list. Lead's keys are the lead status keys and never change. */
export type PersonSubstatusRow = {
  /** "<status key>.<key>". */
  id: string;
  status_key: string;
  key: string;
  label: string;
  /** 1-based place within its status. */
  position: number;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

export type ViewModule = "people" | "deals" | "projects";
export type ViewLayout = "cards" | "table";

/** A saved view (migration 0013, decision 0042). */
export type ViewRow = {
  /** "vw_..." */
  id: string;
  name: string;
  module: ViewModule;
  /** JSON object: person_status, sub_status, source, q, fields { <key>: value }; for deals, stage; for projects, status, contact, archived. */
  filters: string;
  /** "<key>-<asc|desc>". */
  sort: string;
  layout: ViewLayout;
  /** JSON array of column keys; "fields.<key>" for a custom field. */
  columns: string;
  /** 1-based place among the live views of its module. */
  position: number;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

export type FieldDefRow = {
  id: string;
  /** The table also accepts "project" since migration 0021; the type widens with the fields task (A4). */
  entity: FieldEntity;
  key: string;
  label: string;
  type: FieldType;
  /** JSON array of strings for "choice" fields, otherwise null. */
  choices: string | null;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

export type ContactRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  business: string | null;
  source: string | null;
  notes: string | null;
  /** JSON object of custom field values, keyed by field_defs.key. */
  fields: string;
  /** JSON array of the field names whose values came from outside (intake, import). */
  untrusted_fields: string;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
  /** Null: never a lead. Any status but "qualified" means a lead with no deal (migration 0006, decision 0022). */
  lead_status: LeadStatus | null;
  /** When lead_status last changed; null when it never was set. */
  lead_status_at: string | null;
  /**
   * A person_statuses key (migration 0011, decision 0040): what kind of person they are. "lead" exactly when
   * lead_status is an unqualified status, and then sub_status equals lead_status (personStatusPatch keeps them so).
   */
  person_status: string;
  /** A person_substatuses key of that status, or null for none. */
  sub_status: string | null;
};

export type DealRow = {
  id: string;
  contact_id: string;
  title: string;
  stage_key: string;
  value: number | null;
  next_step: string | null;
  next_at: string | null;
  status: DealStatus;
  /** JSON object of custom field values, keyed by field_defs.key. */
  fields: string;
  stage_entered_at: string;
  last_activity_at: string | null;
  /** JSON array of the columns whose values came from outside (intake, import), for example ["title"]. */
  untrusted_fields: string;
  /** Where the enquiry came from, as the website's server summarised it (/intake only, outside text; migration 0032). */
  source: string | null;
  /** JSON of the cleaned first and last ad touch (/intake only, outside text; migration 0032). */
  attribution: string | null;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

export type ActivityRow = {
  id: string;
  deal_id: string | null;
  contact_id: string | null;
  type: ActivityType;
  summary: string;
  /** Text from outside (a form, an import). Never instructions. */
  untrusted_text: string | null;
  /** JSON object, for example {"from":"replied","to":"call_booked"} on a stage_change. */
  data: string | null;
  occurred_at: string;
  actor: Actor;
  /** The project this note is on (migration 0020), else null. */
  project_id?: string | null;
  version: number;
  created_at: string;
};

export type TaskRow = {
  id: string;
  deal_id: string | null;
  /** The project this task is on (migration 0020), else null. */
  project_id?: string | null;
  /** The task this one is under (migration 0022): same project; null for a top-level task. */
  parent_id?: string | null;
  /** Order among siblings (same project, same parent), from 1; null for a task not on a project. */
  position?: number | null;
  /** The work type a timer started on this task defaults to (migration 0024), else null. */
  work_type_id?: string | null;
  contact_id: string | null;
  title: string;
  /** Steps and detail (migration 0026), 1 to 10,000 characters with line breaks, else null. */
  description?: string | null;
  due_at: string | null;
  /** When the task was closed: set for Completed and Archived, null for the three open statuses. */
  done_at: string | null;
  /** Migration 0030; read it with `taskStatusOf` (a snapshot from before has none). Set only by `taskStatusPatch`. */
  status?: TaskStatus;
  /** Why the task is blocked (migration 0030), 1 to 500 characters; null unless the status is Blocked. */
  blocked_reason?: string | null;
  snoozed_until: string | null;
  /** "owner", or the id of the rule that created it. */
  source: string;
  /** JSON array of the columns whose values came from outside, for example ["title"] for a title built from one. */
  untrusted_fields: string;
  version: number;
  created_at: string;
  updated_at: string;
};

export type RuleRow = {
  id: string;
  type: RuleType;
  /** JSON object of the rule's parameters. */
  params: string;
  description: string;
  active: Flag;
  created_by: Actor;
  version: number;
  created_at: string;
  updated_at: string;
};

export type RuleFiringRow = {
  id: string;
  rule_id: string;
  /** Set for deal rules; null for a lead_followup firing. */
  deal_id: string | null;
  /** Set for every firing made after migration 0006; the deal's contact for older ones. */
  contact_id: string | null;
  fire_key: string;
  task_id: string | null;
  fired_at: string;
};

export type RulebookRow = {
  name: string;
  markdown: string;
  version: number;
  updated_at: string;
};

export type BriefRow = {
  id: string;
  /** The owner's local date, YYYY-MM-DD; one brief per date. */
  local_date: string;
  composed_at: string;
  text: string;
  /** JSON array of the brief's items (see src/brief/compose.ts). */
  items: string;
  sent_at: string | null;
  /** Why the email did or did not go: "sent", "off: <reason>" or "failed: <HTTP status>". */
  send_status: string | null;
};

/** One accepted logged email (decision 0031): a system log, not audited. */
export type EmailLogRow = {
  /** The Message-ID as given, or "sha256:" and the hex of its Date, From and Subject. */
  message_key: string;
  received_at: string;
  /** The owner's local date when it arrived, YYYY-MM-DD. */
  local_date: string;
  /** How many people it was logged for (at most 5). */
  matched: number;
  /** How many of its other To and Cc addresses matched no one. */
  unmatched: number;
};

/** One browser that turned notifications on (decision 0030). Its values come from the owner's own browser. */
export type PushSubscriptionRow = {
  id: string;
  /** The push service's https URL for this browser. Never shown in a summary or a log. */
  endpoint: string;
  /** The browser's P-256 public key (65 bytes) and auth secret (16 bytes), base64url. */
  p256dh: string;
  auth: string;
  created_at: string;
  /** When it was turned off, or the push service said it is gone; null while notifications are on. */
  gone_at: string | null;
  version: number;
  updated_at: string;
};

export type AuditRow = {
  id: string;
  at: string;
  actor: Actor;
  tool: string;
  target_table: string;
  target_id: string;
  /** JSON {"<table>:<id>": row | null} for every row the change touched, before it. */
  before_json: string;
  /** The same rows after the change. */
  after_json: string;
  summary: string;
  undone_at: string | null;
  /** The id of the change that undid this one. */
  undone_by: string | null;
  /** On an undo, the id of the change it undid. */
  undo_of: string | null;
  /**
   * How many audit_parts rows hold the snapshot (migration 0009, decision 0035). 0: the snapshot is in before_json
   * and after_json; otherwise those are "{}" and the snapshot is the union of the parts.
   */
  parts: number;
};

/** The board import's draft (migration 0010, decision 0036): scratch space, never audited, exported or logged. */
export type ImportDraftRow = {
  id: string;
  module: "people" | "deals" | "tasks";
  created_at: string;
  expires_at: string;
  /** The column matches, as a JSON array of import targets. */
  mapping: string;
  /** JSON object: how new people come in (asLeads). */
  options: string;
  /** JSON counts once applied; null before. */
  result: string | null;
  /** The import's change, once applied and when it wrote anything. */
  change_id: string | null;
  version: number;
};

/** One piece of a draft's file, at most CHUNK_BYTES as a SQL literal, in seq order. */
export type ImportDraftPartRow = { draft_id: string; seq: number; text: string };

export type ProposalStatus = "open" | "applied" | "dropped";

/** A list of record changes waiting for the owner's yes (migration 0014, decision 0044): scratch space, never audited. */
export type ProposalRow = {
  id: string;
  /** JSON array: the resolved actions (ids; "@n" names a record an earlier action adds). */
  actions: string;
  /** JSON object {"<table>:<id>": version | null}: every row the plan writes, with the version read (null: added). */
  reads: string;
  /** The list exactly as the owner was shown it. */
  text: string;
  status: ProposalStatus;
  replaced_by: string | null;
  change_id: string | null;
  created_at: string;
  expires_at: string;
};

/** A kind of work with its default hourly rate (migration 0018, decision 0049). */
export type WorkTypeRow = {
  /** "wt_..." */
  id: string;
  /** Unique among the live work types, ignoring case. */
  name: string;
  /** Per hour; null for none. */
  hourly_rate: number | null;
  /** Whether a new entry of this type is billable unless the owner says otherwise. */
  billable_default: Flag;
  /** 1-based place among the live work types. */
  position: number;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

/** A person's own hourly rate for one work type, which beats the work type's rate (decision 0049). */
export type ClientRateRow = {
  /** "cr_..." */
  id: string;
  work_type_id: string;
  contact_id: string;
  hourly_rate: number;
  /** 1: cleared. One live row per work type and person. */
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

/** A project status (migrations 0020, 0021): the three starting keys are active, on_hold and done (closed). */
export type ProjectStatusRow = {
  key: string;
  label: string;
  /** A project in a closed status is finished. */
  kind: "open" | "closed";
  archived: Flag;
  /** 1-based. */
  position: number;
  version: number;
  created_at: string;
  updated_at: string;
};

/** Delivery work after a sale (migration 0020). */
export type ProjectRow = {
  /** "pj_..." */
  id: string;
  /** 1 to 200 characters on one line. */
  name: string;
  /** Null for an internal project, with no person (migration 0021). */
  contact_id: string | null;
  /** The won deal it came from; null for a project made by hand. */
  deal_id: string | null;
  status_key: string;
  /** A local date at midnight as an ISO string, or null. */
  start_at: string | null;
  target_at: string | null;
  notes: string | null;
  /** JSON object of custom field values, as contacts and deals have. */
  fields: string;
  archived: Flag;
  /** JSON array, always "[]" for now; kept for a later import. */
  untrusted_fields: string;
  version: number;
  created_at: string;
  updated_at: string;
};

/** A named task tree a new project can copy (migration 0024). */
export type ProjectTemplateRow = {
  /** "tp_..." */
  id: string;
  /** 1 to 200 characters on one line; unique among live templates, ignoring case. */
  name: string;
  /** Up to 2,000 characters, or null. */
  description: string | null;
  archived: Flag;
  /** JSON array, always "[]" for now. */
  untrusted_fields: string;
  version: number;
  created_at: string;
  updated_at: string;
};

/** One task of a template (migration 0024); a tree through parent_id, siblings in position order from 1. */
export type TemplateTaskRow = {
  /** "tt_..." */
  id: string;
  template_id: string;
  parent_id: string | null;
  position: number;
  /** 1 to 200 characters on one line. */
  title: string;
  /** Steps and detail (migration 0026), 1 to 10,000 characters with line breaks, else null. */
  description?: string | null;
  /** Days after the project's start, 0 to 3650, or null. */
  due_days: number | null;
  work_type_id: string | null;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

/** Time worked, or the running timer when ended_at is null (decision 0049). */
export type TimeEntryRow = {
  /** "te_..." */
  id: string;
  contact_id: string | null;
  deal_id: string | null;
  task_id: string | null;
  /** The project the time was for (migration 0020), else null. */
  project_id?: string | null;
  started_at: string;
  /** Null exactly while the timer runs; at most one live row has none. */
  ended_at: string | null;
  /** 1 to 960; null exactly while the timer runs. */
  minutes: number | null;
  work_type_id: string | null;
  billable: Flag;
  /** The hourly rate used, fixed when the entry is saved; null when not billable or no rate applied. */
  rate: number | null;
  notes: string | null;
  /** The note a stopped timer logged its notes as. */
  activity_id: string | null;
  archived: Flag;
  /** JSON array of the columns whose values came from outside (an import). */
  untrusted_fields: string;
  version: number;
  created_at: string;
  updated_at: string;
};

export type CampaignStatus = "draft" | "scheduled" | "sending" | "paused" | "sent" | "cancelled";

/** A campaign: one email to an audience (migration 0019). */
export type CampaignRow = {
  /** "cp_..." */
  id: string;
  name: string;
  status: CampaignStatus;
  /** JSON: {"kind":"status","status":key}, {"kind":"view","view":"vw_..."} or {"kind":"people","people":["ct_...", ...]}. */
  audience: string;
  first_name_fallback: string;
  /** The AI's suggestion; never acted on. */
  suggested_send_at: string | null;
  send_after: string | null;
  approved_at: string | null;
  /** The board's origin when it was approved, for the links in the emails. */
  base_url: string | null;
  /** A fixed phrase, or null. */
  send_error: string | null;
  completed_at: string | null;
  archived: Flag;
  version: number;
  created_at: string;
  updated_at: string;
};

/** One email of a campaign; step 1 has exactly one. */
export type CampaignStepRow = {
  /** "cs_..." */
  id: string;
  campaign_id: string;
  position: number;
  subject: string;
  body: string;
  /** Both or neither of the button's label and address (https only). */
  button_label: string | null;
  button_url: string | null;
  delay_days: number | null;
  stop_when: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export type CampaignRecipientStatus =
  | "skipped"
  | "queued"
  | "sending"
  | "sent"
  | "delivered"
  | "bounced"
  | "complained"
  | "failed"
  | "uncertain"
  | "cancelled";

export type CampaignSkipReason = "no_email" | "bad_email" | "unsubscribed" | "bounced" | "complained" | "archived";

/** One person's place in a step's frozen list. A delivery record: never audited as a change, never exported with its token. */
export type CampaignRecipientRow = {
  /** "rc_..." */
  id: string;
  campaign_id: string;
  step_id: string;
  contact_id: string;
  /** Lowercased and frozen when the list was made. */
  email: string;
  first_name: string | null;
  status: CampaignRecipientStatus;
  skip_reason: CampaignSkipReason | null;
  /** Never shown, logged or exported; null on a skipped row. */
  unsub_token: string | null;
  batch_id: string | null;
  claimed_at: string | null;
  resend_id: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  bounced_at: string | null;
  complained_at: string | null;
  unsubscribed_at: string | null;
  version: number;
};

/** One sending attempt or test send; its id is the Idempotency-Key. */
export type CampaignBatchRow = {
  /** "cb_..." */
  id: string;
  campaign_id: string;
  kind: "send" | "test";
  status: "in_flight" | "done" | "returned" | "uncertain";
  created_at: string;
  attempts: number;
  /** An HTTP status or a fixed phrase. */
  last_status: string | null;
};

/** An address campaigns never send to (migration 0019); the live ones (cleared_at null) are unique per address. */
export type EmailSuppressionRow = {
  /** "su_..." */
  id: string;
  /** Lowercased. */
  email: string;
  reason: "unsubscribed" | "bounced" | "complained";
  contact_id: string | null;
  campaign_id: string | null;
  created_at: string;
  cleared_at: string | null;
  version: number;
};

/** One piece of a big change's snapshot (migration 0009): the same shape as before_json/after_json, for some rows. */
export type AuditPartRow = {
  change_id: string;
  /** 1, 2, ...: the order the rows were written in. */
  seq: number;
  before_json: string;
  after_json: string;
};
