import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectAgentLogic, installPrompt } from "./connect-agent-logic";

beforeEach(() => vi.stubGlobal("window", globalThis));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function createLogic() {
  const answer = Promise.withResolvers<void>();
  const copyText = vi.fn(() => answer.promise);
  const captureError = vi.fn();
  const logic = new ConnectAgentLogic({
    clipboard: { copyText } as never,
    errorHandling: { captureError },
  });
  return { logic, answer, copyText, captureError };
}

it("copies the prompt and clears the confirmation after three seconds", async () => {
  vi.useFakeTimers();
  const { logic, answer, copyText } = createLogic();
  await logic.initialize();
  logic.copy();
  answer.resolve();
  await vi.advanceTimersByTimeAsync(2999);
  expect(copyText).toHaveBeenCalledExactlyOnceWith(installPrompt);
  expect(logic.state.copyState).toBe("success");
  await vi.advanceTimersByTimeAsync(1);
  expect(logic.state.copyState).toBe("pristine");
  await logic.cleanup();
});

it("starts no timer when the copy ends after the page closed", async () => {
  vi.useFakeTimers();
  const { logic, answer } = createLogic();
  await logic.initialize();
  logic.copy();
  await logic.cleanup();
  answer.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("reports a failed copy once after the page closed", async () => {
  const { logic, answer, captureError } = createLogic();
  await logic.initialize();
  logic.copy();
  await logic.cleanup();
  answer.reject(new Error("denied"));
  await vi.waitFor(() => expect(captureError).toHaveBeenCalledOnce());
});
