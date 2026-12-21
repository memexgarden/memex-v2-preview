'use strict'

import { isHostOnDomain } from '../url-host'
import { isUrlYTVideo } from '../youtube-url'
import { NormalizationOptions } from './types'

const testParameter = (name: string, filters: Array<RegExp | string>) => {
    return filters.some((filter) =>
        filter instanceof RegExp ? filter.test(name) : filter === name,
    )
}

export function rawNormalizeUrl(
    urlString: string,
    options: NormalizationOptions,
) {
    // TODO: Remove this at some point in the future
    if (Reflect.has(options, 'normalizeHttps')) {
        throw new Error(
            'options.normalizeHttps is renamed to options.forceHttp',
        )
    }

    if (Reflect.has(options, 'normalizeHttp')) {
        throw new Error(
            'options.normalizeHttp is renamed to options.forceHttps',
        )
    }

    if (Reflect.has(options, 'stripFragment')) {
        throw new Error('options.stripFragment is renamed to options.stripHash')
    }

    urlString = urlString.trim()

    const hasRelativeProtocol = urlString.startsWith('//')
    const isRelativeUrl = !hasRelativeProtocol && /^\.*\//.test(urlString)

    if (!isRelativeUrl) {
        urlString = urlString.replace(
            /^(?!(?:\w+:)?\/\/)|^\/\//,
            options.defaultProtocol ?? '',
        )
    }

    const urlObj = new URL(urlString)

    if (options.forceHttp && options.forceHttps) {
        throw new Error(
            'The `forceHttp` and `forceHttps` options cannot be used together',
        )
    }

    if (options.forceHttp && urlObj.protocol === 'https:') {
        urlObj.protocol = 'http:'
    }

    if (options.forceHttps && urlObj.protocol === 'http:') {
        urlObj.protocol = 'https:'
    }

    if (options.stripAuthentication) {
        urlObj.username = ''
        urlObj.password = ''
    }

    const excludedDomainsForHashStrip = ['web.telegram.org', 'mail.google.com']

    if (
        options.stripHash &&
        !excludedDomainsForHashStrip.includes(urlObj.hostname)
    ) {
        urlObj.hash = ''
    }

    // Remove duplicate slashes if not preceded by a protocol
    if (urlObj.pathname) {
        // TODO: Use the following instead when targeting Node.js 10
        // `urlObj.pathname = urlObj.pathname.replace(/(?<!https?:)\/{2,}/g, '/');`
        urlObj.pathname = urlObj.pathname.replace(
            /((?!:).|^)\/{2,}/g,
            (_, p1) => {
                if (/^(?!\/)/g.test(p1)) {
                    return `${p1}/`
                }

                return '/'
            },
        )
    }

    if (urlObj.pathname) {
        urlObj.pathname = decodeURI(urlObj.pathname)
    }

    // Remove directory index
    if (
        Array.isArray(options.removeDirectoryIndex) &&
        options.removeDirectoryIndex.length > 0
    ) {
        options.removeDirectoryIndex = [/^index\.[a-z]+$/]
    }

    if (
        Array.isArray(options.removeDirectoryIndex) &&
        options.removeDirectoryIndex.length > 0
    ) {
        let pathComponents = urlObj.pathname.split('/')
        const lastComponent = pathComponents[pathComponents.length - 1]

        if (testParameter(lastComponent, options.removeDirectoryIndex)) {
            pathComponents = pathComponents.slice(0, pathComponents.length - 1)
            urlObj.pathname = pathComponents.slice(1).join('/') + '/'
        }
    }

    if (urlObj.hostname) {
        urlObj.hostname = urlObj.hostname.replace(/\.$/, '')

        if (
            options.stripWWW &&
            /^www\.([a-z\-\d]{2,63})\.([a-z.]{2,5})$/.test(urlObj.hostname)
        ) {
            // Each label should be max 63 at length (min: 2).
            // The extension should be max 5 at length (min: 2).
            // Source: https://en.wikipedia.org/wiki/Hostname#Restrictions_on_valid_host_names
            urlObj.hostname = urlObj.hostname.replace(/^www\./, '')
        }
    }

    if (urlObj.searchParams) {
        if (options.removeAllQueryParameters) {
            for (const key of Array.from(urlObj.searchParams.keys())) {
                urlObj.searchParams.delete(key)
            }
        } else if (Array.isArray(options.removeQueryParameters)) {
            for (const key of Array.from(urlObj.searchParams.keys())) {
                if (testParameter(key, options.removeQueryParameters)) {
                    urlObj.searchParams.delete(key)
                }
            }
        }
    }

    if (options.sortQueryParameters && urlObj.searchParams) {
        urlObj.searchParams.sort()
    }

    if (options.removeTrailingSlash) {
        urlObj.pathname = urlObj.pathname.replace(/\/$/, '')
    }

    // Take advantage of many of the Node `url` normalizations
    urlString = urlObj.toString()

    if (
        (options.removeTrailingSlash || urlObj.pathname === '/') &&
        urlObj.hash === ''
    ) {
        urlString = urlString.replace(/\/$/, '')
    }

    // Restore relative protocol, if applicable
    if (hasRelativeProtocol && !options.normalizeProtocol) {
        urlString = urlString.replace(/^http:\/\//, '//')
    }

    // transform youtube short URLs
    if (isUrlYTVideo(urlString)) {
        const urlObj = new URL(urlString)
        let videoId
        if (urlString.includes('/live/')) {
            const pathSegments = urlObj.pathname.split('/')
            videoId = pathSegments[pathSegments.length - 1]
        } else {
            videoId = urlObj.searchParams.get('v')
            if (!videoId) {
                // This handles the case for short URLs like "youtu.be/<videoId>"
                const pathSegments = urlObj.pathname.split('/')
                videoId = pathSegments[pathSegments.length - 1]
            }
        }
        urlString = `https://youtube.com/watch?v=${videoId}`
    }
    if (isHostOnDomain(urlObj.hostname, 'twitter.com')) {
        urlString = urlString.replace('twitter.com', 'x.com')
    }
    // Convert Gmail URLs.
    if (
        urlObj.hostname === 'mail.google.com' &&
        /^\/mail(?:\/|$)/.test(urlObj.pathname)
    ) {
        urlString = convertGmailURL(urlString)
    }

    if (options.removeTrailingSlash && urlString.endsWith('/')) {
        urlString = urlString.slice(0, -1)
    }

    return urlString
}

export function isurl(url: string) {
    return /^(https?|file):\/\//i.test(url)
}

export function isFileUrl(url: string) {
    return url.startsWith('file://') || url.startsWith('blob:')
}

export function convertGmailURL(url: string): string {
    let urlToReturn = url
    if (
        url.includes('#search') ||
        url.includes('#inbox') ||
        url.includes('#sent') ||
        url.includes('#snoozed') ||
        url.includes('#drafts') ||
        url.includes('#imp') ||
        url.includes('#scheduled')
    ) {
        const parts = url.split('/')
        const mailId = parts[parts.length - 1]
        urlToReturn = `https://mail.google.com/mail/#inbox/${mailId}`
    }

    return urlToReturn
}
