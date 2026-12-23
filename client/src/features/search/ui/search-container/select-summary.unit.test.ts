// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  fixtureA,
  fixtureB,
  localUser,
  prodUser,
  settleRead,
  setupTest,
  state,
  summaryState,
} from "./test-select-summary";

describe("SearchLogic.selectResultEntity", () => {
  it("records a card-scoped inline summary error once and increments the failure counter", async () => {
    const { logic, reads, onSelect, capturedErrors, shownErrors } =
      await setupTest();
    logic.setSelectedReferenceMode("summary");
    const error = new Error("Summary chunk read failed");

    // The result card does not await its selection callback.
    void logic.selectResultEntity(fixtureA.entity);
    reads[0].reject(error);
    await vi.waitFor(() =>
      expect(summaryState(logic)).toEqual(
        state("error", error.message, fixtureA.entity.id),
      ),
    );

    expect(logic.state.selectSummaryErrorCount).toBe(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(capturedErrors).toEqual([
      expect.objectContaining({ type: "captureError", error }),
    ]);
    expect(shownErrors).toEqual([]);

    // Retrying the same card clears the error while running and increments the counter on a second failure.
    const secondError = new Error("Summary chunk read timed out");
    void logic.selectResultEntity(fixtureA.entity);
    expect(summaryState(logic)).toEqual(state("running"));
    reads[1].reject(secondError);
    await vi.waitFor(() =>
      expect(summaryState(logic)).toEqual(
        state("error", secondError.message, fixtureA.entity.id),
      ),
    );
    expect(logic.state.selectSummaryErrorCount).toBe(2);
  });

  it("moves the card-scoped error to the newly failing card and leaves the prior card clear", async () => {
    const { logic, reads, failCardSelection } = await setupTest();
    await failCardSelection(fixtureA.entity);
    expect(logic.state.selectSummaryErrorCount).toBe(1);

    const errorB = new Error("Second card summary failed");
    void logic.selectResultEntity(fixtureB.entity);
    expect(summaryState(logic)).toEqual(state("running"));
    reads[1].reject(errorB);
    await vi.waitFor(() =>
      expect(summaryState(logic)).toEqual(
        state("error", errorB.message, fixtureB.entity.id),
      ),
    );
    expect(logic.state.selectSummaryErrorCount).toBe(2);
  });

  it("ignores a failed card read after selecting another summary", async () => {
    const { logic, reads, expectSelected, expectNoErrors } = await setupTest();
    logic.setSelectedReferenceMode("summary");
    const first = logic.selectResultEntity(fixtureA.entity);
    const second = logic.selectResultEntity(fixtureB.entity);
    expect(reads[0].signal?.aborted).toBe(true);
    reads[1].resolve(fixtureB.chunkContext);
    await Promise.all([first, second]);
    await settleRead(reads[0], "reject", "Stale summary chunk read failed");

    expectSelected(fixtureB.selected);
    expectNoErrors();
  });
});

describe("SearchLogic summary error invalidation", () => {
  it.each([
    {
      label: "setQuery",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setQuery("updated query"),
    },
    {
      label: "setDraftQuery",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setDraftQuery("typed draft"),
    },
    {
      label: "setSearchMode",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setSearchMode("hybrid"),
    },
    {
      label: "loadContent",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.loadContent(),
    },
    {
      label: "toggleContentType",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.toggleContentType("youtube"),
    },
    {
      label: "setSortBy",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setSortBy("date-asc"),
    },
    {
      label: "setSelectedReferenceMode",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setSelectedReferenceMode("chunk"),
    },
    {
      label: "handleSelect",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.handleSelect(fixtureB.entity),
    },
    {
      label: "Escape key",
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.handleKeyboardEvent({
          key: "Escape",
          preventDefault: () => {},
          stopPropagation: () => {},
        }),
    },
  ])("clears a displayed summary error on $label", async ({ invalidate }) => {
    const { logic, failCardSelection } = await setupTest();
    await failCardSelection(fixtureA.entity);

    await invalidate(logic);

    expect(summaryState(logic)).toEqual(state("pristine"));
  });

  it.each([
    {
      label: "setQuery",
      outcome: "resolve" as const,
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setQuery("next query"),
    },
    {
      label: "setQuery",
      outcome: "reject" as const,
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setQuery("next query"),
    },
    {
      label: "setDraftQuery",
      outcome: "reject" as const,
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setDraftQuery("draft query"),
    },
    {
      label: "toggleContentType",
      outcome: "resolve" as const,
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.toggleContentType("youtube"),
    },
    {
      label: "toggleContentType",
      outcome: "reject" as const,
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.toggleContentType("youtube"),
    },
    {
      label: "setSelectedReferenceMode",
      outcome: "resolve" as const,
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setSelectedReferenceMode("chunk"),
    },
    {
      label: "setSelectedReferenceMode",
      outcome: "reject" as const,
      invalidate: (logic: Awaited<ReturnType<typeof setupTest>>["logic"]) =>
        logic.setSelectedReferenceMode("chunk"),
    },
  ])(
    "cancels an in-flight summary read on $label and silences a late $outcome",
    async ({ outcome, invalidate }) => {
      const { logic, reads, onSelect, expectNoErrors } = await setupTest();
      logic.setSelectedReferenceMode("summary");
      const pending = logic.selectResultEntity(fixtureA.entity);
      expect(summaryState(logic)).toEqual(state("running"));

      await invalidate(logic);
      expect(reads[0].signal?.aborted).toBe(true);
      expect(summaryState(logic)).toEqual(state("pristine"));
      await expect(pending).resolves.toBeUndefined();

      await settleRead(reads[0], outcome, "Stale summary read failed");
      expect(summaryState(logic)).toEqual(state("pristine"));
      expect(onSelect).not.toHaveBeenCalled();
      expectNoErrors();
    },
  );

  it("clears a displayed summary error on sign-out and user switch", async () => {
    const first = await setupTest({ initialUser: localUser });
    await first.failCardSelection(fixtureA.entity);
    first.globalLogic.clearWebsiteAuthentication();
    expect(summaryState(first.logic)).toEqual(state("pristine"));

    const second = await setupTest({ initialUser: localUser });
    await second.failCardSelection(fixtureA.entity);
    second.globalLogic.acceptAuthenticatedUser(prodUser);
    expect(summaryState(second.logic)).toEqual(state("pristine"));
  });

  it("clears a displayed summary error when SearchLogic restarts", async () => {
    const { logic, failCardSelection } = await setupTest();
    await failCardSelection(fixtureA.entity);

    await logic.cleanup();
    await logic.initialize();

    expect(summaryState(logic)).toEqual(state("pristine"));
  });
});

describe("SearchLogic.handleSelectSummary", () => {
  it.each([
    {
      label: "resolves before B finishes",
      staleOutcome: "resolve",
      resolveBFirst: false,
    },
    {
      label: "rejects before B finishes",
      staleOutcome: "reject",
      resolveBFirst: false,
    },
    {
      label: "resolves after B finishes",
      staleOutcome: "resolve",
      resolveBFirst: true,
    },
    {
      label: "rejects after B finishes",
      staleOutcome: "reject",
      resolveBFirst: true,
    },
  ] as const)(
    "aborts superseded selection A and lets only B win when A $label",
    async ({ staleOutcome, resolveBFirst }) => {
      const {
        logic,
        onSelect,
        startSelection,
        expectSelected,
        expectNoErrors,
      } = await setupTest();

      const selectionA = startSelection(fixtureA.entity);
      const selectionB = startSelection(fixtureB.entity);
      expect(selectionA.read.signal?.aborted).toBe(true);
      expect(selectionB.read.signal).not.toBe(selectionA.read.signal);
      expect(onSelect).not.toHaveBeenCalled();
      // Interrupted selection A settles before its deferred RPC settles.
      await expect(selectionA.promise).resolves.toBeUndefined();

      if (resolveBFirst) {
        selectionB.read.resolve(fixtureB.chunkContext);
        await expect(selectionB.promise).resolves.toBeUndefined();
        expectSelected(fixtureB.selected);

        await settleRead(
          selectionA.read,
          staleOutcome,
          "Stale summary chunk read failed",
        );
      } else {
        await settleRead(
          selectionA.read,
          staleOutcome,
          "Stale summary chunk read failed",
        );
        expect(summaryState(logic)).toEqual(state("running"));
        expect(onSelect).not.toHaveBeenCalled();

        selectionB.read.resolve(fixtureB.chunkContext);
        await expect(selectionB.promise).resolves.toBeUndefined();
      }

      expectSelected(fixtureB.selected);
      expectNoErrors();
    },
  );

  it("navigates with the original entity when preferred summary chunk context is null", async () => {
    const { onSelect, startSelection, expectSelected, expectNoErrors } =
      await setupTest();

    const selection = startSelection(fixtureA.entity);
    selection.read.resolve(null);
    await expect(selection.promise).resolves.toBeUndefined();

    expectSelected(fixtureA.entity);
    expect(onSelect.mock.calls[0]?.[0]).toBe(fixtureA.entity);
    expectNoErrors();
  });

  it.each([
    { label: "resolves", staleOutcome: "resolve" },
    { label: "rejects", staleOutcome: "reject" },
  ] as const)(
    "aborts an in-flight read on cleanup and prevents stale navigation when it $label",
    async ({ staleOutcome }) => {
      const { logic, onSelect, startSelection, expectNoErrors } =
        await setupTest();

      const selectionA = startSelection(fixtureA.entity);
      await logic.cleanup();
      expect(selectionA.read.signal?.aborted).toBe(true);
      await expect(selectionA.promise).resolves.toBeUndefined();

      await settleRead(
        selectionA.read,
        staleOutcome,
        "Summary read failed after cleanup",
      );

      expect(summaryState(logic)).toEqual(state("running"));
      expect(onSelect).not.toHaveBeenCalled();
      expectNoErrors();
    },
  );

  it.each([
    { label: "resolves", staleOutcome: "resolve" },
    { label: "rejects", staleOutcome: "reject" },
  ] as const)(
    "lets only B win after cleanup and restart when pre-cleanup A $label late",
    async ({ staleOutcome }) => {
      const {
        logic,
        onSelect,
        startSelection,
        expectSelected,
        expectNoErrors,
      } = await setupTest();

      const selectionA = startSelection(fixtureA.entity);
      await logic.cleanup();
      expect(selectionA.read.signal?.aborted).toBe(true);
      await expect(selectionA.promise).resolves.toBeUndefined();

      await logic.initialize();
      expect(summaryState(logic)).toEqual(state("pristine"));

      const selectionB = startSelection(fixtureB.entity);
      expect(selectionB.read.signal).not.toBe(selectionA.read.signal);

      await settleRead(
        selectionA.read,
        staleOutcome,
        "Obsolete summary read failed",
      );
      expect(summaryState(logic)).toEqual(state("running"));
      expect(onSelect).not.toHaveBeenCalled();

      selectionB.read.resolve(fixtureB.chunkContext);
      await expect(selectionB.promise).resolves.toBeUndefined();

      expectSelected(fixtureB.selected);
      expectNoErrors();
    },
  );

  it.each([
    {
      authLabel: "sign-out",
      nextUser: null,
      outcomeLabel: "resolution",
      staleOutcome: "resolve",
    },
    {
      authLabel: "sign-out",
      nextUser: null,
      outcomeLabel: "rejection",
      staleOutcome: "reject",
    },
    {
      authLabel: "user switch",
      nextUser: prodUser,
      outcomeLabel: "resolution",
      staleOutcome: "resolve",
    },
    {
      authLabel: "user switch",
      nextUser: prodUser,
      outcomeLabel: "rejection",
      staleOutcome: "reject",
    },
  ] as const)(
    "cancels a pending read on $authLabel and ignores late $outcomeLabel",
    async ({ nextUser, staleOutcome }) => {
      const {
        logic,
        globalLogic,
        onSelect,
        startSelection,
        expectSelected,
        expectNoErrors,
      } = await setupTest({ initialUser: localUser });

      const selectionA = startSelection(fixtureA.entity);
      if (nextUser) {
        globalLogic.acceptAuthenticatedUser(nextUser);
      } else {
        globalLogic.clearWebsiteAuthentication();
      }
      expect(selectionA.read.signal?.aborted).toBe(true);
      expect(summaryState(logic)).toEqual(state("pristine"));
      await expect(selectionA.promise).resolves.toBeUndefined();

      if (nextUser) {
        const selectionB = startSelection(fixtureB.entity);
        expect(selectionB.read.signal).not.toBe(selectionA.read.signal);

        await settleRead(
          selectionA.read,
          staleOutcome,
          "Stale summary read failed after user switch",
        );
        expect(summaryState(logic)).toEqual(state("running"));
        expect(onSelect).not.toHaveBeenCalled();

        selectionB.read.resolve(fixtureB.chunkContext);
        await expect(selectionB.promise).resolves.toBeUndefined();
        expectSelected(fixtureB.selected);
      } else {
        await settleRead(
          selectionA.read,
          staleOutcome,
          "Stale summary read failed after sign-out",
        );
        expect(summaryState(logic)).toEqual(state("pristine"));
        expect(onSelect).not.toHaveBeenCalled();
      }

      expectNoErrors();
    },
  );

  it.each([
    {
      label: "trims an active read error message and rethrows the error",
      readError: new Error("  Summary chunk read failed  "),
      expectedError: "Summary chunk read failed",
    },
    {
      label: "falls back to Search failed for useless error text and rethrows",
      readError: new Error("[object Object]"),
      expectedError: "Search failed",
    },
  ])("$label", async ({ readError, expectedError }) => {
    const {
      logic,
      logger,
      onSelect,
      capturedErrors,
      shownErrors,
      startSelection,
    } = await setupTest();

    const selection = startSelection(fixtureA.entity);
    selection.read.reject(readError);
    await expect(selection.promise).rejects.toBe(readError);

    expect(summaryState(logic)).toEqual(
      state("error", expectedError, fixtureA.entity.id),
    );
    expect(logic.state.selectSummaryErrorCount).toBe(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(shownErrors).toEqual([]);
    expect(capturedErrors).toEqual([
      {
        type: "captureError",
        error: readError,
        options: {
          context: "search:select-summary",
          errorClass: "yellow",
        },
      },
    ]);
    expect(
      capturedErrors[0]?.type === "captureError"
        ? capturedErrors[0].error
        : null,
    ).toBe(readError);
    expect(logger.entries).toEqual([]);
  });
});
