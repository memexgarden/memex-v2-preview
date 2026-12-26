import { Effect } from "effect";
import { isResponseObject } from "@app/common/features/core/utils/response-object";
import {
  AdminUpdateRequestError,
  describeFailedStatus,
} from "./admin-update-error";
import { readJson, readOptionalJson } from "./request-instance";

export type InstanceRequestKind = Pick<
  Parameters<typeof describeFailedStatus>[0],
  "isRead" | "hasSession"
>;

export function failWithAnswer(
  response: Response,
  fallback: string,
): Effect.Effect<never, unknown> {
  return readOptionalJson(response).pipe(
    Effect.flatMap((body) =>
      Effect.fail(
        new AdminUpdateRequestError(
          isResponseObject(body) && typeof body.message === "string"
            ? body.message
            : fallback,
          response.status,
        ),
      ),
    ),
  );
}

export function failWithStatus(
  response: Response,
  kind: InstanceRequestKind,
): Effect.Effect<never, unknown> {
  return failWithAnswer(
    response,
    describeFailedStatus({ status: response.status, ...kind }),
  );
}

export function readAnswer<T>(
  response: Response,
  kind: InstanceRequestKind,
): Effect.Effect<T, unknown> {
  if (!response.ok) return failWithStatus(response, kind);
  const notMemexServer = (cause?: unknown) =>
    new AdminUpdateRequestError(
      "The answer did not come from a Memex server. Try again later.",
      response.status,
      { code: "ANSWER_NOT_JSON_OBJECT", cause },
    );
  return readJson(response).pipe(
    Effect.mapError((error) =>
      error instanceof SyntaxError ? notMemexServer(error) : error,
    ),
    Effect.flatMap((body) =>
      isResponseObject(body)
        ? Effect.succeed(body as T)
        : Effect.fail(notMemexServer()),
    ),
  );
}
