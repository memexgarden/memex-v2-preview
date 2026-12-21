/// <reference lib="deno.ns" />

export function getEnv(name: string): string {
    return Deno.env.get(name) ?? ''
}

export function requireEnv(name: string): string {
    const value = getEnv(name)
    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`)
    }
    return value
}
