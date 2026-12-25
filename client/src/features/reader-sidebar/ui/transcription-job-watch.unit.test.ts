import { Effect } from "effect";
import { it, onTestFinished } from "vitest";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { watchTranscriptionJobEffect } from "./transcription-job-watch";

it("ends when the job ends on an instance without Realtime", async () => {
  Reflect.set(globalThis, MEMEX_RUNTIME_CONFIG_GLOBAL, {
    capabilities: { realtime: false },
  });
  onTestFinished(() => {
    Reflect.deleteProperty(globalThis, MEMEX_RUNTIME_CONFIG_GLOBAL);
  });
  const { bgModules, first, holdNext, sql } = await setupSharedReadApp();
  const { rows } = await sql.query<{ id: string }>(
    `insert into public.content_processing_requests(user_id,content_type,original_payload,enrichment_status) values ($1,'tiktok','{}','running') returning id`,
    [first.user.id],
  );
  const jobId = rows[0].id;
  const contentKey = "tiktok-video-transcript:1";
  const firstRead = holdNext("get_content_processing_wait_status");

  const watching = Effect.runPromise(
    watchTranscriptionJobEffect(
      {
        pageInteractions: bgModules.pageInteractions,
        getState: () => ({ contentKey }),
        setState: () => undefined,
      },
      { jobId, contentKey },
    ),
  );
  // The first answer says that the job runs.
  await firstRead.reached;
  await sql.query(
    `update public.content_processing_requests set enrichment_status = 'completed' where id = $1`,
    [jobId],
  );

  firstRead.release();

  await watching;
}, 15_000);
