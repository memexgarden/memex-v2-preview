import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { AuthService } from "./auth-service";

function setup({
  respond,
  googleOAuth = { clientId: " client ", clientSecret: "secret" },
}: {
  respond: () => Response;
  googleOAuth?: { clientId: string; clientSecret: string };
}) {
  const requests: Request[] = [];
  const service = new AuthService({
    googleOAuth,
    fetch: async (input, init) => {
      requests.push(new Request(input, init));
      return respond();
    },
  });
  return { service, requests };
}

describe("AuthService", () => {
  it("refreshes a Google token with the configured client", async () => {
    const { service, requests } = setup({
      respond: () => Response.json({ access_token: "new-token" }),
    });

    expect(await service.refreshGoogleProviderToken("old-token")).toEqual({
      accessToken: "new-token",
    });
    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
      "POST https://oauth2.googleapis.com/token",
    ]);
    expect(
      Object.fromEntries(new URLSearchParams(await requests[0]!.text())),
    ).toEqual({
      client_id: "client",
      client_secret: "secret",
      grant_type: "refresh_token",
      refresh_token: "old-token",
    });
  });

  it("refuses a token refresh without a Google client, before a request", async () => {
    const { service, requests } = setup({
      respond: () => Response.json({}),
      googleOAuth: { clientId: "client", clientSecret: " " },
    });

    await expect(
      service.refreshGoogleProviderToken("old-token"),
    ).rejects.toThrow("GOOGLE_CLIENT_SECRET are required");
    expect(requests).toEqual([]);
  });

  it("loads a signup avatar, and refuses a file that is not an image", async () => {
    const replies = ["image/jpg; charset=binary", "text/html"];
    const { service, requests } = setup({
      respond: () =>
        new Response(new Uint8Array([1, 2]), {
          headers: { "content-type": replies.shift()! },
        }),
    });
    const url = "https://images.example.com/ada";

    expect(await Effect.runPromise(service.fetchSignupAvatar(url))).toEqual({
      bytes: new Uint8Array([1, 2]),
      contentType: "image/jpeg",
    });
    await expect(
      Effect.runPromise(service.fetchSignupAvatar(url)),
    ).rejects.toThrow("Unsupported signup avatar content type: text/html");
    expect(requests.map((request) => request.url)).toEqual([url, url]);
  });
});
