import { NormalizationOptions } from './types'

export const defaultNormalizationOpts: NormalizationOptions = {
    normalizeProtocol: true, // Use the configured protocol for protocol-relative URLs. normalizeUrl defaults to HTTPS.
    stripHash: true, // Remove trailing hash fragment
    stripWWW: true, // Remove any leading `www.`
    removeTrailingSlash: true,
    removeQueryParameters: [/^utm_\w+/i], // Remove each of these query params (default for now)
    removeDirectoryIndex: [/^(default|index)\.\w{2,4}$/], // A nonempty list tells rawNormalizeUrl to remove a trailing lowercase index file such as /index.js.
}
