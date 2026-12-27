import type { Appearance, Stage } from '../stage'
import { loadRig, type Format, type Warning } from './assets'
import { createDriver } from './driver'
import { createSurface } from './surface'

async function prepare(host: HTMLElement, url: string, version: Format, warn: Warning) {
  const loaded = await loadRig(url, version, warn)
  let surface: ReturnType<typeof createSurface> | undefined
  function dispose() {
    try { loaded.model.destroy() }
    finally { surface?.destroy() }
  }
  try {
    const driver = createDriver(loaded, version, warn)
    surface = createSurface(host, loaded)
    await surface.init(() => driver.update(16))
    return { driver, surface, loaded, dispose }
  } catch (cause) {
    dispose()
    throw cause
  }
}

/** One independently disposable, transparent stage for the floating pet or a wardrobe preview. */
export async function createLive(
  host: HTMLElement, url: string, version: Format, onError?: Warning,
): Promise<Stage> {
  const warn: Warning = message => onError?.(message)
  let scene = await prepare(host, url, version, warn)
  let disposed = false, paused = false, restoring = false, stopped = false, eco = false
  let frame = 0, previous = performance.now(), activeUntil = previous + 2000
  let due = previous
  let h = 0, v = 0, look: Appearance | undefined
  const active = () => !disposed && !paused && !restoring && !stopped && !document.hidden
  const animateFor = (ms: number) => {
    const now = performance.now()
    if (now >= activeUntil) due = Math.min(due, now)
    activeUntil = Math.max(activeUntil, now + ms)
  }
  function render(dt: number) {
    try {
      scene.driver.update(dt)
      scene.surface.draw()
    } catch (error) {
      stopped = true
      warn('模型绘制中断，请重新载入。' + (error instanceof Error ? ' ' + error.message : ''))
    }
  }
  function loop(now: number) {
    if (!active()) return
    if (now >= due - 0.5 && now > previous) {
      const fps = now < activeUntil ? (eco ? 26 : 60) :
        now < activeUntil + 10000 ? (eco ? 18 : 30) : (eco ? 10 : 15)
      // Advance the deadline, not the last RAF timestamp. Otherwise 26 fps on
      // a 60 Hz monitor rounds down to 20 and the animation gradually drifts.
      const step = 1000 / fps
      due = (now - due > step ? now : due) + step
      const elapsed = now - previous
      previous = now
      if (host.clientWidth && host.clientHeight) render(Math.min(150, elapsed))
    }
    frame = requestAnimationFrame(loop)
  }
  function resume() {
    cancelAnimationFrame(frame)
    due = previous = performance.now()
    if (active()) frame = requestAnimationFrame(loop)
  }

  // An invalid GL context can also invalidate SDK-owned masking buffers. Rebuild atomically
  // from the trusted model URL instead of retaining stale handles or requiring an app restart.
  async function restore(event: Event) {
    event.preventDefault()
    if (disposed || restoring) return
    restoring = true
    cancelAnimationFrame(frame)
    try {
      const fresh = await prepare(host, url, version, warn)
      if (disposed) { fresh.dispose(); return }
      const old = scene
      scene = fresh
      if (look) {
        scene.driver.apply(look)
        scene.surface.apply(look)
      }
      scene.driver.gaze(h, v)
      stopped = false
      render(16)
      attach()
      old.dispose()
    } catch {
      stopped = true
      warn('显卡上下文丢失，模型未能自动恢复。请重新载入模型。')
    } finally {
      restoring = false
      resume()
    }
  }
  function attach() {
    scene.driver.onInvalidate(() => {
      if (paused && !disposed && !restoring && !stopped) render(1)
    })
    scene.surface.canvas.addEventListener('webglcontextlost', restore, { once: true })
    host.append(scene.surface.canvas)
  }
  const resize = new ResizeObserver(() => {
    if (disposed || restoring) return
    scene.surface.resize()
    render(1)
  })
  attach()
  resize.observe(host)
  document.addEventListener('visibilitychange', resume)
  resume()
  return {
    face() {
      return disposed || restoring || stopped ? null : scene.surface.face()
    },
    gaze(x, y) {
      if (disposed) return
      if (Math.abs(h - x) + Math.abs(v - y) > 0.006) animateFor(900)
      h = x
      v = y
      scene.driver.gaze(h, v)
    },
    react(emotion, gesture, duration) {
      if (disposed) return
      animateFor(Math.min(4500, duration ?? 1800))
      scene.driver.react(emotion, gesture, duration)
    },
    mouth(level) {
      if (disposed) return
      animateFor(180)
      scene.driver.mouth(level)
    },
    hit(x, y) {
      return disposed || restoring || stopped ? null : scene.surface.hit(x, y)
    },
    apply(appearance) {
      if (disposed) return
      look = appearance
      scene.driver.apply(appearance)
      scene.surface.apply(appearance)
      animateFor(950)
      if (!restoring) render(1)
    },
    inspect() {
      return disposed ? { params: [], parts: [], expressions: [], motions: [] } : scene.driver.inspect()
    },
    dyePalette() {
      return disposed || restoring || stopped ? {} : scene.surface.dyePalette()
    },
    partPalette() {
      return disposed || restoring || stopped ? {} : scene.surface.partPalette()
    },
    pickParts(x, y) {
      return disposed || restoring || stopped ? [] : scene.surface.pickParts(x,y)
    },
    snapshot() {
      if (disposed || restoring || stopped) return ''
      // The GL drawing buffer is preserved for alpha hit tests. Redraw without advancing
      // time to capture the exact same pose even when a wardrobe preview is paused.
      scene.surface.draw()
      return scene.surface.canvas.toDataURL('image/png')
    },
    play(label) {
      if (disposed) return
      animateFor(3500)
      scene.loaded.play(scene.loaded.entries.motions.get(label))
    },
    pause(value) {
      if (paused === value || disposed) return
      paused = value
      resume()
    },
    setEco(value) {
      if (eco === value || disposed) return
      eco = value
      due = performance.now()
    },
    destroy() {
      if (disposed) return
      disposed = true
      resize.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', resume)
      scene.surface.canvas.removeEventListener('webglcontextlost', restore)
      scene.dispose()
    },
  }
}
