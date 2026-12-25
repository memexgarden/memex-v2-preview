import { expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { PROVIDER_MODEL } from "@/features/ai-chat/ui/test-fixtures/ai-chat-stream-lifecycle-fixtures";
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

it("closes the chat history of the reader when a chat is picked", async () => {
  const app = await setupDashboard();
  // The library of the message list recommends a setting once it has rows.
  const consoleCalls = installExpectedConsoleCallTracker([
    { method: "warn", messageStartsWith: "[legend-list]", minCalls: 0 },
  ]);
  onTestFinished(() => consoleCalls.restore());
  // The list renders only the rows that fit.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
  const isHistoryOpen = () => {
    const panel = document
      .querySelector("input[placeholder='Search chats']")
      ?.closest("[data-context-sidebar-scroll-root]");
    return !!panel && !panel.classList.contains("invisible");
  };
  app.show({ context: "sidebar", initialRoute: "agent-chat" });
  await app.waitUntilShown(PROVIDER_MODEL.name);
  button("History")!.click();
  await expect.poll(isHistoryOpen, { timeout: 10_000 }).toBe(true);
  const row = await vi.waitFor(() => {
    const actions = document.querySelector("[aria-label^='Actions for ']");
    const found = actions?.parentElement
      ?.previousElementSibling as HTMLElement | null;
    expect(found?.tagName).toBe("BUTTON");
    return found!;
  }, 10_000);

  row.click();

  await expect.poll(app.cachedIds).toContain(app.threadId);
  await expect.poll(isHistoryOpen).toBe(false);
}, 120_000);
