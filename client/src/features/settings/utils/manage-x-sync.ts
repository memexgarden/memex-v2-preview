import { Effect } from "effect";
import type {
  ManageXSyncInput,
  ManageXSyncOutput,
} from "@app/common/features/x-sync/types";
import type { AppAuthServiceInterface } from "@/features/auth/services/types";
import type { CloudFunctionsServiceInterface } from "@app/common/features/cloud-functions/services/types";
import { cacheRead } from "@/features/core/utils/cache-read";
import { readAccountAccessToken } from "@/features/core/utils/require-current-account";
import { requireAccount } from "./account-write-queue";

export function manageXSyncEffect({
  auth,
  cloudFunctions,
  input,
  expectedUserId,
}: {
  auth: AppAuthServiceInterface;
  cloudFunctions: CloudFunctionsServiceInterface;
  input: ManageXSyncInput;
  expectedUserId?: string;
}): Effect.Effect<ManageXSyncOutput, unknown> {
  return Effect.gen(function* () {
    const userId = yield* requireAccount(auth, expectedUserId);
    const accessToken = yield* readAccountAccessToken(auth, userId);
    if (input.action === "status") {
      return yield* cacheRead((signal) =>
        cloudFunctions.callFunction(
          "manage-x-sync",
          { action: "status" },
          { accessToken, signal },
        ),
      );
    }
    return yield* cacheRead(() =>
      cloudFunctions.callFunction("manage-x-sync", input, { accessToken }),
    );
  });
}
