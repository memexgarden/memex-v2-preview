import type { ServerResponse } from 'http'
import type { Connect, ViteDevServer } from 'vite'

export interface DevRequest {
    req: Connect.IncomingMessage
    res: ServerResponse
    server: ViteDevServer
    parsedUrl: URL
    pathname: string
    isHtmlNavigationRequest: boolean
}

// `done`: the response is sent. `next`: hand the request to the next
// middleware. `continue`: let the routes after this one look at the request.
export type DevRouteResult = 'done' | 'next' | 'continue'

export interface DevRoute {
    matches: (request: DevRequest) => boolean
    handle: (request: DevRequest) => Promise<DevRouteResult>
}
