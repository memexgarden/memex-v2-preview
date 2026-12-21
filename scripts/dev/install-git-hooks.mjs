import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import hooks from 'simple-git-hooks'
import { classifyHooks } from '../../.agents/hooks/install-git-hooks.ts'
import manifest from '../../package.json' with { type: 'json' }

// simple-git-hooks uses the same directory for the checkout and the .git
// folder. Load this worktree's configuration even when installing via main.
const config = manifest['simple-git-hooks']
export default config

async function install() {
    if (hooks.skipInstall()) return
    const location = spawnSync(
        'git',
        ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        { encoding: 'utf8' },
    )
    if (location.status !== 0) return
    if (spawnSync('git', ['config', '--get', 'core.hooksPath']).status === 0) {
        console.warn(
            'Keeping the configured Git hooks path. Check that it runs the Memex pre-commit guard.',
        )
        return
    }
    const hooksDirectory = path.join(location.stdout.trimEnd(), 'hooks')
    const states = () =>
        Object.values(classifyHooks({ hooksDirectory, config }))
    const before = states()
    if (before.includes('foreign')) {
        console.warn(
            'Keeping custom Git hooks. Check that they run the Memex pre-commit guard.',
        )
        return
    }
    if (before.every((state) => state === 'current')) return
    const primary = execFileSync(
        'git',
        ['worktree', 'list', '--porcelain', '-z'],
        { encoding: 'utf8' },
    )
        .split('\0')[0]
        .slice('worktree '.length)
    await hooks.setHooksFromConfig(primary, [
        process.execPath,
        import.meta.filename,
        import.meta.filename,
    ])
    if (states().some((state) => state !== 'current')) {
        throw new Error(
            'Memex Git hooks were not installed in the shared hooks directory.',
        )
    }
}

if (import.meta.main) {
    install().catch((error) => {
        console.error(error)
        process.exitCode = 1
    })
}
