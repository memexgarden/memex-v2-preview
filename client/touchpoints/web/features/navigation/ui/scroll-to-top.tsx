import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

export const ScrollToTop = () => {
    const { pathname } = useLocation()

    // Effect: scrolls the window to the top when the route path changes.
    useEffect(() => {
        window.scrollTo(0, 0)
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each new path scrolls to the top
    }, [pathname])

    return null
}
