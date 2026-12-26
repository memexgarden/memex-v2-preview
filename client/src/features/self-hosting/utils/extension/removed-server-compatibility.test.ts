/** The stored compatibility of a server that the user removes. */
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { MemexCompatibilityResponse } from "@app/common/features/self-hosting/utils/contracts";
import {
  LAB_ID,
  LAB_ORIGIN,
  TEAM_ID,
  TEAM_ORIGIN,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
  endExtensionLocks,
} from "./test-backend-profile-runtime";
import { EXTENSION_VERSION } from "./test-extension-browser";

const COMPATIBILITY_KEY = "memex-self-hosting:compatibility:v1";
const answer: MemexCompatibilityResponse = {
  status: "extension_update_required",
  blocked: true,
  componentToUpdate: "extension",
  message: "Update the extension.",
  clientVersion: EXTENSION_VERSION,
  serverVersion: "2.1.0",
  protocolVersion: 1,
  minExtensionVersion: "4.0.0",
  maxExtensionVersion: null,
  recommendedExtensionVersion: "4.0.0",
  compatibilityRecordId: "record",
};

let runtime: ReturnType<typeof createBackendProfileRuntime>;

beforeEach(async () => {
  runtime = createBackendProfileRuntime();
  runtime.startBackground();
  runtime.addServer(TEAM_ORIGIN, TEAM_ID);
  await runtime.command({ action: "add", origin: TEAM_ORIGIN });
});

afterEach(async () => {
  await endExtensionLocks();
  disposeBackendProfileRuntime();
});

it("forgets the answer of a server with its removal", async () => {
  runtime.addServer(LAB_ORIGIN, LAB_ID);
  await runtime.command({ action: "add", origin: LAB_ORIGIN });
  runtime.http.getCompatibility.mockReturnValue(Effect.succeed(answer));
  for (const profileId of [TEAM_ID, LAB_ID]) {
    await runtime.command({ action: "check-compatibility", profileId });
  }

  await runtime.command({ action: "remove", profileId: TEAM_ID });

  expect(runtime.browser.stored(COMPATIBILITY_KEY)).toEqual({
    [LAB_ID]: expect.objectContaining({ profileId: LAB_ID }),
  });
});

it("drops the answer of a server that the user removed meanwhile", async () => {
  const asked = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<MemexCompatibilityResponse>();
  runtime.http.getCompatibility.mockImplementation(() => {
    asked.resolve();
    return Effect.promise(() => reply.promise);
  });
  const checking = runtime.command({ action: "check-compatibility" });
  await asked.promise;

  await runtime.command({ action: "remove", profileId: TEAM_ID });
  reply.resolve(answer);
  await checking;

  expect(runtime.browser.stored(COMPATIBILITY_KEY) ?? {}).toEqual({});
});
