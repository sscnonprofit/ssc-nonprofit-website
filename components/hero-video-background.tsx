"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal, preconnect } from "react-dom"
import { Maximize2, Volume2, VolumeX } from "lucide-react"

/** Safari (notably iPhone) only exposes fullscreen on the video element itself, under a prefixed name. */
type FullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }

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
/** The video starts (and loops back to) 0:13, skipping the intro. */
const START_SECONDS = 13
/** On mobile, how long the sound / fullscreen buttons stay up after the last tap. */
const CONTROLS_IDLE_MS = 4000

export function HeroVideoBackground({ embedUrl, fileUrl }: { embedUrl?: string | null; fileUrl?: string | null }) {
  // Rendered on the server so the player starts loading with the HTML; switched
  // off on the client for reduced-motion / data-saver visitors.
  const [enabled, setEnabled] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [muted, setMuted] = useState(true)
  const [controlsShown, setControlsShown] = useState(false)
  // On mobile the buttons live in this slot in the hero copy (next to "More about
  // our community"); the homepage renders it. Without it they pin to the top-right.
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useEffect(() => setSlot(document.getElementById("hero-controls-slot")), [])
  // Reduced-motion visitors get the video's first frame, paused, instead of playback.
  const [reduced, setReduced] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const mutedRef = useRef(true)

  // A video file hosted on the site has no player UI at all, so it is preferred
  // over the YouTube/Vimeo embed (whose own overlays cannot be hidden from here).
  const useFile = Boolean(fileUrl)
  const isVimeo = Boolean(embedUrl?.includes("player.vimeo.com"))
  if (!useFile && embedUrl) preconnect(isVimeo ? "https://player.vimeo.com" : "https://www.youtube-nocookie.com")

  // Self-hosted file: start at START_SECONDS, reveal as soon as frames are playing.
  useEffect(() => {
    const v = videoRef.current
    if (!useFile || !enabled || !v) return
    v.muted = true
    const seekToStart = () => {
      if (v.currentTime < START_SECONDS && v.duration > START_SECONDS) v.currentTime = START_SECONDS
    }
    const onPlaying = () => setLoaded(true)
    if (reduced) {
      v.pause()
      const showFrame = () => {
        seekToStart()
        setLoaded(true)
      }
      v.addEventListener("loadeddata", showFrame)
      if (v.readyState >= 2) showFrame()
      return () => v.removeEventListener("loadeddata", showFrame)
    }
    const onEnded = () => {
      v.currentTime = START_SECONDS
      void v.play()
    }
    v.addEventListener("loadedmetadata", seekToStart)
    v.addEventListener("playing", onPlaying)
    v.addEventListener("ended", onEnded)
    if (v.readyState >= 1) seekToStart()
    if (v.readyState >= 3 && !v.paused) setLoaded(true)
    void v.play().catch(() => {})
    return () => {
      v.removeEventListener("loadedmetadata", seekToStart)
      v.removeEventListener("playing", onPlaying)
      v.removeEventListener("ended", onEnded)
    }
  }, [useFile, enabled, reduced])

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    if (saveData) setEnabled(false)
    else if (reduce) {
      if (useFile) setReduced(true)
      else setEnabled(false)
    }
  }, [useFile])

  // YouTube flashes its own pause / skip overlay when playback starts, then
  // fades it after a few seconds. Keep the player invisible (the hero photo
  // shows instead) until it is playing and that overlay has gone.
  useEffect(() => {
    if (!enabled || isVimeo || useFile) return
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
            revealTimer = window.setTimeout(() => setLoaded(true), 1200)
          }
        }
      } catch {
        /* ignore non-JSON messages */
      }
    }
    window.addEventListener("message", onMessage)
    // The iframe may finish loading before React hydrates (it is server-rendered),
    // missing its onLoad handshake, so keep greeting it until it answers.
    let answered = false
    const greet = window.setInterval(() => {
      if (answered) return window.clearInterval(greet)
      frameRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "*")
    }, 400)
    const markAnswered = (e: MessageEvent) => {
      if (e.source === frameRef.current?.contentWindow) answered = true
    }
    window.addEventListener("message", markAnswered)
    // Fallback if the player never reports its state.
    const fallback = window.setTimeout(() => setLoaded(true), 6000)
    return () => {
      window.removeEventListener("message", onMessage)
      window.removeEventListener("message", markAnswered)
      window.clearInterval(greet)
      window.clearTimeout(revealTimer)
      window.clearTimeout(fallback)
    }
  }, [enabled, isVimeo, useFile])

  const send = useCallback(
    (func: string, args: unknown[] = []) => {
      const video = videoRef.current
      if (useFile) {
        if (!video) return
        if (func === "unMute") video.muted = false
        else if (func === "mute") video.muted = true
        else if (func === "playVideo") void video.play().catch(() => {})
        else if (func === "pauseVideo") video.pause()
        return
      }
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
    [isVimeo, useFile],
  )

  const setSound = useCallback(
    (on: boolean) => {
      mutedRef.current = !on
      setMuted(!on)
      // Lets the hero fade its colour tint back so the video shows through.
      const hero = wrapRef.current?.parentElement
      if (hero) hero.dataset.videoActive = on ? "true" : "false"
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

  // Fullscreen (self-hosted file only). The background video has no controls, so
  // they are switched on while it is fullscreen to give a way to pause / exit.
  const enterFullscreen = useCallback(() => {
    const v = videoRef.current as FullscreenVideo | null
    if (!v) return
    setSound(true)
    if (typeof v.requestFullscreen === "function") void v.requestFullscreen().catch(() => {})
    else v.webkitEnterFullscreen?.()
  }, [setSound])

  useEffect(() => {
    const v = videoRef.current
    if (!useFile || !v) return
    const onChange = () => {
      const active = document.fullscreenElement === v
      v.controls = active
      // Leaving fullscreen can leave the video paused (iOS); keep the background playing.
      if (!active && !reduced) void v.play().catch(() => {})
    }
    const onWebkitEnd = () => {
      v.controls = false
      if (!reduced) void v.play().catch(() => {})
    }
    const onWebkitBegin = () => {
      v.controls = true
    }
    document.addEventListener("fullscreenchange", onChange)
    v.addEventListener("webkitbeginfullscreen", onWebkitBegin)
    v.addEventListener("webkitendfullscreen", onWebkitEnd)
    return () => {
      document.removeEventListener("fullscreenchange", onChange)
      v.removeEventListener("webkitbeginfullscreen", onWebkitBegin)
      v.removeEventListener("webkitendfullscreen", onWebkitEnd)
    }
  }, [useFile, reduced, enabled])

  // Any interaction with the hero turns the sound on (once).
  useEffect(() => {
    if (!enabled || !loaded || reduced) return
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
  }, [enabled, loaded, reduced, setSound])

  // Mobile: the buttons stay out of sight until the visitor taps the hero, then
  // fade away again after a few idle seconds. (Desktop always shows them.)
  useEffect(() => {
    if (!enabled || !loaded || reduced) return
    const hero = wrapRef.current?.parentElement
    if (!hero) return
    let timer: number | undefined
    const reveal = () => {
      setControlsShown(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setControlsShown(false), CONTROLS_IDLE_MS)
    }
    hero.addEventListener("pointerdown", reveal)
    hero.addEventListener("keydown", reveal)
    return () => {
      hero.removeEventListener("pointerdown", reveal)
      hero.removeEventListener("keydown", reveal)
      window.clearTimeout(timer)
    }
  }, [enabled, loaded, reduced])

  // Pause (and silence) when the hero scrolls out of view.
  useEffect(() => {
    if (!enabled || !loaded || reduced) return
    const hero = wrapRef.current?.parentElement
    if (!hero) return
    const io = new IntersectionObserver(
      ([entry]) => send(entry.isIntersecting ? "playVideo" : "pauseVideo"),
      { threshold: 0.1 },
    )
    io.observe(hero)
    return () => io.disconnect()
  }, [enabled, loaded, reduced, send])

  if (!enabled) return <div ref={wrapRef} className="hidden" aria-hidden="true" />

  const src = !embedUrl
    ? ""
    : isVimeo
    ? `${embedUrl}?background=1&autoplay=1&muted=1&loop=1#t=${START_SECONDS}s`
    : `${embedUrl}?autoplay=1&mute=1&start=${START_SECONDS}&controls=0&disablekb=1&fs=0&iv_load_policy=3&modestbranding=1&playsinline=1&rel=0&enablejsapi=1`

  // Sound + fullscreen buttons. Mobile: in the flow next to "More about our community"
  // (via the slot), hidden until the visitor taps the hero, though still reachable by
  // keyboard focus. Desktop: always visible, pinned to the hero's bottom-right corner.
  const controls = (
    <div
      className={`flex gap-2 transition-opacity duration-300 sm:pointer-events-auto sm:opacity-100 ${
        slot ? "relative sm:absolute sm:bottom-5 sm:right-5 sm:z-10" : "absolute right-4 top-4 z-10 sm:bottom-5 sm:right-5 sm:top-auto"
      } ${
        controlsShown
          ? "opacity-100"
          : "pointer-events-none opacity-0 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100"
      }`}
    >
      {useFile && (
        <button
          type="button"
          data-hero-sound
          onClick={enterFullscreen}
          aria-label="Watch video full screen"
          className="inline-flex size-11 items-center justify-center rounded-full border border-primary-foreground/30 bg-primary/50 text-primary-foreground backdrop-blur-sm transition-colors hover:bg-primary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:hidden"
        >
          <Maximize2 className="size-5" aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        data-hero-sound
        onClick={() => setSound(muted)}
        aria-label={muted ? "Turn video sound on" : "Turn video sound off"}
        aria-pressed={!muted}
        className="inline-flex size-11 items-center justify-center rounded-full border border-primary-foreground/30 bg-primary/50 text-primary-foreground backdrop-blur-sm transition-colors hover:bg-primary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {muted ? <VolumeX className="size-5" aria-hidden="true" /> : <Volume2 className="size-5" aria-hidden="true" />}
      </button>
    </div>
  )

  return (
    <>
      <div
        ref={wrapRef}
        aria-hidden="true"
        style={{ containerType: "size" }}
        className={`pointer-events-none absolute inset-0 -z-[15] overflow-hidden transition-opacity duration-[1500ms] ease-in-out ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      >
        {useFile ? (
          <video
            ref={videoRef}
            src={fileUrl ?? undefined}
            autoPlay={!reduced}
            muted
            playsInline
            preload="auto"
            tabIndex={-1}
            className="pointer-events-none absolute inset-0 size-full object-cover [&:-webkit-full-screen]:object-contain [&:fullscreen]:pointer-events-auto [&:fullscreen]:object-contain"
          />
        ) : (
        /* 16:9 frame scaled to always cover the hero. The extra 1.25x scale pushes YouTube's
           top title bar and bottom control strip beyond the cropped edges. */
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
        )}
      </div>

      {loaded && !reduced && (slot ? createPortal(controls, slot) : controls)}
    </>
  )
}
