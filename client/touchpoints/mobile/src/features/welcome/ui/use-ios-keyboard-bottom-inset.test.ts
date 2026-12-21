import { describe, expect, it, vi } from 'vitest'
import { computeIosKeyboardBottomInset } from './use-ios-keyboard-bottom-inset'

vi.mock('react-native', () => ({
    Keyboard: {
        isVisible: () => false,
        metrics: () => undefined,
        addListener: () => ({ remove: () => undefined }),
    },
}))

describe('computeIosKeyboardBottomInset', () => {
    it('returns the exact overlap for a docked iPhone keyboard', () => {
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 874,
                endCoordinates: { screenY: 538, height: 336 },
            }),
        ).toBe(336)
    })

    it('tracks taller emoji and shorter no-suggestion keyboards', () => {
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 874,
                endCoordinates: { screenY: 494, height: 380 },
            }),
        ).toBe(380)
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 874,
                endCoordinates: { screenY: 582, height: 292 },
            }),
        ).toBe(292)
    })

    it('returns 0 when the keyboard is hidden or off-screen', () => {
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 874,
                endCoordinates: { screenY: 874, height: 336 },
            }),
        ).toBe(0)
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 874,
                endCoordinates: null,
            }),
        ).toBe(0)
    })

    it('returns 0 for Prefer Cross-Fade Transitions bogus screenY=0 frames', () => {
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 874,
                endCoordinates: { screenY: 0, height: 336 },
            }),
        ).toBe(0)
    })

    it('ignores floating/undocked iPad keyboards', () => {
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 1024,
                endCoordinates: { screenY: 420, height: 260 },
            }),
        ).toBe(0)
    })

    it('handles hardware keyboard shortcut bar and partial Stage Manager overlap', () => {
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 1024,
                endCoordinates: { screenY: 969, height: 55 },
            }),
        ).toBe(55)
        expect(
            computeIosKeyboardBottomInset({
                windowHeight: 700,
                endCoordinates: { screenY: 580, height: 336 },
            }),
        ).toBe(120)
    })
})
