import type { BackendDatabaseClient } from "~/features/core/database/database";

export interface SharingInviteServiceInterface {
  sendInviteSignInOtp(params: {
    db: BackendDatabaseClient;
    email: string;
    emailRedirectTo: string;
  }): Promise<void>;
}
