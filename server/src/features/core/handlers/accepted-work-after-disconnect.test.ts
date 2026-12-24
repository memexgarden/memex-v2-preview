import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import type { MediaTranscription } from "@app/common/features/media-transcription/types";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import type {
  AiExecutionEvent,
  AiExecutionStartRequest,
} from "@app/common/features/ai-runtime/types";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { getTranscriptionUsageMicrosForDurationSeconds } from "@app/common/features/core/utils/billing/transcription-billing";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { MediaTranscriptionService } from "../../media-transcription/services/media-transcription-service";
import {
  transcribeMedia,
  transcribeMediaOptions,
} from "../../transcriptions/handlers";
import {
  fetchTweet,
  fetchTweetOptions,
} from "../../twitter/handlers/fetch-tweet";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import {
  processVoiceInputFunction,
  processVoiceInputOptions,
} from "../../voice-input/handlers/process-voice-input";
import { setupDatabaseDeps } from "../live/setup-deps";
import { createTestBackend } from "../tests/api";
import {
  createTestBackendServices,
  type TestBackendServiceOverrides,
} from "../tests/test-services";
import type { BackendServicesModules } from "../types";
import {
  runFunctionHandler,
  type FunctionHandlerReturn,
} from "./handler-effect";
import type { FunctionHandlerOptions } from "./function-handler-options";
import type { FunctionHandlerDeps } from "./types";

const recorded = loadTweetVideoTranscriptFixture();

/** The real backend on the test stack. Only the outside services are doubles. */
async function startBackend(params: {
  overrides?: TestBackendServiceOverrides;
  services?: Partial<BackendServicesModules>;
}) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const context = setupDatabaseDeps({
    services: {
      ...createTestBackendServices({ overrides: params.overrides }),
      ...params.services,
    },
  });

  /** Runs a handler as the function server does and lets its caller leave. */
  const call = <Input, Output>(
    handler: (
      input: Input,
      deps: FunctionHandlerDeps,
    ) => FunctionHandlerReturn<Output>,
    options: FunctionHandlerOptions,
    input: Input,
  ) => {
    const controller = new AbortController();
    const result = runFunctionHandler({
      handler,
      options,
      input,
      deps: {
        ...context,
        userId: user.id,
        request: new Request("https://memex.test/function", {
          method: "POST",
          signal: controller.signal,
        }),
      } as FunctionHandlerDeps,
    });
    return { result, leave: () => controller.abort() };
  };
  return { backend, user, call };
}

/** A provider call that the test answers. */
function heldCall<Result>() {
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<Result>();
  let calls = 0;
  return {
    started: started.promise,
    answer: answer.resolve,
    calls: () => calls,
    run: () => {
      calls += 1;
      started.resolve();
      return answer.promise;
    },
  };
}

class EchoProviderRuntimeService extends ProviderRuntimeService {
  constructor() {
    super({});
  }

  readonly requests: AiExecutionStartRequest[] = [];

  async executeTaskForUser(params: {
    request: AiExecutionStartRequest;
  }): Promise<AsyncIterable<AiExecutionEvent>> {
    const { request } = params;
    this.requests.push(request);
    const { text } = request.input as { text: string };
    const { executionId } = request;
    return (async function* (): AsyncGenerator<AiExecutionEvent> {
      yield {
        version: 1,
        id: randomUUID(),
        executionId,
        sequence: 1,
        occurredAt: new Date().toISOString(),
        provider: "codex",
        type: "completed",
        result: {
          version: 1,
          executionId,
          status: "completed",
          output: { type: "text", text },
          citations: [],
          artifacts: [],
          stateChanges: {},
        },
      };
    })();
  }
}

it("finishes voice input one time after its caller leaves", async () => {
  const request = Promise.withResolvers<ServerResponse>();
  let requests = 0;
  const worker = createServer((incoming, response) => {
    requests += 1;
    incoming.resume();
    incoming.on("end", () => request.resolve(response));
  });
  worker.listen(0, "127.0.0.1");
  await once(worker, "listening");
  onTestFinished(() => {
    worker.close();
    worker.closeAllConnections();
  });
  const providerRuntime = new EchoProviderRuntimeService();
  const { call, user } = await startBackend({
    services: {
      providerRuntime,
      mediaTranscription: new MediaTranscriptionService({
        logger: new MemoryLoggerService(),
        serviceUrl: `http://127.0.0.1:${(worker.address() as AddressInfo).port}`,
        authToken: "test",
      }),
    },
  });
  const { result, leave } = call(
    processVoiceInputFunction,
    processVoiceInputOptions,
    {
      userActionId: "voice-1",
      modelSelection: { kind: "auto" },
      audioBase64: Buffer.from("audio").toString("base64"),
      mimeType: "audio/webm",
      cleanup: true,
    },
  );
  const response = await request.promise;
  leave();
  response.end(JSON.stringify(recorded.transcriptionResponse));

  const transcript = recorded.transcriptionResponse.text!.trim();
  await expect(result).resolves.toEqual({ transcript, text: transcript });
  expect(requests).toBe(1);
  expect(providerRuntime.requests).toMatchObject([
    { userId: user.id, taskKind: "voice_rewrite" },
  ]);
});

it("charges and stores a transcription one time after its caller leaves", async () => {
  const provider = heldCall<{ transcript: never[]; transcriptText: string }>();
  const { backend, user, call } = await startBackend({
    overrides: { assemblyAI: { transcribeAudioFile: provider.run } },
  });
  const credits = 10_000_000;
  const granted = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: user.id,
      p_set_usage_balance_payg_micros: credits,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(granted.error).toBeNull();
  const identifier = `disconnect-${randomUUID()}`;
  const duration = 395;
  const { result, leave } = call(transcribeMedia, transcribeMediaOptions, {
    audioUrl: recorded.transcriptionVideoUrl,
    metadata: { duration } as never,
    identifiers: [identifier],
  });
  await Promise.race([provider.started, result]);
  leave();
  const transcriptText = recorded.transcriptionResponse.text!;
  provider.answer({ transcript: [], transcriptText });

  const { id } = (await result) as MediaTranscription;
  expect(provider.calls()).toBe(1);
  const stored = await backend.db.query(
    `select id, data->>'transcriptText' as text
       from public.media_transcriptions where $1 = any(identifiers)`,
    [identifier],
  );
  expect(stored.rows).toEqual([{ id, text: transcriptText }]);
  const profile = await backend.db.query(
    `select (entitlements->>'usageBalancePaygMicros')::float8 as credits
       from public.user_profiles where id = $1`,
    [user.id],
  );
  const price = getTranscriptionUsageMicrosForDurationSeconds(duration, {
    transcriptionQuality: "standard",
  });
  expect(price).toBeGreaterThan(0);
  expect(profile.rows).toEqual([{ credits: credits - price }]);
});

it("saves a fetched X post one time after its caller leaves", async () => {
  const provider = heldCall<unknown>();
  const { backend, call } = await startBackend({
    overrides: { twitter: { fetchTweet: provider.run } },
  });
  // Accounts share a public post, and a second save of it writes nothing. An
  // earlier run on this stack must not hide a save that did not happen.
  await backend.db.query(
    "delete from public.content_entities where type = 'twitter' and external_id = $1",
    [recorded.tweetId],
  );
  const { result, leave } = call(fetchTweet, fetchTweetOptions, {
    tweetId: recorded.tweetId,
  });
  await Promise.race([provider.started, result]);
  leave();
  provider.answer(recorded.tweetPayload);

  const post = (await result) as TweetContentEntity;
  expect(provider.calls()).toBe(1);
  const stored = await backend.db.query(
    `select metadata->>'author_handle' as author from public.content_entities
       where type = 'twitter' and external_id = $1`,
    [recorded.tweetId],
  );
  expect(post.author_handle).toBeTruthy();
  expect(stored.rows).toEqual([{ author: post.author_handle }]);
});
