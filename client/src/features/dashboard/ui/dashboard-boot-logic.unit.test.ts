import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import type { SaveContentBatchInput } from "@app/common/features/page-interactions/handlers/types";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { DashboardInnerProps } from "../types";
import { DashboardBootLogic } from "./dashboard-boot-logic";
import { setupKindleImportApp } from "./test-kindle-import-app";

/** The app after an auth redirect, with a Kindle import in the browser storage. */
async function setup() {
  const app = await setupKindleImportApp();
  const { bgModules, cloud, globalLogic, uiCapabilities } = app;
  window.history.replaceState(null, "", "/dashboard?kindleImport=auth");

  const saves = holdCloudCalls<SaveContentBatchInput>(
    cloud,
    "save-content-entity",
  );
  /** The server accepts the waiting batch. */
  const accept = async (index: number) => {
    const { input, reply } = await saves.next(index);
    reply.resolve({
      results: input.items.map(({ data }) => ({
        ok: true,
        isNew: true,
        entity: data,
      })),
    });
  };
  const loadedImport = Promise.withResolvers<void>();
  const props: Partial<DashboardInnerProps> = {
    events: globalLogic.events,
    services: app.uiServices,
    uiCapabilities,
    bgModules,
    globalLogic,
  };
  const logic = new DashboardBootLogic({
    initialInputs: {
      props: props as DashboardInnerProps,
      userId: undefined,
      kindleImport: {
        ...uiCapabilities.kindleImport,
        loadDashboardImport: async () => {
          await loadedImport.promise;
          return uiCapabilities.kindleImport.loadDashboardImport();
        },
      },
      benchmark: null,
      initialColumns: [],
      isSearchActive: true,
      accountMenuVariant: null,
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    ...app,
    logic,
    saves,
    accept,
    finishLoad: loadedImport.resolve,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const savedRows = ({ first }: Awaited<ReturnType<typeof setup>>) => [
  {
    id: `last-manual-import-started-at:${first.user.id}`,
    startedAt: 1_500,
    skippedBookKeys: [],
  },
];
const entitiesIn = (saveState: string | undefined) => [
  { type: "book", saveState },
  { type: "selector", saveState },
  { type: "annotation", saveState },
];

it("saves the stored Kindle import and clears it", async () => {
  const page = await setup();
  page.finishLoad();
  await page.accept(0);
  await page.accept(1);

  await vi.waitFor(async () =>
    expect(await page.storedRows()).toEqual(savedRows(page)),
  );
  expect(page.importedEntities()).toEqual(entitiesIn(undefined));
  expect(page.reports()).toEqual([]);
}, 30_000);

it("records a submitted import after the dashboard closes", async () => {
  const page = await setup();
  page.finishLoad();
  await page.saves.next();

  await page.logic.cleanup();
  await page.accept(0);
  await page.accept(1);

  await vi.waitFor(async () =>
    expect(await page.storedRows()).toEqual(savedRows(page)),
  );
  expect(page.importedEntities()).toEqual(entitiesIn(undefined));
  await settle();
  expect(page.saves.calls).toHaveLength(2);
}, 30_000);

it("reports a failed save one time after the dashboard closes and keeps the stored import", async () => {
  const page = await setup();
  page.finishLoad();
  const { reply } = await page.saves.next();

  await page.logic.cleanup();
  reply.reject(new Error("Book import failed"));

  await vi.waitFor(() => expect(page.reports()).toHaveLength(1));
  await settle();
  expect(page.reports()).toMatchObject([
    { options: { context: "Failed to save the Kindle import" } },
  ]);
  expect(page.messages).toMatchObject([
    { errorCategory: "red", message: expect.stringContaining("failed") },
  ]);
  expect(page.importedEntities()).toEqual(entitiesIn("error"));
  expect(await page.storedRows()).toMatchObject([
    { id: "last-import", savedAt: 2_000 },
  ]);
}, 30_000);

it("does not submit an import when the dashboard closes before the save", async () => {
  const page = await setup();

  await page.logic.cleanup();
  page.finishLoad();
  await settle();

  expect(page.saves.calls).toEqual([]);
  expect(page.importedEntities()).toEqual([]);
  expect(page.messages).toEqual([]);
  expect(page.reports()).toEqual([]);
}, 30_000);

it("prepares no import when the dashboard closes during the read of the last import time", async () => {
  const page = await setup();
  const { clippingsStorage, uiCapabilities } = page;
  const dashboardImport =
    await uiCapabilities.kindleImport.loadDashboardImport();
  const prepareDashboardImport = vi.fn(dashboardImport.prepareDashboardImport);
  vi.spyOn(
    uiCapabilities.kindleImport,
    "loadDashboardImport",
  ).mockResolvedValue({ ...dashboardImport, prepareDashboardImport });
  const readTime = clippingsStorage.getLastManualImport.bind(clippingsStorage);
  const reached = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  vi.spyOn(clippingsStorage, "getLastManualImport").mockImplementation(
    (userId) =>
      Effect.promise(() => {
        reached.resolve();
        return answer.promise;
      }).pipe(Effect.andThen(readTime(userId)), Effect.uninterruptible),
  );
  page.finishLoad();
  await reached.promise;

  await page.logic.cleanup();
  answer.resolve();
  await settle();

  expect(prepareDashboardImport).not.toHaveBeenCalled();
  expect(page.reports()).toEqual([]);
}, 30_000);

it("shows nothing of a submitted import to the next account", async () => {
  const page = await setup();
  page.finishLoad();
  await page.accept(0);
  await page.saves.next(1);

  await page.switchTo(page.second);
  page.globalLogic.acceptAuthenticatedUser(page.secondUser);
  const cached = page.globalLogic.state.contentEntities;
  await page.accept(1);

  await vi.waitFor(async () =>
    expect(await page.storedRows()).toEqual(savedRows(page)),
  );
  expect(page.globalLogic.state.contentEntities).toEqual(cached);
  expect(page.messages).toEqual([]);
}, 30_000);
