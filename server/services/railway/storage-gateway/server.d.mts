import type { Server } from 'node:http'

export function createStorageGatewayServer(
    env?: Record<string, string | undefined>,
): Server
