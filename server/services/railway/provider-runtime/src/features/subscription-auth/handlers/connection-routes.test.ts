import { expect, it } from "vitest";
import { callRoute } from "../../core/utils/request-test-helpers";
import { handleConnectionRequest } from "./connection-routes";

it("refuses to cancel a login that is already saving its credential", async () => {
  const cancel = (cancelled: boolean) =>
    callRoute(
      (request) =>
        handleConnectionRequest(
          {
            subscriptionAuth: { cancel: () => cancelled },
          } as unknown as Parameters<typeof handleConnectionRequest>[0],
          request,
        ),
      "POST",
      "/connections/subscription/login-1/cancel",
    );
  expect(await cancel(true)).toEqual({
    status: 200,
    body: { cancelled: true },
  });
  expect(await cancel(false)).toEqual({
    status: 409,
    body: { error: "Subscription login is saving credentials" },
  });
});
