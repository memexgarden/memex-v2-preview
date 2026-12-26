// @vitest-environment jsdom
import type { MobileSavedPageNativeState } from "@app/common/features/mobile-saved-page/utils/bridge-protocol";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import type { MobileSavedPageNativeBridgeServiceInterface } from "../services/types";
import { SavedPageContent } from "./saved-page-content";

afterEach(cleanup);

const LINK = "https://example.com/article";
const shared: MobileSavedPageNativeState = {
  screenId: "share-1",
  themeVariant: "dark",
  processingRequestId: null,
  saveError: null,
  signInRequired: false,
  saveQueue: { items: [], error: null },
  readerReady: false,
  readerError: null,
  canAnnotate: true,
};

async function renderSavedPage(changes: Partial<MobileSavedPageNativeState>) {
  const bridge = {
    // The app answers only when the server has fetched the page.
    loadSavedPage: vi.fn(() => new Promise<never>(() => {})),
    loadSavedPageTags: vi.fn(async () => []),
    savePageNote: vi.fn(),
    savePageTags: vi.fn(async () => {}),
    reportError: vi.fn(async () => {}),
    onBack: vi.fn(async () => {}),
    onAnnotate: vi.fn(async () => {}),
    onRetrySave: vi.fn(async () => {}),
    onSignIn: vi.fn(async () => {}),
    onRetryQueuedSave: vi.fn(async () => {}),
    onResumeQueue: vi.fn(async () => {}),
    subscribeToState: () => () => {},
    subscribeToBack: () => () => {},
    notifyReady: () => {},
    notifyPresented: () => {},
  } satisfies MobileSavedPageNativeBridgeServiceInterface;
  await act(async () => {
    renderInApp(
      <OverlayEnvironmentProvider anchor={document.body}>
        <SavedPageContent native={{ ...shared, ...changes }} bridge={bridge} />
      </OverlayEnvironmentProvider>,
    );
  });
  return bridge;
}

const title = () => screen.getByRole("heading", { level: 1 }).textContent;
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string) =>
  act(async () => {
    fireEvent.click(button(name));
  });

it("says Saved while the app does not know better", async () => {
  await renderSavedPage({});
  expect(title()).toBe("Saved!");
});

it("asks for a sign-in instead of saying Saved, and shows a failed sign-in", async () => {
  const bridge = await renderSavedPage({ signInRequired: true });
  expect(title()).toBe("Sign in to save");
  expect(button("Annotate page").disabled).toBe(true);

  bridge.onSignIn.mockRejectedValueOnce(new Error("No browser"));
  await click("Sign in");
  expect(screen.getByRole("alert").textContent).toContain("No browser");
  expect(bridge.reportError).toHaveBeenCalledWith(
    "No browser",
    "mobile-saved-page:sign-in",
  );

  await click("Sign in");
  expect(bridge.onSignIn).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("No browser")).toBeNull();
});

it("shows a link that could not be sent as failed, without a spinner, and retries it", async () => {
  const error = "Network request failed";
  const bridge = await renderSavedPage({
    saveError: error,
    saveQueue: {
      items: [{ id: "share-1", url: LINK, status: "failed", error }],
      error: null,
    },
  });
  expect(title()).toBe("Saving failed");
  expect(screen.getByRole("alert").textContent).toContain(error);
  expect(button("Annotate page").disabled).toBe(true);
  expect(screen.queryByText("Loading annotator")).toBeNull();

  await click("Retry save");
  expect(bridge.onRetrySave).toHaveBeenCalledTimes(1);
});

it("opens the annotator while the server still processes the page", async () => {
  const bridge = await renderSavedPage({
    processingRequestId: "request-1",
    readerReady: true,
  });
  expect(bridge.loadSavedPage).toHaveBeenCalled();
  await click("Annotate page");
  expect(bridge.onAnnotate).toHaveBeenCalledTimes(1);
});
