import { useContext } from 'react'
import { UNSAFE_LocationContext } from 'react-router-dom'

export const useCurrentLocationSearch = (): string => {
    // SearchComponent is shared with in-page UI surfaces that do not mount a router.
    const routerLocation = useContext(UNSAFE_LocationContext)

    if (routerLocation?.location != null) {
        return routerLocation.location.search
    }

    return typeof window !== 'undefined' ? window.location.search : ''
}
