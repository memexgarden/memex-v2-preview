export interface ExtensionTestUser {
    id: string
    email: string
    password: string
}

/** Read-only probes of the namespace database, for action-scoped persisted-state assertions. */
export interface ExtensionDatabase {
    query<Row extends Record<string, unknown>>(
        sql: string,
        params?: unknown[],
    ): Promise<Row[]>
}
