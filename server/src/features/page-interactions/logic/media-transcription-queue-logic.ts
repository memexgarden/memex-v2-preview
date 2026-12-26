import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import {
  MEDIA_TRANSCRIPTION_SOURCE,
  getMediaTranscriptionDedupeKey,
  getMediaTranscriptionPayloadMetadata,
  type MediaTranscriptionInput,
  type MediaTranscriptionPayload,
  type MediaTranscriptionReason,
} from "../utils/media-transcription-processing-queue";
import { MediaTranscriptionQueueError } from "../utils/media-transcription-queue-error";
import type { MediaTranscriptionQueueCreateRequest } from "../types";

type MediaTranscriptionQueueDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
  createRequest: MediaTranscriptionQueueCreateRequest;
};

export class MediaTranscriptionQueueLogic extends Logic<
  MediaTranscriptionQueueDeps,
  Record<string, never>
> {
  constructor(deps: MediaTranscriptionQueueDeps) {
    super({ deps, initialState: {} });
  }

  ensureMediaTranscriptionProcessingRequests(params: {
    userId: string | null;
    parentRequestId?: string;
    contentEntityId: string;
    contentType: string;
    media: MediaTranscriptionInput[];
    reason: MediaTranscriptionReason;
    skipBilling?: boolean;
  }): Effect.Effect<
    { requestIds: string[]; createdRequestIds: string[] },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const media = params.media.filter((input) =>
        Boolean(getMediaTranscriptionPayloadMetadata(input)),
      );
      if (media.length === 0) {
        return { requestIds: [], createdRequestIds: [] };
      }

      const existingRows = yield* attempt(() =>
        this.deps.storage.pageInteractions.listMediaTranscriptionRequests({
          source: MEDIA_TRANSCRIPTION_SOURCE,
          contentEntityId: params.contentEntityId,
          userId: params.userId ?? undefined,
        }),
      );

      const existingByTarget = new Map<string, string>();
      // A re-save can carry new signed URLs for the same media, so an open job
      // for the media index is reused even when its URLs differ.
      const openByMediaIndex = new Map<number, string>();
      for (const row of existingRows) {
        if (row.overall_status === "failed") {
          continue;
        }
        const metadata = getMediaTranscriptionPayloadMetadata(
          row.original_payload,
        );
        if (metadata) {
          existingByTarget.set(
            getMediaTranscriptionDedupeKey(metadata),
            row.id,
          );
          if (
            row.overall_status === "queued" ||
            row.overall_status === "running"
          ) {
            openByMediaIndex.set(metadata.mediaIndex, row.id);
          }
        }
      }

      const requestIds: string[] = [];
      const createdRequestIds: string[] = [];
      for (const input of media) {
        const existingRequestId =
          existingByTarget.get(getMediaTranscriptionDedupeKey(input)) ??
          openByMediaIndex.get(input.mediaIndex);
        if (existingRequestId) {
          requestIds.push(existingRequestId);
          continue;
        }

        const payload: MediaTranscriptionPayload = {
          entity_id: params.contentEntityId,
          type: params.contentType,
          reason: params.reason,
          ...input,
          ...(params.skipBilling ? { skipBilling: true } : {}),
        };
        const request = yield* attemptWrite(() =>
          this.deps.createRequest({
            userId: params.userId,
            payload,
            source: MEDIA_TRANSCRIPTION_SOURCE,
            parentRequestId: params.parentRequestId,
            contentEntityId: params.contentEntityId,
            contentType: params.contentType,
            status: "queued",
            resultPayload: {
              mediaTranscription: {
                mediaIndex: input.mediaIndex,
                source: input.source,
              },
            },
          }),
        ).pipe(
          Effect.mapError((cause) =>
            requestIds.length > 0
              ? new MediaTranscriptionQueueError({ cause, requestIds })
              : cause,
          ),
        );

        requestIds.push(request.id);
        createdRequestIds.push(request.id);
      }

      return { requestIds, createdRequestIds };
    });
  }
}
