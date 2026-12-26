import { describe, expect, it, vi } from "vitest";
import type { AiRuntimeConnection } from "../../core/types";
import { ConnectionValidationLogic } from "./connection-validation-logic";
import { ProviderConnectionsLogic } from "./provider-connections-logic";
import { Effect } from "effect";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

const connected = {
  id: "connection-1",
  userId: "user-1",
  provider: "claude",
  authMode: "api_key",
  status: "connected",
} as AiRuntimeConnection;

describe("a connection that becomes connected", () => {
  it.each([
    ["requires_reauthentication", 1],
    ["connected", 0],
  ])("is reported after validation from status %s", async (status, times) => {
    const onConnected = vi.fn();
    const logic = new ConnectionValidationLogic({
      storage: {
        getConnectionCredential: () =>
          Effect.succeed({
            connection: { ...connected, status },
            credential: "key",
            credentialIv: "iv",
          }),
        setConnectionValidation: () => Effect.succeed(connected),
      },
      validateApiKey: () => Effect.succeed("key"),
      onConnected,
    } as unknown as ConstructorParameters<typeof ConnectionValidationLogic>[0]);

    expect(
      await runRuntimeEffect(logic.validate("user-1", "connection-1")),
    ).toBe(connected);

    expect(onConnected.mock.calls).toEqual(
      Array.from({ length: times }, () => [connected]),
    );
  });

  it("is not reported when the provider rejects the key", async () => {
    const onConnected = vi.fn();
    const logic = new ConnectionValidationLogic({
      storage: {
        getConnectionCredential: () =>
          Effect.succeed({
            connection: { ...connected, status: "error" },
            credential: "key",
            credentialIv: "iv",
          }),
        setConnectionValidation: () => Effect.succeed(connected),
      },
      validateApiKey: () =>
        Effect.fail(new Error("claude rejected the supplied API key")),
      onConnected,
    } as unknown as ConstructorParameters<typeof ConnectionValidationLogic>[0]);

    await expect(
      runRuntimeEffect(logic.validate("user-1", "connection-1")),
    ).rejects.toThrow("rejected");
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("is reported when the user adds an API key", async () => {
    const onConnected = vi.fn();
    const logic = new ProviderConnectionsLogic({
      storage: { createConnection: () => Effect.succeed(connected) },
      validateApiKey: () => Effect.succeed("key"),
      capabilities: () => ({}),
      initializeModels: () => undefined,
      onConnected,
    } as unknown as ConstructorParameters<typeof ProviderConnectionsLogic>[0]);

    await runRuntimeEffect(
      logic.connectApiKey({
        userId: "user-1",
        provider: "claude",
        apiKey: "key",
      }),
    );

    expect(onConnected.mock.calls).toEqual([[connected]]);
  });
});
