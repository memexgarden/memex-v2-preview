declare module '@shared/wrapper.ts' {
    import type {
        FunctionHandler,
        FunctionHandlerDeps,
        FunctionHandlerOptions,
    } from '~/functions/types'

    export type WrapperOptions = FunctionHandlerOptions
    export type WrapperDeps = FunctionHandlerDeps

    export type EdgeHandler<
        Input = unknown,
        Output = unknown,
    > = FunctionHandler<Input, Output>
}
