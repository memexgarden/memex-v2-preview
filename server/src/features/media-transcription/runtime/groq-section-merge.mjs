const OVERLAP_SEARCH_PADDING_SECONDS = 1.0
const MAX_ANCHOR_TIME_DIFF_SECONDS = 1.2
const MIN_EDGE_CONTEXT_SECONDS = 0.8
const SEGMENT_TARGET_PAUSE_GAP_SECONDS = 0.75
const SEGMENT_MEDIUM_PAUSE_GAP_SECONDS = 0.5
const SEGMENT_MEDIUM_MIN_DURATION_SECONDS = 4.0
const SEGMENT_SOFT_MAX_DURATION_SECONDS = 12.0
const SEGMENT_HARD_MAX_DURATION_SECONDS = 15.0
const SEGMENT_HARD_MAX_WORDS = 30

export function normalizeGroqResponseWithWords(
    rawResponse,
    shouldDiscardSegment,
) {
    const rawSegments = Array.isArray(rawResponse?.segments)
        ? rawResponse.segments
        : []
    const keptSegments = rawSegments
        .filter((segment) => !shouldDiscardSegment(segment))
        .map((segment) => ({
            start: segment.start,
            end: segment.end,
            text: segment.text,
        }))

    const rawWords = Array.isArray(rawResponse?.words) ? rawResponse.words : []
    const words = []
    for (const item of rawWords) {
        const word = typeof item?.word === 'string' ? item.word.trim() : ''
        const start = Number(item?.start)
        const end = Number(item?.end)
        if (!word || !Number.isFinite(start) || !Number.isFinite(end)) {
            continue
        }
        if (rawSegments.length > 0) {
            const overlapsKeptSegment = keptSegments.some((segment) => {
                const segStart = Number(segment.start)
                const segEnd = Number(segment.end)
                return (
                    Number.isFinite(segStart) &&
                    Number.isFinite(segEnd) &&
                    end >= segStart - 0.05 &&
                    start <= segEnd + 0.05
                )
            })
            if (!overlapsKeptSegment) {
                continue
            }
        }
        words.push({
            word,
            start: Math.max(0, start),
            end: Math.max(start, end),
        })
    }

    // Sections are stitched at word timestamps; guessing them from segment
    // times would misplace words at the cut. Failing lets the section's
    // second copy run, and a transcription that still fails reaches Sentry.
    if (
        rawWords.length === 0 &&
        keptSegments.some((segment) => String(segment.text ?? '').trim())
    ) {
        throw new Error('Groq returned speech without word timestamps')
    }

    const text =
        rawSegments.length > 0
            ? keptSegments
                  .map((segment) => String(segment.text ?? '').trim())
                  .filter(Boolean)
                  .join(' ')
            : (rawResponse?.text ?? '')

    return {
        text,
        segments: keptSegments,
        words,
        transcription_info: {
            duration: rawResponse?.duration,
            language: rawResponse?.language,
        },
    }
}

export function clipSegmentsToRange(segments, startSeconds, endSeconds) {
    if (!Array.isArray(segments) || segments.length === 0) {
        return []
    }
    return segments.filter((segment) => {
        const start = Number(segment?.start)
        const end = Number(segment?.end)
        if (!Number.isFinite(start) || !Number.isFinite(end)) {
            return false
        }
        const mid = (start + end) / 2
        return mid >= startSeconds && mid < endSeconds
    })
}

function normalizeWordToken(word) {
    return String(word ?? '')
        .toLowerCase()
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

function editDistanceAtMostOne(left, right) {
    if (left === right) return true
    if (Math.abs(left.length - right.length) > 1) return false
    let i = 0
    let j = 0
    let edits = 0
    while (i < left.length && j < right.length) {
        if (left[i] === right[j]) {
            i += 1
            j += 1
            continue
        }
        edits += 1
        if (edits > 1) return false
        if (left.length > right.length) i += 1
        else if (right.length > left.length) j += 1
        else {
            i += 1
            j += 1
        }
    }
    return edits + (left.length - i) + (right.length - j) <= 1
}

function matchTokens(leftWord, rightWord) {
    const leftNorm = normalizeWordToken(leftWord)
    const rightNorm = normalizeWordToken(rightWord)
    if (!leftNorm || !rightNorm) return null
    if (leftNorm === rightNorm) return 'exact'
    if (
        leftNorm.length >= 5 &&
        rightNorm.length >= 5 &&
        editDistanceAtMostOne(leftNorm, rightNorm)
    ) {
        return 'fuzzy'
    }
    return null
}

function wordMid(word) {
    return (word.start + word.end) / 2
}

function endsSentence(word) {
    return /[.!?]["')\]]*$/.test(String(word ?? '').trim())
}

function endsClause(word) {
    return /[,;:]["')\]]*$/.test(String(word ?? '').trim())
}

function startsWithUppercaseLetter(word) {
    const cleaned = String(word ?? '').replace(/^[^\p{L}]+/u, '')
    if (!cleaned) return false
    const first = cleaned[0]
    return first === first.toUpperCase() && first !== first.toLowerCase()
}

function startsWithLowercaseLetter(word) {
    const cleaned = String(word ?? '').replace(/^[^\p{L}]+/u, '')
    if (!cleaned) return false
    const first = cleaned[0]
    return first === first.toLowerCase() && first !== first.toUpperCase()
}

function countDirectionalMatches(leftSlice, lIdx, rightSlice, rIdx, step) {
    let matches = 0
    let l = lIdx + step
    let r = rIdx + step
    for (let steps = 0; steps < 6; steps += 1) {
        if (l < 0 || l >= leftSlice.length || r < 0 || r >= rightSlice.length) {
            break
        }
        if (matchTokens(leftSlice[l].word, rightSlice[r].word)) {
            matches += 1
            l += step
            r += step
            continue
        }
        if (
            l + step >= 0 &&
            l + step < leftSlice.length &&
            matchTokens(leftSlice[l + step].word, rightSlice[r].word)
        ) {
            matches += 1
            l += step * 2
            r += step
            continue
        }
        if (
            r + step >= 0 &&
            r + step < rightSlice.length &&
            matchTokens(leftSlice[l].word, rightSlice[r + step].word)
        ) {
            matches += 1
            l += step
            r += step * 2
            continue
        }
        break
    }
    return matches
}

function stitchWordLists({
    leftWords,
    rightWords,
    cutSec,
    prevCutSec,
    leftClipEndSec,
    rightClipStartSec,
}) {
    if (leftWords.length === 0) return rightWords.slice()
    if (rightWords.length === 0) return leftWords.slice()

    const searchStartSec = Math.max(
        prevCutSec,
        rightClipStartSec - OVERLAP_SEARCH_PADDING_SECONDS,
    )
    const searchEndSec = leftClipEndSec + OVERLAP_SEARCH_PADDING_SECONDS

    let leftWindowStart = leftWords.length
    for (let i = leftWords.length - 1; i >= 0; i -= 1) {
        if (leftWords[i].end < searchStartSec) break
        leftWindowStart = i
    }
    const leftSlice = leftWords.slice(leftWindowStart)

    let rightWindowEnd = 0
    while (
        rightWindowEnd < rightWords.length &&
        rightWords[rightWindowEnd].start <= searchEndSec
    ) {
        rightWindowEnd += 1
    }
    const rightSlice = rightWords.slice(0, rightWindowEnd)

    let bestAnchor = null
    for (let lOff = 0; lOff < leftSlice.length; lOff += 1) {
        const lWord = leftSlice[lOff]
        const lMid = wordMid(lWord)
        for (let rOff = 0; rOff < rightSlice.length; rOff += 1) {
            const rWord = rightSlice[rOff]
            const matchType = matchTokens(lWord.word, rWord.word)
            if (!matchType) continue
            const rMid = wordMid(rWord)
            const timeDiff = Math.abs(lMid - rMid)
            if (timeDiff > MAX_ANCHOR_TIME_DIFF_SECONDS) continue

            const matchCount =
                1 +
                countDirectionalMatches(leftSlice, lOff, rightSlice, rOff, -1) +
                countDirectionalMatches(leftSlice, lOff, rightSlice, rOff, 1)
            const isBoundaryOverlap =
                lOff >= leftSlice.length - 2 && rOff <= 1
            if (
                matchCount < 2 &&
                !(
                    matchType === 'exact' &&
                    ((timeDiff <= 0.6 &&
                        Math.min(leftSlice.length, rightSlice.length) <= 2) ||
                        (isBoundaryOverlap && timeDiff <= 1.5))
                )
            ) {
                continue
            }

            const distFromCut = Math.abs((lMid + rMid) / 2 - cutSec)
            const leftRightContext = leftClipEndSec - lWord.end
            const rightLeftContext = rWord.start - rightClipStartSec
            const punctAgrees =
                endsSentence(lWord.word) === endsSentence(rWord.word)
            const nextLeft = leftSlice[lOff + 1]
            const nextRight = rightSlice[rOff + 1]
            const nextMatches =
                nextLeft &&
                nextRight &&
                Boolean(matchTokens(nextLeft.word, nextRight.word))
            const casingAgrees =
                !nextMatches ||
                startsWithUppercaseLetter(nextLeft.word) ===
                    startsWithUppercaseLetter(nextRight.word)

            let score = matchCount * 10 - distFromCut * 4 - timeDiff * 3
            if (matchType === 'exact') score += 2
            if (punctAgrees && casingAgrees) score += 25
            else if (punctAgrees) score += 10
            if (
                leftRightContext < MIN_EDGE_CONTEXT_SECONDS ||
                rightLeftContext < MIN_EDGE_CONTEXT_SECONDS
            ) {
                score -= 15
            }

            if (!bestAnchor || score > bestAnchor.score) {
                bestAnchor = { lOff, rOff, score }
            }
        }
    }

    if (bestAnchor) {
        const lIdx = leftWindowStart + bestAnchor.lOff
        const rIdx = bestAnchor.rOff
        const keptLeft = leftWords.slice(0, lIdx + 1)
        const keptRight = rightWords.slice(rIdx + 1)

        if (keptLeft.length > 0 && keptRight.length > 0) {
            const leftAnchor = keptLeft[keptLeft.length - 1]
            const rightAnchor = rightWords[rIdx]
            const nextLeftWord = leftWords[lIdx + 1]
            const nextRightWord = keptRight[0]
            const nextWordMatched =
                nextLeftWord &&
                Boolean(matchTokens(nextLeftWord.word, nextRightWord.word))

            if (
                endsSentence(leftAnchor.word) &&
                !endsSentence(rightAnchor.word) &&
                startsWithLowercaseLetter(nextRightWord.word)
            ) {
                keptLeft[keptLeft.length - 1] = {
                    ...leftAnchor,
                    word: rightAnchor.word,
                }
            } else if (
                !endsSentence(leftAnchor.word) &&
                nextWordMatched &&
                startsWithUppercaseLetter(nextRightWord.word) &&
                startsWithLowercaseLetter(nextLeftWord.word)
            ) {
                keptRight[0] = { ...nextRightWord, word: nextLeftWord.word }
            } else if (
                !endsSentence(leftAnchor.word) &&
                endsSentence(rightAnchor.word) &&
                startsWithUppercaseLetter(nextRightWord.word)
            ) {
                keptLeft[keptLeft.length - 1] = {
                    ...leftAnchor,
                    word: rightAnchor.word,
                }
            }
        }

        return [...keptLeft, ...keptRight]
    }

    const keptLeft = leftWords.filter(
        (word) => wordMid(word) < cutSec || word.end <= prevCutSec,
    )
    const keptRight = rightWords.filter((word) => wordMid(word) >= cutSec)
    if (
        keptLeft.length > 0 &&
        keptRight.length > 0 &&
        matchTokens(keptLeft[keptLeft.length - 1].word, keptRight[0].word) &&
        Math.abs(wordMid(keptLeft[keptLeft.length - 1]) - wordMid(keptRight[0])) <=
            1.5
    ) {
        keptRight.shift()
    }
    return [...keptLeft, ...keptRight]
}

function roundTimestamp(seconds) {
    return Math.round(seconds * 1000) / 1000
}

export function buildSegmentsFromWords(words) {
    if (!Array.isArray(words) || words.length === 0) return []

    const segments = []
    let currentWords = []
    const flush = () => {
        if (currentWords.length === 0) return
        const first = currentWords[0]
        const last = currentWords[currentWords.length - 1]
        segments.push({
            start: roundTimestamp(first.start),
            end: roundTimestamp(Math.max(first.start, last.end)),
            text: currentWords.map((item) => item.word).join(' '),
        })
        currentWords = []
    }

    for (let i = 0; i < words.length; i += 1) {
        const word = words[i]
        if (currentWords.length > 0) {
            const prev = currentWords[currentWords.length - 1]
            const segDuration = prev.end - currentWords[0].start
            const gap = Math.max(0, word.start - prev.end)
            const shouldBreak =
                (endsSentence(prev.word) &&
                    (segDuration >= 2.0 ||
                        gap >= 0.4 ||
                        currentWords.length >= 8)) ||
                gap >= SEGMENT_TARGET_PAUSE_GAP_SECONDS ||
                (gap >= SEGMENT_MEDIUM_PAUSE_GAP_SECONDS &&
                    segDuration >= SEGMENT_MEDIUM_MIN_DURATION_SECONDS) ||
                (segDuration >= SEGMENT_SOFT_MAX_DURATION_SECONDS &&
                    (endsClause(prev.word) || gap >= 0.25)) ||
                segDuration >= SEGMENT_HARD_MAX_DURATION_SECONDS ||
                currentWords.length >= SEGMENT_HARD_MAX_WORDS
            if (shouldBreak) flush()
        }
        currentWords.push(word)
    }

    flush()
    return segments
}

export function mergeSectionTranscriptions(orderedSections, mediaDurationMs) {
    if (!Array.isArray(orderedSections) || orderedSections.length === 0) {
        return {
            text: '',
            segments: [],
            transcription_info: {
                language: undefined,
                duration: mediaDurationMs / 1000,
                duration_after_vad: undefined,
            },
        }
    }

    const detectedLanguage = orderedSections.find(
        (item) => item.response?.transcription_info?.language,
    )?.response?.transcription_info?.language

    const totalDurationAfterVad = orderedSections.reduce((total, item) => {
        const value = item.response?.transcription_info?.duration_after_vad
        return total + (typeof value === 'number' ? value : 0)
    }, 0)

    if (orderedSections.length === 1) {
        const only = orderedSections[0]
        const clipOffsetSec = (only.section?.clipStartMs ?? 0) / 1000
        const segments = (only.response?.segments ?? []).map((segment) => ({
            ...segment,
            start:
                typeof segment.start === 'number'
                    ? roundTimestamp(segment.start + clipOffsetSec)
                    : segment.start,
            end:
                typeof segment.end === 'number'
                    ? roundTimestamp(segment.end + clipOffsetSec)
                    : segment.end,
        }))
        return {
            text: String(only.response?.text ?? '').trim(),
            segments,
            transcription_info: {
                language: detectedLanguage,
                duration: mediaDurationMs / 1000,
                duration_after_vad:
                    totalDurationAfterVad > 0
                        ? totalDurationAfterVad
                        : undefined,
            },
        }
    }

    let mergedWords = []
    let prevCutSec = 0

    for (let i = 0; i < orderedSections.length; i += 1) {
        const { section, response } = orderedSections[i]
        const clipStartSec = section.clipStartMs / 1000
        const sectionWords = (response?.words ?? []).map((item) => ({
            word: item.word,
            start: item.start + clipStartSec,
            end: item.end + clipStartSec,
        }))

        if (i === 0) {
            mergedWords = sectionWords
            continue
        }

        const prevSection = orderedSections[i - 1].section
        const cutSec = prevSection.endMs / 1000
        mergedWords = stitchWordLists({
            leftWords: mergedWords,
            rightWords: sectionWords,
            cutSec,
            prevCutSec,
            leftClipEndSec: prevSection.clipEndMs / 1000,
            rightClipStartSec: clipStartSec,
        })
        prevCutSec = cutSec
    }

    const segments = buildSegmentsFromWords(mergedWords)
    const text = segments
        .map((segment) => segment.text.trim())
        .filter(Boolean)
        .join(' ')
        .trim()

    return {
        text,
        segments,
        transcription_info: {
            language: detectedLanguage,
            duration: mediaDurationMs / 1000,
            duration_after_vad:
                totalDurationAfterVad > 0 ? totalDurationAfterVad : undefined,
        },
    }
}
