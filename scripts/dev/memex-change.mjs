import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8' }).trimEnd()

function fail(message) {
    process.stderr.write(`${message}\n`)
    process.exit(1)
}

const [action, name, base = 'HEAD'] = process.argv.slice(2)
const common = git('rev-parse', '--path-format=absolute', '--git-common-dir')
const directory = git('rev-parse', '--absolute-git-dir')
const root = git('rev-parse', '--show-toplevel')
const branch = git('branch', '--show-current')

if (action === 'start') {
    if (!name || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) {
        fail('Use pnpm run memex:change start <short-hyphenated-name> [base].')
    }
    const commit = git(
        'rev-parse',
        '--verify',
        '--end-of-options',
        `${base}^{commit}`,
    )
    const main = git('worktree', 'list', '--porcelain', '-z')
        .split('\0')[0]
        .slice('worktree '.length)
    const target = path.join(
        path.dirname(main),
        `${path.basename(main)}-${name}`,
    )
    // Git refuses an existing branch or occupied path. Never bind a new
    // request to an old change merely because their names match.
    git('worktree', 'add', '-b', `feature/${name}`, target, commit)
    process.stdout.write(`${target}\n`)
} else if (
    action === 'core' &&
    existsSync(path.join(root, 'memex-version.json'))
) {
    fail('Update this instance from Memex with the sync-memex skill.')
} else if (['require', 'status', 'core'].includes(action)) {
    if (
        directory === common ||
        !branch ||
        ['main', 'master', 'develop'].includes(branch)
    ) {
        fail(
            'Use a dedicated linked worktree on a change branch. Run pnpm run memex:change start <name> [base].',
        )
    }
    if (action === 'status') {
        process.stdout.write(
            JSON.stringify(
                {
                    root,
                    branch,
                    head: git('rev-parse', 'HEAD'),
                    instance: existsSync(path.join(root, 'memex-version.json')),
                    changes: git('status', '--short'),
                },
                null,
                2,
            ) + '\n',
        )
    }
} else {
    fail('Usage: pnpm run memex:change start <name> [base] | status | require')
}
