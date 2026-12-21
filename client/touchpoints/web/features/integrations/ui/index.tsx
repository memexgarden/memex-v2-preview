import { Navigate, useLocation } from 'react-router-dom'

export default function IntegrationsPage() {
    const location = useLocation()

    return (
        <Navigate
            replace
            to={{
                pathname: '/get-started',
                search: location.search,
                hash: '#integrations',
            }}
        />
    )
}
