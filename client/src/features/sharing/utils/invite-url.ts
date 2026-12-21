import { getMemexUrl } from '@/utils/memex-url-utils'

export function buildInvitePath(key: string): string {
    return `/invite?key=${encodeURIComponent(key)}`
}

export function buildPublicInviteUrl(key: string): string {
    return getMemexUrl(buildInvitePath(key))
}
