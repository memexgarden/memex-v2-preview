import { z } from 'zod'
import {
    MEMEX_VERSION_PART_COUNT_MAX as VERSION_PART_COUNT_MAX,
    getMemexVersionFormatIssue,
} from './version-format'

export const memexVersionSchema = z.string().superRefine((value, context) => {
    const issue = getMemexVersionFormatIssue(value)
    if (issue != null) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            message: issue,
        })
    }
})

export type MemexVersion = z.infer<typeof memexVersionSchema>

function parseVersionParts(version: MemexVersion): number[] {
    const parsed = memexVersionSchema.parse(version).split('.').map(Number)
    return [...parsed, ...Array(VERSION_PART_COUNT_MAX - parsed.length).fill(0)]
}

export function compareMemexVersions(
    left: MemexVersion,
    right: MemexVersion,
): -1 | 0 | 1 {
    const leftParts = parseVersionParts(left)
    const rightParts = parseVersionParts(right)

    for (let index = 0; index < VERSION_PART_COUNT_MAX; index += 1) {
        if (leftParts[index] < rightParts[index]) {
            return -1
        }
        if (leftParts[index] > rightParts[index]) {
            return 1
        }
    }

    return 0
}
