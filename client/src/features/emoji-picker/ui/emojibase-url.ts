import { getFunctionsUrl } from '@/setup/api-url'

export function getEmojiDataBaseUrl(): string {
    return `${getFunctionsUrl().replace(/\/$/, '')}/emoji-data`
}
