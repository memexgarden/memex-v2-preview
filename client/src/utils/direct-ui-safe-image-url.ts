/** Safe to render without image-resolution work. */
export function isDirectUiSafeImageUrl(url: string): boolean {
    return url.startsWith('data:') || url.startsWith('blob:')
}
