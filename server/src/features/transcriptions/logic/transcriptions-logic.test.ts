import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { getTranscriptionUsageMicrosForDurationSeconds } from "@app/common/features/core/utils/billing/transcription-billing";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";

const recorded = loadTweetVideoTranscriptFixture();
const CREDITS = 10_000_000;
const DURATION = 395;

/** The real Logic, Storage and charge. Only the provider is a double. */
async function setUp(transcribeAudioFile: () => Promise<never>) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const granted = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: user.id,
      p_set_usage_balance_payg_micros: CREDITS,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(granted.error).toBeNull();
  let isWriteLost = false;
  const { transcriptionsWorkflow } = setupDatabaseDeps({
    services: {
      ...createTestBackendServices({
        overrides: { assemblyAI: { transcribeAudioFile } },
      }),
      logger: new MemoryLoggerService(),
    },
    fetch: async (input, init) => {
      const request = describeRequest(input, init);
      if (!isWriteLost && /^POST \S*\/media_transcriptions/.test(request)) {
        isWriteLost = true;
        throw new TypeError("fetch failed");
      }
      return fetch(input, init);
    },
  });
  const identifier = `transcription-${randomUUID()}`;
  return {
    transcribe: (audioUrl = recorded.transcriptionVideoUrl) =>
      runBoundaryEffect(
        transcriptionsWorkflow.transcribeMedia(
          {
            audioUrl,
            metadata: { duration: DURATION } as never,
            identifiers: [identifier],
          },
          user.id,
        ),
      ),
    async stored() {
      const transcriptions = await backend.db.query(
        `select id, data->>'transcriptText' as text
           from public.media_transcriptions where $1 = any(identifiers)`,
        [identifier],
      );
      const { rows } = await backend.db.query<{ credits: number }>(
        `select (entitlements->>'usageBalancePaygMicros')::float8 as credits
           from public.user_profiles where id = $1`,
        [user.id],
      );
      return {
        transcriptions: transcriptions.rows,
        spent: CREDITS - rows[0]!.credits,
      };
    },
  };
}

const price = getTranscriptionUsageMicrosForDurationSeconds(DURATION, {
  transcriptionQuality: "standard",
});

it("stores a paid transcription after one lost write", async () => {
  const text = recorded.transcriptionResponse.text!;
  let calls = 0;
  const { transcribe, stored } = await setUp(async () => {
    calls += 1;
    return { transcript: [], transcriptText: text } as never;
  });

  const { id } = await transcribe();

  expect(calls).toBe(1);
  expect(await stored()).toEqual({
    transcriptions: [{ id, text }],
    spent: price,
  });
});

it("reports a provider that fails", async () => {
  const { transcribe, stored } = await setUp(async () => {
    throw new Error("The provider is away");
  });

  await expect(transcribe()).rejects.toThrow(
    "Transcription failed: The provider is away",
  );
  // The stated duration is paid before the provider is asked.
  expect(await stored()).toEqual({ transcriptions: [], spent: price });
});

it.each(["file:///tmp/recording.mp3", "recording.mp3"])(
  "refuses the address %s before the payment",
  async (audioUrl) => {
    let calls = 0;
    const { transcribe, stored } = await setUp(async () => {
      calls += 1;
      throw new Error("The provider was asked");
    });

    await expect(transcribe(audioUrl)).rejects.toThrow(
      "Invalid audioUrl format",
    );
    expect(calls).toBe(0);
    expect(await stored()).toEqual({ transcriptions: [], spent: 0 });
  },
);
