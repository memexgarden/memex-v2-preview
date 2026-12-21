import type { User } from '@supabase/supabase-js'
import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'

export async function cleanupAnonymousUsers(
    _payload: unknown,
    deps: WrapperDeps,
): Promise<{ totalDeleted: number }> {
    const { authAdmin } = deps.services
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)

    let totalDeleted = 0
    let page = 1

    while (true) {
        const { users, error } = await authAdmin.listUsers({
            page,
            perPage: 1000,
        })

        if (error || !users || users.length === 0) break

        const anonymousUsersToDelete = users.filter(
            (user: User) =>
                user.app_metadata?.provider === 'anonymous' &&
                user.last_sign_in_at &&
                new Date(user.last_sign_in_at) < twoHoursAgo,
        )

        for (const user of anonymousUsersToDelete) {
            await authAdmin.deleteUser(user.id)
            totalDeleted++
        }

        if (users.length < 1000) break
        page++
    }

    return { totalDeleted }
}

export const cleanupAnonymousUsersOptions: WrapperOptions = {}
