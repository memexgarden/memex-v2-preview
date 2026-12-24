import { expect, it, vi } from "vitest";
import { openPageHelper } from "./test-fixtures/page-helper-app";

it("stores a setting that the page helper changes", async () => {
  const page = await openPageHelper();

  await page.turnOffTooltip();

  expect(await page.isTooltipStoredAsOff(page.app.firstUser.id)).toBe(true);
  expect(page.failures).toEqual([]);
}, 30_000);

it("sends a queued change when the page helper closes during a save", async () => {
  const page = await openPageHelper();
  const save = page.holdNextSave();
  const first = page.chooseColor(2);
  const second = page.turnOffTooltip();
  await save.reached;

  await page.closePageTools();
  save.release();
  await Promise.all([first, second]);

  expect(await page.isTooltipStoredAsOff(page.app.firstUser.id)).toBe(true);
  expect(await page.getStoredColor(page.app.firstUser.id)).toBe(2);
  expect(page.failures).toEqual([]);
}, 30_000);

it("stores no change of the page helper for an account that it does not have yet", async () => {
  const page = await openPageHelper();
  const { firstUser, secondUser } = page.app;
  const deliverToPage = page.relay.holdMessagesToPage();
  await page.signInSecondAccount();
  await page.loadSettings();

  const save = page.turnOffTooltip();
  await new Promise((resolve) => setTimeout(resolve, 0));
  deliverToPage();
  await save;

  expect(await page.isTooltipStoredAsOff(firstUser.id)).toBe(false);
  expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(false);
  expect(page.failures).toEqual(["settings-earlier-account-failed"]);
  expect(page.helper.state.user?.id).toBe(secondUser.id);

  await vi.waitFor(async () => {
    await page.turnOffTooltip();
    expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(true);
  });
  expect(await page.isTooltipStoredAsOff(firstUser.id)).toBe(false);
}, 30_000);

it("does not store a queued change of a closed page helper for the next account", async () => {
  const page = await openPageHelper();
  const { secondUser } = page.app;
  const save = page.holdNextSave();
  const first = page.chooseColor(2);
  const second = page.turnOffTooltip();
  await save.reached;

  await page.closePageTools();
  await page.signInSecondAccount();
  await page.loadSettings();
  save.release();
  await Promise.allSettled([first, second]);

  expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(false);
  expect(await page.getStoredColor(secondUser.id)).not.toBe(2);
  expect(page.failures).toContain("mobile-sidebar:push-account");
}, 30_000);

it("does not store the settings of the earlier account with a change of the next one", async () => {
  const page = await openPageHelper();
  const { secondUser } = page.app;
  await page.turnOffTooltip();
  await page.signInSecondAccount();
  await vi.waitFor(() =>
    expect(page.helper.state.user?.id).toBe(secondUser.id),
  );
  const deliverToPage = page.relay.holdMessagesToPage();
  await page.loadSettings();

  const save = page.chooseColor(2).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  deliverToPage();
  await save;

  expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(false);
  await page.chooseColor(2);
  expect(await page.getStoredColor(secondUser.id)).toBe(2);
  expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(false);
}, 30_000);

it("stores a change that arrives while the app sends the same account again", async () => {
  const page = await openPageHelper();
  const deliverToPage = page.relay.holdMessagesToPage();
  const push = page.bridge.pushInitialState();

  const save = page.turnOffTooltip();
  await new Promise((resolve) => setTimeout(resolve, 0));
  deliverToPage();
  await Promise.all([push, save]);

  expect(await page.isTooltipStoredAsOff(page.app.firstUser.id)).toBe(true);
  expect(page.failures).toEqual([]);
}, 30_000);
