import { Effect, Result } from "effect";
import type { KindleImportAnnotation } from "@app/common/features/books/types";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import type { KindleHeldHighlightsStorageInterface } from "../storage/types";
import { isKindleReauthError } from "./kindle-annotation-helpers";
import {
  fingerprintKindleHighlights,
  getSavedHighlights,
  isSameHighlightSet,
} from "./kindle-held-highlights";
import type { ExtractedKindlePayload } from "./kindle-library-parsing";
import { saveKindlePayload } from "./kindle-payload-save";

const MAX_SAVE_ATTEMPTS = 4;

type SyncedPayloadSaveDeps = {
  services: Parameters<typeof saveKindlePayload>[0];
  heldHighlightsStorage: KindleHeldHighlightsStorageInterface;
};

type SyncedPayloadSaveResult = {
  /** Highlights without a book, which are not saved. */
  unmatchedCount: number;
  /** They are not the ones of the last incomplete sync. */
  isNewUnmatchedSet: boolean;
  /** Stores what the next sync must know when the sync time does not move. */
  remember: Effect.Effect<void, unknown>;
};

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/**
 * Saves the highlights that have a book. While the sync time stays at
 * `lastSyncAt`, a saved highlight is not sent again, because that would replace
 * the changes that the user made to it in Memex.
 */
export function saveSyncedPayload(
  deps: SyncedPayloadSaveDeps,
  params: {
    payload: ExtractedKindlePayload;
    userId: string;
    lastSyncAt: string | null;
    isFullSyncRequested: boolean;
  },
): Effect.Effect<SyncedPayloadSaveResult, unknown> {
  const { payload, userId, lastSyncAt } = params;
  return Effect.gen(function* () {
    const held = yield* request(() => deps.heldHighlightsStorage.get(userId));
    const savedBefore = getSavedHighlights(held, lastSyncAt);
    const skipped = new Set(params.isFullSyncRequested ? [] : savedBefore);
    const highlights = (yield* fingerprintKindleHighlights(
      payload.annotations,
    )).filter(({ fingerprint }) => !skipped.has(fingerprint));
    const unmatched = new Set(
      yield* saveWithRetry(deps.services, {
        payload: {
          ...payload,
          annotations: highlights.map(({ annotation }) => annotation),
        },
        userId,
      }),
    );
    const getFingerprints = (isUnmatched: boolean) =>
      highlights
        .filter(({ annotation }) => unmatched.has(annotation) === isUnmatched)
        .map(({ fingerprint }) => fingerprint);
    const unmatchedHighlights = getFingerprints(true);
    return {
      unmatchedCount: unmatched.size,
      isNewUnmatchedSet: !isSameHighlightSet(
        unmatchedHighlights,
        held?.unmatchedHighlights ?? [],
      ),
      remember: request(() =>
        deps.heldHighlightsStorage.set(userId, {
          lastSyncAt,
          savedHighlights: [
            ...new Set([...savedBefore, ...getFingerprints(false)]),
          ],
          unmatchedHighlights,
        }),
      ),
    };
  });
}

function saveWithRetry(
  { auth, cloudFunctions, logger }: SyncedPayloadSaveDeps["services"],
  params: { payload: ExtractedKindlePayload; userId: string },
): Effect.Effect<KindleImportAnnotation[], unknown> {
  return Effect.gen(function* () {
    for (let attempt = 1; ; attempt += 1) {
      const saved = yield* Effect.result(
        saveKindlePayload({ auth, cloudFunctions, logger }, params),
      );
      if (Result.isSuccess(saved)) return saved.success;
      const error = saved.failure;
      if (
        isKindleReauthError(error) ||
        isAccountChangedError(error) ||
        attempt >= MAX_SAVE_ATTEMPTS
      ) {
        return yield* Effect.fail(error);
      }
      logger.warn("Kindle import save attempt failed; retrying", {
        attempt,
        maxAttempts: MAX_SAVE_ATTEMPTS,
        error,
      });
    }
  });
}
