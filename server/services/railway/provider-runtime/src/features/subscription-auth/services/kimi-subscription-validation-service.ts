import type {
  SubscriptionConnectionValidationServiceInterface,
  SubscriptionValidationInput,
} from "./types";

/** Uses the authenticated account endpoint used by the pinned Kimi CLI. */
export class KimiSubscriptionValidationService implements SubscriptionConnectionValidationServiceInterface {
  async validate(params: SubscriptionValidationInput): Promise<void> {
    const bundle = JSON.parse(params.credential) as {
      files?: Array<{ path: string; content: string }>;
    };
    const file = bundle.files?.find(
      (entry) => entry.path === "credentials/kimi-code.json",
    );
    const token = file
      ? JSON.parse(Buffer.from(file.content, "base64").toString()).access_token
      : undefined;
    if (typeof token !== "string" || !token)
      throw new Error("Kimi connection requires authentication");
    const response = await fetch("https://api.kimi.com/coding/v1/me", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.any([
        AbortSignal.timeout(15_000),
        ...(params.signal ? [params.signal] : []),
      ]),
      redirect: "error",
    });
    if (response.status === 401)
      throw new Error("Kimi connection requires authentication");
    if (!response.ok)
      throw new Error(
        `Kimi connection validation failed (HTTP ${response.status})`,
      );
    const profile = (await response.json()) as { user_id?: unknown };
    if (typeof profile.user_id !== "string" || !profile.user_id)
      throw new Error("Kimi returned an invalid account response");
  }
}
