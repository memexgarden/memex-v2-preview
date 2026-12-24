import { Effect } from "effect";
import jwt from "jsonwebtoken";
import type { BackgroundFunctionTaskTracker } from "../../core/handlers/types";
import type { BackendServicesModules } from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getEnv } from "../../core/utils/env";
import type { InitializeUserInput } from "../types";

export function normalizeDisplayName(name?: string | null): string | null {
  const trimmedName = typeof name === "string" ? name.trim() : "";
  return trimmedName.length > 0 ? trimmedName : null;
}

export function trackSupplementalSignupTask(params: {
  backgroundTaskTracker?: BackgroundFunctionTaskTracker;
  promise: Promise<unknown>;
  contextLabel: string;
  payload?: Record<string, unknown>;
}): void {
  params.backgroundTaskTracker?.track({
    functionName: "initialize-user",
    contextLabel: params.contextLabel,
    promise: params.promise,
    payload: params.payload,
  });

  if (!params.backgroundTaskTracker) {
    void params.promise.catch((error) => {
      console.error("Failed to set up X profile data:", error);
    });
  }
}

/**
 * Creates the new user's Featurebase contact, subscribed to the changelog,
 * so the help chat and changelog emails know them before they open the chat.
 * A failure goes to Sentry and leaves `featurebaseSignedUp` false, which
 * marks the user for a later backfill.
 */
export function registerFeaturebaseContact(params: {
  services: BackendServicesModules;
  storage: InitializeUserInput["storage"];
  userId: string;
  email: string;
  name: string | null;
  picture: string | null;
}): Effect.Effect<void> {
  return Effect.gen(function* () {
    yield* attempt(() =>
      params.services.featurebase.upsertContact({
        userId: params.userId,
        email: params.email,
        name: params.name,
        profilePicture: params.picture,
        subscribedToChangelog: true,
      }),
    );
    yield* attempt(() =>
      params.storage.user.updateUser(params.userId, {
        featurebaseSignedUp: true,
      }),
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        params.services.backendSentry.captureException(error, {
          context: "featurebase-signup-contact",
          extras: { userId: params.userId },
        }),
      ),
    ),
  );
}

export function runXProfileSetup(params: {
  userId: string;
  xProfileSetup: InitializeUserInput["xProfileSetup"];
  backgroundTaskTracker?: BackgroundFunctionTaskTracker;
}): Effect.Effect<void, unknown> {
  const { xProfileSetup } = params;
  const shouldUseXProvider =
    xProfileSetup?.providerId === "twitter" ||
    xProfileSetup?.providerId === "x";
  const providerToken = shouldUseXProvider
    ? xProfileSetup?.providerToken?.trim()
    : null;
  const twitterHandle = xProfileSetup?.twitterHandle?.trim();
  const twitterUserId = xProfileSetup?.twitterUserId?.trim();
  if (
    !xProfileSetup ||
    (!providerToken && !twitterHandle && !twitterUserId && !shouldUseXProvider)
  ) {
    return Effect.void;
  }

  const profileSetup = xProfileSetup.apply({
    userId: params.userId,
    providerToken,
    twitterHandle,
    twitterUserId,
    assignMemexHandleIfMissing: true,
    assignDisplayNameIfMissing: true,
    requireProfileIdentifier: xProfileSetup.runInline === true,
    requireFetchedProfile:
      xProfileSetup.runInline === true && (!!twitterHandle || !!twitterUserId),
  });

  if (xProfileSetup.runInline) {
    return Effect.asVoid(profileSetup);
  }

  if (shouldUseXProvider) {
    return profileSetup.pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.sync(() =>
          console.error("Failed to set up X profile data:", error),
        ),
      ),
    );
  }

  return Effect.sync(() =>
    trackSupplementalSignupTask({
      backgroundTaskTracker: params.backgroundTaskTracker,
      contextLabel: "x-profile-setup",
      promise: runBoundaryEffect(profileSetup),
      payload: {
        userId: params.userId,
      },
    }),
  );
}

export function generateOptionalFeaturebaseJWT(
  userId: string,
  email: string,
  name: string | null,
  picture: string | null,
): string | null {
  const jwtSecret = getEnv("FEATUREBASE_JWT_SECRET").trim();
  if (!jwtSecret) return null;

  return signFeaturebaseJWT(userId, email, name, picture, jwtSecret);
}

function signFeaturebaseJWT(
  userId: string,
  email: string,
  name: string | null,
  picture: string | null,
  jwtSecret: string,
): string {
  const userData = {
    name: normalizeDisplayName(name) ?? "",
    email,
    userId,
    profilePicture: picture,
    subscribedToChangelog: true,
  };

  return jwt.sign(userData, jwtSecret, {
    algorithm: "HS256",
  });
}
