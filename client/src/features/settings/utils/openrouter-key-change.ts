import { Effect } from "effect";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import type { UserSettings } from "@app/common/features/users/types";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { Deps } from "../logic/settings-background-logic";
import { summarizeRuntimeConnections } from "./ai-provider-connection-summaries";
import { joinRemoteSettings } from "./joined-settings";

export function changeOpenRouterKeyEffect({
  deps,
  account: { userId, accessToken },
  input,
  publish,
}: {
  deps: Pick<Deps, "services" | "getCachedCurrentUser">;
  account: { userId: string; accessToken: string };
  input: CloudFunctionMap["manage-openrouter-key"]["input"];
  publish(settings: UserSettings): Effect.Effect<void, unknown>;
}): Effect.Effect<UserSettings, unknown> {
  const { aiRuntime, auth, cloudFunctions } = deps.services;
  return Effect.gen(function* () {
    const { settings } = yield* cacheRead(() =>
      cloudFunctions.callFunction("manage-openrouter-key", input, {
        accessToken,
      }),
    );
    // The server creates or updates the chat connection with the key.
    const runtimeConnections = yield* cacheRead(async () => {
      if (!aiRuntime) {
        throw new Error("Provider runtime service is not configured");
      }
      return summarizeRuntimeConnections(await aiRuntime.listConnections());
    });
    const [cachedUser, currentUser] = yield* Effect.all([
      cacheRead(async () => deps.getCachedCurrentUser?.()),
      cacheRead(() => auth.getCurrentUser()),
    ]);
    const merged = yield* Effect.try({
      try: () =>
        joinRemoteSettings({
          settings,
          cachedSettings:
            cachedUser?.id === userId ? cachedUser.settings : undefined,
          // The list belongs to the account that is signed in now.
          runtimeConnections:
            currentUser?.uid === userId ? runtimeConnections : undefined,
        }),
      catch: (error) => error,
    });
    yield* publish(merged);
    return merged;
  });
}
