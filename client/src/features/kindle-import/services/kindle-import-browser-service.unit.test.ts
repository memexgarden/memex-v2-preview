import { expect, it, vi } from "vitest";
import {
  createBrowserEvent,
  settled,
} from "@/features/onboarding/logic/test-onboarding-background-logic";
import { holdWakeEvent } from "@/features/web-extension-api/utils/wake-event";
import { KindleImportBrowserService } from "./kindle-import-browser-service";

it("runs the sync of the alarm that started the service worker, once", async () => {
  const onAlarm = createBrowserEvent();
  const service = new KindleImportBrowserService({
    webExtAPIs: { alarms: { onAlarm } } as unknown as typeof chrome,
    wakeEvents: { alarm: holdWakeEvent(onAlarm) },
  });
  await onAlarm.emit({ name: "memex-kindle-import-sync" });
  await onAlarm.emit({ name: "memex-save-outbox-retry" });

  const runSync = vi.fn();
  const stop = service.onAlarm("memex-kindle-import-sync", runSync);
  await settled();
  expect(runSync).toHaveBeenCalledTimes(1);

  await onAlarm.emit({ name: "memex-kindle-import-sync" });
  expect(runSync).toHaveBeenCalledTimes(2);

  stop();
  expect(onAlarm.listeners.size).toBe(0);
});
