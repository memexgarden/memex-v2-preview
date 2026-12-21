import {
    BENCH_PERFORMANCE_ENV,
    BENCH_POSTGRES_SYSTEM_SETTINGS,
    BENCH_SERVICE_LIMITS,
    BENCH_VOLUME_IOPS,
} from './bench-machine-profile.mjs'

export const BENCH_NETEM_UNIT = 'memex-bench-netem.service'
export const BENCH_DROP_IN = '50-bench-limits.conf'

// systemd drop-ins on the self-hosted install's own units: each service gets
// the limits of the Railway service that runs it in production.
function limitsDropIn(serviceName, limits, disk) {
    return [
        `# ${serviceName} runs as ${limits.railway} in production.`,
        '[Service]',
        `CPUQuota=${limits.cpus * 100}%`,
        `MemoryMax=${limits.memoryBytes}`,
        'MemorySwapMax=0',
        ...(limits.volume
            ? [
                  `IOReadIOPSMax=${disk} ${BENCH_VOLUME_IOPS}`,
                  `IOWriteIOPSMax=${disk} ${BENCH_VOLUME_IOPS}`,
              ]
            : []),
        '',
    ].join('\n')
}

export function renderBenchOverrides({ disk, netDelayMs }) {
    const files = {}
    for (const [serviceName, limits] of Object.entries(BENCH_SERVICE_LIMITS)) {
        files[`dropin-memex-${serviceName}.service`] = limitsDropIn(
            serviceName,
            limits,
            disk,
        )
    }
    files['performance.env'] = `${Object.entries(BENCH_PERFORMANCE_ENV)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')}\n`
    files['postgres-system.sql'] = `${Object.entries(
        BENCH_POSTGRES_SYSTEM_SETTINGS,
    )
        .map(([key, value]) => `ALTER SYSTEM SET ${key} = '${value}';`)
        .join('\n')}\n`
    if (netDelayMs > 0) {
        files[BENCH_NETEM_UNIT] = [
            '[Unit]',
            'Description=Memex bench network delay (Railway private network)',
            'After=network-online.target',
            'Before=memex.target',
            '',
            '[Service]',
            'Type=oneshot',
            'RemainAfterExit=yes',
            // Services and OrbStack's localhost forward both use loopback:
            // each round trip gains twice netDelayMs.
            `ExecStart=/usr/sbin/tc qdisc replace dev lo root netem delay ${netDelayMs}ms`,
            'ExecStop=/usr/sbin/tc qdisc del dev lo root',
            '',
            '[Install]',
            'WantedBy=multi-user.target',
            '',
        ].join('\n')
    }
    return files
}
