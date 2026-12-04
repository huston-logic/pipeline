// Read tools (annotated readOnlyHint: true). They never write. Headlines use counts, ids, dates and owner-set stage
// labels only; names, titles and every other value are in the JSON below the headline.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getRulebook } from "../db/queries.ts";
import { TASK_STATUS_LABELS, TASK_STATUSES } from "../db/task-status.ts";
import { UserError } from "../services/errors.ts";
import { fieldOverview } from "../services/fields.ts";
import { ownerTimezone } from "../services/lookup.ts";
import { getSettings } from "../services/settings.ts";
import { stageOverview } from "../services/stages.ts";
import { LEAD_SORTS, listLeads } from "../services/leads-read.ts";
import { LEAD_STATUSES, type LeadStatus } from "../services/lead-status.ts";
import { personStatusOverview } from "../services/person-status.ts";
import { type StatusLabels, statusLabels } from "../services/status-labels.ts";
import { getDealBrief, listDealsFiltered, listTaskItems, pipelineSummary, recentChanges, searchContacts, whatsDue } from "../services/read.ts";
import { getProject, listProjects } from "../services/project-read.ts";
import { getTemplate, listTemplates } from "../services/template-read.ts";
import { listRules, previewRuleFor, type RulePreview } from "../services/rules.ts";
import { formatLocal, parseWhen } from "../time.ts";
import { toolResult } from "./format.ts";
import { DEAL_STATUSES, dealRef, FIELD_ENTITIES, RULE_TYPES, ruleRef, ruleSettings, shortText, statusRef, subStatusRef, when } from "./schemas.ts";
import { registerTool, type ToolDeps } from "./tool.ts";

const DAY_MS = 86_400_000;

/** "1 open deal", "3 open deals". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** preview_rule's one line: deal rules look back 30 days, a lead rule shows the present (decision 0026). */
function previewHeadline(preview: RulePreview): string {
  const times = preview.hits.length;
  if (preview.scope === "now" && preview.paused) {
    return (
      `Rule ${preview.ruleId ?? ""} is paused, so it would catch no lead until it is resumed, and then only leads whose ` +
      "status changes after that. Nothing was changed."
    );
  }
  if (preview.scope === "now") {
    const caught = times === 0 ? "This rule would not catch any lead now." : `This rule would catch ${count(preview.leadCount, "lead")} now.`;
    return `${caught} It shows who it would catch now, not the last 30 days. Nothing was changed.`;
  }
  return times === 0
    ? "This rule would not have caught any deal in the last 30 days. Nothing was changed."
    : `This rule would have caught ${count(preview.dealCount, "deal")} in the last 30 days (${count(times, "time")}). Nothing was changed.`;
}

const leadStatusList = (description: string) => z.array(z.enum(LEAD_STATUSES)).max(LEAD_STATUSES.length).describe(description);

/** "Leads: 4 new, 3 contacted, 2 not now; 3 follow-ups due this week." Counts only, never a name. */
function leadsSentence(leads: NonNullable<Awaited<ReturnType<typeof pipelineSummary>>["leads"]>, labels: StatusLabels): string {
  const parts = (["new", "contacted", "not_now", "not_a_fit", "bad"] as const)
    .filter((status) => leads.counts[status] > 0)
    .map((status) => `${leads.counts[status]} ${labels.lead(status).toLowerCase()}`);
  return `Leads: ${parts.join(", ")}; ${count(leads.followUpsDueThisWeek, "follow-up")} due this week.`;
}

export function registerReadTools(server: McpServer, deps: ToolDeps): void {
  registerTool(
    server,
    {
      name: "pipeline_summary",
      title: "Pipeline summary",
      kind: "read",
      description:
        "The whole pipeline at a glance: every open stage with its deals, count and total value, plus how many deals " +
        "are won, lost or not now. Use it for \"What's in my pipeline?\".",
      input: z.strictObject({}),
      async run(_args, { db, now }) {
        const at = now();
        const summary = await pipelineSummary(db, at, await ownerTimezone(db));
        const leads = summary.leads === null ? "" : ` ${leadsSentence(summary.leads, await statusLabels(db))}`;
        if (summary.total === 0) {
          return toolResult(`Your pipeline is empty: there are no deals yet. Add one with add_deal.${leads}`, summary);
        }
        const { open, closed } = summary;
        return toolResult(
          `${count(open.count, "open deal")} (total value ${open.value}) across ${count(summary.stages.length, "open stage")}; ` +
            `${closed.won} won, ${closed.lost} lost, ${closed.not_now} not now.${leads}`,
          summary,
        );
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_deals",
      title: "List deals",
      kind: "read",
      description:
        "Deals that are not archived, in board order (stage, then longest in the stage first). Every filter is optional " +
        "and they combine. Without filters it lists every deal, open and closed.",
      input: z.strictObject({
        stage: shortText("Only deals in this stage: its key (call_booked) or label (Call booked).").optional(),
        status: z.enum(DEAL_STATUSES).optional().describe("Only deals with this status."),
        due: z
          .enum(["overdue", "today", "week"])
          .optional()
          .describe("By next date: before today, today, or from today through the next six days (owner's timezone)."),
        quiet: z
          .number()
          .int()
          .min(1)
          .max(3650)
          .optional()
          .describe("Gone quiet: no logged contact for at least this many days. Open deals only unless a status is given."),
      }),
      async run(args, { db, now }) {
        const deals = await listDealsFiltered(db, args, now(), await ownerTimezone(db));
        const filtered = Object.keys(args).length > 0;
        const headline =
          deals.length > 0
            ? `${count(deals.length, "deal")} ${filtered ? "found" : "in the pipeline"}.`
            : filtered
              ? "No deals match those filters."
              : "Your pipeline is empty: there are no deals yet. Add one with add_deal.";
        return toolResult(headline, { filter: args, deals });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "get_deal",
      title: "Deal brief",
      kind: "read",
      description:
        "A pre-call brief on one deal: the deal, its contact, the timeline (newest first), open tasks and the next step. " +
        "Use it for \"Tell me everything about <name> before our call\".",
      input: z.strictObject({ deal: dealRef() }),
      async run({ deal }, { db, now }) {
        const brief = await getDealBrief(db, deal, await ownerTimezone(db), now());
        const next = brief.next.step !== null || brief.next.at !== null ? "a next step is set" : "no next step yet";
        const where = brief.deal.archived ? `is archived (it was in ${brief.stage.label})` : `is in ${brief.stage.label}`;
        return toolResult(
          `Deal ${brief.deal.id} ${where}: ${count(brief.timeline.length, "timeline entry", "timeline entries")}, ` +
            `${count(brief.openTasks.length, "open task")}, ${next}.`,
          brief,
        );
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "search_contacts",
      title: "Search contacts",
      kind: "read",
      description:
        "Contacts whose name, email, account or phone contains the text (up to 20, by name), each with their deals. " +
        "An empty query lists the first 20 contacts. Each result has its person status and sub-status (keys and " +
        "labels) and its lead status (null for someone who was never a lead). The filters combine: leadStatus, " +
        "personStatus with an optional subStatus (for example contact and client, or partner), and a custom contact " +
        "field with the value it holds (a number field compares numbers; text ignores case).",
      input: z.strictObject({
        query: z.string().max(200).describe("Text to look for, for example part of a name."),
        leadStatus: leadStatusList("Only people with one of these lead statuses.").optional(),
        personStatus: statusRef("Only people with this person status: its key or label (see list_person_statuses).").optional(),
        subStatus: subStatusRef("With personStatus: only people with this sub-status of it, by key or label.").optional(),
        field: shortText("A custom contact field, by key or label (see list_fields). Give value too.").optional(),
        value: z.union([z.string().max(2_000), z.number()]).optional().describe("With field: the value the field holds."),
      }),
      async run({ query, leadStatus, personStatus, subStatus, field, value }, { db }) {
        const contacts = await searchContacts(db, query, { leadStatuses: leadStatus, personStatus, subStatus, field, value });
        const filtered = [leadStatus, personStatus, subStatus, field, value].some((filter) => filter !== undefined);
        const headline =
          contacts.length === 0
            ? query.trim() === "" && !filtered
              ? "There are no contacts yet. Add a lead with add_lead, or a deal with add_deal."
              : "No contacts match that search."
            : `${count(contacts.length, "contact")} found.`;
        return toolResult(headline, { query, contacts });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_leads",
      title: "List leads",
      kind: "read",
      description:
        "People the owner means to approach (lead status, no deal), soonest next task first and none last. Defaults to " +
        "New, Contacted and Not now; Not a fit, Bad lead and Qualified only when named in statuses. Every filter is " +
        "optional and they combine: source, quietDays (no form, email, call, meeting or text for that many days), " +
        "dueWithinDays (an open task due by the end of the day that many days ahead, overdue included), query (name, " +
        "email, phone or account). For \"who should I reach out to\", call it with statuses [\"new\"] and again with " +
        "dueWithinDays (New leads plus leads with a follow-up due). Up to 200 are listed, with the total.",
      input: z.strictObject({
        statuses: leadStatusList("Only these lead statuses (default: new, contacted, not_now).").optional(),
        source: shortText("Only leads from this source, ignoring case and spacing.").optional(),
        quietDays: z.number().int().min(1).max(3650).optional().describe("No contact for at least this many days."),
        dueWithinDays: z.number().int().min(0).max(365).optional().describe("A follow-up task is due within this many days (0: today or overdue). A snoozed task counts from the day it wakes."),
        query: shortText("Text to look for in name, email, phone or account.").optional(),
        sort: z.enum(LEAD_SORTS).optional().describe("next_task (default), last_contact (longest ago first) or added (newest first)."),
      }),
      async run(args, { db, now }) {
        const list = await listLeads(db, now(), await ownerTimezone(db), args);
        if (list.total === 0) return toolResult("No leads match.", { filter: args, ...list });
        const shown = list.items.length;
        const labels = await statusLabels(db);
        const byStatus = LEAD_STATUSES.map((status: LeadStatus) => [status, list.items.filter((i) => i.leadStatus === status).length] as const)
          .filter(([, n]) => n > 0)
          .map(([status, n]) => `${n} ${labels.lead(status).toLowerCase()}`);
        const headline =
          shown < list.total
            ? `${count(list.total, "lead")}, showing the first ${shown}.`
            : `${count(list.total, "lead")} (${byStatus.join(", ")}).`;
        return toolResult(headline, { filter: args, ...list });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "whats_due",
      title: "What's due",
      kind: "read",
      description:
        "Who needs a follow-up: open tasks due today or overdue (snoozed ones left out) and open deals whose next date " +
        "is today or past, in the owner's timezone.",
      input: z.strictObject({}),
      async run(_args, { db, now }) {
        const due = await whatsDue(db, now(), await ownerTimezone(db));
        const total = due.overdueTasks.length + due.todayTasks.length + due.overdueDeals.length + due.todayDeals.length;
        const headline =
          total === 0
            ? `Nothing is due today (${due.today}) and nothing is overdue.`
            : `Due by the end of today (${due.today}): ${count(due.overdueTasks.length, "overdue task")}, ` +
              `${count(due.todayTasks.length, "task")} due today, ${count(due.overdueDeals.length, "overdue deal")}, ` +
              `${count(due.todayDeals.length, "deal")} with a next step today.`;
        return toolResult(headline, due);
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_tasks",
      title: "List tasks",
      kind: "read",
      description:
        "The owner's to-dos: open ones by default (Not started, In progress and Blocked; snoozed ones included, and ones with no " +
        "date or no person), or those with one status: not_started, in_progress, blocked, archived or completed (done is the " +
        "same as completed). Each task carries its status and, when Blocked, its blockedReason. Overdue first, undated last, then newest. Filters: contact (id or name; their own " +
        "tasks and their deals'), deal (id or name), standalone true (only tasks with no person, no deal and no project), limit " +
        "(1 to 100, default 50). Use it for \"What's on my list?\" and to find a task's id.",
      input: z.strictObject({
        status: z
          .enum(["open", "done", ...TASK_STATUSES])
          .optional()
          .describe("open (the default: Not started, In progress, Blocked), one status key, or done (the same as completed)."),
        contact: shortText("Only this person's tasks and their deals' tasks: id or exact name.").optional(),
        deal: shortText("Only this deal's tasks: id or title.").optional(),
        standalone: z.boolean().optional().describe("true: only tasks that belong to no person, no deal and no project."),
        project: shortText("Only this project's tasks: its id (pj_...) or exact name. Refused while projects are off.").optional(),
        limit: z.number().int().min(1).max(100).optional().describe("At most this many, default 50."),
      }),
      async run({ status, contact, deal, standalone, project, limit }, { db }) {
        const tasks = await listTaskItems(db, { status, contact, deal, standalone, project, limit }, await ownerTimezone(db));
        const kind = status === undefined || status === "open" || status === "done" ? (status ?? "open") : TASK_STATUS_LABELS[status].toLowerCase();
        const headline = tasks.length === 0 ? `No ${kind} tasks.` : count(tasks.length, `${kind} task`);
        return toolResult(tasks.length === 0 ? headline : `${headline}.`, { tasks });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_templates",
      title: "List project templates",
      kind: "read",
      description:
        "Project templates (a named task list a new project can copy): id, name, description and live task count. " +
        "includeArchived adds archived ones. Refused while projects are off.",
      input: z.strictObject({ includeArchived: z.boolean().optional().describe("true to include archived templates.") }),
      async run(args, { db }) {
        const list = await listTemplates(db, args);
        return toolResult(list.length === 0 ? "No templates." : `${count(list.length, "template")}.`, { templates: list });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "get_template",
      title: "Get a project template",
      kind: "read",
      description: "One template's live tasks as a tree (depth, due days after the start, work type). Give its id or exact name. Refused while projects are off.",
      input: z.strictObject({ template: shortText("The template: its id (tp_...) or exact name.") }),
      async run(args, { db }) {
        const view = await getTemplate(db, args.template);
        return toolResult(`Template ${view.name}: ${count(view.tasks.length, "task")}.`, view);
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_projects",
      title: "List projects",
      kind: "read",
      description:
        "Projects (delivery work after a sale), soonest target first: id, name, status, person, deal, dates and open-task " +
        "count, plus every status. Filters: status (key or label), contact (id or exact name), includeArchived, sort " +
        "(target, name or newest). At most 200. Refused while projects are off.",
      input: z.strictObject({
        status: shortText("Only this status: its key or label (see the statuses in the answer), or \"open\" or \"closed\" for every live status of that kind.").optional(),
        contact: shortText("Only this person's projects: id or exact name.").optional(),
        includeArchived: z.boolean().optional().describe("true to include archived projects."),
        sort: z.enum(["target", "name", "newest"]).optional().describe("target (the default), name or newest."),
      }),
      async run(args, { db }) {
        const list = await listProjects(db, args);
        const headline = list.total === 0 ? "No projects." : `${count(list.total, "project")}.`;
        return toolResult(headline, list);
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "get_project",
      title: "Get a project",
      kind: "read",
      description:
        "One project: status, person, deal, dates, notes, its tasks (taskTree: nested sub-tasks, up to 500 tasks), the latest notes and calls, and its time " +
        "totals. Refused while projects are off.",
      input: z.strictObject({ project: shortText("The project: its id (pj_...) or exact name.") }),
      async run({ project }, { db, now }) {
        const detail = await getProject(db, project, now());
        const who = detail.untrusted_fields.includes("name") ? `project ${detail.id}` : `project "${detail.name}"`;
        const person = detail.untrusted_fields.includes("contactName") ? `contact ${detail.contactId}` : detail.contactName;
        return toolResult(`${who} (${person}): ${detail.statusLabel}, ${count(detail.openTaskCount, "open task")}.`, detail);
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "recent_changes",
      title: "Recent changes",
      kind: "read",
      description:
        "The change log, newest first (up to 100): every write with its change id, who made it and whether it was undone. " +
        "Use a change id with undo_change.",
      input: z.strictObject({ since: when("Only changes at or after this time; the default is 7 days ago").optional() }),
      async run({ since }, { db, now }) {
        const tz = await ownerTimezone(db);
        const from = since === undefined ? new Date(now().getTime() - 7 * DAY_MS) : parseWhen(since, tz);
        const changes = await recentChanges(db, from);
        const fromText = formatLocal(from, tz);
        const headline =
          changes.length === 0
            ? `No changes since ${fromText}.`
            : `${count(changes.length, "change")} since ${fromText}, newest first${changes.length >= 100 ? " (the latest 100)" : ""}.`;
        return toolResult(headline, { since: from.toISOString(), changes });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "get_rulebook",
      title: "Read the rulebook",
      kind: "read",
      description:
        "The owner's rulebook: named markdown documents (voice, pipeline, guardrails) that say how to write and how to " +
        "run the pipeline. Read it before the first write in a conversation.",
      input: z.strictObject({ name: shortText("One document's name; leave it out for every document.").optional() }),
      async run({ name }, { db }) {
        const documents = (await getRulebook(db, name?.trim())).map((doc) => ({
          name: doc.name,
          markdown: doc.markdown,
          updatedAt: doc.updated_at,
        }));
        if (name !== undefined && documents.length === 0) {
          const names = (await getRulebook(db)).map((doc) => doc.name);
          const list = names.length > 0 ? ` Documents: ${names.join(", ")}.` : " The rulebook is empty.";
          throw new UserError(`There's no rulebook document "${name.trim()}".${list} Leave the name out to read them all.`);
        }
        const headline =
          documents.length === 0
            ? "The rulebook is empty."
            : `Rulebook: ${count(documents.length, "document")} (${documents.map((doc) => doc.name).join(", ")}).`;
        return toolResult(headline, { documents });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_stages",
      title: "List stages",
      kind: "read",
      description:
        "The pipeline's stages in board order, each with its key, label, position, kind (open, won, lost, not_now) and " +
        "how many open deals sit in it. Archived stages are left out unless asked for.",
      input: z.strictObject({
        includeArchived: z.boolean().optional().describe("true to list archived stages too."),
      }),
      async run({ includeArchived }, { db }) {
        const stages = await stageOverview(db, includeArchived === true);
        const labels = stages.map((s) => `${s.label}${s.archived ? " (archived)" : ""}`);
        return toolResult(
          stages.length === 0
            ? "There are no stages. Add one with add_stage."
            : `${count(stages.length, "stage")} in board order: ${labels.join(", ")}.`,
          { stages },
        );
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_person_statuses",
      title: "List person statuses",
      kind: "read",
      description:
        "The kinds of person the owner tracks (Lead, Contact, Partner and any they added), in board order: each one's " +
        "key, label, the name of its sub-status field, its sub-statuses and how many people have each. Lead and " +
        "Contact are locked (never archived). Archived ones are left out unless asked for. Use the keys or labels with " +
        "add_contact, update_contact and search_contacts.",
      input: z.strictObject({
        includeArchived: z.boolean().optional().describe("true to list archived statuses and sub-statuses too."),
      }),
      async run({ includeArchived }, { db }) {
        const statuses = await personStatusOverview(db, includeArchived === true);
        const names = statuses.map((s) => `${s.label}${s.archived ? " (archived)" : ""}`);
        return toolResult(`${count(statuses.length, "person status", "person statuses")}: ${names.join(", ")}.`, { statuses });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_fields",
      title: "List custom fields",
      kind: "read",
      description:
        "The owner's custom fields on contacts, deals and, while Projects is on, projects: id, key, label, type (text, " +
        "number, date, choice) and the choices of a choice field. Use the keys when setting field values. Archived fields " +
        "are left out unless asked for.",
      input: z.strictObject({
        entity: z.enum(FIELD_ENTITIES).optional().describe("Only fields of this kind of record."),
        includeArchived: z.boolean().optional().describe("true to list archived fields too."),
      }),
      async run({ entity, includeArchived }, { db }) {
        const fields = await fieldOverview(db, { entity, includeArchived });
        const of = (kind: string) => fields.filter((f) => f.entity === kind).length;
        const projects = of("project");
        const counts =
          projects === 0
            ? `${count(of("deal"), "deal field")} and ${count(of("contact"), "contact field")}`
            : `${count(of("deal"), "deal field")}, ${count(of("contact"), "contact field")} and ${count(projects, "project field")}`;
        return toolResult(fields.length === 0 ? "There are no custom fields yet. Add one with add_field." : `${counts}.`, { fields });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "list_rules",
      title: "List rules",
      kind: "read",
      description:
        "The owner's rules, oldest first: each one's id, type, plain-English description, whether it is active or " +
        "paused, its parameters, the stage it watches and how many times it has fired. Rules are paused, never deleted.",
      input: z.strictObject({}),
      async run(_args, { db }) {
        const rules = await listRules(db);
        const active = rules.filter((rule) => rule.active).length;
        return toolResult(
          rules.length === 0
            ? "There are no rules yet. Preview one with preview_rule, then add it with add_rule."
            : `${count(rules.length, "rule")}: ${active} active, ${rules.length - active} paused.`,
          { rules },
        );
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "preview_rule",
      title: "Preview a rule",
      kind: "read",
      description:
        "Says which deals a rule would have caught in the last 30 days, and when, without changing anything; for a " +
        "lead_followup rule, which leads it would catch now (scope \"now\"; a saved rule leaves out leads it already " +
        "added a task for, and a paused one catches none). Give a saved rule's id, or a new rule's " +
        "type and settings (the same as add_rule). Preview a new rule before adding it.",
      input: z.strictObject({
        rule: ruleRef().optional(),
        type: z.enum(RULE_TYPES).optional().describe("A new rule's type (leave out when previewing a saved rule)."),
        ...ruleSettings,
      }),
      async run(args, { db, now }) {
        const preview = await previewRuleFor(db, now(), args);
        return toolResult(previewHeadline(preview), preview);
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "get_settings",
      title: "Read the settings",
      kind: "read",
      description:
        "The owner's settings: timezone, whether the Brief is on (brief), and the Brief's email hour, address and emailing switch (briefEnabled), when the last brief was " +
        "composed and when one last went out by email, the board's business name and accent colour (null means the " +
        "defaults), AI edits (review_first or apply_small: whether small record changes apply at once, unless approveIn is board), and the owner emails that may sign in (shown here, never changeable through this server; the " +
        "brief address must be one of them).",
      input: z.strictObject({}),
      async run(_args, { db }) {
        const settings = await getSettings(db);
        const hour = settings.briefHour;
        const at = `${hour % 12 === 0 ? 12 : hour % 12}:00 ${hour < 12 ? "AM" : "PM"}`;
        const emailing = `emailing it ${settings.briefEnabled ? "on" : "off"}`;
        return toolResult(
          `Timezone ${settings.timezone}; the Brief is ${settings.brief ? "on" : "off"} (${settings.brief ? `${emailing}, ${at}` : emailing}).`,
          settings,
        );
      },
    },
    deps,
  );
}
