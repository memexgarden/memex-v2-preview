import {
    MEMEX_PUBLIC_ENDPOINT_PATHS,
    STORAGE_PUBLIC_IMAGE_RENDER_PATH,
    STORAGE_PUBLIC_OBJECT_PATH,
} from './types'

export {
    STORAGE_PUBLIC_IMAGE_RENDER_PATH,
    STORAGE_PUBLIC_OBJECT_PATH,
} from './types'

export const PUBLIC_GATEWAY_API_PREFIX = '/api'
export const PUBLIC_GATEWAY_MEDIA_PREFIX = '/media'
export const PUBLIC_GATEWAY_MODEL_PREFIX = '/models/parakeet/'
export const PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_API_PATH =
    '/.well-known/oauth-authorization-server/api'
export const PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_ROOT_PATH =
    '/.well-known/oauth-authorization-server'
export const PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_UPSTREAM_PATH = `${MEMEX_PUBLIC_ENDPOINT_PATHS.functions}/mcp-server/.well-known/oauth-authorization-server`
export const PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_FORWARDED_PATH =
    '/api/.well-known/oauth-authorization-server'
export const PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_ROOT_PATH =
    '/.well-known/oauth-protected-resource'
export const PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_MCP_PATH =
    '/.well-known/oauth-protected-resource/api/mcp'
export const PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_ROOT_UPSTREAM_PATH = `${MEMEX_PUBLIC_ENDPOINT_PATHS.functions}/mcp-server/.well-known/oauth-protected-resource`
export const PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_ROOT_FORWARDED_PATH =
    '/api/.well-known/oauth-protected-resource'
export const PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_MCP_UPSTREAM_PATH = `${MEMEX_PUBLIC_ENDPOINT_PATHS.functions}/mcp-server/.well-known/oauth-protected-resource/mcp`
export const PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_MCP_FORWARDED_PATH =
    '/api/.well-known/oauth-protected-resource/mcp'

export type PublicGatewayOAuthWellKnownRoute = {
    upstreamPath: string
    forwardedPath: string
}

export const resolvePublicGatewayOAuthWellKnownRoute = (
    pathname: string,
): PublicGatewayOAuthWellKnownRoute | null => {
    const normalized =
        pathname.length > 1 && pathname.endsWith('/')
            ? pathname.slice(0, -1)
            : pathname

    if (
        normalized === PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_ROOT_PATH ||
        normalized === PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_API_PATH
    ) {
        return {
            upstreamPath:
                PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_UPSTREAM_PATH,
            forwardedPath:
                PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_FORWARDED_PATH,
        }
    }

    if (normalized === PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_ROOT_PATH) {
        return {
            upstreamPath:
                PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_ROOT_UPSTREAM_PATH,
            forwardedPath:
                PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_ROOT_FORWARDED_PATH,
        }
    }

    if (normalized === PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_MCP_PATH) {
        return {
            upstreamPath:
                PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_MCP_UPSTREAM_PATH,
            forwardedPath:
                PUBLIC_GATEWAY_OAUTH_PROTECTED_RESOURCE_MCP_FORWARDED_PATH,
        }
    }

    return null
}

export type MemexFunctionTier = 'always-on' | 'serverless'

export const ALWAYS_ON_FUNCTION_SLUGS: ReadonlySet<string> = new Set([
    'stream-search',
    'search',
    'search-content',
    'execute-shared-search',
    'execute-view-search',
    'search-twitter-bot-dashboard',
    'get-pdf-search-snippets',
    'mcp-server',
    'self-hosted-services',
    'stripe-webhook',
    'revenuecat-webhook',
    'twitter-bot-webhook',
    'x-sync-webhook',
    'railway-deployment-webhook',
])

export const resolveFunctionTier = (slug: string): MemexFunctionTier =>
    ALWAYS_ON_FUNCTION_SLUGS.has(slug) ? 'always-on' : 'serverless'

export const extractPublicGatewayFunctionSlug = (pathname: string): string =>
    pathname.startsWith(`${MEMEX_PUBLIC_ENDPOINT_PATHS.functions}/`)
        ? pathname
              .slice(`${MEMEX_PUBLIC_ENDPOINT_PATHS.functions}/`.length)
              .split('/', 1)[0]
        : ''

const PUBLIC_IMAGE_PATH_PREFIX = '/image/'

export const IMAGE_TRANSFORM_QUERY_KEYS = new Set([
    'width',
    'height',
    'resize',
    'quality',
    'format',
])

export const PARAKEET_MODEL_ARTIFACTS: Record<
    string,
    { repository: string; revision: string; files: ReadonlySet<string> }
> = {
    'parakeet-tdt-0.6b-v3': {
        repository: 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3',
        revision: 'eb9991a6b892cfe596e2af9d0b6b8cd1df18588a',
        files: new Set([
            'encoder.int8.onnx',
            'decoder.onnx',
            'joiner.onnx',
            'tokens.txt',
        ]),
    },
    'parakeet-tdt-0.6b-v2': {
        repository: 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8',
        revision: 'b9bd32696df49cbb1e7e499238a22804c82f9ef7',
        files: new Set([
            'encoder.int8.onnx',
            'decoder.int8.onnx',
            'joiner.int8.onnx',
            'tokens.txt',
        ]),
    },
}

const BACKEND_PATH_PREFIXES = [
    MEMEX_PUBLIC_ENDPOINT_PATHS.functions,
    MEMEX_PUBLIC_ENDPOINT_PATHS.authApi,
    MEMEX_PUBLIC_ENDPOINT_PATHS.rest,
    MEMEX_PUBLIC_ENDPOINT_PATHS.realtime,
    MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
] as const

const RUNTIME_ROUTES = [
    { prefix: '/provider', kind: 'providerRuntime' },
    { prefix: '/transcription', kind: 'transcriptionRuntime' },
] as const

export type PublicGatewayRoute =
    | { kind: 'discovery'; pathname: string }
    | { kind: 'backend'; pathname: string }
    | { kind: 'api'; pathname: string }
    | { kind: 'providerRuntime'; pathname: string }
    | { kind: 'transcriptionRuntime'; pathname: string }
    | { kind: 'model'; pathname: string }
    | { kind: 'media'; pathname: string }
    | { kind: 'unknown'; pathname: string }

export const isPublicGatewayPathAtOrBelow = (
    pathname: string,
    prefix: string,
): boolean => pathname === prefix || pathname.startsWith(`${prefix}/`)

export const stripPublicGatewayPathPrefix = (
    pathname: string,
    prefix: string,
): string => pathname.slice(prefix.length) || '/'

export const resolvePublicGatewayRoute = (
    pathname: string,
): PublicGatewayRoute => {
    if (pathname === MEMEX_PUBLIC_ENDPOINT_PATHS.discovery) {
        return { kind: 'discovery', pathname }
    }

    if (
        BACKEND_PATH_PREFIXES.some((prefix) =>
            isPublicGatewayPathAtOrBelow(pathname, prefix),
        )
    ) {
        return { kind: 'backend', pathname }
    }

    if (isPublicGatewayPathAtOrBelow(pathname, PUBLIC_GATEWAY_API_PREFIX)) {
        const apiPath = stripPublicGatewayPathPrefix(
            pathname,
            PUBLIC_GATEWAY_API_PREFIX,
        )
        for (const runtime of RUNTIME_ROUTES) {
            if (isPublicGatewayPathAtOrBelow(apiPath, runtime.prefix)) {
                return {
                    kind: runtime.kind,
                    pathname:
                        runtime.kind === 'transcriptionRuntime'
                            ? apiPath
                            : stripPublicGatewayPathPrefix(
                                  apiPath,
                                  runtime.prefix,
                              ),
                }
            }
        }
        if (apiPath.startsWith(PUBLIC_GATEWAY_MODEL_PREFIX)) {
            return { kind: 'model', pathname: apiPath }
        }
        return { kind: 'api', pathname: apiPath }
    }

    if (isPublicGatewayPathAtOrBelow(pathname, PUBLIC_GATEWAY_MEDIA_PREFIX)) {
        return {
            kind: 'media',
            pathname: stripPublicGatewayPathPrefix(
                pathname,
                PUBLIC_GATEWAY_MEDIA_PREFIX,
            ),
        }
    }

    return { kind: 'unknown', pathname }
}

export const mapPublicGatewayApiPath = (path: string): string => {
    if (path === '/') {
        return '/api/v1/functions'
    }

    if (path === '/.well-known/oauth-authorization-server') {
        return PUBLIC_GATEWAY_OAUTH_AUTHORIZATION_SERVER_UPSTREAM_PATH
    }

    if (
        path === '/.well-known/oauth-protected-resource' ||
        path === '/.well-known/oauth-protected-resource/mcp' ||
        path === '/.well-known/oauth-protected-resource/api/mcp' ||
        path ===
            '/.well-known/oauth-protected-resource/api/v1/functions/mcp-server'
    ) {
        return `/api/v1/functions/mcp-server${path}`
    }

    if (path === '/oauth' || path.startsWith('/oauth/')) {
        return `/api/v1/functions/mcp-server${path}`
    }

    if (path === '/mcp' || path === '/mcp/' || path.startsWith('/mcp/')) {
        return `/api/v1/functions/mcp-server${path.slice('/mcp'.length)}`
    }

    if (
        path === '/checkout' ||
        path === '/checkout/' ||
        path.startsWith('/checkout/')
    ) {
        return `/api/v1/functions/checkout${path.slice('/checkout'.length)}`
    }

    return `/api/v1/functions${path.startsWith('/') ? path : `/${path}`}`
}

const normalizeImageObjectPath = (path: string): string => {
    const normalizedIncomingPath = path.startsWith('/') ? path : `/${path}`
    const assetPath = normalizedIncomingPath.startsWith('/images/')
        ? normalizedIncomingPath.slice('/images'.length)
        : normalizedIncomingPath === '/images'
          ? '/'
          : normalizedIncomingPath

    return assetPath === '/' ? '/images' : `/images${assetPath}`
}

export const hasPublicGatewayImageTransformQuery = (url: URL): boolean =>
    Array.from(url.searchParams.keys()).some((key) =>
        IMAGE_TRANSFORM_QUERY_KEYS.has(key),
    )

export const mapPublicGatewayMediaPath = (
    path: string,
    imageBucket = 'images',
    useTransform = false,
): string => {
    if (path === '/pdf-assets' || path.startsWith('/pdf-assets/')) {
        return `/api/v1/functions/public-image${path}`
    }

    if (path === '/image' || path.startsWith(PUBLIC_IMAGE_PATH_PREFIX)) {
        return `/api/v1/functions/public-image${path}`
    }

    const objectPath = normalizeImageObjectPath(path)
    const storagePrefix = useTransform
        ? STORAGE_PUBLIC_IMAGE_RENDER_PATH
        : STORAGE_PUBLIC_OBJECT_PATH

    return `${storagePrefix}/${imageBucket}${objectPath}`
}

export const resolveParakeetModelArtifactPath = (
    apiPath: string,
): string | null => {
    if (!apiPath.startsWith(PUBLIC_GATEWAY_MODEL_PREFIX)) {
        return null
    }

    const [modelId, fileName, ...extraSegments] = apiPath
        .slice(PUBLIC_GATEWAY_MODEL_PREFIX.length)
        .split('/')
    if (!Object.hasOwn(PARAKEET_MODEL_ARTIFACTS, modelId)) {
        return null
    }
    const artifact = PARAKEET_MODEL_ARTIFACTS[modelId]
    if (
        !artifact ||
        !fileName ||
        extraSegments.length > 0 ||
        !artifact.files.has(fileName)
    ) {
        return null
    }

    return `/${artifact.repository}/resolve/${artifact.revision}/${fileName}`
}
