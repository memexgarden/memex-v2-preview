import type { CloudFunctionsServiceInterface } from "@app/common/features/cloud-functions/services/types";
import type { ErrorHandlingServiceInterface } from "../../../error-handling/services/types";
import type { AuthServiceInterface } from "@app/common/features/auth/services/types";

export interface CommonClientServiceDeps {
  getServices(): CommonClientServices;
}

export interface CommonClientServices {
  errorHandling: ErrorHandlingServiceInterface;
  cloudFunctions: CloudFunctionsServiceInterface & {
    /** Only transports that never read the browser session can opt out. */
    readonly sessionMode?: "bound" | "independent";
  };
  auth: AuthServiceInterface;
}
