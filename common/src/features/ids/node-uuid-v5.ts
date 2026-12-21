import { v5 as uuidV5Library } from 'uuid'

export function isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
    )
}

export function uuidV5({
    namespace,
    name,
}: {
    namespace: string
    name: string
}): string {
    return uuidV5Library(String(name), namespace)
}
