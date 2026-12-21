import { Logic } from '@app/common/features/core/logic/logic'
import { Animated, Easing } from 'react-native'

type IndicatorState = {
    indicatorStyle: {
        transform: { rotate: Animated.AnimatedInterpolation<string> }[]
    }
}

export class WebViewLoadingIndicatorLogic extends Logic<
    object,
    IndicatorState
> {
    private readonly spinValue: Animated.Value

    constructor(deps: object) {
        const spinValue = new Animated.Value(0)
        super({
            deps,
            initialState: {
                indicatorStyle: {
                    transform: [
                        {
                            rotate: spinValue.interpolate({
                                inputRange: [0, 1],
                                outputRange: ['0deg', '360deg'],
                            }),
                        },
                    ],
                },
            },
        })
        this.spinValue = spinValue
    }

    protected async onInitialize(): Promise<void> {
        const animation = Animated.loop(
            Animated.timing(this.spinValue, {
                toValue: 1,
                duration: 1000,
                easing: Easing.linear,
                useNativeDriver: true,
            }),
        )
        animation.start()
        this.registerCleanup(() => animation.stop())
    }
}
