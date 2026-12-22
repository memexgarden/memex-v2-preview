import type { ConnectSelfHostedInstanceRequest } from "@app/common/features/memex-services/contracts";
import { Logic } from "@app/common/features/core/logic/logic";
import type { AuthStorage } from "../storage/auth-storage";
import type { ConnectInstanceApprovalBackgroundRemoteInterface } from "./types";

export type { ConnectInstanceApprovalBackgroundRemoteInterface };

type ConnectInstanceApprovalDeps = {
  storage: Pick<
    AuthStorage,
    "getApprovedInstance" | "setApprovedInstance" | "clearApprovedInstance"
  >;
};

const toApprovedInstance = ({
  instanceId,
  instanceOrigin,
}: ConnectSelfHostedInstanceRequest) => `${instanceId} ${instanceOrigin}`;

/**
 * A sign-in on the connect page, or one click of a person who is already signed
 * in, approves the instance of that page. Later visits from the same instance
 * then go straight to the credits. Without it, an existing session must not
 * connect by itself: any site can open this page with its own request. Browsers
 * keep the storage of a frame apart for each site around it, so another site
 * does not see the approval.
 */
export class ConnectInstanceApprovalBackgroundLogic
  extends Logic<ConnectInstanceApprovalDeps, Record<string, never>>
  implements ConnectInstanceApprovalBackgroundRemoteInterface
{
  constructor(deps: ConnectInstanceApprovalDeps) {
    super({ deps, initialState: {} });
  }

  approve(request: ConnectSelfHostedInstanceRequest): void {
    this.deps.storage.setApprovedInstance(toApprovedInstance(request));
  }

  revoke(request: ConnectSelfHostedInstanceRequest): void {
    if (this.isApproved(request)) this.deps.storage.clearApprovedInstance();
  }

  isApproved(request: ConnectSelfHostedInstanceRequest): boolean {
    return (
      this.deps.storage.getApprovedInstance() === toApprovedInstance(request)
    );
  }
}
