export const ANONYMOUS_USER_COLOR_PALETTE = [
    '#2563EB',
    '#0891B2',
    '#059669',
    '#65A30D',
    '#CA8A04',
    '#EA580C',
    '#DC2626',
    '#DB2777',
    '#9333EA',
    '#4F46E5',
    '#0284C7',
    '#0D9488',
    '#16A34A',
    '#84CC16',
    '#EAB308',
    '#F97316',
    '#EF4444',
    '#EC4899',
    '#A855F7',
    '#6366F1',
    '#1D4ED8',
    '#0E7490',
    '#047857',
    '#4D7C0F',
    '#A16207',
    '#C2410C',
    '#B91C1C',
    '#BE185D',
    '#7E22CE',
    '#4338CA',
    '#0369A1',
    '#0F766E',
    '#15803D',
    '#3F6212',
    '#854D0E',
    '#9A3412',
    '#991B1B',
    '#9D174D',
    '#6B21A8',
    '#3730A3',
] as const

export function getAnonymousUserColor(userId: string): string {
    let hash = 0
    for (let index = 0; index < userId.length; index += 1) {
        hash = (hash * 31 + userId.charCodeAt(index)) >>> 0
    }

    return ANONYMOUS_USER_COLOR_PALETTE[
        hash % ANONYMOUS_USER_COLOR_PALETTE.length
    ]
}
