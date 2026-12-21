import { Logic } from '@app/common/features/core/logic/logic'
import { Animated, Easing } from 'react-native'

export type MobileLayoutEffect = {
    key: string
    dependencies: readonly unknown[]
    run: () => void | (() => void)
}

export class LayoutLogic extends Logic<
    Record<string, never>,
    Record<string, never>
> {
    readonly updateIntroAnimationValues = [
        new Animated.Value(0),
        new Animated.Value(0),
        new Animated.Value(0),
    ]

    constructor(deps: Record<string, never>) {
        super({ deps, initialState: {} })
    }

    createUpdateIntroAnimation(showOverlay: boolean): (() => void) | void {
        if (!showOverlay) {
            this.updateIntroAnimationValues.forEach((value) =>
                value.setValue(0),
            )
            return
        }

        this.updateIntroAnimationValues.forEach((value) => value.setValue(0))
        const animation = Animated.stagger(
            100,
            this.updateIntroAnimationValues.map((value) =>
                Animated.timing(value, {
                    toValue: 1,
                    duration: 1000,
                    easing: Easing.inOut(Easing.ease),
                    useNativeDriver: true,
                }),
            ),
        )
        animation.start()
        return () => animation.stop()
    }
}
