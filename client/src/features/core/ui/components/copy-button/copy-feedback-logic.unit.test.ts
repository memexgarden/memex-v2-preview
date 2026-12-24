import { describe, expect, it, onTestFinished, vi } from "vitest";
import { CopyFeedbackLogic } from "./copy-feedback-logic";

/** A copy button whose clipboard service waits for the test. */
async function createCopyButton({ urlToOpen }: { urlToOpen?: string } = {}) {
  const written = Promise.withResolvers<void>();
  const copyText = vi.fn((_text: string) => written.promise);
  const tab = {
    opener: {} as unknown,
    location: { replace: vi.fn() },
    close: vi.fn(),
  };
  const open = vi.fn(() => tab);
  const logic = new CopyFeedbackLogic({
    clipboard: { copyText } as never,
    browserWindow: { open, setTimeout, clearTimeout } as never,
    initialInputs: { textToCopy: "Hello", urlToOpen },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return { logic, written, copyText, open, tab };
}

describe("CopyFeedbackLogic", () => {
  it("shows the feedback for two seconds after the copy", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const { logic, written, copyText } = await createCopyButton();

    const copied = logic.copy();
    expect(logic.state.isCopied).toBe(false);
    written.resolve();
    await copied;

    expect(copyText).toHaveBeenCalledExactlyOnceWith("Hello", {
      selectionFallback: "before-api",
    });
    expect(logic.state.isCopied).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(logic.state.isCopied).toBe(false);
  });

  it("opens the tab in the click and navigates it after the copy", async () => {
    const { logic, written, open, tab } = await createCopyButton({
      urlToOpen: "https://example.com/login",
    });

    const copied = logic.copy();
    expect(open).toHaveBeenCalledExactlyOnceWith("about:blank", "_blank");
    expect(tab.opener).toBeNull();
    expect(tab.location.replace).not.toHaveBeenCalled();
    written.resolve();
    await copied;

    expect(tab.location.replace).toHaveBeenCalledExactlyOnceWith(
      "https://example.com/login",
    );
    expect(tab.close).not.toHaveBeenCalled();
  });

  it("closes the tab and rejects when the copy fails", async () => {
    const { logic, written, tab } = await createCopyButton({
      urlToOpen: "https://example.com/login",
    });

    const copied = logic.copy();
    written.reject(new Error("Clipboard is blocked"));

    await expect(copied).rejects.toThrow("Clipboard is blocked");
    expect(tab.close).toHaveBeenCalledOnce();
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(logic.state.isCopied).toBe(false);
  });

  it("finishes a copy of an earlier run without its feedback", async () => {
    const { logic, written, tab } = await createCopyButton({
      urlToOpen: "https://example.com/login",
    });

    const copied = logic.copy();
    void logic.cleanup();
    const reopened = logic.initialize();
    written.resolve();
    await Promise.all([copied, reopened]);

    expect(tab.location.replace).toHaveBeenCalledOnce();
    expect(logic.state.isCopied).toBe(false);
  });
});
