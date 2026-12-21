export type SignupAvatarAsset = {
  bytes: Uint8Array;
  contentType: string;
};

export type GoogleProviderTokenRefresh = {
  accessToken: string;
  refreshToken?: string;
};

export interface AuthServiceInterface {
  fetchSignupAvatar(sourceUrl: string): Promise<SignupAvatarAsset>;
  refreshGoogleProviderToken(
    refreshToken: string,
  ): Promise<GoogleProviderTokenRefresh>;
}

const SIGNUP_AVATAR_REQUEST_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
};

function normalizeImageContentType(contentType: string | null): string | null {
  const normalizedContentType = contentType
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();

  if (normalizedContentType === "image/png") {
    return "image/png";
  }
  if (
    normalizedContentType === "image/jpeg" ||
    normalizedContentType === "image/jpg"
  ) {
    return "image/jpeg";
  }
  if (normalizedContentType === "image/webp") {
    return "image/webp";
  }
  if (normalizedContentType === "image/gif") {
    return "image/gif";
  }

  return null;
}

export class AuthService implements AuthServiceInterface {
  constructor(
    private readonly fetchFn: typeof fetch,
    private readonly googleOAuthConfig: {
      clientId: string;
      clientSecret: string;
    } = { clientId: "", clientSecret: "" },
  ) {}

  async refreshGoogleProviderToken(
    refreshToken: string,
  ): Promise<GoogleProviderTokenRefresh> {
    const clientId = this.googleOAuthConfig.clientId.trim();
    const clientSecret = this.googleOAuthConfig.clientSecret.trim();
    if (!clientId || !clientSecret) {
      throw new Error(
        "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required for YouTube subscription sync",
      );
    }

    const response = await this.fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
    });
    const body = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      refresh_token?: unknown;
      error?: unknown;
      error_description?: unknown;
    } | null;
    if (!response.ok || typeof body?.access_token !== "string") {
      const reason =
        typeof body?.error_description === "string"
          ? body.error_description
          : typeof body?.error === "string"
            ? body.error
            : `HTTP ${response.status}`;
      throw new Error(`Google OAuth token refresh failed: ${reason}`);
    }

    return {
      accessToken: body.access_token,
      ...(typeof body.refresh_token === "string"
        ? { refreshToken: body.refresh_token }
        : {}),
    };
  }

  async fetchSignupAvatar(sourceUrl: string): Promise<SignupAvatarAsset> {
    const response = await this.fetchFn(sourceUrl, {
      headers: SIGNUP_AVATAR_REQUEST_HEADERS,
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch signup avatar: ${response.status}`);
    }

    const rawContentType = response.headers.get("content-type");
    const contentType = normalizeImageContentType(rawContentType);
    if (!contentType) {
      throw new Error(
        `Unsupported signup avatar content type: ${rawContentType ?? "unknown"}`,
      );
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0) {
      throw new Error("Signup avatar response was empty");
    }

    return { bytes, contentType };
  }
}
