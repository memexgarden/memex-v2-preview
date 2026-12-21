export interface AirtableUser {
    email: string
    name?: string | null
    type: string[]
    memexUserId?: string
}

export interface AirtableServiceInterface {
    createOrUpdateUser(user: AirtableUser): Promise<void>
}
