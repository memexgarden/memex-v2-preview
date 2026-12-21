/* global fetch, AbortSignal */
import process from 'node:process'
import { URL, URLSearchParams } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

// Pin the native CLI independently of the SDK and verify Meta's release digest.
const version = '1.4.2-R4684.1'
const releases = {
    'linux:x64': [
        'muse-x86-linux',
        'dfb3096c91f4767c4d98006460800b7ba906a0b1a408280a926a8dc19a1af64f',
    ],
    'linux:arm64': [
        'muse-aarch64-linux',
        'fa6974c23307a0d5db91367549e41505a5e7b55dcd66c672eb2dd89c1a125ad6',
    ],
    'darwin:x64': [
        'muse-x86-macos',
        '83b2228e40c58ac3798095936db7ed787b56fc8fd0081209697b8c54fd66ce86',
    ],
    'darwin:arm64': [
        'muse-aarch64-macos',
        'e9987ef4267a648dc1931c2836a23f6f16f8b4417368b126a810bece2abd308d',
    ],
    'win32:x64': [
        'muse-x86-windows.exe',
        '39a97806d315ece0fc5cdbb88c903ef5bc77655f32e66dc22d267a212c5030ba',
    ],
    'win32:arm64': [
        'muse-aarch64-windows.exe',
        'ee47c531d8a665d0a1f46373cb25183da08f7860849e17d55c4430aaec405b9d',
    ],
}
const release = releases[`${process.platform}:${process.arch}`]
if (!release)
    throw new Error(
        `Muse Code does not support ${process.platform}:${process.arch}`,
    )
const [artifact, digest] = release
const destination = resolve(
    process.argv[2] ??
        `node_modules/.bin/muse${process.platform === 'win32' ? '.exe' : ''}`,
)
const hashFile = (bytes) => createHash('sha256').update(bytes).digest('hex')
let installed = false
try {
    installed = hashFile(await readFile(destination)) === digest
} catch (error) {
    if (error.code !== 'ENOENT') throw error
}
if (!installed) {
    await mkdir(dirname(destination), { recursive: true })
    const temporary = `${destination}.${randomUUID()}.download`
    try {
        const url = new URL(
            'https://lookaside.facebook.com/lookaside/muse/download/',
        )
        url.search = new URLSearchParams({
            channel: 'muse',
            version,
            file: artifact,
        }).toString()
        const response = await fetch(url, {
            signal: AbortSignal.timeout(120_000),
        })
        if (!response.ok || !response.body)
            throw new Error(
                `Muse Code download returned HTTP ${response.status}`,
            )
        const checksum = createHash('sha256')
        await pipeline(
            Readable.fromWeb(response.body),
            new Transform({
                transform(chunk, _encoding, callback) {
                    checksum.update(chunk)
                    callback(null, chunk)
                },
            }),
            createWriteStream(temporary, { flags: 'wx', mode: 0o755 }),
        )
        if (checksum.digest('hex') !== digest)
            throw new Error('Muse Code download failed checksum verification')
        await chmod(temporary, 0o755)
        await rename(temporary, destination)
    } finally {
        await rm(temporary, { force: true })
    }
}
process.stdout.write(`Muse Code ${version} installed at ${destination}\n`)
