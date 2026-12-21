import net from 'node:net'

export function isPortListeningOnLoopback(port) {
    return new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port })
        const finish = (listening) => {
            socket.removeAllListeners()
            socket.destroy()
            resolve(listening)
        }
        socket.setTimeout(250)
        socket.once('connect', () => finish(true))
        socket.once('timeout', () => finish(false))
        socket.once('error', () => finish(false))
    })
}

function canBindLoopbackPort(port) {
    return new Promise((resolve) => {
        const probe = net.createServer()
        probe.unref()
        probe.once('error', (error) => {
            resolve(error?.code !== 'EADDRINUSE' && error?.code !== 'EACCES')
        })
        probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
            probe.close(() => resolve(true))
        })
    })
}

export async function assertPortAvailable(port, serviceName, config) {
    if (!Number.isInteger(port) || port <= 0) return
    const listening = await isPortListeningOnLoopback(port)
    const bindable = listening ? false : await canBindLoopbackPort(port)
    if (listening || !bindable) {
        const offsetHint =
            config?.mode === 'local'
                ? ` Stop the process using port ${port} or pass --port-offset <N> (currently ${config.portOffset ?? 0}).`
                : ` Stop the process using port ${port} or configure a different port.`
        throw new Error(
            `Cannot start "${serviceName}": port ${port} is already in use on 127.0.0.1.${offsetHint}`,
        )
    }
}

export async function assertServicePortsAvailable(service, config) {
    const ports = [
        service.port,
        ...(Array.isArray(service.extraPorts) ? service.extraPorts : []),
    ].filter(
        (port, index, list) =>
            Number.isInteger(port) && port > 0 && list.indexOf(port) === index,
    )
    for (const port of ports) {
        await assertPortAvailable(port, service.name, config)
    }
}
