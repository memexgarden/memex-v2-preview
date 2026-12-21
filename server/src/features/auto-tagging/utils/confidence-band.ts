export type AutoTagConfidenceBand = 0 | 1 | 2 | 3 | 4 | 5

export function confidenceBandFromPercentage(
    percentage: number,
): AutoTagConfidenceBand {
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
        throw new Error('Auto-tagging confidence must be between 0 and 100')
    }
    if (percentage === 0) return 0
    if (percentage <= 20) return 1
    if (percentage <= 40) return 2
    if (percentage <= 60) return 3
    if (percentage <= 80) return 4
    return 5
}
