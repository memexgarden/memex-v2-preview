export function parseRedditUrl(
    url: string,
): { subreddit: string; postId: string } | null {
    const match = url
        .trim()
        .match(
            /^(?:https?:\/\/(?:www\.|old\.|new\.)?reddit\.com)?\/r\/([^/]+)\/comments\/([^/?#]+)/i,
        )
    if (!match) {
        return null
    }
    return { subreddit: match[1], postId: match[2] }
}

export function parseSubredditUrl(url: string): { subreddit: string } | null {
    const match = url
        .trim()
        .match(
            /^(?:https?:\/\/(?:www\.|old\.|new\.)?reddit\.com)?\/r\/([^/?#]+)\/?(?:\?[^#]*)?(?:#.*)?$/i,
        )
    if (!match) {
        return null
    }
    return { subreddit: match[1] }
}
