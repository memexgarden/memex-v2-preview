import { Effect } from "effect";
import { pathToFileURL } from "node:url";
import { sendJson, sendRequestError } from "./http-messages.mjs";
import { logStage } from "./stage-log.mjs";
import {
  isMediaTranscriptionTestModeEnabled,
  loadMediaTranscriptionFixtureResponse,
  resolveFixturePath,
} from "./transcription-fixtures.mjs";
import { attempt } from "./worker-effects.mjs";

// Replays a recorded transcription through the real chunk pipeline.
export function replayTranscriptionFixture({
  groqLimits,
  loadFixtureChunkResponses,
  mediaUrl,
  probeFixtureAudio,
  requestId,
  resolveFixture,
  response,
  testMode,
  transcribeMediaUrlDirect,
}) {
  return Effect.gen(function* () {
    if (!isMediaTranscriptionTestModeEnabled()) {
      sendRequestError({
        error: "Media transcription test mode is disabled",
        requestId,
        response,
        status: 403,
      });
      return;
    }

    const fixture = yield* attempt(() =>
      resolveFixture({
        fixtureId: testMode.fixtureId,
        mediaUrl,
      }),
    );

    if (!fixture) {
      sendRequestError({
        error: "No matching transcription fixture found",
        requestId,
        response,
        status: 404,
      });
      return;
    }

    const fixtureHeaders = {
      "x-request-id": requestId,
      "x-transcription-test-fixture-id": fixture.id,
    };

    if (fixture.mode === "recorded_response") {
      const transcription = yield* attempt(() =>
        loadMediaTranscriptionFixtureResponse(fixture),
      );
      sendJson(response, fixture.responseStatus, transcription, fixtureHeaders);
      return;
    }

    if (!fixture.playlistPath) {
      sendRequestError({
        error: `Fixture ${fixture.id} is missing playlistPath`,
        requestId,
        response,
        status: 500,
      });
      return;
    }

    const fixturePlaylistUrl = pathToFileURL(
      resolveFixturePath(fixture.playlistPath),
    ).toString();

    if (testMode.validateAudioProbe) {
      const probeResult = yield* probeFixtureAudio({ fixture, requestId });
      logStage(requestId, "Fixture audio probe completed", {
        fixtureId: fixture.id,
        fixtureMode: fixture.mode,
        ...probeResult,
      });
    } else {
      logStage(requestId, "Fixture audio probe skipped", {
        fixtureId: fixture.id,
        fixtureMode: fixture.mode,
      });
    }

    const fixtureChunkResponses = yield* attempt(() =>
      loadFixtureChunkResponses(fixture),
    );
    const transcription = yield* transcribeMediaUrlDirect({
      chunkStrategy: {
        forceChunking: true,
        strategy: "fixture-chunk-replay",
      },
      fixtureChunkResponsesByIndex: fixtureChunkResponses.byChunkIndex,
      groqApiKey: process.env.GROQ_API_KEY?.trim() || "fixture-mode",
      ...groqLimits,
      mediaUrl: fixturePlaylistUrl,
      requestId,
    });

    sendJson(response, fixture.responseStatus, transcription, fixtureHeaders);
  });
}
