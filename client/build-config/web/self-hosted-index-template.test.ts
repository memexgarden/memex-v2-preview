import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { clientDir } from '../paths'

const template = readFileSync(
    resolve(clientDir, 'touchpoints/self-hosting/web/index.template.html'),
    'utf8',
)

function runRuntimeConfigGuard(runtimeConfig?: object): string[] {
    const guard = [...template.matchAll(/<script>([\s\S]*?)<\/script>/g)]
        .map((match) => match[1] ?? '')
        .find((script) => script.includes('/runtime-config.js'))
    if (!guard) {
        throw new Error('Runtime config guard script not found')
    }
    const written: string[] = []
    const context: Record<string, unknown> = {
        document: { write: (html: string) => written.push(html) },
    }
    if (runtimeConfig) {
        context.__memexRuntimeConfig = runtimeConfig
    }
    runInNewContext(guard, context)
    return written
}

describe('self-hosted index template runtime config', () => {
    it('loads /runtime-config.js before the module entry without an injected config', () => {
        expect(runRuntimeConfigGuard()).toEqual([
            '<script src="/runtime-config.js"></script>',
        ])
        expect(template.indexOf('/runtime-config.js')).toBeLessThan(
            template.indexOf('<script type="module" src="{{ENTRY}}">'),
        )
    })

    it('skips /runtime-config.js when native has injected the config', () => {
        expect(runRuntimeConfigGuard({ publicOrigin: 'https://x' })).toEqual([])
    })

    it('has no unconditional /runtime-config.js tag', () => {
        expect(template).not.toContain(
            '<script src="/runtime-config.js"></script>',
        )
    })
})
