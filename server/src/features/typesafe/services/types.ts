export type TypeSafeJson =
    | string
    | number
    | boolean
    | null
    | { readonly [key: string]: TypeSafeJson }
    | readonly TypeSafeJson[]

export type TypeSafeEntry = Exclude<TypeSafeJson, number | boolean>
export type TypeSafeState = Exclude<TypeSafeEntry, null>

export type TypeSafeQuestion =
    | {
          type: 'choice'
          instructions: TypeSafeEntry
          criteria: Readonly<Record<string, TypeSafeEntry>>
      }
    | {
          type: 'score'
          instructions: TypeSafeEntry
          criteria: readonly TypeSafeEntry[]
      }
    | {
          type: 'noul'
          instructions: TypeSafeEntry
          criteria?: { true?: TypeSafeEntry; false?: TypeSafeEntry }
      }

export type TypeSafeQuestions = Readonly<Record<string, TypeSafeQuestion>>

export type TypeSafeAnswer<Q extends TypeSafeQuestion = TypeSafeQuestion> =
    Q extends { type: 'choice'; criteria: infer C }
        ? {
              type: 'choice'
              choice: Extract<keyof C, string>
              probabilities: Record<Extract<keyof C, string>, number>
              confidence: number
          }
        : Q extends { type: 'score' }
          ? {
                type: 'score'
                score: number
                legend: Record<string, TypeSafeEntry>
                probabilities: Record<string, number>
                confidence: number
            }
          : { type: 'noul'; noul: number }

export interface TypeSafeEvaluation<Q extends TypeSafeQuestions> {
    model: string
    answers: { [K in keyof Q]: TypeSafeAnswer<Q[K]> }
    usage: { input_tokens: number; output_tokens: number }
}

export interface TypeSafeEvaluateOptions<Q extends TypeSafeQuestions> {
    state: TypeSafeState
    /** Send independent questions sharing this state together in one request. */
    questions: Q
    model?: string
    signal?: AbortSignal
    /** Total deadline, including response decoding and retry delays. */
    timeoutMs?: number
}

export interface TypeSafeServiceInterface {
    hasApiKey(): boolean
    evaluate<const Q extends TypeSafeQuestions>(
        options: TypeSafeEvaluateOptions<Q>,
    ): Promise<TypeSafeEvaluation<Q>>
}

export { DEFAULT_TYPESAFE_MODEL } from '../types'
