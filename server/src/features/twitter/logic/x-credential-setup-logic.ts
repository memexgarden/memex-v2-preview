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

  private requireUserId(userId: string | null): string {
    if (!userId) throw new Error("Authentication is required");
    return userId;
  }

  private requireEmptyInput(input: Record<string, unknown>) {
    if (!z.object({}).strict().safeParse(input).success) {
      throw badRequest("This action accepts no credential values or input");
    }
  }

  async status(input: Record<string, unknown>, userId: string | null) {
    this.requireEmptyInput(input);
    return {
      credential: safeStatus(
        await this.deps.storage.twitterCredentials.getCredentialStatus(
          this.requireUserId(userId),
        ),
      ),
    };
  }

  async prepare(input: Record<string, unknown>, userId: string | null) {
    this.requireEmptyInput(input);
    return {
      ...(await this.deps.credentialSetup.prepare(this.requireUserId(userId))),
      requiredFields: X_OWN_KEY_REQUIRED_FIELDS,
      optionalFields: X_DEVELOPER_CREDENTIAL_FIELDS.filter(
        (field) =>
          !X_OWN_KEY_REQUIRED_FIELDS.some(
            (requiredField) => requiredField === field,
          ),
      ),
    };
  }

  async save(params: {
    input: Record<string, unknown>;
    userId: string | null;
    saveCredentials: (
      input: Extract<ManageXDeveloperCredentialsInput, { action: "save" }>,
    ) => Promise<ManageXDeveloperCredentialsOutput>;
  }) {
    const { input, userId, saveCredentials } = params;
    const parsed = X_CREDENTIAL_SETUP_SAVE_SCHEMA.safeParse(input);
    if (!parsed.success) {
      throw badRequest(
        "Only setupToken and encryptedCredentials are accepted. Never send plaintext X keys through MCP.",
      );
    }
    const credentials = X_CREDENTIAL_SETUP_CREDENTIALS_SCHEMA.safeParse(
      await this.deps.credentialSetup.decrypt(
        this.requireUserId(userId),
        parsed.data,
      ),
    );
    if (!credentials.success) {
      throw badRequest(
        "The encrypted payload must contain the API key, API key secret, access token and access token secret from one X app.",
      );
    }
    try {
      const result = await saveCredentials({
        action: "save",
        credentials: {
          ...createEmptyXDeveloperCredentials(),
          ...credentials.data,
        },
      });
      return { credential: safeStatus(result.credential) };
    } catch {
      throw badRequest(
        "X credentials could not be validated or saved. Check the app permissions and that all four required keys belong to the intended X app and account. Credentials cannot be read back.",
      );
    }
  }
}
