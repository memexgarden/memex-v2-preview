import { describe, expect, it } from "vitest";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { HOSTED_ORIGIN } from "@/features/self-hosting/utils/extension/test-backend-profile-runtime";
import { AUTO_MODE_STORAGE_KEY } from "../storage/auto-mode-storage";
import { setupStandbyBackground } from "../utils/test-standby-background";

type StandbyBackground = Awaited<ReturnType<typeof setupStandbyBackground>>;

const url = "https://en.wikipedia.org/wiki/Hypertext";

const startTutorial = (
  { modules }: StandbyBackground,
  progress: Record<string, string> = {},
) =>
  modules.onboarding.saveCurrentOnboardingPath({
    version: 3,
    status: "in_progress",
    progress: {
      questionnaire: "2026-12-01T10:00:00.000Z",
      "extension-tutorial-started": "2026-12-01T10:05:00.000Z",
      ...progress,
    },
  } as unknown as OnboardingPathDoc);

const keepDraft = ({ modules }: StandbyBackground, user_id: string) =>
  modules.globalUI.remoteInterface.setUnsavedAnnotationSaves({
    entries: [
      {
        annotationId: "note-1",
        targetContentId: "page-1",
        noteEntity: { id: "note-1", user_id } as never,
        unsavedReferences: [],
        tag_ids: [],
        isUpdate: false,
        savedAt: 1,
      },
    ],
  });

describe("readPagePlan", () => {
  it("waits with the default settings of a new account", async () => {
    const { standby, userId } = await setupStandbyBackground();
    expect(await standby.readPagePlan({ url })).toMatchObject({
      kind: "standby",
      settings: {
        userId,
        theme: "system",
        trigger: { position: "bottom", size: "medium" },
        opensOnSelection: true,
      },
    });
  });

  it("shows nothing while nobody is signed in", async () => {
    const { signOut, standby } = await setupStandbyBackground();
    await signOut();
    expect(await standby.readPagePlan({ url })).toEqual({ kind: "signed-out" });
  });

  it("loads the UI for a page of a Memex server", async () => {
    const { standby } = await setupStandbyBackground();
    expect(
      await standby.readPagePlan({ url: `${HOSTED_ORIGIN}/dashboard` }),
    ).toEqual({ kind: "load-ui" });
  });

  it.each<[string, (app: StandbyBackground) => Promise<unknown>]>([
    [
      "a pending permission request",
      ({ services }) =>
        services.localStorage.setItem(AUTO_MODE_STORAGE_KEY, "true"),
    ],
    [
      "an annotation that is not saved yet",
      (app) => keepDraft(app, app.userId),
    ],
    ["a running tutorial", (app) => startTutorial(app)],
  ])("loads the UI for %s", async (_reason, prepare) => {
    const app = await setupStandbyBackground();
    await prepare(app);
    expect(await app.standby.readPagePlan({ url })).toEqual({
      kind: "load-ui",
    });
  });

  it("waits for the drafts of another account and after the tutorial", async () => {
    const app = await setupStandbyBackground();
    await keepDraft(app, app.secondUser.id);
    await startTutorial(app, {
      onboarding_complete: "2026-12-01T10:10:00.000Z",
    });
    expect(await app.standby.readPagePlan({ url })).toMatchObject({
      kind: "standby",
    });
  });

  it("keeps the theme, and the place and size of the button", async () => {
    const { changeInPageUi, modules, standby } = await setupStandbyBackground();
    await modules.settings.setLocalSetting("ui-theme", "dark");
    await changeInPageUi("sidebarTrigger", {
      localConfig: { position: "top", size: "large" },
    });
    expect(await standby.readPagePlan({ url })).toMatchObject({
      settings: { theme: "dark", trigger: { position: "top", size: "large" } },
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
      const { changeInPageUi, standby } = await setupStandbyBackground();
      await changeInPageUi("sidebarTrigger", { config });
      expect(await standby.readPagePlan({ url })).toMatchObject({
        settings: { trigger: null, opensOnSelection: true },
      });
      await changeInPageUi("highlightTooltip", { config });
      expect(await standby.readPagePlan({ url })).toMatchObject({
        settings: {
          trigger: { position: "bottom", size: "medium" },
          opensOnSelection: false,
        },
      });
    },
  );
});

describe("readPageStatus", () => {
  it("reads the page and the notes that the account saved", async () => {
    const { paths, savePage, standby, userId } = await setupStandbyBackground();
    const pageId = await savePage(url);
    expect(await standby.readPageStatus({ url })).toMatchObject({
      userId,
      status: { page: { id: pageId }, unsaved: false, noteCount: 1 },
    });
    expect(
      paths.filter((path) => path === "get_personal_page_status"),
    ).toHaveLength(1);
  });

  it("reports a page that only another account saved as not saved", async () => {
    const { savePage, second, standby, switchTo } =
      await setupStandbyBackground();
    await savePage(url);
    await switchTo(second);
    expect(await standby.readPageStatus({ url })).toMatchObject({
      userId: second.user.id,
      status: { page: null, unsaved: true, noteCount: 0 },
    });
  });

  it("asks for nothing while nobody is signed in", async () => {
    const { paths, signOut, standby } = await setupStandbyBackground();
    await signOut();
    expect(await standby.readPageStatus({ url })).toMatchObject({
      userId: null,
      status: { unsaved: true },
    });
    expect(paths).not.toContain("get_personal_page_status");
  });
});
