// The saved view tools (decision 0042): list_views (read-only), add_view, update_view and archive_view (each one
// audited change, actor ai). They call src/services/views.ts only. Filters are camelCase here, like every tool input;
// the service checks each one against the copy and stores keys. The three write tools are configuration: under board
// approval each waits on the board as a one-action list (decision 0071).
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { addViewInput, archiveViewInput, updateViewInput } from "../services/record-inputs.ts";
import { VIEW_MODULES } from "../services/view-spec.ts";
import { addView, archiveView, listViews, updateView } from "../services/views.ts";
import { toolResult } from "./format.ts";
import { configWrite } from "./record-write.ts";
import { aiCtx, registerTool, type ToolDeps } from "./tool.ts";
import { count } from "./tools-read.ts";
import { BOARD_PROPOSES } from "./tools-write.ts";

export function registerViewTools(server: McpServer, deps: ToolDeps): void {
  registerTool(
    server,
    {
      name: "list_views",
      title: "List views",
      kind: "read",
      description:
        "The ways the board shows people, deals and (while Projects is on) projects, in the order of its view switches: the " +
        "built-in views (Leads, Contacts, Accounts; Board, List; Open), then one default view for each person status other " +
        "than Lead and Contact, then the saved views. Each has its board path; saved ones have their id, filters, sort, " +
        "layout, columns and position.",
      input: z.strictObject({
        module: z.enum(VIEW_MODULES).optional().describe("people, deals or projects; all of them when left out."),
        includeArchived: z.boolean().optional().describe("true to list archived saved views too."),
      }),
      async run({ module, includeArchived }, { db }) {
        const views = await listViews(db, { module, includeArchived: includeArchived === true });
        const names = views.map((view) => `${view.name}${view.kind === "saved" ? ` (${view.archived ? "archived" : "saved"})` : ""}`);
        return toolResult(`${count(views.length, "view")}: ${names.join(", ")}.`, { views });
      },
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "add_view",
      title: "Add a view",
      kind: "write",
      description:
        "Saves a view of people, deals or projects for the board: a name, filters, a sort, a layout and columns. It shows in " +
        "the People switch (people), the Pipeline switch (deals) or the Projects switch (projects, only while Projects is " +
        "on) after the built-in views. Every person status already has a default view (see list_views); add one when the " +
        `owner wants a narrower or differently sorted list. Only when the owner asks. ${BOARD_PROPOSES}`,
      input: addViewInput,
      run: (args, deps) =>
        configWrite(deps, { action: "add_view", ...args }, async () => {
          const result = await addView(aiCtx(deps, "add_view"), args);
          return toolResult(result.summary, { changeId: result.changeId, viewId: result.viewId });
        }),
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "update_view",
      title: "Update a view",
      kind: "write",
      destructive: true,
      idempotent: true,
      description:
        "Changes a saved view: its name, filters (the new filters replace all the old ones; {} for none), sort, " +
        `direction, layout, columns or position. Give only what changes. Only when the owner asks. ${BOARD_PROPOSES}`,
      input: updateViewInput,
      run: ({ view, ...patch }, deps) =>
        configWrite(deps, { action: "update_view", view, ...patch }, async () => {
          const result = await updateView(aiCtx(deps, "update_view"), view, patch);
          return toolResult(result.summary, { changeId: result.changeId, viewId: result.viewId });
        }),
    },
    deps,
  );

  registerTool(
    server,
    {
      name: "archive_view",
      title: "Archive a view",
      kind: "write",
      destructive: true,
      description:
        "Retires a saved view: it leaves the board's view switch and list_views. Nothing it showed changes. Undo it with " +
        `undo_change to bring it back. Default and built-in views can't be archived. Only when the owner asks. ${BOARD_PROPOSES}`,
      input: archiveViewInput,
      run: ({ view }, deps) =>
        configWrite(deps, { action: "archive_view", view }, async () => {
          const result = await archiveView(aiCtx(deps, "archive_view"), view);
          return toolResult(result.summary, { changeId: result.changeId, viewId: result.viewId });
        }),
    },
    deps,
  );
}
