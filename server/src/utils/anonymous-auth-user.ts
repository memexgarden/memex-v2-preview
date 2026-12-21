import type { User } from '@supabase/supabase-js'

export function isAnonymousAuthUser(user: User): boolean {
    return (
        user.is_anonymous === true ||
        user.app_metadata?.provider === 'anonymous'
    )
}
