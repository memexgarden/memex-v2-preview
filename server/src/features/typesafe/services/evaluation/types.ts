import { z } from 'zod'
import type {
    TypeSafeEvaluation,
    TypeSafeJson,
    TypeSafeQuestions,
} from '../types'

const json: z.ZodType<TypeSafeJson> = z.lazy(() =>
    z.union([
        z.string(),
        z.number().finite(),
        z.boolean(),
        z.null(),
        z.array(json),
        z.record(json),
    ]),
)
const entry = z.union([z.string(), z.null(), z.array(json), z.record(json)])
const probability = z.number().finite().min(0).max(1)
const distribution = z.record(probability)
const question = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('choice'),
        instructions: entry,
        criteria: z
            .record(entry)
            .refine((value) => Object.keys(value).length > 0),
    }),
    z.object({
        type: z.literal('score'),
        instructions: entry,
        criteria: z.array(entry).min(2),
    }),
    z.object({
        type: z.literal('noul'),
        instructions: entry,
        criteria: z
            .object({ true: entry.optional(), false: entry.optional() })
            .optional(),
    }),
])

export const typeSafeRequestSchema = z.object({
    state: z.union([z.string(), z.array(json), z.record(json)]),
    model: z.string().trim().min(1),
    questions: z
        .record(question)
        .refine((value) => Object.keys(value).length > 0),
})

const responseSchema = z.object({
    model: z.string().min(1),
    answers: z.record(
        z.discriminatedUnion('type', [
            z.object({
                type: z.literal('choice'),
                choice: z.string(),
                probabilities: distribution,
                confidence: probability,
            }),
            z.object({
                type: z.literal('score'),
                score: z.number().finite().min(0),
                legend: z.record(entry),
                probabilities: distribution,
                confidence: probability,
            }),
            z.object({ type: z.literal('noul'), noul: probability }),
        ]),
    ),
    usage: z.object({
        input_tokens: z.number().int().nonnegative(),
        output_tokens: z.number().int().nonnegative(),
    }),
})

function hasExactKeys(value: object, keys: string[]): boolean {
    return (
        Object.keys(value).length === keys.length &&
        keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
    )
}

export function parseTypeSafeResponse<Q extends TypeSafeQuestions>(
    payload: unknown,
    questions: Q,
): TypeSafeEvaluation<Q> {
    const parsed = responseSchema.safeParse(payload)
    const invalid = () =>
        new Error('TypeSafe returned an invalid evaluation response')
    if (!parsed.success) {
        throw invalid()
    }
    const response = parsed.data
    if (!hasExactKeys(response.answers, Object.keys(questions))) {
        throw invalid()
    }
    for (const [id, question] of Object.entries(questions)) {
        const answer = response.answers[id]
        if (!answer || answer.type !== question.type) {
            throw invalid()
        }
        if (answer.type === 'noul') {
            continue
        }
        const keys =
            question.type === 'choice'
                ? Object.keys(question.criteria)
                : question.type === 'score'
                  ? question.criteria.map((_, index) => String(index))
                  : []
        if (!hasExactKeys(answer.probabilities, keys)) {
            throw invalid()
        }
        // Each displayed probability may be rounded to two decimal places.
        // The total rounding error grows with the number of choice labels.
        const total = Object.values(answer.probabilities).reduce(
            (sum, p) => sum + p,
            0,
        )
        if (Math.abs(total - 1) > keys.length * 0.005 + 1e-9) {
            throw invalid()
        }
        if (answer.type === 'choice' && !keys.includes(answer.choice)) {
            throw invalid()
        }
        if (
            answer.type === 'score' &&
            (answer.score > keys.length - 1 ||
                !hasExactKeys(answer.legend, keys))
        ) {
            throw invalid()
        }
    }
    // The checks above establish the relationship between each question and answer.
    return response as TypeSafeEvaluation<Q>
}
