import * as Native from 'react-native'
import type * as React from 'react'
import { Button, StyleSheet } from 'react-native'
import { nativeText, useNativeTokens } from '~/features/core/ui/tokens'
import { useAppContext } from '~/features/core/ui/native-app-context'
import { useNativeLogicInstance } from '~/features/core/logic/use-native-logic'

export function SearchScreen() {
    const { globalState, globalLogic } = useAppContext()
    const authState = useNativeLogicInstance(globalLogic.plugins.auth)

    return (
        <Container>
            <ScreenText>
                Search Screen ({globalState.colorTheme} mode)
            </ScreenText>
            <Button
                title="Toggle Theme"
                onPress={globalLogic.toggleColorTheme}
            />
            <Button
                title="Increment Count"
                onPress={globalLogic.plugins.auth.incrementCount}
            />
            <ScreenText>Count: {authState.count}</ScreenText>
        </Container>
    )
}

const Container = (props: React.ComponentProps<typeof Native.View> & {}) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.View
            {...rest}
            style={[
                styles.container,
                { backgroundColor: tokens.background },
                style,
            ]}
        />
    )
}

const ScreenText = (props: React.ComponentProps<typeof Native.Text> & {}) => {
    const { style, ...rest } = props
    const tokens = useNativeTokens()
    return (
        <Native.Text
            {...rest}
            style={[styles.text, { color: tokens.foreground }, style]}
        />
    )
}

const styles = StyleSheet.create({
    container: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    text: { ...nativeText['2xl'] },
})
