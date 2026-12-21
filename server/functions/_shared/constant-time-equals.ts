export function constantTimeEquals(
    expectedValue: string | null | undefined,
    actualValue: string | null | undefined,
): boolean {
    const expected = typeof expectedValue === 'string' ? expectedValue : ''
    const actual = typeof actualValue === 'string' ? actualValue : ''
    const encoder = new TextEncoder()
    const expectedBytes = encoder.encode(expected)
    const actualBytes = encoder.encode(actual)
    let diff = expectedBytes.length ^ actualBytes.length
    const maxLength = Math.max(expectedBytes.length, actualBytes.length)

    for (let index = 0; index < maxLength; index += 1) {
        const left = index < expectedBytes.length ? expectedBytes[index] : 0
        const right = index < actualBytes.length ? actualBytes[index] : 0
        diff |= left ^ right
    }

    return diff === 0
}
