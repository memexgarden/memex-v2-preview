import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  Logic,
  type TaskFieldErrors,
  type TaskState,
} from "@app/common/features/core/logic/logic";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";

function createDeferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

interface ProbeDeps {
  services: {
    logger: LoggerServiceInterface;
  };
}

interface ProbeState {
  saveState: TaskState;
  saveError: string | null;
  saveFieldErrors: TaskFieldErrors | null;
}

class TaskProbeLogic extends Logic<ProbeDeps, ProbeState> {
  constructor(deps: ProbeDeps) {
    super({
      deps,
      initialState: {
        saveState: "pristine",
        saveError: null,
        saveFieldErrors: null,
      },
    });
  }

  runSave<E>(
    task: () => Promise<void> | Effect.Effect<void, E>,
  ): Promise<void> {
    return this.executeTask("save", task);
  }

  verifyCompileConstraints(
    required: Effect.Effect<void, never, { readonly tag: string }>,
  ): () => void {
    return () => {
      // @ts-expect-error Unsupplied Effect requirements must not compile.
      void this.executeTask("save", () => required);
      // @ts-expect-error Task names without matching state fields must not compile.
      void this.executeTask("missing", () => Effect.void);
    };
  }
}

async function setupLogic() {
  const logger = new MemoryLoggerService();
  const logic = new TaskProbeLogic({ services: { logger } });
  await logic.initialize();
  return { logic, logger };
}

describe("Logic.executeTask with Effect", () => {
  it("does not start an Effect after cleanup", async () => {
    const { logic } = await setupLogic();
    await logic.cleanup();
    let started = false;
    await logic.runSave(() =>
      Effect.sync(() => {
        started = true;
      }),
    );
    expect(started).toBe(false);
  });

  it("sets running synchronously, ignores duplicate calls, and finishes with success", async () => {
    const { logic, logger } = await setupLogic();
    const gate = createDeferred();
    let calls = 0;

    const firstP = logic.runSave(() => {
      calls += 1;
      return Effect.promise(() => gate.promise);
    });

    expect(logic.state.saveState).toBe("running");
    expect(logic.state.saveError).toBe(null);
    expect(logic.state.saveFieldErrors).toBe(null);
    expect(calls).toBe(1);

    const duplicateP = logic.runSave(() => {
      calls += 1;
      return Effect.void;
    });
    await duplicateP;
    expect(calls).toBe(1);
    expect(logic.state.saveState).toBe("running");

    gate.resolve();
    await firstP;

    expect(logic.state.saveState).toBe("success");
    expect(logic.state.saveError).toBe(null);
    expect(logic.state.saveFieldErrors).toBe(null);
    expect(logger.entries).toEqual([]);
  });

  it("maps expected Effect failures to message and field errors without rejecting", async () => {
    const { logic, logger } = await setupLogic();
    const validationError = Object.assign(new Error("The request is invalid"), {
      issues: [{ path: "title", message: "Enter a title" }],
    });

    const failedP = logic.runSave(() => Effect.fail(validationError));
    expect(logic.state.saveState).toBe("running");
    await expect(failedP).resolves.toBeUndefined();

    expect(logic.state.saveState).toBe("error");
    expect(logic.state.saveError).toBe("The request is invalid");
    expect(logic.state.saveFieldErrors).toEqual({ title: "Enter a title" });
    expect(logger.entries).toEqual([]);

    const retryP = logic.runSave(() => Effect.void);
    expect(logic.state.saveState).toBe("running");
    expect(logic.state.saveError).toBe(null);
    expect(logic.state.saveFieldErrors).toBe(null);
    await retryP;

    expect(logic.state.saveState).toBe("success");
  });

  it("reports Effect defects through the logger and shows a safe error", async () => {
    const { logic, logger } = await setupLogic();
    await logic.runSave(() =>
      Effect.fail(
        Object.assign(new Error("Invalid"), {
          issues: [{ path: "title", message: "Enter a title" }],
        }),
      ),
    );
    expect(logic.state.saveFieldErrors).toEqual({ title: "Enter a title" });

    const defect = new Error("Internal secret detail");
    const defectP = logic.runSave(() => Effect.die(defect));
    await expect(defectP).resolves.toBeUndefined();

    expect(logic.state.saveState).toBe("error");
    expect(logic.state.saveError).toBe("An unexpected error occurred");
    expect(logic.state.saveFieldErrors).toBe(null);
    expect(logger.entries).toEqual([
      {
        level: "error",
        message: "Logic task failed with an unexpected defect",
        fields: { task: "save", error: defect },
      },
    ]);
  });

  it("interrupts the underlying Effect operation on cleanup and restores fields on restart", async () => {
    const { logic, logger } = await setupLogic();
    const gate = createDeferred();
    let observedSignal: AbortSignal | undefined;
    let interrupted = false;

    const taskP = logic.runSave(() =>
      Effect.onInterrupt(
        Effect.promise((signal) => {
          observedSignal = signal;
          return gate.promise;
        }),
        () =>
          Effect.sync(() => {
            interrupted = true;
          }),
      ),
    );

    expect(logic.state.saveState).toBe("running");
    expect(observedSignal?.aborted).toBe(false);

    await logic.cleanup();
    await expect(taskP).resolves.toBeUndefined();

    expect(observedSignal?.aborted).toBe(true);
    expect(interrupted).toBe(true);
    expect(logger.entries).toEqual([]);

    await logic.initialize();
    expect(logic.state.saveState).toBe("pristine");
    expect(logic.state.saveError).toBe(null);
    expect(logic.state.saveFieldErrors).toBe(null);
  });

  it("ignores late Effect results that complete after cleanup and restart", async () => {
    const { logic } = await setupLogic();
    const staleSuccessGate = createDeferred();

    const staleSuccessP = logic.runSave(() =>
      Effect.uninterruptible(Effect.promise(() => staleSuccessGate.promise)),
    );
    expect(logic.state.saveState).toBe("running");

    await logic.cleanup();
    await logic.initialize();
    expect(logic.state.saveState).toBe("pristine");

    const nextGate = createDeferred();
    const nextP = logic.runSave(() => Effect.promise(() => nextGate.promise));
    expect(logic.state.saveState).toBe("running");

    staleSuccessGate.resolve();
    await staleSuccessP;
    expect(logic.state.saveState).toBe("running");
    expect(logic.state.saveError).toBe(null);

    nextGate.resolve();
    await nextP;
    expect(logic.state.saveState).toBe("success");

    const staleFailureGate = createDeferred();
    const staleFailureP = logic.runSave(() =>
      Effect.uninterruptible(
        Effect.andThen(
          Effect.promise(() => staleFailureGate.promise),
          Effect.fail(new Error("Stale failure")),
        ),
      ),
    );
    await logic.cleanup();
    await logic.initialize();
    expect(logic.state.saveState).toBe("success");

    staleFailureGate.resolve();
    await staleFailureP;
    expect(logic.state.saveState).toBe("success");
    expect(logic.state.saveError).toBe(null);
  });

  it("preserves Promise callbacks, synchronous throws, and normal early return", async () => {
    const { logic, logger } = await setupLogic();

    const syncThrowP = logic.runSave(() => {
      throw new Error("Sync boom");
    });
    expect(logic.state.saveState).toBe("running");
    await expect(syncThrowP).resolves.toBeUndefined();
    expect(logic.state.saveState).toBe("error");
    expect(logic.state.saveError).toBe("Sync boom");
    expect(logic.state.saveFieldErrors).toBe(null);

    const rejected = createDeferred();
    const rejectedP = logic.runSave(() => rejected.promise);
    expect(logic.state.saveState).toBe("running");
    rejected.reject(
      Object.assign(new Error("Request failed"), {
        issues: [{ path: "body", message: "Too long" }],
      }),
    );
    await expect(rejectedP).resolves.toBeUndefined();
    expect(logic.state.saveState).toBe("error");
    expect(logic.state.saveError).toBe("Request failed");
    expect(logic.state.saveFieldErrors).toEqual({ body: "Too long" });

    await logic.runSave(() => Effect.void);
    expect(logic.state.saveState).toBe("success");
    expect(logic.state.saveError).toBe(null);
    expect(logic.state.saveFieldErrors).toBe(null);
    expect(logger.entries).toEqual([]);
  });
});
