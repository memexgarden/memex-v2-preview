import { Effect } from "effect";
import type { ClaudeIdentity, ClaudeIdentityServiceInterface } from "../types";
import { readProviderAccount } from "../utils/read-provider-account";

const PROFILE_URL = "https://api.anthropic.com/api/oauth/profile";

interface ClaudeProfile {
  account?: {
    uuid?: unknown;
    email?: unknown;
    display_name?: unknown;
    full_name?: unknown;
  };
}

function readAccessToken(credential: string): string {
  // The credential bundle comes from an empty, isolated home populated by
  // the official Claude CLI during the login ceremony we just started.
  const bundle = JSON.parse(credential);
  const file = bundle.files?.find(
    (entry: { path: string }) => entry.path === ".credentials.json",
  );
  if (!file) throw new Error("Claude login did not produce credentials");

  const credentials = JSON.parse(
    Buffer.from(file.content, "base64").toString(),
  );
  const oauth = credentials.claudeAiOauth;
  if (
    typeof oauth?.accessToken !== "string" ||
    !oauth.accessToken ||
    typeof oauth.expiresAt !== "number" ||
    oauth.expiresAt <= Date.now() ||
    !Array.isArray(oauth.scopes) ||
    !oauth.scopes.includes("user:profile")
  ) {
    throw new Error("Claude login credentials cannot prove identity");
  }
  return oauth.accessToken;
}

function readIdentity(profile: ClaudeProfile): ClaudeIdentity {
  const subject = profile.account?.uuid;
  if (
    typeof subject !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      subject,
    )
  ) {
    throw new Error("Claude account returned an invalid identity");
  }

  const email =
    typeof profile.account?.email === "string" &&
    profile.account.email.length <= 320
      ? profile.account.email.trim()
      : null;
  const name = profile.account?.display_name ?? profile.account?.full_name;
  return {
    subject: subject.toLowerCase(),
    email: email || null,
    // The fresh OAuth profile response is authoritative for the email
    // bound to the authenticated Claude account.
    emailVerified: Boolean(email),
    name: typeof name === "string" && name.length <= 200 ? name : null,
  };
}

export class ClaudeIdentityService implements ClaudeIdentityServiceInterface {
  verifyLogin(credential: string): Effect.Effect<ClaudeIdentity, unknown> {
    return Effect.gen(function* () {
      const token = yield* Effect.try({
        try: () => readAccessToken(credential),
        catch: (error) => error,
      });
      const profile = yield* readProviderAccount({
        url: PROFILE_URL,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
        },
        refused: "Claude account identity could not be verified",
      });
      return yield* Effect.try({
        try: () => readIdentity(profile as ClaudeProfile),
        catch: (error) => error,
      });
    });
  }
}
