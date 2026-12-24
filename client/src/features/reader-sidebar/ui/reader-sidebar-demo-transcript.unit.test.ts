// @vitest-environment happy-dom
import { expect, it, onTestFinished } from "vitest";
import { DemoShadowBackgroundLogic } from "@/features/demo-mode/logic/demo-shadow-background-logic";
import { InMemoryDemoStorage } from "@/features/demo-mode/storage/in-memory-demo-storage";
import { createDemoPageInteractionsModule } from "@/features/demo-mode/utils/demo-page-interactions";
import { TWEET_URL } from "./test-reader-sidebar-fixtures";
import { createReaderSidebar, waitUntil } from "./test-reader-sidebar";

it("stops the job reads of the demo module when the sidebar disconnects", async () => {
  const store = new DemoShadowBackgroundLogic({
    demoMode: { sessionId: "demo-session" } as never,
    storage: new InMemoryDemoStorage(),
    syncService: {
      listen: () => () => {},
      notifyUpdate: () => {},
      dispose: () => {},
    },
  });
  await store.initialize();
  onTestFinished(() => store.cleanup());
  const sidebar = createReaderSidebar({
    readerContent: { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
    wrapPageInteractions: (pageInteractions) =>
      createDemoPageInteractionsModule({
        modules: { pageInteractions } as never,
        store,
        page: {} as never,
        preview: false,
      }),
  });
  sidebar.job.activeJobId = "job-1";
  const {
    subscribeToContentProcessingRealtime: subscribe,
    getContentProcessingJobStatus: readStatus,
  } = sidebar.pageInteractions;
  subscribe.mockReturnValue(new Promise(() => {}));
  readStatus.mockReturnValue(new Promise(() => {}));

  const initialized = sidebar.logic.initialize();
  await waitUntil(() => subscribe.mock.calls.length === 1);
  sidebar.pageInteractionEvents.emitDetached({
    type: "contentProcessingRealtimeReady",
    subscriptionId: sidebar.lastSubscriptionId()!,
  } as never);
  await waitUntil(() => readStatus.mock.calls.length === 1);
  sidebar.logic.disconnect();
  await initialized;

  expect(subscribe.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
  expect(readStatus.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
});
