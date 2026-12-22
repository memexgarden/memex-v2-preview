import type { Effect } from "effect";
import type {
  MemexServicesCredential,
  MemexServicesCredentialKind,
} from "@app/common/features/memex-services/contracts";

/** The stored memex.garden credential of this instance. */
export interface InstanceMemexServicesCredentials {
  readCredentialKind(): Effect.Effect<
    MemexServicesCredentialKind | null,
    unknown
  >;
  readCredential(): Effect.Effect<MemexServicesCredential | null, unknown>;
  saveCredential(
    credential: MemexServicesCredential,
  ): Effect.Effect<void, unknown>;
  removeCredential(): Effect.Effect<void, unknown>;
}
