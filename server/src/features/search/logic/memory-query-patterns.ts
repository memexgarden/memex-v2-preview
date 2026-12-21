export const ANNOTATION_MEMORY_QUERY_PATTERNS = [
    /\bmy\s+(annotation\s+)?note\b/i,
    /\bmy\s+(saved\s+)?highlight\b/i,
    /\b(saved\s+)?note\s+(attached|about|comparing|from|where|with)\b/i,
    /\b(saved\s+)?highlight\s+(attached|about|comparing|from|where|with)\b/i,
    /\bthe\s+note\s+(attached|about|comparing|from|where|with)\b/i,
    /\bthe\s+highlight\s+(attached|about|comparing|from|where|with)\b/i,
    /\b(?:saved\s+)?(?:note|highlight)\s+(?:saying|explaining|showing|describing|mentioning)\b/i,
]
export const GENERIC_MEMORY_QUERY_PATTERNS = [
    /\bthe\s+(post|thing|one|item)\s+(about|where|that|with)\b/i,
    /\bthat\s+(post|thing|one|item)\b/i,
    /\b(which\s+)?(saved|bookmarked)\s+(post|thing|item|thread)\b/i,
    /\bthe\s+.+\b(trick|take|thread)\b/i,
]
export const IMAGE_MEMORY_QUERY_PATTERNS = [
    /\b(image|images|photo|photos|picture|pictures|screenshot|screenshots)\b/i,
]
export const PODCAST_MEMORY_QUERY_PATTERNS = [/\bpodcast\s+episode\b/i]
export const EXPLICIT_YOUTUBE_INTENT_PATTERN =
    /\b(?:youtube|youtu\.be|video|videos|watch|clip|clips|channel|transcript)\b/i
export const EXPLICIT_WEB_INTENT_PATTERN = /\b(?:site|web|webpage|website)\b/i
