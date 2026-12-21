import {
    copyFile,
    lstat,
    readFile,
    readlink,
    symlink,
    writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const sourceDir = path.dirname(fileURLToPath(import.meta.url))
const outputDir = path.resolve(sourceDir, '../../../dist/client/sdk')
const sourceDist = path.join(sourceDir, 'dist')
const sourceDistTarget = '../../../dist/client/sdk'
const manifest = JSON.parse(
    await readFile(path.join(sourceDir, 'package.json'), 'utf8'),
)

manifest.main = './index.js'
manifest.types = './index.d.ts'
manifest.exports['.'] = { types: './index.d.ts', import: './index.js' }
manifest.files = ['*.js', '*.d.ts', 'README.md']

await writeFile(
    path.join(outputDir, 'package.json'),
    `${JSON.stringify(manifest, null, 4)}\n`,
)
await copyFile(path.join(sourceDir, 'README.md'), path.join(outputDir, 'README.md'))

const existing = await lstat(sourceDist).catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
})
if (!existing) {
    await symlink(sourceDistTarget, sourceDist, 'dir')
} else if (
    !existing.isSymbolicLink() ||
    (await readlink(sourceDist)) !== sourceDistTarget
) {
    throw new Error(`Cannot link SDK output: ${sourceDist} already exists`)
}
