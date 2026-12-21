export interface FeaturebaseContact {
    userId: string
    email: string
    name: string | null
    profilePicture: string | null
    subscribedToChangelog: boolean
}

export interface FeaturebaseServiceInterface {
    /** Creates the contact, or updates the one with the same user id or email. */
    upsertContact(contact: FeaturebaseContact): Promise<void>
}

// The version whose contact reference this request follows:
// https://help.featurebase.app/api-reference/contacts/upsert-contact
const FEATUREBASE_API_VERSION = '2026-08-19.orbit'

export class FeaturebaseService implements FeaturebaseServiceInterface {
    constructor(private config: { apiKey: string }) {}

    async upsertContact(contact: FeaturebaseContact): Promise<void> {
        if (!this.config.apiKey) {
            throw new Error('FEATUREBASE_API_KEY is not configured')
        }

        const response = await fetch('https://do.featurebase.app/v2/contacts', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${this.config.apiKey}`,
                'Content-Type': 'application/json',
                'Featurebase-Version': FEATUREBASE_API_VERSION,
            },
            body: JSON.stringify({
                userId: contact.userId,
                email: contact.email,
                ...(contact.name ? { name: contact.name } : {}),
                ...(contact.profilePicture
                    ? { profilePicture: contact.profilePicture }
                    : {}),
                subscribedToChangelog: contact.subscribedToChangelog,
            }),
        })
        if (!response.ok) {
            throw new Error(
                `Featurebase contact upsert failed (${response.status}): ${await response.text()}`,
            )
        }
    }
}
