import type { Effect } from "effect";
import type {
  XCredentialSetupEnvelope,
  XCredentialSetupSaveInput,
} from "@app/common/features/twitter/utils/credential-setup";

export type {
  TwitterServiceInterface,
  TwitterBroadcast,
  TwitterRemoteImageAsset,
  TwitterAuthenticatedUserProfile,
} from "../types";

export interface XCredentialSetupServiceInterface {
  prepare(userId: string): Promise<XCredentialSetupEnvelope>;
  decrypt(
    userId: string,
    input: XCredentialSetupSaveInput,
  ): Effect.Effect<unknown, Error>;
}
