import { createHash, randomBytes } from 'node:crypto'
import { credentials } from './fixtures-backend.ts'

/** An MCP connector (OAuth client) registered with the namespace. */
export interface ConnectorClient {
    clientId: string
    name: string
    redirectUri: string
    /** The `state` the connector sends and expects back. */
    state: string
    /** The app address a connector opens to ask for access. */
    authorizeAddress: string
}

/**
 * Registers an MCP connector through the server's dynamic client registration
 * endpoint, as Claude or Codex does before it asks for access (protocol
 * setup, not the consent under test), and builds its authorization request
 * with a PKCE S256 challenge.
 */
export async function registerConnectorClient(
    name: string,
    redirectUri: string,
): Promise<ConnectorClient> {
    const { backend } = credentials()
    const response = await fetch(
        new URL('/api/oauth/register', backend.baseUrl),
        {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                client_name: name,
                redirect_uris: [redirectUri],
            }),
            signal: AbortSignal.timeout(30_000),
        },
    )
    const body = (await response.json()) as { client_id?: string }
    if (!response.ok || !body.client_id) {
        throw new Error(
            `Connector registration failed with status ${response.status}.`,
        )
    }
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = randomBytes(12).toString('base64url')
    const query = new URLSearchParams({
        response_type: 'code',
        client_id: body.client_id,
        redirect_uri: redirectUri,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
    })
    return {
        clientId: body.client_id,
        name,
        redirectUri,
        state,
        authorizeAddress: `/api/oauth/authorize?${query.toString()}`,
    }
}

/** A connector's local redirect listener (RFC 8252 loopback redirect). */
export interface ConnectorListener {
    redirectUri: string
    /** Every callback address the listener received, oldest first. */
    received: URL[]
    close(): Promise<void>
}

/**
 * Starts the local HTTP listener a desktop MCP client opens for its OAuth
 * redirect, on a free loopback port. Close it at the end of the test.
 */
export async function startConnectorListener(): Promise<ConnectorListener> {
    const { createServer } = await import('node:http')
    const received: URL[] = []
    const server = createServer((request, response) => {
        received.push(new URL(request.url ?? '/', 'http://127.0.0.1'))
        response.writeHead(200, { 'content-type': 'text/plain' })
        response.end('Connector received the callback.')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string')
        throw new Error('No listener port.')
    return {
        redirectUri: `http://127.0.0.1:${address.port}/callback`,
        received,
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections()
                server.close(() => resolve())
            }),
    }
}
