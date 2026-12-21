function byteToHex(val: number): string {
    const str = val.toString(16)
    return str.length === 1 ? '0' + str : str
}

/**
 * Encode each input byte as two lowercase hexadecimal digits.
 */
export function bytesToHexString(bytes: Uint8Array): string {
    return Array.from(bytes).map(byteToHex).join('')
}
