import type {
    LibraryInvalidationServiceInterface,
    LibraryInvalidationSession,
} from './types'

const CHANNEL = 'memex_library_invalidation'

export class PostgresLibraryInvalidationService implements LibraryInvalidationServiceInterface {
    constructor(private readonly connectionString: string) {}

    async createSession(): Promise<LibraryInvalidationSession> {
        const { Client } = await import('pg')
        const client = new Client({
            connectionString: this.connectionString,
            application_name: 'memex-library-invalidation',
            connectionTimeoutMillis: 10_000,
            query_timeout: 10_000,
            keepAlive: true,
            keepAliveInitialDelayMillis: 30_000,
        })
        return {
            observe: ({ onError, onEnd, onNotification }) => {
                client.on('error', onError)
                client.on('end', onEnd)
                client.on('notification', ({ channel, payload }) => {
                    if (channel === CHANNEL) onNotification(payload)
                })
            },
            connect: () => client.connect(),
            listen: () => client.query(`LISTEN ${CHANNEL}`),
            query: (sql) => client.query(sql),
            close: () => client.end(),
        }
    }
}
