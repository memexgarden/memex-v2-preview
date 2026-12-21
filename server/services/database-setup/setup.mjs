/* oxlint-disable no-console */
import { readFile } from 'node:fs/promises'
import { Client } from 'pg'
import { databaseVerifier } from './credential.mjs'

async function setup() {
    const connectionString = process.env.MEMEX_DATABASE_URL
    const target = new URL(connectionString)
    if (
        target.protocol !== 'postgresql:' ||
        target.hostname !== 'memex-db.railway.internal' ||
        target.port !== '5432' ||
        target.pathname !== '/postgres' ||
        target.username !== 'postgres' ||
        !target.password ||
        target.search ||
        target.hash
    ) {
        throw new Error('Expected the private memex-db connection')
    }

    const authVerifier = databaseVerifier(
        process.env.MEMEX_AUTH_DATABASE_PASSWORD,
    )
    const restVerifier = databaseVerifier(
        process.env.MEMEX_REST_DATABASE_PASSWORD,
    )
    const provisionSql = await readFile(
        new URL('./provision-role.sql', import.meta.url),
        'utf8',
    )
    const client = new Client({
        connectionString,
        connectionTimeoutMillis: 10_000,
    })
    try {
        await client.connect()
        await client.query('BEGIN')
        await client.query(
            "SELECT set_config('memex.install_auth_verifier', $1, true), set_config('memex.install_authenticator_verifier', $2, true)",
            [authVerifier, restVerifier],
        )
        await client.query(provisionSql)
        await client.query('COMMIT')
        console.log('Memex Auth and PostgREST database logins provisioned')

        await client.query('ANALYZE')
        console.log('ANALYZE completed on memex-db')
    } finally {
        await client.end()
    }
}

try {
    await setup()
} catch (error) {
    console.error(
        'memex-db setup failed',
        /^[0-9A-Z]{5}$/.test(error.code ?? '') ? error.code : '',
    )
    process.exitCode = 1
}
