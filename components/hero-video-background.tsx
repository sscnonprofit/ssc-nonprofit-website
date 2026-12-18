"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Volume2, VolumeX } from "lucide-react"

/**
 * Looping video that plays behind the homepage hero. The static hero photo
 * stays underneath as the poster, so the page paints instantly and the video
 * fades in once the player has loaded.
 *
 * - Starts muted (browsers require it for autoplay).
 * - Any interaction with the hero (click, tap, key) turns the sound on; the
 *   small speaker button toggles it back off.
 * - The player is oversized so YouTube's own title bar / control overlays fall
 *   outside the hero, and it never receives pointer events itself.
 * - Pauses when scrolled out of view. Skipped entirely for visitors who prefer
 *   reduced motion or have data saver on.
 */
/** The video starts (and loops back to) 0:14, skipping the intro. */
const START_SECONDS = 14

export function HeroVideoBackground({ embedUrl }: { embedUrl: string }) {
  const [enabled, setEnabled] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [muted, setMuted] = useState(true)
  const wrapRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const mutedRef = useRef(true)

  const isVimeo = embedUrl.includes("player.vimeo.com")

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    if (reduce || saveData) return
    // Defer past first paint so the poster image wins the LCP.
    const id = window.setTimeout(() => setEnabled(true), 300)
    return () => window.clearTimeout(id)
  }, [])

  // YouTube flashes its own pause / skip overlay when playback starts, then
  // fades it after a few seconds. Keep the player invisible (the hero photo
  // shows instead) until it is playing and that overlay has gone.
  useEffect(() => {
    if (!enabled || isVimeo) return
    let revealTimer: number | undefined
    let lastSeek = 0
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow || typeof e.data !== "string") return
      try {
        const data = JSON.parse(e.data)
        const state = data?.info?.playerState ?? data?.info
        // Loop back to START_SECONDS (YouTube's own loop would restart at 0:00).
        const { currentTime, duration } = data?.info ?? {}
        const now = Date.now()
        if (
          (state === 0 || (typeof duration === "number" && duration > 0 && currentTime >= duration - 0.6)) &&
          now - lastSeek > 2000
        ) {
          lastSeek = now
          const win = frameRef.current?.contentWindow
          win?.postMessage(JSON.stringify({ event: "command", func: "seekTo", args: [START_SECONDS, true] }), "*")
          win?.postMessage(JSON.stringify({ event: "command", func: "playVideo", args: [] }), "*")
        }
        if (data?.event === "onStateChange" || data?.event === "infoDelivery") {
          if (state === 1 && revealTimer === undefined) {
            revealTimer = window.setTimeout(() => setLoaded(true), 4500)
          }
        }
      } catch {
        /* ignore non-JSON messages */
      }
    }
    window.addEventListener("message", onMessage)
    // Fallback if the player never reports its state.
    const fallback = window.setTimeout(() => setLoaded(true), 12000)
    return () => {
      window.removeEventListener("message", onMessage)
      window.clearTimeout(revealTimer)
      window.clearTimeout(fallback)
    }
  }, [enabled, isVimeo])

  const send = useCallback(
    (func: string, args: unknown[] = []) => {
      const win = frameRef.current?.contentWindow
      if (!win) return
      if (isVimeo) {
        const map: Record<string, { method: string; value?: unknown }> = {
          unMute: { method: "setVolume", value: 1 },
          mute: { method: "setVolume", value: 0 },
          playVideo: { method: "play" },
          pauseVideo: { method: "pause" },
        }
        const m = map[func]
        if (m) win.postMessage(JSON.stringify(m), "*")
        return
      }
      win.postMessage(JSON.stringify({ event: "command", func, args }), "*")
    },
    [isVimeo],
  )

  const setSound = useCallback(
    (on: boolean) => {
      mutedRef.current = !on
      setMuted(!on)
      if (on) {
        send("unMute")
        send("setVolume", [100])
        send("playVideo")
      } else {
        send("mute")
      }
    },
    [send],
  )

  // Any interaction with the hero turns the sound on (once).
  useEffect(() => {
    if (!enabled || !loaded) return
    const hero = wrapRef.current?.parentElement
    if (!hero) return
    const turnOn = (e: Event) => {
      if ((e.target as Element | null)?.closest("[data-hero-sound]")) return
      if (mutedRef.current) setSound(true)
      hero.removeEventListener("pointerdown", turnOn)
      hero.removeEventListener("keydown", turnOn)
    }
    hero.addEventListener("pointerdown", turnOn)
    hero.addEventListener("keydown", turnOn)
    return () => {
      hero.removeEventListener("pointerdown", turnOn)
      hero.removeEventListener("keydown", turnOn)
    }
  }, [enabled, loaded, setSound])

  // Pause (and silence) when the hero scrolls out of view.
  useEffect(() => {
    if (!enabled || !loaded) return
    const hero = wrapRef.current?.parentElement
    if (!hero) return
    const io = new IntersectionObserver(
      ([entry]) => send(entry.isIntersecting ? "playVideo" : "pauseVideo"),
      { threshold: 0.1 },
    )
    io.observe(hero)
    return () => io.disconnect()
  }, [enabled, loaded, send])

  if (!enabled) return <div ref={wrapRef} className="hidden" aria-hidden="true" />

  const origin = typeof window !== "undefined" ? encodeURIComponent(window.location.origin) : ""
  const src = isVimeo
    ? `${embedUrl}?background=1&autoplay=1&muted=1&loop=1#t=${START_SECONDS}s`
    : `${embedUrl}?autoplay=1&mute=1&start=${START_SECONDS}&controls=0&disablekb=1&fs=0&iv_load_policy=3&modestbranding=1&playsinline=1&rel=0&enablejsapi=1&origin=${origin}`

  return (
    <>
      <div
        ref={wrapRef}
        aria-hidden="true"
        style={{ containerType: "size" }}
        className={`pointer-events-none absolute inset-0 -z-[15] overflow-hidden transition-opacity duration-[2500ms] ease-in-out ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      >
        {/* 16:9 frame scaled to always cover the hero. The extra 1.25x scale pushes YouTube's
            top title bar and bottom control strip beyond the cropped edges. */}
        <iframe
          ref={frameRef}
          src={src}
          title="Life at Sheboygan Senior Community"
          tabIndex={-1}
          allow="autoplay; encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => {
            if (isVimeo) window.setTimeout(() => setLoaded(true), 1200)
            // Handshake so YouTube accepts postMessage commands.
            frameRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "*")
          }}
          className="pointer-events-none absolute left-1/2 top-1/2 h-[max(100cqh,56.25cqw)] w-[max(100cqw,177.78cqh)] -translate-x-1/2 -translate-y-1/2 scale-125 border-0"
        />
      </div>

      {loaded && (
        <button
          type="button"
          data-hero-sound
          onClick={() => setSound(muted)}
          aria-label={muted ? "Turn video sound on" : "Turn video sound off"}
          aria-pressed={!muted}
          className="absolute bottom-5 right-5 z-10 inline-flex size-11 items-center justify-center rounded-full border border-primary-foreground/30 bg-primary/50 text-primary-foreground backdrop-blur-sm transition-colors hover:bg-primary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {muted ? <VolumeX className="size-5" aria-hidden="true" /> : <Volume2 className="size-5" aria-hidden="true" />}
        </button>
      )}
    </>
  )
}
