// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { VideoTranscriptionLogic } from "./video-transcription-logic";

// The build makes the style sheets of the button.
vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => undefined,
}));

const POST_URL = "https://www.tiktok.com/@memex/video/7234567890123456789";

/** The real Logic on a post page. Only the answer of the background is a double. */
async function setup() {
  const shown: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => void shown.push(event));
  const lookups: unknown[] = [];
  const answers = {
    post: async (): Promise<unknown> => ({ page: null, unsaved: true }),
  };
  const { globalLogic, services, bgModules, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: (params: unknown) => {
            lookups.push(params);
            return answers.post();
          },
        },
      },
    });
  const logic = new VideoTranscriptionLogic({
    events,
    services,
    bgModules,
    globalLogic,
  } as unknown as ConstructorParameters<typeof VideoTranscriptionLogic>[0]);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  const cached = () => Object.values(globalLogic.state.contentEntities);
  const button = document.querySelector<HTMLElement>(".memex-video-overlay");
  if (!button) throw new Error("The video has no Memex button");
  const request = (action: "ask" | "note") => {
    shown.length = 0;
    events.emitDetached({
      type: "videoActionRequested",
      action,
      targetElement: button,
      startTime: 7.4,
    } as ExtUIEvent);
  };
  const others = () =>
    shown.filter(({ type }) => type !== "videoActionRequested");
  return {
    answers,
    cached,
    globalLogic,
    logic,
    lookups,
    others,
    reports: capturedErrors,
    request,
  };
}

describe("VideoTranscriptionLogic", () => {
  beforeEach(() => {
    window.location.href = POST_URL;
    document.body.innerHTML = "<video></video>";
  });

  it("opens a note on the time of a video in an unsaved post", async () => {
    const { cached, others, reports, request } = await setup();
    request("note");

    await vi.waitFor(() =>
      expect(others()).toContainEqual(
        expect.objectContaining({ type: "sidebarOpen", tab: "notes" }),
      ),
    );
    const post = cached().find(({ type }) => type === "tiktok");
    const selector = cached().find(({ type }) => type === "selector");
    expect(post).toMatchObject({ unsaved: true });
    expect(selector).toMatchObject({ target_id: post?.id, start_time: 7 });
    expect(reports).toEqual([]);
  });

  it.each([
    { action: "ask", context: "video-transcription:ask" },
    { action: "note", context: "video-transcription:addTimestampNote" },
  ] as const)("shows and reports a failed $action once", async (testCase) => {
    const { answers, others, reports, request } = await setup();
    const error = new Error("offline");
    answers.post = () => Promise.reject(error);
    request(testCase.action);

    await vi.waitFor(() =>
      expect(reports).toEqual([
        {
          type: "captureError",
          error,
          options: { context: testCase.context, errorClass: "red" },
        },
      ]),
    );
    expect(others()).toEqual([
      expect.objectContaining({
        type: "showError",
        message: expect.stringContaining(error.message),
      }),
    ]);
  });

  it("opens no sidebar when the page closes the action first", async () => {
    const { answers, cached, logic, lookups, others, reports, request } =
      await setup();
    const post = Promise.withResolvers<unknown>();
    answers.post = () => post.promise;
    request("ask");
    await vi.waitFor(() => expect(lookups).toHaveLength(1));

    await logic.cleanup();
    post.resolve({ page: null, unsaved: true });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(cached()).toEqual([]);
    expect(others()).toEqual([]);
    expect(reports).toEqual([]);
  });

  it("opens only the last action when two overlap", async () => {
    const { answers, lookups, others, reports, request } = await setup();
    const first = Promise.withResolvers<unknown>();
    answers.post = () => first.promise;
    request("ask");
    await vi.waitFor(() => expect(lookups).toHaveLength(1));

    answers.post = async () => ({ page: null, unsaved: true });
    request("note");
    await vi.waitFor(() =>
      expect(others()).toContainEqual(
        expect.objectContaining({ type: "sidebarOpen", tab: "notes" }),
      ),
    );
    first.resolve({ page: null, unsaved: true });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(others().filter(({ type }) => type === "sidebarOpen")).toHaveLength(
      1,
    );
    expect(reports).toEqual([]);
  });

  it("opens nothing for the next account when the first one asked", async () => {
    const { answers, cached, globalLogic, lookups, others, reports, request } =
      await setup();
    const post = Promise.withResolvers<unknown>();
    answers.post = () => post.promise;
    request("note");
    await vi.waitFor(() => expect(lookups).toHaveLength(1));

    globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
    post.resolve({ page: null, unsaved: true });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(cached()).toEqual([]);
    expect(others()).toEqual([]);
    expect(reports).toEqual([]);
  });
});
