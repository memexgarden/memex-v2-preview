import { expect, it, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  DashboardEventRoutingLogic,
  type DashboardEventRoutingInputs,
} from "./dashboard-event-routing-logic";

async function setup() {
  const events = new EventEmitter<ExtUIEvent>();
  const logger = new MemoryLoggerService();
  const routes: string[] = [];
  const deleted: string[] = [];
  const inputs: DashboardEventRoutingInputs = {
    dashboardContext: "dashboard",
    isMobileAppWebView: false,
    canConsumeDashboardBack: true,
    openRoute: ({ route }) => {
      routes.push(route);
    },
    handleNotesRouteBack: () => {
      routes.push("back");
    },
    showNotes: () => {
      routes.push("notes");
    },
    viewNote: () => {
      routes.push("view");
    },
    openSearchRoute: () => {},
    addMention: () => {},
    executeEditorCommand: () => {},
    deleteNotesForSelector: ({ selectorId }) => {
      deleted.push(selectorId);
    },
  };
  const logic = new DashboardEventRoutingLogic({
    services: { logger },
    events,
    promptTemplates: {
      events: new EventEmitter(),
      getCachedPromptTemplates: async () => [],
      getPromptTemplates: async () => [],
      syncPromptTemplates: async () => [],
      savePromptTemplate: async () => "synced",
      deletePromptTemplate: async () => "synced",
    },
    initialInputs: inputs,
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return { logic, events, routes, deleted, inputs, logger };
}

it("drops old navigation across a restart and accepts new routes", async () => {
  const { logic, events, routes } = await setup();
  const pending = [
    events.emit({ type: "dashboardRouteRequested", route: "settings" }),
    events.emit({ type: "dashboardBackRequested" }),
    events.emit({ type: "showNotes" }),
    events.emit({
      type: "dashboardSelectorNoteViewRequested",
      selectorId: "selection",
    }),
  ];
  const cleanup = logic.cleanup();
  await logic.initialize();
  await Promise.all([cleanup, ...pending]);
  await events.emit({ type: "dashboardRouteRequested", route: "search" });
  expect(routes).toEqual(["search"]);
});

it("keeps accepted commands with the original handlers and reports failures", async () => {
  const { logic, events, deleted, inputs, logger } = await setup();
  const failure = new Error("editor closed");
  logic.receiveInputs({
    ...inputs,
    executeEditorCommand: async () => {
      throw failure;
    },
  });
  const command = events.emit({
    type: "dashboardMentionRequested",
    target: "agent-chat",
    contentEntityId: "selection",
    instantExecute: true,
  });
  const deletion = events.emit({
    type: "dashboardSelectorNotesDeleteRequested",
    selectorId: "selection",
  });
  logic.receiveInputs({ ...inputs, deleteNotesForSelector: () => {} });
  await logic.cleanup();
  await Promise.all([command, deletion]);
  expect(deleted).toEqual(["selection"]);
  expect(logger.entries).toMatchObject([
    { level: "error", message: "Error routing dashboard event" },
  ]);
});
