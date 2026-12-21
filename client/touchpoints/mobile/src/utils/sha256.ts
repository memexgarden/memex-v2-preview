import type * as ExpoCrypto from 'expo-crypto'

const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]
const BASE64_ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function rightRotate(value: number, amount: number): number {
    return (value >>> amount) | (value << (32 - amount))
}

function encodeUtf8(value: string): number[] {
    const bytes: number[] = []

    for (let index = 0; index < value.length; index += 1) {
        let codePoint = value.charCodeAt(index)

        if (
            codePoint >= 0xd800 &&
            codePoint <= 0xdbff &&
            index + 1 < value.length
        ) {
            const next = value.charCodeAt(index + 1)
            if (next >= 0xdc00 && next <= 0xdfff) {
                codePoint =
                    0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00)
                index += 1
            }
        }

        if (codePoint < 0x80) {
            bytes.push(codePoint)
        } else if (codePoint < 0x800) {
            bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f))
        } else if (codePoint < 0x10000) {
            bytes.push(
                0xe0 | (codePoint >> 12),
                0x80 | ((codePoint >> 6) & 0x3f),
                0x80 | (codePoint & 0x3f),
            )
        } else {
            bytes.push(
                0xf0 | (codePoint >> 18),
                0x80 | ((codePoint >> 12) & 0x3f),
                0x80 | ((codePoint >> 6) & 0x3f),
                0x80 | (codePoint & 0x3f),
            )
        }
    }

    return bytes
}

// Padding is appended in place, so callers supply an owned buffer.
function sha256BytesFromBytes(bytes: number[]): number[] {
    const bitLength = bytes.length * 8

    bytes.push(0x80)
    while (bytes.length % 64 !== 56) {
        bytes.push(0)
    }

    const high = Math.floor(bitLength / 0x100000000)
    const low = bitLength >>> 0
    for (let shift = 24; shift >= 0; shift -= 8) {
        bytes.push((high >>> shift) & 0xff)
    }
    for (let shift = 24; shift >= 0; shift -= 8) {
        bytes.push((low >>> shift) & 0xff)
    }

    const hash = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
        0x1f83d9ab, 0x5be0cd19,
    ]
    const words = Array.from<number>({ length: 64 })

    for (let offset = 0; offset < bytes.length; offset += 64) {
        for (let index = 0; index < 16; index += 1) {
            const position = offset + index * 4
            words[index] =
                ((bytes[position] ?? 0) << 24) |
                ((bytes[position + 1] ?? 0) << 16) |
                ((bytes[position + 2] ?? 0) << 8) |
                (bytes[position + 3] ?? 0)
        }

        for (let index = 16; index < 64; index += 1) {
            const s0 =
                rightRotate(words[index - 15], 7) ^
                rightRotate(words[index - 15], 18) ^
                (words[index - 15] >>> 3)
            const s1 =
                rightRotate(words[index - 2], 17) ^
                rightRotate(words[index - 2], 19) ^
                (words[index - 2] >>> 10)
            words[index] =
                (words[index - 16] + s0 + words[index - 7] + s1) >>> 0
        }

        let [a, b, c, d, e, f, g, h] = hash

        for (let index = 0; index < 64; index += 1) {
            const s1 =
                rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)
            const ch = (e & f) ^ (~e & g)
            const temp1 = (h + s1 + ch + K[index] + words[index]) >>> 0
            const s0 =
                rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)
            const maj = (a & b) ^ (a & c) ^ (b & c)
            const temp2 = (s0 + maj) >>> 0

            h = g
            g = f
            f = e
            e = (d + temp1) >>> 0
            d = c
            c = b
            b = a
            a = (temp1 + temp2) >>> 0
        }

        hash[0] = (hash[0] + a) >>> 0
        hash[1] = (hash[1] + b) >>> 0
        hash[2] = (hash[2] + c) >>> 0
        hash[3] = (hash[3] + d) >>> 0
        hash[4] = (hash[4] + e) >>> 0
        hash[5] = (hash[5] + f) >>> 0
        hash[6] = (hash[6] + g) >>> 0
        hash[7] = (hash[7] + h) >>> 0
    }

    return hash.flatMap((word) => [
        (word >>> 24) & 0xff,
        (word >>> 16) & 0xff,
        (word >>> 8) & 0xff,
        word & 0xff,
    ])
}

function sha256Bytes(value: string): number[] {
    return sha256BytesFromBytes(encodeUtf8(value))
}

export function calculateSha256Hex(value: string): string {
    return sha256Bytes(value)
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}

function encodeBase64(bytes: number[]): string {
    let output = ''

    for (let index = 0; index < bytes.length; index += 3) {
        const first = bytes[index] ?? 0
        const second = bytes[index + 1] ?? 0
        const third = bytes[index + 2] ?? 0
        const combined = (first << 16) | (second << 8) | third

        output += BASE64_ALPHABET[(combined >> 18) & 0x3f]
        output += BASE64_ALPHABET[(combined >> 12) & 0x3f]
        output +=
            index + 1 < bytes.length
                ? BASE64_ALPHABET[(combined >> 6) & 0x3f]
                : '='
        output +=
            index + 2 < bytes.length ? BASE64_ALPHABET[combined & 0x3f] : '='
    }

    return output
}

export function calculateSha256Base64(value: string): string {
    return encodeBase64(sha256Bytes(value))
}

export function calculateSha256Base64FromBytes(bytes: number[]): string {
    return encodeBase64(sha256BytesFromBytes([...bytes]))
}

type ExpoCryptoModule = typeof ExpoCrypto

let expoCryptoModule: ExpoCryptoModule | null | undefined

// Loaded lazily because expo-crypto throws on import when its native module is
// missing (Node/Vitest, or an OTA bundle running on a binary built without it),
// so the async helpers below use the pure-JS digest in that case.
function getExpoCrypto(): ExpoCryptoModule | null {
    if (expoCryptoModule === undefined) {
        try {
            // oxlint-disable-next-line typescript/no-require-imports
            expoCryptoModule = require('expo-crypto') as ExpoCryptoModule
        } catch {
            expoCryptoModule = null
        }
    }
    return expoCryptoModule
}

/**
 * Settles with the native result from inside a React Native scheduler task.
 * expo-crypto runs on Expo Modules v2, whose Android scheduler resumes
 * JavaScript through the raw JS queue (`ReactContext.runOnJSQueueThread`), not
 * React Native's runtime scheduler. Code after such an `await` then runs
 * outside a scheduler task, so React Native skips its "update the rendering"
 * step: a view command it sends, such as a WebView `injectJavaScript`, waits
 * until some unrelated later task. A timer callback is such a task.
 */
function settleInReactNativeTask<T>(result: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        result.then(
            (value) => setTimeout(() => resolve(value), 0),
            (error: unknown) => setTimeout(() => reject(error), 0),
        )
    })
}

// Large payloads (multi-MB downloads) hash natively, off the JS thread.
export async function calculateSha256HexAsync(value: string): Promise<string> {
    const crypto = getExpoCrypto()
    if (!crypto) {
        return calculateSha256Hex(value)
    }
    return settleInReactNativeTask(
        crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, value, {
            encoding: crypto.CryptoEncoding.HEX,
        }),
    )
}

export async function calculateSha256Base64Async(
    value: string,
): Promise<string> {
    const crypto = getExpoCrypto()
    if (!crypto) {
        return calculateSha256Base64(value)
    }
    return settleInReactNativeTask(
        crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, value, {
            encoding: crypto.CryptoEncoding.BASE64,
        }),
    )
}

export async function calculateSha256Base64FromBytesAsync(
    bytes: number[],
): Promise<string> {
    const crypto = getExpoCrypto()
    if (!crypto) {
        return calculateSha256Base64FromBytes(bytes)
    }
    const digest = await settleInReactNativeTask(
        crypto.digest(
            crypto.CryptoDigestAlgorithm.SHA256,
            Uint8Array.from(bytes),
        ),
    )
    return encodeBase64(Array.from(new Uint8Array(digest)))
}
