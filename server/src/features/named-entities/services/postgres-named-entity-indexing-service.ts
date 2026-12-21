export type PostgresNotification = {
    channel: string
    payload?: string
}

export type PostgresNotificationClient = {
    connect(): Promise<unknown>
    query(sql: string): Promise<unknown>
    end(): Promise<void>
    on(event: 'error', listener: (error: Error) => void): unknown
    on(event: 'end', listener: () => void): unknown
    on(
        event: 'notification',
        listener: (notification: PostgresNotification) => void,
    ): unknown
}

export type PostgresNotificationClientFactory = (config: {
    connectionString?: string
    application_name: string
}) => PostgresNotificationClient

export interface NamedEntityIndexingServiceInterface {
    subscribe(params: {
        channel: string
        applicationName: string
        onNotification: (notification: PostgresNotification) => void
        onError: (error: Error) => void
        onEnd: () => void
    }): Promise<void>
    closeAll(): Promise<Error[]>
}

export class PostgresNamedEntityIndexingService implements NamedEntityIndexingServiceInterface {
    private readonly clients = new Set<PostgresNotificationClient>()

    constructor(
        private readonly createClient: PostgresNotificationClientFactory,
        private readonly connectionString?: string,
    ) {}

    async subscribe(params: {
        channel: string
        applicationName: string
        onNotification: (notification: PostgresNotification) => void
        onError: (error: Error) => void
        onEnd: () => void
    }): Promise<void> {
        const client = this.createClient({
            connectionString: this.connectionString,
            application_name: params.applicationName,
        })
        client.on('error', params.onError)
        client.on('end', () => {
            this.clients.delete(client)
            params.onEnd()
        })
        client.on('notification', (notification) => {
            if (notification.channel === params.channel) {
                params.onNotification(notification)
            }
        })

        this.clients.add(client)
        try {
            await client.connect()
            if (this.clients.has(client)) {
                await client.query(`LISTEN ${params.channel}`)
            }
            if (!this.clients.has(client)) {
                throw new Error(
                    'Postgres notification subscription closed during startup',
                )
            }
        } catch (error) {
            if (this.clients.delete(client)) {
                await client.end().catch(() => undefined)
            }
            throw error
        }
    }

    async closeAll(): Promise<Error[]> {
        const clients = [...this.clients]
        this.clients.clear()
        const results = await Promise.allSettled(
            clients.map(async (client) => client.end()),
        )
        return results.flatMap((result) =>
            result.status === 'rejected'
                ? [
                      result.reason instanceof Error
                          ? result.reason
                          : new Error(String(result.reason)),
                  ]
                : [],
        )
    }
}
