import { Logic } from '@app/common/features/core/logic/logic'

interface Star {
    x: number
    y: number
    size: number
    speedX: number
    speedY: number
    alpha: number
}

export interface StarsCanvasLogicDependencies {
    containerRef: { readonly current: HTMLElement | null }
    particleCount: number
    particleDensityPercent: number
    colorRgb: string
    minSize: number
    maxSize: number
    particleSizePercent: number
    minAlpha: number
    maxAlpha: number
    maxSpeed: number
    window: Window
}

export class StarsCanvasLogic extends Logic<
    { initialInputs: StarsCanvasLogicDependencies },
    Record<string, never>
> {
    readonly canvasRef: { current: HTMLCanvasElement | null } = {
        current: null,
    }

    private stars: Star[] = []
    private animationFrameId = 0
    private separationFrame = 0
    private context: CanvasRenderingContext2D | null = null

    constructor(deps: { initialInputs: StarsCanvasLogicDependencies }) {
        super({ deps, initialState: {} })
    }

    connectCanvas(): void {
        const canvas = this.canvasRef.current
        if (canvas == null) {
            return
        }
        this.context = canvas.getContext('2d')
        if (this.context == null) {
            return
        }

        this.updateSize()
        this.draw()
        this.currentInputs.window.addEventListener('resize', this.updateSize)
    }

    disconnectCanvas = (): void => {
        this.currentInputs.window.cancelAnimationFrame(this.animationFrameId)
        this.currentInputs.window.removeEventListener('resize', this.updateSize)
        this.context = null
        this.stars = []
    }

    private updateSize = (): void => {
        const canvas = this.canvasRef.current
        const container = this.currentInputs.containerRef.current
        if (canvas == null || container == null) {
            return
        }

        canvas.width = container.clientWidth
        canvas.height = container.clientHeight
        const densityFactor = Math.max(
            0.01,
            this.currentInputs.particleDensityPercent / 100,
        )
        const sizeFactor = Math.max(
            0.05,
            this.currentInputs.particleSizePercent / 100,
        )
        const maxStarCount = 12000
        const maxAttempts = 30

        this.stars = []
        const starCount = Math.min(
            maxStarCount,
            Math.max(
                1,
                Math.round(this.currentInputs.particleCount * densityFactor),
            ),
        )
        for (let i = 0; i < starCount; i++) {
            const candidateSize =
                (Math.random() *
                    (this.currentInputs.maxSize - this.currentInputs.minSize) +
                    this.currentInputs.minSize) *
                sizeFactor
            let attempts = 0
            let candidate: Star | null = null

            while (attempts < maxAttempts && candidate == null) {
                const x = Math.random() * canvas.width
                const y = Math.random() * canvas.height
                const collides = this.stars.some(
                    (star) =>
                        Math.hypot(star.x - x, star.y - y) <
                        star.size + candidateSize,
                )
                if (!collides) {
                    candidate = {
                        x,
                        y,
                        size: candidateSize,
                        speedX:
                            (Math.random() - 0.5) * this.currentInputs.maxSpeed,
                        speedY:
                            (Math.random() - 0.5) * this.currentInputs.maxSpeed,
                        alpha:
                            Math.random() *
                                (this.currentInputs.maxAlpha -
                                    this.currentInputs.minAlpha) +
                            this.currentInputs.minAlpha,
                    }
                }
                attempts += 1
            }

            if (candidate != null) {
                this.stars.push(candidate)
            }
        }
    }

    private resolveOverlaps(): void {
        for (let i = 0; i < this.stars.length; i++) {
            const starA = this.stars[i]
            for (let j = i + 1; j < this.stars.length; j++) {
                const starB = this.stars[j]
                const dx = starB.x - starA.x
                const dy = starB.y - starA.y
                const distance = Math.hypot(dx, dy)
                const minDistance = starA.size + starB.size

                if (distance === 0) {
                    const jitterX = Math.random() * 2 - 1
                    const jitterY = Math.random() * 2 - 1
                    const jitterLength = Math.hypot(jitterX, jitterY) || 1
                    starA.x += (jitterX / jitterLength) * 0.5
                    starA.y += (jitterY / jitterLength) * 0.5
                    continue
                }

                if (distance < minDistance) {
                    const overlap = minDistance - distance
                    const nx = dx / distance
                    const ny = dy / distance
                    const shiftX = (nx * overlap) / 2
                    const shiftY = (ny * overlap) / 2

                    starA.x -= shiftX
                    starA.y -= shiftY
                    starB.x += shiftX
                    starB.y += shiftY
                    starA.speedX -= nx * 0.05
                    starA.speedY -= ny * 0.05
                    starB.speedX += nx * 0.05
                    starB.speedY += ny * 0.05
                }
            }
        }
    }

    private draw = (): void => {
        const canvas = this.canvasRef.current
        const context = this.context
        if (canvas == null || context == null) {
            return
        }

        context.clearRect(0, 0, canvas.width, canvas.height)
        context.fillStyle = this.currentInputs.window
            .getComputedStyle(canvas)
            .getPropertyValue('--foreground')
            .trim()
        for (const star of this.stars) {
            star.x += star.speedX
            star.y += star.speedY
            star.speedX += (Math.random() - 0.5) * 0.02
            star.speedY += (Math.random() - 0.5) * 0.02
            star.speedX *= 0.99
            star.speedY *= 0.99

            if (star.x < -8) {
                star.x = canvas.width + 8
            }
            if (star.x > canvas.width + 8) {
                star.x = -8
            }
            if (star.y < -8) {
                star.y = canvas.height + 8
            }
            if (star.y > canvas.height + 8) {
                star.y = -8
            }

            const fadeFactor = 1 - star.y / canvas.height
            const alpha = star.alpha * Math.max(0, Math.min(1, fadeFactor))
            if (alpha <= 0) {
                continue
            }
            context.globalAlpha = alpha
            context.beginPath()
            context.arc(star.x, star.y, star.size, 0, Math.PI * 2)
            context.fill()
            context.globalAlpha = 1
        }

        this.separationFrame = (this.separationFrame + 1) % 3
        if (this.separationFrame === 0) {
            this.resolveOverlaps()
        }
        this.animationFrameId = this.currentInputs.window.requestAnimationFrame(
            this.draw,
        )
    }
}
