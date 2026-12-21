import process from 'node:process'
import { spawn } from 'child_process'
import { resolve } from 'path'

const repoRoot = resolve(import.meta.dirname, '../..')
const rawArgs = process.argv.slice(2)
const shouldTypecheck =
    rawArgs.includes('--typecheck') ||
    process.env.VALIDATE_TOUCHED_TYPECHECK === '1'
const shouldSkipTypecheck =
    rawArgs.includes('--no-typecheck') ||
    process.env.VALIDATE_TOUCHED_TYPECHECK === '0'
const files = rawArgs.filter((arg) => !arg.startsWith('--'))
const lintableFiles = files.filter((file) =>
    /\.(?:ts|tsx|js|jsx|mjs)$/.test(file),
)

function run(command, args) {
    return new Promise((resolveRun) => {
        const child = spawn(command, args, {
            cwd: repoRoot,
            env: process.env,
            stdio: 'inherit',
        })
        child.on('close', (code) => resolveRun(code ?? 1))
    })
}

if (files.length === 0) {
    process.stderr.write(
        'Usage: pnpm run validate:touched <changed-file> [...]\n',
    )
    process.exit(1)
}

let exitCode = 0

if (lintableFiles.length > 0) {
    exitCode = await run('pnpm', ['run', 'lint:files', ...lintableFiles])
}

// React Compiler skips a component it cannot handle without any error, and
// the component then loses its memoization. Lint does not catch every case.
const compilerFiles = files.filter((file) => /\.tsx?$/.test(file))
if (exitCode === 0 && compilerFiles.length > 0) {
    exitCode = await run('node', [
        'scripts/checks/check-react-compiler-coverage.mjs',
        ...compilerFiles,
    ])
}

if (exitCode === 0 && shouldTypecheck && !shouldSkipTypecheck) {
    const touchesCommon = files.some((file) => file.startsWith('common/'))
    const touchesApp = files.some(
        (file) =>
            (file.startsWith('client/') &&
                !file.startsWith('client/touchpoints/mobile/')) ||
            file.startsWith('common/'),
    )
    const touchesBackend = files.some(
        (file) => file.startsWith('server/') || file.startsWith('common/'),
    )
    const touchesMobile = files.some(
        (file) =>
            file.startsWith('client/touchpoints/mobile/') ||
            file.startsWith('common/'),
    )

    if (touchesCommon) {
        exitCode = await run('pnpm', ['run', 'check:common'])
    }
    if (exitCode === 0 && touchesApp) {
        exitCode = await run('pnpm', ['run', 'check:ext'])
    }
    if (exitCode === 0 && touchesBackend) {
        exitCode = await run('pnpm', ['run', 'check:backend'])
    }
    if (exitCode === 0 && touchesMobile) {
        exitCode = await run('pnpm', ['run', 'check:mobile'])
    }
}

if (exitCode === 0 && !shouldTypecheck) {
    process.stdout.write(
        'validate:touched completed lint-only validation. Add --typecheck when API/type-surface changes need affected source checks.\n',
    )
}

process.exit(exitCode)
