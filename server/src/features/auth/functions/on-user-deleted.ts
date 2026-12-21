import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'

export async function onUserDeleted(
    payload: { old_record?: { id?: string }; record?: { id?: string } },
    deps: WrapperDeps,
): Promise<void> {
    const { storage } = deps
    const userId = payload?.old_record?.id || payload?.record?.id

    if (!userId) {
        return
    }

    // We only care about cleaning up anonymous users if we want to be specific,
    // but usually we want to clean up ANY deleted user's data.
    // The storage module should have a method to delete all data for a user.
    try {
        await storage.user.deleteUserData(userId)
    } catch (error) {
        console.error(`Error deleting data for user ${userId}:`, error)
        throw error
    }
}

export const onUserDeletedOptions: WrapperOptions = {}
