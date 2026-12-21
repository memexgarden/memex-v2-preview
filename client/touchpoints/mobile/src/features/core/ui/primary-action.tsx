import { Pressable, StyleSheet, Text } from 'react-native'
import type { ComponentProps } from 'react'
import {
    nativeRadius,
    nativeSpace,
    nativeText,
    useNativeTokens,
} from './tokens'

export function PrimaryAction({
    style,
    ...props
}: ComponentProps<typeof Pressable>) {
    const tokens = useNativeTokens()
    return (
        <Pressable
            {...props}
            style={(state) => [
                styles.action,
                { backgroundColor: tokens.primary },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

export function PrimaryActionText({
    style,
    ...props
}: ComponentProps<typeof Text>) {
    const tokens = useNativeTokens()
    return (
        <Text
            {...props}
            style={[styles.text, { color: tokens.primaryForeground }, style]}
        />
    )
}

/** Outlined action next to a PrimaryAction, same size. */
export function SecondaryAction({
    style,
    ...props
}: ComponentProps<typeof Pressable>) {
    const tokens = useNativeTokens()
    return (
        <Pressable
            {...props}
            style={(state) => [
                styles.action,
                styles.secondaryAction,
                { borderColor: tokens.border },
                typeof style === 'function' ? style(state) : style,
            ]}
        />
    )
}

export function SecondaryActionText({
    style,
    ...props
}: ComponentProps<typeof Text>) {
    const tokens = useNativeTokens()
    return (
        <Text
            {...props}
            style={[styles.text, { color: tokens.foreground }, style]}
        />
    )
}

const styles = StyleSheet.create({
    action: {
        minHeight: nativeSpace(12),
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: nativeSpace(2),
        borderRadius: nativeRadius.lg,
        paddingHorizontal: nativeSpace(4),
    },
    secondaryAction: { borderWidth: 1 },
    text: {
        ...nativeText.sm,
        fontWeight: '700',
    },
})
