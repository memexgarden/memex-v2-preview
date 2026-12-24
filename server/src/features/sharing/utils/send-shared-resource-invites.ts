import { Effect } from "effect";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { SharedResourceInviteSender } from "../types";
import { normalizeInviteEmails } from "./sharing-utils";
import { signInFailureCause } from "./sign-in-failure-cause";

/** Stores and sends one invite after the other, up to the first failed email. */
export function sendSharedResourceInvites({
  sharedResourceId,
  invitedByUserId,
  granteeEmails,
  deps: { db, storage, services, sharingRuntimeWorkflow },
}: Parameters<SharedResourceInviteSender["sendSharedResourceInvites"]>[0] & {
  deps: Pick<
    FunctionHandlerDeps,
    "db" | "storage" | "services" | "sharingRuntimeWorkflow"
  >;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const invitedEmails = normalizeInviteEmails(granteeEmails);
    if (invitedEmails.length === 0) {
      return;
    }

    const redirectBaseUrl = yield* Effect.try({
      try: () => sharingRuntimeWorkflow.getInviteRedirectBaseUrl(),
      catch: (error) => error,
    });

    for (const email of invitedEmails) {
      const invite = yield* storage.sharing.createSharedResourceInvite({
        shared_resource_id: sharedResourceId,
        invited_by_user_id: invitedByUserId,
        invited_email: email,
        invited_email_normalized: email,
      });
      const emailRedirectTo = `${redirectBaseUrl}/invite?key=${encodeURIComponent(
        invite.id,
      )}`;
      yield* Effect.tryPromise({
        try: () =>
          services.sharingInvites.sendInviteSignInOtp({
            db,
            email,
            emailRedirectTo,
          }),
        catch: (error) =>
          new Error("Failed to send share invite", {
            cause: signInFailureCause(error),
          }),
      });
    }
  }).pipe(Effect.uninterruptible);
}
