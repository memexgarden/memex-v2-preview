import type { AsyncLocalStorage } from "node:async_hooks";
import { Effect } from "effect";
import type {
  ProviderResponse,
  ProviderResponseRecording,
} from "@app/common/features/content-api/types";
import type {
  MemexSocialOperation,
  MemexSocialProviderMode,
} from "@app/common/features/self-hosting/types";
import type { ProviderResponseTape } from "../types";
import { SocialContentProviderError } from "./provider-config";

// Records what the social provider answered while memex.garden fetches a URL,
// and answers from that recording while another server saves the same URL.
// The save code then runs unchanged on both servers.

type Tape =
  | {
      kind: "record";
      responses: ProviderResponse[];
      // Recording inside a replay records what the replay answers.
      replay?: ProviderResponseRecording;
      signal?: AbortSignal;
    }
  | { kind: "replay"; recording: ProviderResponseRecording };

function normalizeUrl(value: string): string {
  if (!URL.canParse(value)) return value.trim();
  const url = new URL(value);
  url.hostname = url.hostname.toLowerCase().replace(/^(www|mobile|m)\./, "");
  url.hash = "";
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString();
}

function normalizeValue(name: string, value: string): string {
  const trimmed = value.trim();
  switch (name) {
    case "url":
      return normalizeUrl(trimmed);
    case "handle":
    case "username":
      return trimmed.replace(/^@/, "").toLowerCase();
    case "subreddit":
      return trimmed.replace(/^\/?r\//i, "").toLowerCase();
    default:
      return trimmed;
  }
}

// The call sites of one save differ in small ways (a handle with or without
// @, a URL with or without www), so the key does not depend on them. The
// transcript language is left out: a save asks for the language that the
// video metadata names, which can be spelled differently at each call.
function providerResponseKey(
  operation: MemexSocialOperation,
  input: Record<string, string>,
): string {
  const entries = Object.entries(input)
    .filter(
      ([name, value]) =>
        value !== undefined &&
        value !== "" &&
        !(operation === "youtube-transcript" && name === "language"),
    )
    .map(([name, value]) => [name, normalizeValue(name, value)])
    .sort(([a], [b]) => a.localeCompare(b));
  return `${operation}?${new URLSearchParams(entries).toString()}`;
}

function answerFromRecordingEffect(
  recording: ProviderResponseRecording,
  key: string,
): Effect.Effect<unknown, SocialContentProviderError> {
  const response = recording.responses.find(
    (candidate) => candidate.key === key,
  );
  if (!response) {
    return Effect.fail(
      new SocialContentProviderError({
        code: "not_configured",
        message: `memex.garden did not fetch ${key} for this item, and this server has no social provider of its own`,
      }),
    );
  }
  if (!response.ok) {
    return Effect.fail(new SocialContentProviderError(response.error));
  }
  return Effect.succeed(response.payload);
}

/** The caller supplies the storage that follows one save through its calls. */
export function createProviderResponseTape(
  tapes: Pick<AsyncLocalStorage<Tape>, "getStore" | "run">,
): ProviderResponseTape {
  async function recordProviderResponses<T>(
    providerMode: MemexSocialProviderMode,
    run: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<{ result: T; recording: ProviderResponseRecording }> {
    const outer = tapes.getStore();
    const replay = outer?.kind === "replay" ? outer.recording : outer?.replay;
    const tape: Tape = { kind: "record", responses: [], replay, signal };
    const result = await tapes.run(tape, run);
    return {
      result,
      recording: {
        providerMode: replay?.providerMode ?? providerMode,
        responses: tape.responses,
      },
    };
  }

  function replayProviderResponses<T>(
    recording: ProviderResponseRecording,
    run: () => Promise<T>,
  ): Promise<T> {
    return tapes.run({ kind: "replay", recording }, run);
  }

  function currentProviderMode(
    configuredMode: MemexSocialProviderMode,
  ): MemexSocialProviderMode {
    return currentReplay()?.providerMode ?? configuredMode;
  }

  function currentReplay(): ProviderResponseRecording | undefined {
    const tape = tapes.getStore();
    return tape?.kind === "replay" ? tape.recording : tape?.replay;
  }

  function recordingSignal(): AbortSignal | undefined {
    const tape = tapes.getStore();
    return tape?.kind === "record" ? tape.signal : undefined;
  }

  const isReplayingProviderResponses = (): boolean =>
    currentReplay() !== undefined;

  function acquireThroughTape(
    operation: MemexSocialOperation,
    input: Record<string, string>,
    live: () => Effect.Effect<unknown, unknown>,
  ): Effect.Effect<unknown, unknown> {
    return Effect.gen(function* () {
      const tape = tapes.getStore();
      if (!tape) {
        return yield* live();
      }
      const key = providerResponseKey(operation, input);
      if (tape.kind === "replay") {
        return yield* answerFromRecordingEffect(tape.recording, key);
      }
      const { replay } = tape;
      const answer = replay
        ? () => answerFromRecordingEffect(replay, key)
        : live;
      const recorded = () =>
        tape.responses.some((candidate) => candidate.key === key);
      return yield* answer().pipe(
        Effect.tap((payload) =>
          Effect.sync(() => {
            if (!recorded()) {
              tape.responses.push({
                operation,
                key,
                ok: true,
                payload,
              });
            }
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (error instanceof SocialContentProviderError && !recorded()) {
              tape.responses.push({
                operation,
                key,
                ok: false,
                error: {
                  code: error.code,
                  message: error.message,
                  ...(error.retryAfterSeconds
                    ? {
                        retryAfterSeconds: error.retryAfterSeconds,
                      }
                    : {}),
                },
              });
            }
          }),
        ),
      );
    });
  }

  return {
    acquireThroughTape,
    currentProviderMode,
    isReplayingProviderResponses,
    recordingSignal,
    recordProviderResponses,
    replayProviderResponses,
  };
}
