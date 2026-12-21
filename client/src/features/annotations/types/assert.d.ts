import type { assert as chaiAssert } from 'chai'
import type { assert as sinonAssert } from 'sinon'

// Signature of the additional `assert.rejects` method on the global assertion object.
type Rejects = <T>(
    promiseResult: Promise<T>,
    errorMessage: RegExp | string,
) => Promise<T>

// During tests bootstrap, we expose chai's assert as a global and merge it with
// sinon's one.
declare global {
    const assert: typeof chaiAssert & typeof sinonAssert & { rejects: Rejects }
}
