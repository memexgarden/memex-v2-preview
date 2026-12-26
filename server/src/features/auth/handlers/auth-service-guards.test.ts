/**
 * Backend entry (crafted requests): Memex Auth refuses admin calls without the
 * service credential and refuses provider callbacks without a started sign-in
 * (coverage-plan/backend-only.md, auth service: admin-users-endpoint-guarded,
 * callback-requires-started-sign-in).
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it, onTestFinished } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";

async function authUsersWithEmail(backend: TestBackend, email: string) {
  const { rows } = await backend.db.query<{ count: number }>(
    'select count(*)::int as count from memex_auth."user" where email = $1',
    [email],
  );
  return rows[0]!.count;
}

/** Other test files start sessions on the same backend at the same time. */
async function sessionsOfUserAgent(backend: TestBackend, userAgent: string) {
  const { rows } = await backend.db.query<{ count: number }>(
    'select count(*)::int as count from memex_auth.session where "userAgent" = $1',
    [userAgent],
  );
  return rows[0]!.count;
}

describe("Memex Auth guards", () => {
  it("the admin users route refuses callers without the service credential", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const email = `backend-crafted-${randomBytes(6).toString("hex")}@testing.memex.garden`;
    const adminUsers = `${backend.stack.authApiUrl}/admin/users`;
    const callers: { label: string; headers: Record<string, string> }[] = [
      { label: "no key", headers: {} },
      {
        label: "publishable key",
        headers: {
          "x-memex-key": backend.stack.publishableKey,
          authorization: `Bearer ${backend.stack.publishableKey}`,
        },
      },
      {
        label: "user session",
        headers: {
          "x-memex-key": backend.stack.publishableKey,
          authorization: `Bearer ${user.accessToken}`,
        },
      },
    ];

    for (const caller of callers) {
      const create = await fetch(adminUsers, {
        method: "POST",
        headers: {
          ...caller.headers,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          email,
          password: `Be-${randomBytes(12).toString("base64url")}`,
          email_confirm: true,
        }),
      });
      expect({ caller: caller.label, status: create.status }).toEqual({
        caller: caller.label,
        status: expect.toSatisfy(
          (status: number) => status === 401 || status === 403,
        ),
      });

      const list = await fetch(`${adminUsers}?page=1&per_page=50`, {
        headers: caller.headers,
      });
      expect({ caller: caller.label, status: list.status }).toEqual({
        caller: caller.label,
        status: expect.toSatisfy(
          (status: number) => status === 401 || status === 403,
        ),
      });
      expect(await list.text()).not.toContain(user.email);

      const remove = await fetch(`${adminUsers}/${user.id}`, {
        method: "DELETE",
        headers: caller.headers,
      });
      expect({ caller: caller.label, status: remove.status }).toEqual({
        caller: caller.label,
        status: expect.toSatisfy(
          (status: number) => status === 401 || status === 403,
        ),
      });
    }

    expect(await authUsersWithEmail(backend, email)).toBe(0);
    expect(await authUsersWithEmail(backend, user.email)).toBe(1);
  });

  it("the provider callback and the code exchange refuse requests without a started sign-in", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const userAgent = `backend-crafted-${randomBytes(6).toString("hex")}`;

    const callback = await fetch(
      `${backend.stack.authApiUrl}/callback?state=${randomBytes(24).toString("base64url")}&code=${randomBytes(24).toString("base64url")}`,
      { redirect: "manual", headers: { "user-agent": userAgent } },
    );
    expect(callback.status).toBeGreaterThanOrEqual(400);
    expect(callback.headers.get("set-cookie") ?? "").not.toMatch(/session/i);

    const exchange = await fetch(
      `${backend.stack.authApiUrl}/token?grant_type=pkce`,
      {
        method: "POST",
        headers: {
          "x-memex-key": backend.stack.publishableKey,
          "content-type": "application/json",
          "user-agent": userAgent,
        },
        body: JSON.stringify({
          auth_code: randomBytes(32).toString("base64url"),
          code_verifier: randomBytes(48).toString("base64url"),
        }),
      },
    );
    expect(exchange.status).toBe(401);
    const body = (await exchange.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty("access_token");

    expect(await sessionsOfUserAgent(backend, userAgent)).toBe(0);

    // A real sign-in shows that the count above finds a started session.
    const signIn = await fetch(
      `${backend.stack.authApiUrl}/token?grant_type=password`,
      {
        method: "POST",
        headers: {
          "x-memex-key": backend.stack.publishableKey,
          "content-type": "application/json",
          "user-agent": userAgent,
        },
        body: JSON.stringify({ email: user.email, password: user.password }),
      },
    );
    expect(signIn.status).toBe(200);
    expect(await sessionsOfUserAgent(backend, userAgent)).toBe(1);
  });
});
