import { describe, expect, it } from "vitest";
import type { FunctionHandlerDeps } from "../handlers/types";
import { createSharingRequestLogic } from "./request-logic-factories";

function requestOf(userId: string | null, owners: unknown[]) {
  return {
    userId,
    storage: {
      sharing: {
        deleteOwnedPublicSharedResource: async (input: {
          ownerUserId: string;
        }) => {
          owners.push(input.ownerUserId);
          return true;
        },
      },
    },
  } as unknown as FunctionHandlerDeps;
}

describe("request-scoped Logic", () => {
  it("acts as the user of the deps that the handler passes", async () => {
    const owners: unknown[] = [];
    const { createLogic } = createSharingRequestLogic();
    const first = await createLogic(requestOf("user-a", owners));
    const nested = await createLogic(requestOf("user-b", owners));

    await first.deleteSharedLibraryEntryLink({ sharedResourceId: "link" });
    await nested.deleteSharedLibraryEntryLink({ sharedResourceId: "link" });
    await first.deleteSharedLibraryEntryLink({ sharedResourceId: "link" });

    expect(owners).toEqual(["user-a", "user-b", "user-a"]);
  });

  it("keeps the sign-in check of the Logic", async () => {
    const owners: unknown[] = [];
    const logic = await createSharingRequestLogic().createLogic(
      requestOf(null, owners),
    );

    await expect(
      logic.deleteSharedLibraryEntryLink({ sharedResourceId: "link" }),
    ).rejects.toThrow();
    expect(owners).toEqual([]);
  });
});
