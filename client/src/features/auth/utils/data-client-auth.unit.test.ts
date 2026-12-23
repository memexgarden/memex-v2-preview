import { expect, test } from "vitest";
import type { MemexAuthClientServiceInterface } from "../services/types";
import { attachMemexAuthClient, authForDataClient } from "./data-client-auth";

test("finds the auth client of each data client", () => {
  const [first, second] = [{}, {}];
  const auth = {} as MemexAuthClientServiceInterface;
  attachMemexAuthClient(first, auth);

  expect(authForDataClient(first)).toBe(auth);
  expect(() => authForDataClient(second)).toThrow(
    "This data client has no Memex auth session store.",
  );
});
