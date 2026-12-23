import { expect, it } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { SettingsBackgroundEvent } from "./types";

it("does not follow a pending settings refresh into another account", async () => {
  const {
    modules: { settings },
    holdNext,
    switchTo,
    second,
  } = await setupSharedReadApp();
  const events: SettingsBackgroundEvent[] = [];
  settings.events.listen((event) => {
    events.push(event);
  });
  const gate = holdNext("memex_get_current_user_settings");
  const first = settings.refreshSettings();
  await gate.reached;
  const next = settings.refreshSettings({ afterPending: true });
  await switchTo(second);
  gate.release();
  const results = await Promise.allSettled([first, next]);
  for (const result of results)
    expect(result).toMatchObject({
      status: "rejected",
      reason: { message: "Authenticated user changed during settings refresh" },
    });
  expect(events).toHaveLength(0);
});

it("discards an obsolete refresh after switching accounts and returning", async () => {
  const {
    modules: { settings, auth },
    holdNext,
    switchTo,
    second,
    first,
  } = await setupSharedReadApp();
  const events: SettingsBackgroundEvent[] = [];
  settings.events.listen((event) => {
    events.push(event);
  });
  const gate = holdNext("memex_get_current_user_settings");
  const read = Promise.allSettled([settings.refreshSettings()]);
  await gate.reached;
  await switchTo(second);
  await settings.refreshSettings();
  await switchTo(first);
  await auth.refreshCurrentUser(false);
  const latest = await settings.refreshSettings();
  const before = events.length;
  gate.release();
  expect((await read)[0].status).toBe("rejected");
  expect(events).toHaveLength(before);
  expect(events.at(-1)).toMatchObject({
    type: "settingsChanged",
    userId: first.user.id,
    settings: latest,
  });
  const cached = await auth.readCachedCurrentUserForBoot();
  expect(cached?.id).toBe(first.user.id);
  expect(cached?.settings?.hideScrollbars).toEqual(latest.hideScrollbars);
});

it("discards a catalog read after cleanup and fetches again on restart", async () => {
  const {
    modules: { settings },
    holdNext,
    sql,
  } = await setupSharedReadApp();
  await settings.initialize();
  const gate = holdNext("list_available_openrouter_models");
  const read = Promise.allSettled([settings.fetchOpenRouterModels()]);
  await gate.reached;
  await settings.cleanup();
  expect((await read)[0].status).toBe("rejected");
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.openrouter_models(id,provider,name) values ('openai/gpt-4o','openai','GPT-4o') returning id",
  );
  await settings.initialize();
  gate.release();
  expect(await settings.fetchOpenRouterModels()).toContainEqual(
    expect.objectContaining({ id: rows[0].id }),
  );
});
