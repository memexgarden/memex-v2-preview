import { Effect } from "effect";
import { DATABASE_RETRY } from "../../core/utils/attempt";
import type {
  ContentEntity,
  FunctionHandlerDeps,
  PageEntity,
} from "./save-content-entity-shared";
import { isSharedContentType } from "./save-content-entity-shared";

const POLL_INTERVAL = "100 millis";
/** The turn covers only database writes, so 15 seconds is far above normal. */
const MAX_POLLS = 150;

/** Nothing of the save is stored or charged yet, so the client can repeat it. */
class SaveUnavailableError extends Error {
  readonly httpStatus = 503;

  constructor(options?: ErrorOptions) {
    super("Saving is temporarily unavailable. Please try again.", options);
    this.name = "SaveUnavailableError";
  }
}

/** Names the stored row that all copies of this save must share. */
function getSaveTurnKey(
  entityData: Partial<ContentEntity>,
  userId: string | null | undefined,
): string | null {
  const { type, external_id: externalId } = entityData;
  // A selector is identified by its own ID, and the PDF import finds its row
  // before this step.
  if (!type || !externalId || type === "selector" || type === "pdf") {
    return null;
  }
  const isSharedRow =
    isSharedContentType(type) ||
    (entityData as Partial<PageEntity>).public_web_scope ===
      "shared-public-web";
  const owner = isSharedRow ? "shared" : (userId ?? "anonymous");
  return `save-content:${owner}:${type}:${externalId}`;
}

/**
 * Lets copies of one save store their content one after the other, so that the
 * later copies find the row and the library entry of the first. The work must
 * not save other content: two saves could then wait for each other.
 */
export function runInSaveTurn<A>(params: {
  entityData: Partial<ContentEntity>;
  userId: string | null | undefined;
  services: Pick<
    FunctionHandlerDeps["services"],
    "backendSentry" | "workOwnership"
  >;
  work: Effect.Effect<A, unknown>;
}): Effect.Effect<A, unknown> {
  const { services, work } = params;
  const key = getSaveTurnKey(params.entityData, params.userId);
  if (!key) return work;
  const refuse = (error: SaveUnavailableError) =>
    Effect.suspend(() => {
      services.backendSentry.captureException(error, {
        context: "save-content:turn",
      });
      return Effect.fail(error);
    });
  return Effect.gen(function* () {
    for (let poll = 0; poll < MAX_POLLS; poll += 1) {
      // A failed save is a result here, so only the lock is tried again.
      const turn = yield* services.workOwnership
        .runIfFree(key, Effect.result(work))
        .pipe(
          Effect.retry(DATABASE_RETRY),
          Effect.catch((cause) => refuse(new SaveUnavailableError({ cause }))),
        );
      if (turn.acquired) return yield* Effect.fromResult(turn.result);
      yield* Effect.sleep(POLL_INTERVAL);
    }
    return yield* refuse(new SaveUnavailableError());
  });
}
