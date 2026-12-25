import { describe, expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { UserDoc, UserSettings } from "@app/common/features/users/types";
import { backfillSettings } from "@/features/settings/utils/settings-backfill";
import {
  InPageStandbyBackgroundLogic,
  type InPageStandbyBackgroundDeps,
} from "./in-page-standby-background-logic";

type ReadStatus = InPageStandbyBackgroundDeps["readPersonalPageStatus"];

const url = "https://en.wikipedia.org/wiki/Hypertext";
const USER = { id: "user-1" } as UserDoc;

function setup(deps: Partial<InPageStandbyBackgroundDeps> = {}) {
  return new InPageStandbyBackgroundLogic({
    runtimeConfig: { isEmulator: false },
    readCurrentUser: async () => USER,
    readPersonalPageStatus: async () => ({
      page: null,
      unsaved: true,
      noteCount: 0,
    }),
    completeSettings: backfillSettings,
    readThemePreference: async () => undefined,
    isPermissionRequestPending: async () => false,
    readUnsavedAnnotationUserIds: async () => [],
    isMemexOrigin: async () => false,
    ...deps,
  }).remoteInterface;
}

function withInpageUi(
  id: "sidebarTrigger" | "highlightTooltip",
  change: object,
): UserDoc {
  const settings = backfillSettings(undefined);
  return {
    ...USER,
    settings: {
      ...settings,
      inpageUi: settings.inpageUi.map((item) =>
        item.id === id ? { ...item, ...change } : item,
      ),
    } as UserSettings,
  };
}

const onboarding = (progress: Record<string, string>) =>
  ({
    ...USER,
    onboardingPath: { version: 3, status: "in_progress", progress },
  }) as unknown as UserDoc;

describe("readPagePlan", () => {
  it("waits with the default settings of a new account", async () => {
    expect(await setup().readPagePlan({ url })).toMatchObject({
      kind: "standby",
      settings: {
        userId: "user-1",
        theme: "system",
        trigger: { position: "bottom", size: "medium" },
        opensOnSelection: true,
      },
    });
  });

  it("shows nothing while nobody is signed in", async () => {
    const standby = setup({ readCurrentUser: async () => null });
    expect(await standby.readPagePlan({ url })).toEqual({ kind: "signed-out" });
  });

  it.each<[string, Partial<InPageStandbyBackgroundDeps>]>([
    ["a page of a Memex server", { isMemexOrigin: async () => true }],
    [
      "a pending permission request",
      { isPermissionRequestPending: async () => true },
    ],
    [
      "an annotation that is not saved yet",
      { readUnsavedAnnotationUserIds: async () => ["user-1"] },
    ],
    [
      "a running tutorial",
      {
        readCurrentUser: async () =>
          onboarding({
            questionnaire: "2026-12-01T10:00:00.000Z",
            "extension-tutorial-started": "2026-12-01T10:05:00.000Z",
          }),
      },
    ],
  ])("loads the UI for %s", async (_reason, deps) => {
    expect(await setup(deps).readPagePlan({ url })).toEqual({
      kind: "load-ui",
    });
  });

  it("waits for the drafts of another account and after the tutorial", async () => {
    const standby = setup({
      readUnsavedAnnotationUserIds: async () => ["user-2"],
      readCurrentUser: async () =>
        onboarding({
          questionnaire: "2026-12-01T10:00:00.000Z",
          "extension-tutorial-started": "2026-12-01T10:05:00.000Z",
          onboarding_complete: "2026-12-01T10:10:00.000Z",
        }),
    });
    expect(await standby.readPagePlan({ url })).toMatchObject({
      kind: "standby",
    });
  });

  it("keeps the place and size of the button", async () => {
    const user = withInpageUi("sidebarTrigger", {
      localConfig: { position: "top", size: "large" },
    });
    const standby = setup({ readCurrentUser: async () => user });
    expect(await standby.readPagePlan({ url })).toMatchObject({
      settings: { trigger: { position: "top", size: "large" } },
    });
  });

  it.each([
    ["is off", { enabled: false, blocklist: [] }],
    [
      "is blocked on this site",
      { enabled: true, blocklist: ["wikipedia.org"] },
    ],
  ])(
    "hides the button and ignores selections when each %s",
    async (_, config) => {
      const button = withInpageUi("sidebarTrigger", { config });
      const tooltip = withInpageUi("highlightTooltip", { config });
      const planOf = (user: UserDoc) =>
        setup({ readCurrentUser: async () => user }).readPagePlan({ url });
      expect(await planOf(button)).toMatchObject({
        settings: { trigger: null, opensOnSelection: true },
      });
      expect(await planOf(tooltip)).toMatchObject({
        settings: {
          trigger: { position: "bottom", size: "medium" },
          opensOnSelection: false,
        },
      });
    },
  );
});

describe("readPageStatus", () => {
  it("reads the status of the page for the account", async () => {
    const status: Awaited<ReturnType<ReadStatus>> = {
      page: { id: "page-1" } as ContentEntity,
      unsaved: false,
      noteCount: 3,
    };
    const readPersonalPageStatus = vi.fn<ReadStatus>(async () => status);
    const standby = setup({ readPersonalPageStatus });
    expect(await standby.readPageStatus({ url })).toMatchObject({
      userId: "user-1",
      status,
    });
    expect(readPersonalPageStatus).toHaveBeenCalledOnce();
  });

  it("asks for nothing while nobody is signed in", async () => {
    const readPersonalPageStatus = vi.fn<ReadStatus>();
    const standby = setup({
      readCurrentUser: async () => null,
      readPersonalPageStatus,
    });
    expect(await standby.readPageStatus({ url })).toMatchObject({
      userId: null,
      status: { unsaved: true },
    });
    expect(readPersonalPageStatus).not.toHaveBeenCalled();
  });
});
