import { Effect } from "effect";
import { z } from "zod";
import { buildFeatureEnvironment } from "../../../../launcher/feature-environment.mjs";
import type { SelfHostedServerConfig } from "./config";
import { RequestBodyError } from "./http";
import type { InstanceAuthAdminService } from "./instance-auth-service";
import type { InstanceRestartService } from "./instance-restart-service";
import {
  PROVIDER_NAMES,
  SIGN_UP_PROVIDERS,
  type ProviderVerification,
} from "./provider-verification";
import type { InstanceSetupStorage } from "../storage/instance-setup-storage";

export const settingField = z
  .string()
  .trim()
  .max(4096)
  .regex(/^[^\p{Cc}]*$/u)
  .optional()
  .transform((value) => value ?? "");

const adminClaimSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(12).max(1024),
});

const featuresSchema = z.object({
  openRouterApiKey: settingField,
  socialProviderMode: z.enum(["disabled", "memex", "socialcrawl"]),
  socialProviderKey: settingField,
  memexSocialProviderRapidApiHost: settingField,
  googleClientId: settingField,
  googleClientSecret: settingField,
  githubClientId: settingField,
  githubClientSecret: settingField,
  twitterClientId: settingField,
  twitterClientSecret: settingField,
});
type Features = z.infer<typeof featuresSchema>;

export type InstanceSetupState = {
  needsAdmin: boolean;
  instanceSetupPending: boolean;
  publicOrigin: string;
  oauthProviders: string[];
  defaults: {
    socialProviderMode: "disabled";
  };
};

// Thrown when the settings were saved but the services did not restart.
export class InstanceRestartError extends Error {
  constructor(
    readonly managedBySystemd: boolean,
    options: { cause: unknown },
  ) {
    super("Memex could not restart its services", options);
  }

  get command(): string {
    return this.managedBySystemd
      ? "sudo systemctl restart memex.target"
      : "memex restart";
  }
}

const PROVIDER_SETTING_NAMES = [
  "GOOGLE_CLIENT_ID",
  "GITHUB_CLIENT_ID",
  "APPLE_CLIENT_ID",
  "TWITTER_CLIENT_ID",
  "FACEBOOK_CLIENT_ID",
  "SOCIALCRAWL_API_KEY",
  "OPENROUTER_API_KEY",
];

function validateFeatures(features: Features) {
  for (const provider of SIGN_UP_PROVIDERS) {
    const clientId = features[`${provider}ClientId`];
    const clientSecret = features[`${provider}ClientSecret`];
    if (Boolean(clientId) !== Boolean(clientSecret)) {
      throw new RequestBodyError(
        `${PROVIDER_NAMES[provider]} sign-up requires a client ID and a client secret.`,
        400,
      );
    }
  }
  if (
    features.socialProviderMode === "socialcrawl" &&
    !features.socialProviderKey
  ) {
    throw new RequestBodyError(
      "Enter the SocialCrawl API key, or turn the social provider off.",
      400,
    );
  }
}

function parseVerifiedFeatures(
  input: unknown,
  providerVerification: ProviderVerification,
): Features {
  const parsed = featuresSchema.safeParse(input);
  if (!parsed.success) {
    throw new RequestBodyError("The instance settings are invalid.", 400);
  }
  const features = parsed.data;
  validateFeatures(features);
  for (const provider of SIGN_UP_PROVIDERS) {
    const clientId = features[`${provider}ClientId`];
    if (clientId) {
      providerVerification.assertVerified(
        provider,
        clientId,
        features[`${provider}ClientSecret`],
      );
    }
  }
  return features;
}

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

// First-run setup of a self-hosted instance: the first admin claims it, then
// chooses its sign-up providers, AI and social content settings.
export function createInstanceSetupRuntime(params: {
  config: SelfHostedServerConfig;
  storage: InstanceSetupStorage;
  restartService: InstanceRestartService;
  authAdmin: InstanceAuthAdminService;
  providerVerification: ProviderVerification;
  env?: NodeJS.ProcessEnv;
}) {
  const env = params.env ?? process.env;
  const { authAdmin, providerVerification } = params;
  let claimingAdmin = false;
  let applyingFeatures = false;
  // Set once this process asked to be restarted; it stops soon after.
  let restartRequested = false;

  const isInstanceSetupPending = Effect.suspend(() =>
    params.config.adminEmails.length > 0 && params.storage.canWriteEnvironment
      ? attempt(() => params.storage.isInstanceSetupPending())
      : Effect.succeed(false),
  );

  const createAdmin = ({
    email,
    password,
  }: z.infer<typeof adminClaimSchema>): Effect.Effect<
    { email: string },
    unknown
  > =>
    Effect.gen(function* () {
      const result = yield* attempt(() =>
        authAdmin.createConfirmedUser({ email, password }),
      );
      // A public sign-up could have taken this address. Only reuse
      // it when the password belongs to its confirmed account.
      if (
        result === "exists" &&
        !(yield* attempt(() =>
          authAdmin.isConfirmedPasswordAccount({ email, password }),
        ))
      ) {
        return yield* Effect.fail(
          new RequestBodyError(
            "An account already uses this email. Enter its password to make it the admin.",
            409,
          ),
        );
      }
      // The settings form starts empty, so finishing it would clear
      // provider settings that were set by hand.
      if (
        !(yield* attempt(() =>
          params.storage.hasEnvironmentValue(PROVIDER_SETTING_NAMES),
        ))
      ) {
        yield* attempt(() => params.storage.writeInstanceSetupPending());
      }
      yield* attempt(() =>
        params.storage.updateEnvironment({ MEMEX_ADMIN_EMAILS: email }),
      );
      params.config.adminEmails.splice(
        0,
        params.config.adminEmails.length,
        email,
      );
      return { email };
    });

  const saveFeatures = (
    adminEmail: string,
    features: Features,
  ): Effect.Effect<{ restarting: boolean }, unknown> =>
    Effect.gen(function* () {
      const values = buildFeatureEnvironment(features);
      const changed = yield* attempt(() =>
        params.storage.updateEnvironment(values),
      );
      const restarting =
        changed ||
        Object.entries(values).some(
          ([name, value]) => (env[name] ?? "") !== value,
        );
      yield* attempt(() =>
        params.storage.writeInstanceSetupComplete(adminEmail),
      );
      if (restarting) {
        yield* attempt(() => params.restartService.restart()).pipe(
          Effect.catch((cause) =>
            Effect.gen(function* () {
              // The step stays open so the admin can retry.
              yield* attempt(() => params.storage.writeInstanceSetupPending());
              return yield* Effect.fail(
                new InstanceRestartError(
                  yield* attempt(() =>
                    params.restartService.managedBySystemd(),
                  ),
                  { cause },
                ),
              );
            }),
          ),
        );
        restartRequested = true;
      }
      providerVerification.clear();
      return { restarting };
    });

  return {
    state(): Effect.Effect<InstanceSetupState, unknown> {
      return Effect.gen(function* () {
        if (restartRequested) {
          return yield* Effect.fail(
            new RequestBodyError("Memex is restarting.", 503),
          );
        }
        return {
          needsAdmin:
            params.config.adminEmails.length === 0 &&
            params.storage.canWriteEnvironment,
          instanceSetupPending: yield* isInstanceSetupPending,
          publicOrigin: params.config.discovery.publicOrigin,
          oauthProviders:
            params.config.discovery.capabilities.oauthProviders ?? [],
          defaults: { socialProviderMode: "disabled" as const },
        };
      });
    },

    claimAdmin(input: unknown): Effect.Effect<{ email: string }, unknown> {
      return Effect.suspend(() => {
        const parsed = adminClaimSchema.safeParse(input);
        if (!parsed.success) {
          const passwordIssue = parsed.error.issues.some(
            (issue) => issue.path[0] === "password",
          );
          return Effect.fail(
            new RequestBodyError(
              passwordIssue
                ? "The password must contain at least 12 characters."
                : "Enter a valid email address.",
              400,
            ),
          );
        }
        if (claimingAdmin || params.config.adminEmails.length > 0) {
          return Effect.fail(
            new RequestBodyError("This instance already has an admin.", 409),
          );
        }
        if (!params.storage.canWriteEnvironment) {
          return Effect.fail(
            new RequestBodyError(
              "This deployment manages its own configuration. Set MEMEX_ADMIN_EMAILS in its environment.",
              409,
            ),
          );
        }
        claimingAdmin = true;
        return createAdmin(parsed.data).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              claimingAdmin = false;
            }),
          ),
        );
      }).pipe(Effect.uninterruptible);
    },

    // Saves the settings, marks the step finished and restarts the
    // services when the running ones do not have these values yet.
    applyFeatures(
      adminEmail: string,
      input: unknown,
    ): Effect.Effect<{ restarting: boolean }, unknown> {
      return Effect.gen(function* () {
        if (applyingFeatures || !(yield* isInstanceSetupPending)) {
          return yield* Effect.fail(
            new RequestBodyError(
              "The instance settings step is already finished.",
              409,
            ),
          );
        }
        const features = yield* Effect.try({
          try: () => parseVerifiedFeatures(input, providerVerification),
          catch: (error) => error,
        });
        applyingFeatures = true;
        return yield* saveFeatures(adminEmail, features).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              applyingFeatures = false;
            }),
          ),
        );
      }).pipe(Effect.uninterruptible);
    },
  };
}
