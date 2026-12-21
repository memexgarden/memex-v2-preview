import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
    listSourceFiles,
    skipKey,
} from './checks/react-compiler-coverage-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceRoots = ['client/src', 'common/src']
const isSourceFile = (file: string) =>
    /\.tsx?$/.test(file) &&
    !file.endsWith('.d.ts') &&
    !/\.(?:test|spec)\./.test(file) &&
    existsSync(resolve(repoRoot, file))

test('lists the source files that sit directly in a root', () => {
    const listed = new Set(
        listSourceFiles({ repoRoot, sourceRoots, isSourceFile }),
    )
    const direct = sourceRoots.flatMap((root) =>
        readdirSync(resolve(repoRoot, root))
            .map((name) => `${root}/${name}`)
            .filter(isSourceFile),
    )
    assert.ok(direct.length > 0, 'the roots hold files at the top level')
    for (const file of direct) assert.ok(listed.has(file), file)
})

test('the skip key holds every reason, sorted and without duplicates', () => {
    const functionKey = 'client/src/a.tsx › Card'
    const first = 'Mutating a value returned from a function'
    const second = 'Cannot reassign variables declared outside of the component'
    assert.equal(
        skipKey(functionKey, [first, second, first]),
        skipKey(functionKey, [second, first]),
    )
    assert.notEqual(
        skipKey(functionKey, [first]),
        skipKey(functionKey, [first, second]),
    )
})
