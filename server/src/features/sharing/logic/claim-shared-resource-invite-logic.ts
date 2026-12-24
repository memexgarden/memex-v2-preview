import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  ClaimSharedResourceInviteInput,
  ClaimSharedResourceInviteOutput,
} from "@app/common/features/sharing/types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { SharedResourceInviteRow } from "../types";
import { normalizeInviteEmail } from "../utils/sharing-utils";
import { signInFailureCause } from "../utils/sign-in-failure-cause";

const ALREADY_CLAIMED = "This shared invite has already been claimed";

export class ClaimSharedResourceInviteLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  execute({
    input,
    userId,
  }: {
    input: ClaimSharedResourceInviteInput;
    userId: string;
  }): Effect.Effect<ClaimSharedResourceInviteOutput, unknown> {
    const { sharing } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      const invite = yield* this.readClaimableInvite(input.inviteId, userId);
      if (invite.invited_email_normalized != null) {
        yield* this.requireInvitedEmail(
          invite.invited_email_normalized,
          userId,
        );
      }

      // The claim goes before the grant, so that only its account can get
      // access. When the grant fails, the same account can claim again.
      if (invite.accepted_by_user_id == null || invite.accepted_at == null) {
        const isAccepted = yield* sharing.acceptSharedResourceInvite({
          inviteId: invite.id,
          acceptedByUserId: userId,
        });
        if (!isAccepted) {
          // Fails with its own reason when the owner revoked the invite.
          yield* this.readClaimableInvite(input.inviteId, userId);
          return yield* Effect.fail(new Error(ALREADY_CLAIMED));
        }
      }
      yield* Effect.tryPromise({
        try: () =>
          sharing.createSharedResourceGrantIfAbsent({
            sharedResourceId: invite.shared_resource_id,
            granteeUserId: userId,
            role: invite.role,
          }),
        catch: (error) => error,
      });
      return { sharedResourceId: invite.shared_resource_id };
    }).pipe(Effect.uninterruptible);
  }

  private readClaimableInvite(
    inviteId: string,
    userId: string,
  ): Effect.Effect<SharedResourceInviteRow, unknown> {
    return this.deps.storage.sharing
      .getActiveSharedResourceInviteById(inviteId)
      .pipe(
        Effect.flatMap((invite) => {
          if (invite == null) {
            return Effect.fail(new Error("Shared invite not found"));
          }
          return invite.accepted_by_user_id == null ||
            invite.accepted_by_user_id === userId
            ? Effect.succeed(invite)
            : Effect.fail(new Error(ALREADY_CLAIMED));
        }),
      );
  }

  private requireInvitedEmail(
    invitedEmail: string,
    userId: string,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { user, error } = yield* Effect.tryPromise({
        try: () => this.deps.services.authAdmin.getUserById(userId),
        catch: (cause) => cause,
      });
      if (error || !user?.email) {
        return yield* Effect.fail(
          new Error(
            "Authenticated user is missing an email address",
            error ? { cause: signInFailureCause(error) } : undefined,
          ),
        );
      }
      if (normalizeInviteEmail(user.email) !== invitedEmail) {
        return yield* Effect.fail(
          new Error(
            "This shared invite does not match the authenticated email address",
          ),
        );
      }
    });
  }
}
