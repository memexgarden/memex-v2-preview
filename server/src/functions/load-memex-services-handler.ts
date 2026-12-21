type MemexServicesFunctionName =
    | 'connect-self-hosted-instance'
    | 'self-hosted-services'
    | 'get-content'
    | 'prices'

export async function loadMemexServicesHandler(
    name: MemexServicesFunctionName,
) {
    switch (name) {
        case 'connect-self-hosted-instance': {
            const module =
                await import('../features/memex-services/functions/connect-self-hosted-instance.js')
            return module.connectSelfHostedInstance
        }
        case 'self-hosted-services': {
            const module =
                await import('../features/memex-services/functions/self-hosted-services.js')
            return module.selfHostedServices
        }
        case 'get-content': {
            const module =
                await import('../features/content-api/functions/get-content.js')
            return module.getContent
        }
        case 'prices': {
            const module =
                await import('../features/memex-services/functions/prices.js')
            return module.prices
        }
    }
}
