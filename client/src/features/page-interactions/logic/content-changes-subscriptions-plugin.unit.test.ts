// @vitest-environment happy-dom
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import type { RealtimeClient, RealtimeChannel } from "@supabase/realtime-js";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import { attachMemexAuthClient } from "@/features/auth/utils/data-client-auth";
import type { MemexAuthClientServiceInterface } from "@/features/auth/services/types";
import { ContentChangesRealtimeService } from "../services/content-changes-realtime-service";
import type { PageInteractionsBackgroundDeps } from "../utils/operation-context";
import { ContentChangesSubscriptionsPlugin } from "./content-changes-subscriptions-plugin";
import type { PageInteractionsEvent } from "./types";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  vi.useFakeTimers();
  const errorHandling = new InMemoryErrorHandlingService();
  const userId = crypto.randomUUID();
  const events = new EventEmitter<PageInteractionsEvent>();
  const updates: PageInteractionsEvent[] = [];
  events.listen((event) => {
    updates.push(event);
  });
  const channels = new Set<RealtimeChannel>();
  const removed: RealtimeChannel[] = [];
  const status: ((status: string) => void)[] = [];
  const broadcasts: ((message: unknown) => void)[] = [];
  const realtime: Pick<RealtimeClient, "setAuth" | "channel"> = {
    setAuth: async () => {},
    channel() {
      const channel = {
        on(
          _type: string,
          _event: object,
          listener: (message: unknown) => void,
        ) {
          broadcasts.push(listener);
        },
        subscribe(listener: (status: string) => void) {
          status.push(listener);
          listener("SUBSCRIBED");
        },
      } as RealtimeChannel;
      channels.add(channel);
      return channel;
    },
  };
  const load = vi.fn(async () => realtime as RealtimeClient);
  const db: Partial<CommonDataClient> = {
    loadRealtime: load,
    removeChannel: async (channel: RealtimeChannel) => {
      channels.delete(channel);
      removed.push(channel);
      return "ok" as const;
    },
  };
  attachMemexAuthClient(db, {
    getSession: async () => ({
      user: { id: userId },
      access_token: crypto.randomUUID(),
    }),
  } as MemexAuthClientServiceInterface);
  const getCurrentUser = vi.fn(async () => ({
    uid: userId,
    isAnonymous: false,
    email: null,
    displayName: null,
    photoURL: null,
    created_at: null,
  }));
  const service = new ContentChangesRealtimeService({
    db: db as CommonDataClient,
    getServices: () => services as PageInteractionsBackgroundDeps["services"],
  });
  const auth: Pick<
    PageInteractionsBackgroundDeps["services"]["auth"],
    "getCurrentUser"
  > = { getCurrentUser };
  const services: Pick<
    PageInteractionsBackgroundDeps["services"],
    "auth" | "errorHandling" | "contentChangesRealtime"
  > = {
    auth: auth as PageInteractionsBackgroundDeps["services"]["auth"],
    errorHandling,
    contentChangesRealtime: service,
  };
  const plugin = new ContentChangesSubscriptionsPlugin({
    services: services as PageInteractionsBackgroundDeps["services"],
  } as PageInteractionsBackgroundDeps);
  const owner = new AbortController();
  const add = (subscriptionId: string, rpcSignal?: AbortSignal) =>
    plugin.addSubscription({
      subscriptionId,
      tabId: null,
      signal: owner.signal,
      rpcSignal,
      events,
    });
  onTestFinished(() => plugin.clear());
  return {
    plugin,
    add,
    owner,
    getCurrentUser,
    load,
    status,
    broadcasts,
    errors: errorHandling.errors,
    updates,
    channels,
    removed,
  };
}

it("releases the pending subscriber without waiting for a shared account read", async () => {
  const { plugin, getCurrentUser, add, channels } = setup();
  const pending = Promise.withResolvers<never>();
  getCurrentUser.mockReturnValueOnce(pending.promise);
  let settled = false;
  const first = add(crypto.randomUUID()).finally(() => {
    settled = true;
  });
  plugin.clear();
  await add(crypto.randomUUID());
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(true);
  pending.reject(new Error("Previous account read failed"));
  await first;
  expect(channels.size).toBe(1);
});

it("keeps a fresh join when a previous session fails after stop", async () => {
  const { plugin, load, add, channels, errors, removed } = setup();
  const pending = Promise.withResolvers<never>();
  load.mockReturnValueOnce(pending.promise);
  await add(crypto.randomUUID());
  plugin.clear();
  await add(crypto.randomUUID());
  await vi.advanceTimersByTimeAsync(0);
  pending.reject(new Error("Late join failure"));
  await vi.advanceTimersByTimeAsync(0);
  expect(errors).toEqual([]);
  expect(channels.size).toBe(1);
  plugin.clear();
  expect(removed).toHaveLength(1);
});

it("keeps the replacement channel if a join fails after a visibility rejoin", async () => {
  const { load, add, channels, errors, removed } = setup();
  const pending = Promise.withResolvers<never>();
  load.mockReturnValueOnce(pending.promise);
  await add(crypto.randomUUID());
  const visibility = vi.spyOn(document, "visibilityState", "get");
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(10_000);
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(channels.size).toBe(1);
  pending.reject(new Error("Old socket failed"));
  await vi.advanceTimersByTimeAsync(0);
  expect(removed).toHaveLength(0);
  expect(errors).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it("shares a channel, delivers once, and removes the last consumer's retry and batch", async () => {
  const {
    plugin,
    add,
    channels,
    status,
    broadcasts,
    removed,
    updates,
    errors,
  } = setup();
  const first = crypto.randomUUID();
  const last = crypto.randomUUID();
  await add(first);
  await add(last);
  await vi.advanceTimersByTimeAsync(0);
  plugin.removeSubscription(first);
  expect(channels.size).toBe(1);
  broadcasts[0]({ payload: { overflow: true } });
  expect(updates).toEqual([{ type: "contentEntitiesResyncRequired" }]);
  broadcasts[0]({ payload: { entityIds: [crypto.randomUUID()] } });
  status[0]("CHANNEL_ERROR");
  status[0]("CLOSED");
  expect(errors).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(2);
  plugin.removeSubscription(last);
  expect(vi.getTimerCount()).toBe(0);
  expect(removed).toHaveLength(1);
  broadcasts[0]({ payload: { overflow: true } });
  expect(updates).toHaveLength(1);
});

it("cancels one pending RPC without stopping an independent channel", async () => {
  const { add, channels, getCurrentUser, owner, removed } = setup();
  const pending = Promise.withResolvers<never>();
  const viewer = new AbortController();
  getCurrentUser.mockReturnValueOnce(pending.promise);
  const first = add(crypto.randomUUID(), viewer.signal);
  await add(crypto.randomUUID());
  viewer.abort();
  await first;
  expect(channels.size).toBe(1);
  owner.abort();
  expect(channels.size).toBe(0);
  expect(removed).toHaveLength(1);
});

it("reports the active join failure and rejoins after the retry delay", async () => {
  const { add, channels, load, errors } = setup();
  const failure = new Error("No connection");
  load.mockRejectedValueOnce(failure);
  await add(crypto.randomUUID());
  await vi.advanceTimersByTimeAsync(999);
  expect(errors).toEqual([failure]);
  expect(channels.size).toBe(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(channels.size).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});
