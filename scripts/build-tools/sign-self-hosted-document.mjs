import { createPrivateKey, sign } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import process from 'node:process'

const [inputPath, outputPath] = process.argv.slice(2)
if (!inputPath || !outputPath) {
    throw new Error(
        'Usage: node scripts/build-tools/sign-self-hosted-document.mjs <payload.json> <signed.json>',
    )
}

const keyId = process.env.MEMEX_SIGNING_KEY_ID?.trim()
const privateKeyPath = process.env.MEMEX_SIGNING_PRIVATE_KEY_FILE?.trim()
if (!keyId || !privateKeyPath) {
    throw new Error(
        'MEMEX_SIGNING_KEY_ID and MEMEX_SIGNING_PRIVATE_KEY_FILE are required',
    )
}

const payloadValue = JSON.parse(await readFile(inputPath, 'utf8'))
const payloadBytes = Buffer.from(JSON.stringify(payloadValue))
const privateKey = createPrivateKey(await readFile(privateKeyPath, 'utf8'))
const signature = sign(null, payloadBytes, privateKey)
await writeFile(
    outputPath,
    `${JSON.stringify(
        {
            algorithm: 'Ed25519',
            keyId,
            payload: payloadBytes.toString('base64url'),
            signature: signature.toString('base64url'),
        },
        null,
        2,
    )}\n`,
    { mode: 0o600 },
)
