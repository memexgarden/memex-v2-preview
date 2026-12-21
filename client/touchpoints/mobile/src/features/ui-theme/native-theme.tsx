import type { PropsWithChildren } from 'react'
import { StyleSheet, View } from 'react-native'
import {
    NativeTokensContext,
    nativeTokensByColorTheme,
} from '~/features/core/ui/tokens'
import { useAppContext } from '~/features/core/ui/native-app-context'

export function NativeTheme({ children }: PropsWithChildren) {
    const { globalState } = useAppContext()
    const tokens = nativeTokensByColorTheme[globalState.colorTheme]
    return (
        <NativeTokensContext value={tokens}>
            <View style={[styles.root, { backgroundColor: tokens.background }]}>
                {children}
            </View>
        </NativeTokensContext>
    )
}

const styles = StyleSheet.create({
    root: { flex: 1 },
})
