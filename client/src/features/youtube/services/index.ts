export interface YoutubeVideoCaptureServiceInterface {
    captureScreenshot(): Promise<{
        base64: string
        mimeType: string
    } | null>
}

export class YoutubeVideoCaptureService implements YoutubeVideoCaptureServiceInterface {
    constructor(private readonly document: Document) {}

    async captureScreenshot(): Promise<{
        base64: string
        mimeType: string
    } | null> {
        const targetContainer = this.document.getElementById('movie_player')
        if (!targetContainer) {
            return null
        }

        const screenshotTarget = targetContainer.getElementsByClassName(
            'html5-main-video',
        )[0] as HTMLVideoElement

        if (!screenshotTarget || screenshotTarget.tagName !== 'VIDEO') {
            return null
        }

        const canvas = this.document.createElement('canvas')
        canvas.width = screenshotTarget.offsetWidth
        canvas.height = screenshotTarget.offsetHeight

        const context = canvas.getContext('2d')
        if (!context) {
            return null
        }

        context.drawImage(screenshotTarget, 0, 0, canvas.width, canvas.height)

        const dataUrl = canvas.toDataURL('image/jpeg')
        const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
        if (!matches) {
            return null
        }

        return {
            mimeType: matches[1],
            base64: matches[2],
        }
    }
}
