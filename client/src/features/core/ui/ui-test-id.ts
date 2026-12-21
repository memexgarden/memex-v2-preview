export function withGeneratedUiTestId<T extends Element>(
    element: T,
    testId: string,
): T {
    if (!element.hasAttribute('data-testid')) {
        element.setAttribute('data-testid', testId)
    }

    return element
}
