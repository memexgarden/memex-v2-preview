import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  buildSlotOwner,
  resolveSharedCheckSlotConfig,
} from "./checks/shared-check-slot.mjs";

const GIB = 1024 ** 3;

test("defaults to the shared dev-slots heavy pool with hardware RAM limit", () => {
  const config = resolveSharedCheckSlotConfig(
    {},
    { totalMemBytes: 36 * GIB, platform: "darwin" },
  );
  assert.equal(config.slotRoot, "/tmp/dev-slots/heavy");
  assert.equal(config.slotLimit, 1);
  assert.equal(config.sharedWithDevSlot, true);
  assert.equal(config.isHeldByParent, false);
  assert.equal(config.slotDirName(0), "slot-0");
  assert.equal(config.workerHeldPools, "heavy");
});

test("honors DEV_SLOT_ROOT, DEV_SLOT_HEAVY_LIMIT, and DEV_SLOT_HELD_POOLS", () => {
  const config = resolveSharedCheckSlotConfig(
    {
      DEV_SLOT_ROOT: "/custom/slots",
      DEV_SLOT_HEAVY_LIMIT: "2",
      DEV_SLOT_HELD_POOLS: "bench,heavy",
    },
    { totalMemBytes: 36 * GIB, platform: "darwin" },
  );
  assert.equal(config.slotRoot, path.resolve("/custom/slots/heavy"));
  assert.equal(config.slotLimit, 2);
  assert.equal(config.isHeldByParent, true);
  assert.equal(config.workerHeldPools, "bench,heavy");
});

test("preserves isolated MEMEX_HEAVY_CHECK_SLOT_ROOT layout and override", () => {
  const config = resolveSharedCheckSlotConfig(
    {
      MEMEX_HEAVY_CHECK_SLOT_ROOT: "/tmp/custom-memex-slots",
      MEMEX_HEAVY_CHECK_CONCURRENCY: "4",
      DEV_SLOT_HELD_POOLS: "heavy",
    },
    { totalMemBytes: 36 * GIB, platform: "darwin" },
  );
  assert.equal(config.slotRoot, path.resolve("/tmp/custom-memex-slots"));
  assert.equal(config.slotLimit, 4);
  assert.equal(config.sharedWithDevSlot, false);
  assert.equal(config.isHeldByParent, false);
  assert.equal(config.slotDirName(0), "0");
});

test("honors DEV_SLOT_BYPASS when using the shared dev-slots pool", () => {
  const shared = resolveSharedCheckSlotConfig(
    { DEV_SLOT_BYPASS: "1" },
    { totalMemBytes: 36 * GIB, platform: "darwin" },
  );
  assert.equal(shared.isHeldByParent, true);

  const isolated = resolveSharedCheckSlotConfig(
    {
      DEV_SLOT_BYPASS: "1",
      MEMEX_HEAVY_CHECK_SLOT_ROOT: "/tmp/custom-memex-slots",
    },
    { totalMemBytes: 36 * GIB, platform: "darwin" },
  );
  assert.equal(isolated.isHeldByParent, false);
});

test("buildSlotOwner produces a dev-slot compatible owner record", () => {
  const owner = buildSlotOwner({
    pid: 1234,
    name: "lint",
    runId: "run-1",
    cwd: "/repo",
    command: "oxlint",
  });
  assert.equal(owner.pid, 1234);
  assert.equal(owner.pool, "heavy");
  assert.equal(owner.cwd, "/repo");
  assert.equal(owner.command, "oxlint");
  assert.equal(owner.name, "lint");
  assert.equal(owner.runId, "run-1");
  assert.equal(typeof owner.acquiredAt, "number");
});
