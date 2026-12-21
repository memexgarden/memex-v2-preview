import { createContext, createElement, useContext, type ReactNode } from 'react'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'

// Native owners need diagnostics without importing the DOM App; upstream candidate.
const NativeLogicLoggerContext = createContext<LoggerServiceInterface | null>(
    null,
)

export function NativeLogicProvider(props: {
    logger: LoggerServiceInterface
    children: ReactNode
}) {
    return createElement(
        NativeLogicLoggerContext.Provider,
        {
            value: props.logger,
        },
        props.children,
    )
}

export function useNativeLogicLogger(): LoggerServiceInterface {
    const logger = useContext(NativeLogicLoggerContext)
    if (!logger) throw new Error('Native Logic requires NativeLogicProvider')
    return logger
}
