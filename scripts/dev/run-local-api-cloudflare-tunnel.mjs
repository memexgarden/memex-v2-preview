/* oxlint-disable no-console */
import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { spawn } from 'child_process'

const repoRoot = resolve(import.meta.dirname, '../..')
const defaultTokenFile = resolve(
    repoRoot,
    '.codex-tmp/cloudflared-local-api.token',
)
const defaultMetaFile = resolve(
    repoRoot,
    '.codex-tmp/cloudflared-local-api.meta',
)
const defaultOriginUrl = 'http://127.0.0.1:54321'

function readMeta(filePath) {
    if (!existsSync(filePath)) {
        return {}
    }

    const entries = readFileSync(filePath, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const separatorIndex = line.indexOf('=')
            if (separatorIndex === -1) {
                return null
            }
            return [
                line.slice(0, separatorIndex),
                line.slice(separatorIndex + 1),
            ]
        })
        .filter(Boolean)

    return Object.fromEntries(entries)
}

function assertCloudflaredAvailable() {
    const check = spawn('cloudflared', ['--version'], { stdio: 'ignore' })

    return new Promise((resolveCheck, rejectCheck) => {
        check.on('error', () => {
            rejectCheck(
                new Error(
                    'cloudflared is not installed or is not available on PATH.',
                ),
            )
        })
        check.on('exit', (code) => {
            if (code === 0) {
                resolveCheck()
                return
            }
            rejectCheck(new Error(`cloudflared --version exited with ${code}`))
        })
    })
}

function assertTokenFile(tokenFile) {
    if (!existsSync(tokenFile)) {
        throw new Error(
            `Missing Cloudflare tunnel token file: ${tokenFile}\n` +
                'Expected the existing local-api tunnel token there, or pass CLOUDFLARED_TOKEN_FILE.',
        )
    }
}

async function main() {
    const tokenFile = process.env.CLOUDFLARED_TOKEN_FILE || defaultTokenFile
    const originUrl = process.env.LOCAL_MEMEX_TUNNEL_ORIGIN || defaultOriginUrl
    const meta = readMeta(defaultMetaFile)
    const publicUrl = meta.HOSTNAME ? `https://${meta.HOSTNAME}` : null
    const webhookUrl = publicUrl
        ? `${publicUrl}/api/v1/functions/stripe-webhook`
        : null

    assertTokenFile(tokenFile)
    await assertCloudflaredAvailable()

    console.log(`Forwarding Cloudflare tunnel to ${originUrl}`)
    if (publicUrl) {
        console.log(`Public local API URL: ${publicUrl}`)
    }
    if (webhookUrl) {
        console.log(`Stripe webhook URL: ${webhookUrl}`)
    }
    console.log(
        'Keep this process running while testing local Stripe checkout.',
    )

    const child = spawn(
        'cloudflared',
        [
            'tunnel',
            '--no-autoupdate',
            '--protocol',
            process.env.CLOUDFLARED_PROTOCOL || 'http2',
            '--loglevel',
            process.env.CLOUDFLARED_LOG_LEVEL || 'info',
            'run',
            '--token-file',
            tokenFile,
        ],
        {
            cwd: repoRoot,
            stdio: 'inherit',
        },
    )

    child.on('exit', (code, signal) => {
        if (signal) {
            process.kill(process.pid, signal)
            return
        }
        process.exit(code ?? 0)
    })
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
})
