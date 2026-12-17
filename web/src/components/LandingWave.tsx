import { useEffect, useRef } from 'react'

/**
 * Punktwelle hinter der Landingpage: ein Raster aus Punkten in Perspektive, das langsam wogt.
 * Hell sind nur die Kämme. Läuft mit höchstens 30 Bildern pro Sekunde, hält an, wenn der Tab
 * verborgen ist, und zeichnet bei reduzierter Bewegung genau ein stehendes Bild.
 */
export function LandingWave() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return

    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    const buckets = 10
    let width = 0
    let height = 0
    let ratio = 1
    let frame = 0
    let last = 0
    const start = performance.now()

    const resize = () => {
      ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      draw(still.matches ? 0 : (performance.now() - start) / 1000)
    }

    const draw = (time: number) => {
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, width, height)
      if (width === 0 || height === 0) return

      const narrow = width < 640
      const columns = narrow ? 60 : 160
      const rows = narrow ? 28 : 48
      // Die Welle füllt das untere Drittel und steigt nach rechts an, hinter die Anmeldekarte.
      const horizon = height * (narrow ? 0.62 : 0.6)
      const depth = height - horizon
      const paths = Array.from({ length: buckets }, () => new Path2D())

      const sway = Math.sin(time * 0.16) * 0.9
      for (let row = 0; row < rows; row++) {
        const near = row / (rows - 1)
        const scale = 0.25 + 0.75 * near ** 1.6
        const spread = 0.8 + 1.6 * near
        for (let column = 0; column < columns; column++) {
          const across = column / (columns - 1)
          // Der Hauptkamm pendelt um seine Lage rechts unten, statt wegzuwandern.
          const lift =
            Math.sin(across * 3.4 - 2.2 + sway + near * 2.4) * 0.7 +
            Math.sin(across * 8.5 - time * 0.31 + near * 5.3) * 0.22 +
            Math.sin(near * 7 + across * 2 + time * 0.17) * 0.35
          const crest = Math.max(0, Math.min(1, (lift + 0.1) / 1))
          const x = width / 2 + (across - 0.5) * width * spread
          if (x < -4 || x > width + 4) continue
          const rise = narrow ? 0 : across ** 2 * depth * 0.55 * (1 - near * 0.6)
          const y = horizon + near ** 1.35 * depth - lift * depth * 0.38 * scale - rise
          // Zum linken Rand hin läuft die Welle sanft aus, damit kein Kamm hart abbricht.
          const edge = Math.min(1, Math.max(0, x / (width * 0.3))) ** 1.5
          const fade = Math.min(1, near * 4) ** 2 * edge
          const level = Math.min(
            buckets - 1,
            Math.floor((0.26 + 0.74 * crest ** 1.4) * fade * buckets),
          )
          const radius = (0.55 + 1.7 * scale) * (0.75 + 0.6 * crest) * Math.min(1, edge * 2)
          const path = paths[level]
          path?.moveTo(x + radius, y)
          path?.arc(x, y, radius, 0, Math.PI * 2)
        }
      }

      const strength = narrow ? 0.6 : 1
      paths.forEach((path, level) => {
        const share = (level + 1) / buckets
        context.globalAlpha = (0.1 + 0.9 * share) * strength
        context.fillStyle = share > 0.75 ? '#e4d6ff' : share > 0.45 ? '#b48eff' : '#8f5cff'
        // Nur die hellsten Kämme leuchten; ein Schatten pro Pfad, nicht pro Punkt.
        context.shadowBlur = share > 0.75 ? 10 : 0
        context.shadowColor = '#9b6cff'
        context.fill(path)
      })
      context.globalAlpha = 1
      context.shadowBlur = 0
    }

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      if (now - last < 33) return
      last = now
      draw((now - start) / 1000)
    }

    const play = () => {
      cancelAnimationFrame(frame)
      if (still.matches || document.hidden) return
      frame = requestAnimationFrame(tick)
    }

    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    const onMotion = () => {
      resize()
      play()
    }
    document.addEventListener('visibilitychange', play)
    still.addEventListener('change', onMotion)
    resize()
    play()

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('visibilitychange', play)
      still.removeEventListener('change', onMotion)
    }
  }, [])

  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: Die Leinwand ist nicht fokussierbar und nur Schmuck.
    <canvas ref={ref} className="login-wave" aria-hidden="true" />
  )
}
