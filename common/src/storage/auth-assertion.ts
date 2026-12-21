export function assertAuthenticatedUserId(
    userId: string | null | undefined,
): string {
    if (!userId) {
        throw new Error('User is not authenticated')
    }
    return userId
}
