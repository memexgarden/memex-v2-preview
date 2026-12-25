import { Effect } from "effect";
import { attempt } from "../utils/attempt";
import type { ExtensionPermissionsServiceInterface } from "./types";

export class ChromeExtensionPermissionsService implements ExtensionPermissionsServiceInterface {
  constructor(
    private readonly deps: {
      permissions: Pick<typeof chrome.permissions, "remove">;
    },
  ) {}

  removeOrigins(origins: string[]): Effect.Effect<void, unknown> {
    return attempt(() => this.deps.permissions.remove({ origins })).pipe(
      Effect.asVoid,
    );
  }
}
