import { describe, expect, it } from "vitest";
import type { UserDoc } from "@app/common/features/users/types";
import { ErrorHandlingLogic } from "./error-handling-logic";
import type { SentryOperation } from "../services/types";

function setup({ isEnabled = true } = {}) {
  const sent: { operation: SentryOperation; user: UserDoc | null }[] = [];
  let paint = () => {};
  const logic = new ErrorHandlingLogic({
    service: {
      isEnabled: () => isEnabled,
      sendOperation: (operation, user) => sent.push({ operation, user }),
    },
    scheduleAfterFirstPaint: (listener) => {
      paint = listener;
    },
  });
  return { logic, sent, paint: () => paint() };
}

describe("ErrorHandlingLogic", () => {
  it("keeps reports until the first paint and sends them in order", () => {
    const { logic, sent, paint } = setup();
    const user = { id: "user-1" } as UserDoc;
    const error = new Error("boot failed");

    logic.captureError(error, { context: "boot", errorClass: "red" });
    logic.captureMessage("started", { context: "boot" });
    logic.setUser(user);
    expect(sent).toEqual([]);

    paint();
    expect(sent).toEqual([
      {
        operation: { type: "error", error, context: "boot", errorClass: "red" },
        user,
      },
      {
        operation: { type: "message", message: "started", context: "boot" },
        user,
      },
    ]);

    logic.captureMessage("later");
    expect(sent.at(-1)?.operation).toMatchObject({ message: "later" });
    expect(sent).toHaveLength(3);
  });

  it("keeps the newest 50 reports", () => {
    const { logic, sent, paint } = setup();
    for (let i = 0; i < 51; i += 1) logic.captureMessage(`message ${i}`);
    paint();
    expect(sent).toHaveLength(50);
    expect(sent[0]?.operation).toMatchObject({ message: "message 1" });
  });

  it("sends nothing when the service is off", () => {
    const { logic, sent, paint } = setup({ isEnabled: false });
    logic.captureMessage("before");
    paint();
    logic.captureMessage("after");
    expect(sent).toEqual([]);
  });
});
