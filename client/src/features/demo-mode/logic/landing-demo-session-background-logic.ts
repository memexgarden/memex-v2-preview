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

  async fetchSession(slug: string): Promise<AuthSessionPayload> {
    const response = await this.deps.cloudFunctions.callFunction(
      "create-landing-demo-session",
      { slug },
    );
    return parseLandingDemoSessionResponse(response);
  }

  async installSession(params: {
    slug: string;
    session?: AuthSessionPayload;
  }): Promise<AuthSessionPayload> {
    const session = params.session ?? (await this.fetchSession(params.slug));
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the web app waits for this demo session before it starts, so the session must be installed.
    await this.deps.auth.restoreSession(session);
    return session;
  }
}
