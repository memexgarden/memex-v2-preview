import { Fragment } from 'react'
import { getMeaningfulSearchTerms } from '../../utils'
import { splitLatexSegments } from '@/utils/latex-segments'
import { useUIContext } from '@/ui-scripts/context-provider'
import { LatexFormulaLogic } from '@/utils/latex-renderer/latex-formula-logic'
import { useLogic } from '@/features/core/logic/use-logic'

type HighlightPattern = {
    splitRegex: RegExp
    testRegex: RegExp
}

const highlightPatternCache = new Map<string, HighlightPattern>()

const trimCache = <T,>(cache: Map<string, T>, maxSize: number) => {
    if (cache.size <= maxSize) {
        return
    }

    const oldestKey = cache.keys().next().value
    if (oldestKey != null) {
        cache.delete(oldestKey)
    }
}

const getSearchTerms = (query: string): string[] => {
    return getMeaningfulSearchTerms(query)
}

const getHighlightPattern = (query: string): HighlightPattern | null => {
    const normalizedQuery = query.trim()
    if (!normalizedQuery) {
        return null
    }

    const cachedPattern = highlightPatternCache.get(normalizedQuery)
    if (cachedPattern) {
        return cachedPattern
    }

    const terms = getSearchTerms(normalizedQuery)
    if (terms.length === 0) {
        return null
    }

    const escapedTerms = terms.map((term) =>
        term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
    const pattern = escapedTerms.join('|')
    const nextPattern = {
        splitRegex: new RegExp(`(${pattern})`, 'gi'),
        testRegex: new RegExp(`^(?:${pattern})$`, 'i'),
    }

    highlightPatternCache.set(normalizedQuery, nextPattern)
    trimCache(highlightPatternCache, 100)

    return nextPattern
}

export function escapeInlineHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

const RESULT_CARD_LATEX_OPTIONS = {
    output: 'mathml',
    throwOnError: false,
    strict: false,
} as const

const LatexFormula = ({
    latex,
    displayMode,
}: {
    latex: string
    displayMode: boolean
}) => {
    const context = useUIContext()
    const { state } = useLogic({
        LogicClass: LatexFormulaLogic,
        deps: {
            bgModules: context.bgModules,
            options: RESULT_CARD_LATEX_OPTIONS,
        },
        inputs: { latex, displayMode },
    })

    return (
        <span
            className="inline-flex items-center align-middle"
            data-testid="latex-formula"
            dangerouslySetInnerHTML={{
                __html: state.html ?? escapeInlineHtml(latex),
            }}
        />
    )
}

export const HighlightedText = ({
    text,
    query,
    renderLatex = false,
}: {
    text?: string | null
    query: string
    renderLatex?: boolean
}) => {
    const safeText = typeof text === 'string' ? text : ''
    const highlightPattern = getHighlightPattern(query)
    const renderTextPart = (part: string, key: string | number) => {
        if (!highlightPattern) {
            return <span key={key}>{part}</span>
        }

        const parts = part.split(highlightPattern.splitRegex)
        return (
            <Fragment key={key}>
                {parts.map((childPart, i) =>
                    highlightPattern.testRegex.test(childPart) ? (
                        <span className="text-foreground p-0" key={i}>
                            {childPart}
                        </span>
                    ) : (
                        <span key={i}>{childPart}</span>
                    ),
                )}
            </Fragment>
        )
    }

    if (!renderLatex) {
        return <>{renderTextPart(safeText, 'text')}</>
    }

    return (
        <>
            {splitLatexSegments(safeText).map((segment, i) =>
                segment.type === 'latex' ? (
                    <LatexFormula
                        key={i}
                        latex={segment.text}
                        displayMode={segment.displayMode}
                    />
                ) : (
                    renderTextPart(segment.text, i)
                ),
            )}
        </>
    )
}
