import facebookIcon from '@/files/icons/facebook.svg?inline'
import redditIcon from '@/files/icons/reddit.svg?inline'
import tiktokLogoIcon from '@/files/icons/tiktok.svg?inline'
import xLogoIcon from '@/files/icons/x_logo_2023.svg?inline'
import youtubeLogoIcon from '@/files/icons/youtube-logo.svg?inline'

const asSvgDataUrl = (svgMarkup: string): string =>
    `data:image/svg+xml;utf8,${encodeURIComponent(svgMarkup)}`

export const OBSIDIAN_INLINE_RESULT_CARD_ICONS: Record<string, string> = {
    '/public/files/icons/facebook.svg': asSvgDataUrl(facebookIcon),
    '/public/files/icons/reddit.svg': asSvgDataUrl(redditIcon),
    '/public/files/icons/tiktok.svg': asSvgDataUrl(tiktokLogoIcon),
    '/public/files/icons/x_logo_2023.svg': asSvgDataUrl(xLogoIcon),
    '/public/files/icons/youtube-logo.svg': asSvgDataUrl(youtubeLogoIcon),
}
