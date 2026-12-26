import { XOwnKeysUnavailableError } from "../../twitter/types";
import { XSyncApiError } from "./x-sync-api-error";

/** The user's sign-in or keys are missing or belong to another X account. */
export class XSyncCredentialsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XSyncCredentialsError";
  }
}

/** Only these failures turn X sync off. Limits and outages end by themselves. */
export function isCredentialsFailure(error: unknown): boolean {
  if (error instanceof XSyncApiError) {
    return error.credentialsRejected;
  }
  if (error instanceof XOwnKeysUnavailableError) {
    // Without a status the saved keys are incomplete or marked invalid. With
    // one, X answered: it sends 403 with code 99 for a wrong key and secret.
    return (
      error.status === undefined || error.status === 401 || error.status === 403
    );
  }
  return error instanceof XSyncCredentialsError;
}
