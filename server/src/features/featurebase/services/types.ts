export interface FeaturebaseServiceInterface {
  /** Creates the contact, or updates the one with the same user id or email. */
  upsertContact(contact: FeaturebaseContact): Promise<void>;
}

export interface FeaturebaseContact {
  userId: string;
  email: string;
  name: string | null;
  profilePicture: string | null;
  subscribedToChangelog: boolean;
}
