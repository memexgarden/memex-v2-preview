import { afterEach, beforeEach, vi } from "vitest";
import {
  assertNoUnexpectedConsoleCalls,
  installExpectedConsoleCallTracker,
  installGlobalConsoleSuppression,
  resetExpectedConsoleTestState,
} from "@app/common/features/core/utils/expected-console";

installGlobalConsoleSuppression();

// The same limit as `expect.poll` in vitest.config.ts. Vitest has no setting
// for `vi.waitFor`, and its default of 1 second is too short for a busy runner.
const { waitFor } = vi;
vi.waitFor = (callback, options) =>
  waitFor(callback, options ?? { timeout: 4_000 });

beforeEach(() => {
  resetExpectedConsoleTestState();
  installExpectedConsoleCallTracker([
    {
      id: "app-startup-list-library-resources-auth-noise",
      method: "error",
      messageExact:
        "POST http://127.0.0.1:54321/rest/v1/rpc/list_library_resources 403 (Forbidden)",
      minCalls: 0,
    },
    {
      id: "app-startup-tags-plugin-auth-noise",
      method: "error",
      messageStartsWith: "Failed to initialize tags plugin",
      minCalls: 0,
    },
    {
      id: "app-legacy-tag-relationship-duplicate-noise",
      method: "error",
      messageExact:
        "POST http://127.0.0.1:54321/rest/v1/user_content_entity_tags?on_conflict=user_id%2Ctag_id%2Ccontent_entity_id 409 (Conflict)",
      minCalls: 0,
    },
  ]);
});

afterEach(() => {
  try {
    assertNoUnexpectedConsoleCalls();
  } finally {
    resetExpectedConsoleTestState();
  }
});
