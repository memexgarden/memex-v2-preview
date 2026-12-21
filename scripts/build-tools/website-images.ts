// Node sees imported images as absolute filenames. React also emits preload
// links for these images, so resolve both attributes before serving the HTML.
export function resolveWebsiteImages(
    html: string,
    clientDir: string,
    assets: ReadonlyMap<string, string>,
) {
    return html
        .replaceAll(clientDir + '/src/files/', '/public/files/')
        .replace(/(?:src|href)="([^"]+)"/g, (tag, src: string) => {
            if (!src.startsWith(clientDir + '/')) return tag
            const url = assets.get(src)
            if (!url) throw new Error('Missing website asset: ' + src)
            return tag.replace(src, url)
        })
}
