// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  X_SYNC_IMPORT_FEEDS,
  type XSyncStatus,
} from "@app/common/features/x-sync/types";
import { X_SYNC_IMPORT_FEED_LABELS } from "../constants";
import type { SettingsPageProps } from "./types";
import { XSyncRows } from "./x-sync-rows";

afterEach(cleanup);

const CONNECTED: XSyncStatus = {
  connected: true,
  enabled: true,
  authMode: "own_keys",
  xUsername: "memex",
  status: "connected",
  pausedAt: null,
  lastSuccessAt: null,
  lastErrorMessage: null,
  importState: {},
  canImport: true,
};

function renderRows(state: Partial<SettingsPageProps["state"]> = {}) {
  const logic = {
    connectXSync: vi.fn(async () => undefined),
    connectXSyncWithOwnKeys: vi.fn(async () => undefined),
    disconnectXSync: vi.fn(async () => undefined),
    loadXSyncImportEstimate: vi.fn(async () => undefined),
    startXSyncImport: vi.fn(async () => undefined),
  };
  render(
    <XSyncRows
      logic={logic as unknown as SettingsPageProps["logic"]}
      state={
        {
          xSyncStatus: null,
          xSyncEstimate: null,
          xSyncState: "pristine",
          xSyncError: null,
          ...state,
        } as SettingsPageProps["state"]
      }
    />,
  );
  const buttons = () =>
    screen.queryAllByRole("button").map((button) => button.textContent);
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  return { logic, buttons, click };
}

describe("XSyncRows", () => {
  it("offers both ways to connect", () => {
    const { logic, buttons, click } = renderRows();

    expect(buttons()).toEqual(["Connect X", "Use my own X keys"]);
    click("Connect X");
    click("Use my own X keys");
    expect(logic.connectXSync).toHaveBeenCalledTimes(1);
    expect(logic.connectXSyncWithOwnKeys).toHaveBeenCalledTimes(1);
  });

  it("shows the account and its actions", () => {
    const { logic, buttons, click } = renderRows({ xSyncStatus: CONNECTED });

    expect(
      screen.getByText("Connected as @memex with your own X keys."),
    ).toBeTruthy();
    expect(buttons()).toEqual(["Disconnect X", "Estimate history import"]);
    click("Disconnect X");
    click("Estimate history import");
    expect(logic.disconnectXSync).toHaveBeenCalledTimes(1);
    expect(logic.loadXSyncImportEstimate).toHaveBeenCalledTimes(1);
  });

  it("starts an import of every feed from the estimate", () => {
    const { logic, click } = renderRows({
      xSyncStatus: CONNECTED,
      xSyncEstimate: {
        items: [
          {
            feed: "bookmark",
            count: 800,
            isUpperLimit: true,
            xCostUsd: 4,
            memexCredits: 80,
          },
        ],
      },
    });

    expect(
      screen.getByText(/up to 800 items, up to \$4\.00 on your X bill/),
    ).toBeTruthy();
    click("Start import");
    expect(logic.startXSyncImport).toHaveBeenCalledWith([
      ...X_SYNC_IMPORT_FEEDS,
    ]);
  });

  it("shows the state of each import and the last error", () => {
    renderRows({
      xSyncStatus: {
        ...CONNECTED,
        lastErrorMessage: "Reconnect X",
        importState: {
          like: { status: "failed", processedCount: 12, errorMessage: "limit" },
        },
      },
    });

    expect(screen.getByText("Reconnect X")).toBeTruthy();
    expect(screen.getByText(X_SYNC_IMPORT_FEED_LABELS.like)).toBeTruthy();
    expect(screen.getByText("failed, 12 items (limit)")).toBeTruthy();
  });

  it("shows that sync is off and why, and offers a reconnect", () => {
    const off = {
      ...CONNECTED,
      enabled: false,
      canImport: false,
      lastErrorMessage: "X rejected your API key and secret (403)",
    };
    const own = renderRows({ xSyncStatus: off });

    expect(
      screen.getByText(
        "X sync for @memex is off. Reconnect X to turn it on again.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(off.lastErrorMessage)).toBeTruthy();
    expect(own.buttons()).toEqual(["Reconnect X", "Disconnect X"]);
    own.click("Reconnect X");
    expect(own.logic.connectXSyncWithOwnKeys).toHaveBeenCalledTimes(1);
    cleanup();

    const memex = renderRows({ xSyncStatus: { ...off, authMode: "memex" } });
    memex.click("Reconnect X");
    expect(memex.logic.connectXSync).toHaveBeenCalledTimes(1);
  });

  it("continues only the failed import", () => {
    const { logic, click } = renderRows({
      xSyncStatus: {
        ...CONNECTED,
        importState: {
          like: { status: "failed", processedCount: 12 },
          post: { status: "completed", processedCount: 3 },
        },
      },
    });

    click(`Continue import: ${X_SYNC_IMPORT_FEED_LABELS.like}`);
    expect(logic.startXSyncImport).toHaveBeenCalledWith(["like"]);
    expect(screen.getAllByText("Continue import")).toHaveLength(1);
  });

  it("disables the actions while one runs", () => {
    renderRows({ xSyncStatus: CONNECTED, xSyncState: "running" });

    for (const button of screen.getAllByRole("button")) {
      expect(button.hasAttribute("disabled")).toBe(true);
    }
  });
});
