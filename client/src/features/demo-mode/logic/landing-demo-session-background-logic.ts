import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { AppAuthServiceInterface } from "@/features/auth/services/types";
import type { CloudFunctionsServiceInterface } from "@app/common/features/cloud-functions/services/types";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import { parseLandingDemoSessionResponse } from "@app/common/features/demo-mode/types";

export interface LandingDemoSessionBackgroundLogicDeps {
  auth: AppAuthServiceInterface;
  cloudFunctions: CloudFunctionsServiceInterface;
}

export class LandingDemoSessionBackgroundLogic extends Logic<
  LandingDemoSessionBackgroundLogicDeps,
  Record<string, never>
> {
  constructor(deps: LandingDemoSessionBackgroundLogicDeps) {
    super({ deps, initialState: {} });
  }

  private fetchSession(
    slug: string,
  ): Effect.Effect<AuthSessionPayload, unknown> {
    return Effect.tryPromise({
      try: async () =>
        parseLandingDemoSessionResponse(
          await this.deps.cloudFunctions.callFunction(
            "create-landing-demo-session",
            { slug },
          ),
        ),
      catch: (error) => error,
    });
  }

  /** The web app waits for this session before it starts. */
  installSession(params: {
    slug: string;
    session?: AuthSessionPayload;
  }): Promise<AuthSessionPayload> {
    return runBoundaryEffect(
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          const session =
            params.session ?? (yield* this.fetchSession(params.slug));
          yield* Effect.tryPromise({
            try: () => this.deps.auth.restoreSession(session),
            catch: (error) => error,
          });
          return session;
        }),
      ),
    );
  }
}
