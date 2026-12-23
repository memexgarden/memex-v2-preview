const SIGNED_IN_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

export class SignedInCookieStorage {
  constructor(private readonly deps: { document: Document }) {}

  setSignedIn(signedIn: boolean): void {
    const { protocol } = this.deps.document.location;
    if (protocol !== "https:" && protocol !== "http:") {
      return;
    }

    const value = signedIn ? "1" : "";
    const maxAge = signedIn ? SIGNED_IN_COOKIE_MAX_AGE : 0;
    const secure = protocol === "https:" ? "; Secure" : "";
    this.deps.document.cookie = `memex_signed_in=${value}; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure}`;
  }
}
