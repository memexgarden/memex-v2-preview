import type { CommonClientServiceDeps } from "@/features/core/live/services/types";
import type { PermissionsServiceInterface } from "./types";

interface Deps extends CommonClientServiceDeps {
  webExtAPIs: typeof chrome;
}

export class PermissionsService implements PermissionsServiceInterface {
  constructor(private readonly deps: Deps) {}

  async hasFullPageAccess(): Promise<boolean> {
    return this.deps.webExtAPIs.permissions.contains({
      origins: ["<all_urls>"],
    });
  }

  async hasScriptingAccess(): Promise<boolean> {
    return this.deps.webExtAPIs.permissions.contains({
      permissions: ["scripting"],
      origins: ["<all_urls>"],
    });
  }
}
