// Loaded only to construct the public validation exception on a malformed response.
import {
    defaultErrorMap,
    getErrorMap,
    getParsedType,
    makeIssue,
    ZodError,
    type IssueData,
} from 'zod'
import type { ResponseIssue } from './instance-response-parser'

export function invalidInstanceResponse(issues: ResponseIssue[]): Error {
    const override = getErrorMap()
    const errorMaps =
        override === defaultErrorMap ? [override] : [override, defaultErrorMap]
    return new ZodError(
        issues.map(({ data, path, expected, tooSmall }) => {
            const issueData: IssueData = tooSmall
                ? {
                      code: 'too_small',
                      minimum: 1,
                      type: tooSmall,
                      inclusive: true,
                      exact: false,
                      message: undefined,
                  }
                : {
                      code: 'invalid_type',
                      expected,
                      received: getParsedType(data),
                  }
            return makeIssue({ data, path, errorMaps, issueData })
        }),
    )
}
