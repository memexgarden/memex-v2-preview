declare module '*.ttf' {
    const asset: number
    export default asset
}

declare module '*.png' {
    const asset: number
    export default asset
}

declare module '*?inline' {
    const source: string
    export default source
}

// Built by `build-config/plugins/shadow-root-styles.ts`; same as `client/vite-env.d.ts`.
declare module '*?inline&memex-shadow-root' {
    export const shadowRootCss: string
    export const propertyDeclarations: string[]
    export const fontFaceRules: string[]
    export const documentCssEdits: [
        start: number,
        end: number,
        original: string,
    ][][]
}
