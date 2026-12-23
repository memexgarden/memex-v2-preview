import { Effect } from "effect";
import { z } from "zod";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  X_CREDENTIAL_SETUP_CREDENTIALS_SCHEMA,
  X_CREDENTIAL_SETUP_SAVE_SCHEMA,
} from "@app/common/features/twitter/utils/credential-setup";
import { createEmptyXDeveloperCredentials } from "@app/common/features/core/utils/social-media/x-developer-credentials";
import {
  X_DEVELOPER_CREDENTIAL_FIELDS,
  X_OWN_KEY_REQUIRED_FIELDS,
  type XDeveloperCredentialStatus,
} from "@app/common/features/twitter/types";
import { badRequest } from "../utils/bad-request";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { XCredentialSetupServiceInterface } from "../services/types";
import type {
  ManageXDeveloperCredentialsInput,
  ManageXDeveloperCredentialsOutput,
} from "../types";

type CredentialSetupLogicProps = BackendLogicProps<
  "twitterCredentials",
  never
> & {
  credentialSetup: XCredentialSetupServiceInterface;
};

function safeStatus(status: XDeveloperCredentialStatus) {
  return {
    configured: status.configured,
    valid: status.valid,
    configuredFields: X_DEVELOPER_CREDENTIAL_FIELDS.filter((field) =>
      Boolean(status.fieldHints[field]),
    ),
    validatedAt: status.validatedAt,
    invalidatedAt: status.invalidatedAt,
  };
}

export class XCredentialSetupLogic extends Logic<
  CredentialSetupLogicProps,
  Record<string, never>
> {
  constructor(deps: CredentialSetupLogicProps) {
    super({ deps, initialState: {} });
  }

  private requireUserId(userId: string | null): Effect.Effect<string, Error> {
    return userId
      ? Effect.succeed(userId)
      : Effect.fail(new Error("Authentication is required"));
  }

  private requireEmptyInput(
    input: Record<string, unknown>,
  ): Effect.Effect<void, Error> {
    return z.object({}).strict().safeParse(input).success
      ? Effect.void
      : Effect.fail(
          badRequest("This action accepts no credential values or input"),
        );
  }

  status(input: Record<string, unknown>, userId: string | null) {
    return Effect.gen({ self: this }, function* () {
      yield* this.requireEmptyInput(input);
      const verifiedUserId = yield* this.requireUserId(userId);
      const status = yield* Effect.tryPromise({
        try: () =>
          this.deps.storage.twitterCredentials.getCredentialStatus(
            verifiedUserId,
          ),
        catch: (error) => error,
      });
      return { credential: safeStatus(status) };
    });
  }

  prepare(input: Record<string, unknown>, userId: string | null) {
    return Effect.gen({ self: this }, function* () {
      yield* this.requireEmptyInput(input);
      const verifiedUserId = yield* this.requireUserId(userId);
      const envelope = yield* Effect.tryPromise({
        try: () => this.deps.credentialSetup.prepare(verifiedUserId),
        catch: (error) => error,
      });
      return {
        ...envelope,
        requiredFields: X_OWN_KEY_REQUIRED_FIELDS,
        optionalFields: X_DEVELOPER_CREDENTIAL_FIELDS.filter(
          (field) =>
            !X_OWN_KEY_REQUIRED_FIELDS.some(
              (requiredField) => requiredField === field,
            ),
        ),
      };
    });
  }

  save(params: {
    input: Record<string, unknown>;
    userId: string | null;
    saveCredentials: (
      input: Extract<ManageXDeveloperCredentialsInput, { action: "save" }>,
    ) => Promise<ManageXDeveloperCredentialsOutput>;
  }) {
    const { input, userId, saveCredentials } = params;
    return Effect.gen({ self: this }, function* () {
      const parsed = X_CREDENTIAL_SETUP_SAVE_SCHEMA.safeParse(input);
      if (!parsed.success) {
        return yield* Effect.fail(
          badRequest(
            "Only setupToken and encryptedCredentials are accepted. Never send plaintext X keys through MCP.",
          ),
        );
      }
      const verifiedUserId = yield* this.requireUserId(userId);
      const credentials = X_CREDENTIAL_SETUP_CREDENTIALS_SCHEMA.safeParse(
        yield* this.deps.credentialSetup.decrypt(verifiedUserId, parsed.data),
      );
      if (!credentials.success) {
        return yield* Effect.fail(
          badRequest(
            "The encrypted payload must contain the API key, API key secret, access token and access token secret from one X app.",
          ),
        );
      }
      const result = yield* Effect.tryPromise({
        try: () =>
          saveCredentials({
            action: "save",
            credentials: {
              ...createEmptyXDeveloperCredentials(),
              ...credentials.data,
            },
          }),
        catch: () =>
          badRequest(
            "X credentials could not be validated or saved. Check the app permissions and that all four required keys belong to the intended X app and account. Credentials cannot be read back.",
          ),
      });
      return { credential: safeStatus(result.credential) };
    });
  }
}
