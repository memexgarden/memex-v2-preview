/** What the extension's settings page asks the background to do. */
export const MEMEX_BACKEND_PROFILE_COMMAND =
  "MEMEX_BACKEND_PROFILE_COMMAND" as const;

export type MemexBackendProfileCommand =
  | { type: typeof MEMEX_BACKEND_PROFILE_COMMAND; action: "list" }
  | {
      type: typeof MEMEX_BACKEND_PROFILE_COMMAND;
      action: "add";
      origin: string;
    }
  | {
      type: typeof MEMEX_BACKEND_PROFILE_COMMAND;
      action: "switch";
      profileId: string;
    }
  | {
      type: typeof MEMEX_BACKEND_PROFILE_COMMAND;
      action: "remove";
      profileId: string;
    }
  | {
      type: typeof MEMEX_BACKEND_PROFILE_COMMAND;
      action: "begin-pairing";
      profileId: string;
    }
  | {
      type: typeof MEMEX_BACKEND_PROFILE_COMMAND;
      action: "check-compatibility";
      profileId?: string;
    }
  | {
      type: typeof MEMEX_BACKEND_PROFILE_COMMAND;
      action: "server-update-status";
    }
  | {
      type: typeof MEMEX_BACKEND_PROFILE_COMMAND;
      action: "request-server-update";
    };
