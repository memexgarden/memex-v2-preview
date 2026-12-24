import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished, vi } from "vitest";
import { MediaTranscriptionService } from "../../media-transcription/services/media-transcription-service";
import {
  transcribeMedia,
  transcribeMediaOptions,
} from "../../transcriptions/handlers";
import { TranscriptionsLogic } from "../../transcriptions/logic/transcriptions-logic";
import {
  fetchTweet,
  fetchTweetOptions,
} from "../../twitter/handlers/fetch-tweet";
import { TwitterLogic } from "../../twitter/logic/twitter-logic";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import {
  processVoiceInputFunction,
  processVoiceInputOptions,
} from "../../voice-input/handlers/process-voice-input";
import { VoiceInputLogic } from "../../voice-input/logic/voice-input-logic";
import { runFunctionHandler } from "./handler-effect";
import type { FunctionHandlerOptions } from "./function-handler-options";
import type { FunctionHandlerDeps } from "./types";

const USER_ID = "00000000-0000-4000-8000-000000000001";
const recorded = loadTweetVideoTranscriptFixture();
const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never;

/** Runs a handler as the function server does and lets its caller leave. */
function call<Input, Output>(params: {
  handler: (input: Input, deps: FunctionHandlerDeps) => Promise<Output>;
  options: FunctionHandlerOptions;
  input: Input;
  workflows: Partial<FunctionHandlerDeps>;
}) {
  const controller = new AbortController();
  const result = runFunctionHandler({
    handler: params.handler,
    options: params.options,
    input: params.input,
    deps: {
      ...params.workflows,
      userId: USER_ID,
      request: new Request("https://memex.test/function", {
        method: "POST",
        signal: controller.signal,
      }),
    } as FunctionHandlerDeps,
  });
  return { result, leave: () => controller.abort() };
}

/** A provider call that the test answers. */
function heldCall<Result>() {
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<Result>();
  return {
    started: started.promise,
    answer: answer.resolve,
    run: vi.fn(() => {
      started.resolve();
      return answer.promise;
    }),
  };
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
  const rewrite = heldCall<{ outputText: string }>();
  const { result, leave } = call({
    handler: processVoiceInputFunction,
    options: processVoiceInputOptions,
    input: {
      userActionId: "voice-1",
      modelSelection: { kind: "auto" },
      audioBase64: Buffer.from("audio").toString("base64"),
      mimeType: "audio/webm",
      cleanup: true,
    },
    workflows: {
      voiceInputWorkflow: new VoiceInputLogic({
        services: {
          mediaTranscription: new MediaTranscriptionService({
            logger,
            serviceUrl: `http://127.0.0.1:${(worker.address() as AddressInfo).port}`,
            authToken: "test",
          }),
        },
        executeProviderRuntimeTask: rewrite.run as never,
      }),
    },
  });
  const response = await request.promise;
  leave();
  response.end(JSON.stringify(recorded.transcriptionResponse));
  await rewrite.started;
  const transcript = recorded.transcriptionResponse.text!.trim();
  rewrite.answer({ outputText: transcript });

  await expect(result).resolves.toEqual({ transcript, text: transcript });
  expect(requests).toBe(1);
  expect(rewrite.run).toHaveBeenCalledOnce();
});

it("stores a paid transcription one time after its caller leaves", async () => {
  const provider = heldCall<{ transcript: never[]; transcriptText: string }>();
  const chargeUsageBalance = vi.fn(async () => undefined);
  const saveTranscription = vi.fn(async () => undefined);
  const { result, leave } = call({
    handler: transcribeMedia,
    options: transcribeMediaOptions,
    input: {
      audioUrl: recorded.transcriptionVideoUrl,
      metadata: { duration: 395 } as never,
    },
    workflows: {
      transcriptionsWorkflow: new TranscriptionsLogic({
        storage: { mediaTranscriptions: { saveTranscription } } as never,
        services: {
          assemblyAI: { transcribeAudioFile: provider.run } as never,
          logger,
        },
        getServerTimestamp: Date.now,
        contentBillingWorkflow: { chargeUsageBalance } as never,
      }),
    },
  });
  await provider.started;
  leave();
  const transcriptText = recorded.transcriptionResponse.text!;
  provider.answer({ transcript: [], transcriptText });

  await expect(result).resolves.toMatchObject({ transcriptText });
  expect(chargeUsageBalance).toHaveBeenCalledOnce();
  expect(provider.run).toHaveBeenCalledOnce();
  expect(saveTranscription).toHaveBeenCalledOnce();
});

it("saves a fetched X post one time after its caller leaves", async () => {
  const provider = heldCall<unknown>();
  const saveContentEntity = vi.fn(async () => undefined);
  const { result, leave } = call({
    handler: fetchTweet,
    options: fetchTweetOptions,
    input: { tweetId: recorded.tweetId },
    workflows: {
      twitterWorkflow: new TwitterLogic({
        storage: {
          twitter: {} as never,
          twitterCredentials: {
            getCredentialsForDispatch: async () => ({
              status: { configured: false },
            }),
          } as never,
        },
        services: {
          twitter: { fetchTweet: provider.run } as never,
          xOwnKeys: {} as never,
          logger,
        },
        pageInteractions: { saveContentEntity } as never,
      }) as never,
    },
  });
  await provider.started;
  leave();
  provider.answer(recorded.tweetPayload);

  await expect(result).resolves.toMatchObject({
    external_id: recorded.tweetId,
  });
  expect(provider.run).toHaveBeenCalledOnce();
  expect(saveContentEntity).toHaveBeenCalledOnce();
});
