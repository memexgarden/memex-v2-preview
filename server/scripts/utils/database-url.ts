import process from 'node:process'

type ResolveDatabaseUrlOptions = {
    databaseUrl: string
    passwordEnvKey?: string
    promptLabel?: string
}

function isPostgresUrl(value: string): boolean {
    try {
        const parsed = new URL(value)
        return (
            parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:'
        )
    } catch {
        return false
    }
}

function promptHidden(question: string): Promise<string> {
    if (!process.stdin.isTTY || !process.stderr.isTTY) {
        throw new Error(
            'Database URL is missing a password and stdin/stdout are not interactive. Set MEMEX_DB_PASSWORD or pass a password-bearing --database-url.',
        )
    }

    return new Promise((resolve, reject) => {
        const stdin = process.stdin
        const stderr = process.stderr
        const wasRaw = stdin.isRaw
        let value = ''

        const cleanup = (): void => {
            stdin.off('data', onData)
            if (typeof stdin.setRawMode === 'function') {
                stdin.setRawMode(wasRaw)
            }
            stdin.pause()
        }

        const finish = (): void => {
            cleanup()
            stderr.write('\n')
            resolve(value)
        }

        const onData = (chunk: Buffer | string): void => {
            const input = String(chunk)

            for (const char of input) {
                if (char === '\u0003') {
                    cleanup()
                    stderr.write('\n')
                    reject(new Error('Cancelled password prompt'))
                    return
                }

                if (char === '\r' || char === '\n') {
                    finish()
                    return
                }

                if (char === '\u007f' || char === '\b') {
                    value = value.slice(0, -1)
                    continue
                }

                value += char
            }
        }

        stderr.write(question)
        stdin.setEncoding('utf8')
        if (typeof stdin.setRawMode === 'function') {
            stdin.setRawMode(true)
        }
        stdin.resume()
        stdin.on('data', onData)
    })
}

export async function resolveDatabaseUrlWithPassword(
    options: ResolveDatabaseUrlOptions,
): Promise<string> {
    if (!isPostgresUrl(options.databaseUrl)) {
        throw new Error(
            'Invalid database URL. Expected a postgresql://... or postgres://... connection string.',
        )
    }

    const parsed = new URL(options.databaseUrl)
    if (parsed.password || !parsed.username || !parsed.hostname) {
        return options.databaseUrl
    }

    const passwordEnvKey = options.passwordEnvKey ?? 'MEMEX_DB_PASSWORD'
    const passwordFromEnv = process.env[passwordEnvKey]
    const password =
        passwordFromEnv && passwordFromEnv.length > 0
            ? passwordFromEnv
            : await promptHidden(
                  `${options.promptLabel ?? 'Database'} password for ${decodeURIComponent(parsed.username)}@${parsed.hostname}: `,
              )

    if (!password) {
        throw new Error('Database password cannot be empty')
    }

    parsed.password = password
    return parsed.toString()
}
