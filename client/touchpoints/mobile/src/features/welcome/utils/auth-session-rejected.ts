/**
 * The server refused the stored session. Unlike a failed request, a retry
 * cannot succeed until the person signs in again.
 */
export class AuthSessionRejected extends Error {
  constructor() {
    super("Your sign-in has expired. Please sign in again.");
    this.name = "AuthSessionRejected";
  }
}
