export type AiRuntimeJsonPrimitive = string | number | boolean | null

export type AiRuntimeJsonValue =
    | AiRuntimeJsonPrimitive
    | AiRuntimeJsonValue[]
    | { [key: string]: AiRuntimeJsonValue }

export type AiRuntimeJsonObject = {
    [key: string]: AiRuntimeJsonValue
}
