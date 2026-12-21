export function encodeUrl(str: string): string {
    return str
        .replace(/https?:\/\//, '')
        .replace(/\//g, '--')
        .replace(/\?/g, '__q__')
        .replace(/=/g, '__e__')
        .replace(/&/g, '__a__')
        .replace(/%/g, '__pct__')
        .replace(/#/g, '__h__')
}

export function decodeUrl(str: string): string {
    // This is a best-effort decoding since the encoding is lossy (e.g., it removes protocol)
    return str
        .replace(/--/g, '/')
        .replace(/__q__/g, '?')
        .replace(/__e__/g, '=')
        .replace(/__a__/g, '&')
        .replace(/__pct__/g, '%')
        .replace(/__h__/g, '#')
}
