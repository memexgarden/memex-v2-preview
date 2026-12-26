import { createClient } from "@supabase/supabase-js";
import { onTestFinished } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { TestBackend } from "./api";

interface RequestGate {
  ready: PromiseWithResolvers<AbortSignal | null | undefined>;
  release: PromiseWithResolvers<void>;
}

export function createGatedProfileStorage({
  backend,
  key,
  accessToken,
  heldCalls = [],
  unauthorizedCalls = [],
}: {
  backend: TestBackend;
  key: string;
  accessToken?: string;
  heldCalls?: number[];
  unauthorizedCalls?: number[];
}) {
  const held = new Set(heldCalls);
  const unauthorized = new Set(unauthorizedCalls);
  const gates = new Map<number, RequestGate>();
  for (const index of held) {
    gates.set(index, {
      ready: Promise.withResolvers<AbortSignal | null | undefined>(),
      release: Promise.withResolvers<void>(),
    });
  }
  const reads: string[] = [];
  const request = withMemexApiRequests(fetch, [backend.stack.baseUrl]);
  const client = createClient<CommonDatabase>(backend.stack.baseUrl, key, {
    ...(accessToken
      ? {
          accessToken: async () => accessToken,
        }
      : {}),
    global: {
      fetch: async (input, init) => {
        const index = reads.length;
        reads.push(String(input));
        let nextInit = init;
        if (unauthorized.has(index)) {
          const headers = new Headers(init?.headers);
          headers.set("authorization", "Bearer invalid-token");
          nextInit = { ...init, headers };
        }
        const gate = gates.get(index);
        if (!gate) return request(input, nextInit);
        // Hold the real response after PostgREST answers so the test can order completion.
        const response = await request(input, { ...nextInit, signal: null });
        gate.ready.resolve(init?.signal);
        await gate.release.promise;
        return response;
      },
    },
  });
  onTestFinished(() => {
    for (const gate of gates.values()) {
      gate.release.resolve();
    }
  });
  return {
    storage: client,
    reads,
    gate(index: number) {
      const entry = gates.get(index);
      if (!entry) throw new Error(`Missing gate for call ${index}`);
      return entry;
    },
  };
}
