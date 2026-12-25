import { expect, it, vi } from "vitest";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupDashboard } from "./test-fixtures/dashboard-page";

const button = (name: string) =>
  Array.from(document.querySelectorAll<HTMLElement>("button")).find(
    (element) =>
      (element.getAttribute("aria-label") ?? element.textContent) === name,
  );

it("checks the AI provider only after the settings of the page load", async () => {
  const app = await setupDashboard({ isNotLoaded: true });
  const notices: ExtUIEvent[] = [];
  app.globalLogic.events.listen((event) => {
    if (event.type === "showError") notices.push(event);
  });
  const setupShown = () =>
    app.globalLogic.fullScreenOverlayStore.getSnapshot()?.type ===
    "ai-subscription-setup";
  app.server.answers.connections = { connections: [] };
  window.history.replaceState(
    null,
    "",
    `/dashboard/ask?agentSessionId=${app.threadId}`,
  );
  app.show({ previewViewportWidth: 390, previewViewportHeight: 844 });
  await vi.waitFor(() => expect(button("History")).toBeDefined(), 40_000);

  await app.globalLogic.refreshGlobalState();

  await expect.poll(setupShown, { timeout: 10_000 }).toBe(true);
  expect(notices).toEqual([]);
}, 120_000);
