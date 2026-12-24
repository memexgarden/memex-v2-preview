import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  MemexHandleFieldLogic,
  type MemexHandleValidationResult,
} from "./memex-handle-field-logic";

const DELAY_MS = 250;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The field with a check that the test answers for each handle. */
async function setupField() {
  const checks = new Map<string, PromiseWithResolvers<boolean>>();
  const results: MemexHandleValidationResult[] = [];
  const logic = new MemexHandleFieldLogic({
    initialInputs: {
      value: "",
      isLifetimePlan: true,
      currentUserId: "user-1",
      checkAvailability: ({ handle }) => {
        const check = Promise.withResolvers<boolean>();
        checks.set(handle, check);
        return check.promise;
      },
      onChange: () => undefined,
      onValidationChange: (result) => results.push(result),
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return { logic, checks, results };
}

describe("MemexHandleFieldLogic", () => {
  it.each([
    {
      answer: "available",
      settle: (check: PromiseWithResolvers<boolean>) => check.resolve(true),
      state: "success",
      message: "Handle is available.",
      result: { isValid: true, issueKind: null },
    },
    {
      answer: "taken",
      settle: (check: PromiseWithResolvers<boolean>) => check.resolve(false),
      state: "error",
      message: "This handle is already taken.",
      result: { isValid: false, issueKind: "taken" },
    },
    {
      answer: "unknown",
      settle: (check: PromiseWithResolvers<boolean>) =>
        check.reject(new Error("offline")),
      state: "error",
      message: "Could not verify handle availability.",
      result: { isValid: false, issueKind: "checkError" },
    },
  ])(
    "shows that a handle is $answer",
    async ({ settle, state, message, result }) => {
      const { logic, checks, results } = await setupField();

      logic.setHandle("first-handle");
      expect(logic.state.availabilityState).toBe("running");
      await vi.advanceTimersByTimeAsync(DELAY_MS);
      settle(checks.get("first-handle")!);
      await vi.advanceTimersByTimeAsync(0);

      expect(logic.state).toMatchObject({
        availabilityState: state,
        availabilityMessage: message,
      });
      expect(results.at(-1)).toMatchObject(result);
    },
  );

  it("checks only the last handle that the user types", async () => {
    const { logic, checks } = await setupField();

    logic.setHandle("first-handle");
    logic.setHandle("second-handle");
    await vi.advanceTimersByTimeAsync(DELAY_MS);

    expect([...checks.keys()]).toEqual(["second-handle"]);
  });

  it("ignores the answer for a handle that the user replaced", async () => {
    const { logic, checks } = await setupField();

    logic.setHandle("first-handle");
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    logic.setHandle("second-handle");
    checks.get("first-handle")!.resolve(false);
    await vi.advanceTimersByTimeAsync(0);

    expect(logic.state.availabilityState).toBe("running");
  });

  it("stops the wait and the answer with the field", async () => {
    const { logic, checks, results } = await setupField();

    logic.setHandle("first-handle");
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    logic.setHandle("second-handle");
    await logic.cleanup();
    const resultCount = results.length;
    checks.get("first-handle")!.resolve(true);
    await vi.advanceTimersByTimeAsync(DELAY_MS);

    expect([...checks.keys()]).toEqual(["first-handle"]);
    expect(results).toHaveLength(resultCount);
  });
});
