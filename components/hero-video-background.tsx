"use client"

import { useEffect, useState } from "react"

/**
 * Muted, looping video that plays behind the homepage hero. The static hero
 * photo stays underneath as the poster, so the page paints instantly and the
 * video fades in once the player has loaded. Skipped entirely for visitors who
 * prefer reduced motion or have data saver enabled.
 */
export function HeroVideoBackground({ embedUrl }: { embedUrl: string }) {
  const [enabled, setEnabled] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    if (reduce || saveData) return
    // Defer past first paint so the poster image wins the LCP.
    const id = window.setTimeout(() => setEnabled(true), 300)
    return () => window.clearTimeout(id)
  }, [])

  if (!enabled) return null

  const isVimeo = embedUrl.includes("player.vimeo.com")
  const videoId = embedUrl.split("/").pop() ?? ""
  const src = isVimeo
    ? `${embedUrl}?background=1&autoplay=1&muted=1&loop=1`
    : `${embedUrl}?autoplay=1&mute=1&loop=1&playlist=${videoId}&controls=0&disablekb=1&fs=0&iv_load_policy=3&modestbranding=1&playsinline=1&rel=0&enablejsapi=0`

  return (
    <div
      aria-hidden="true"
      style={{ containerType: "size" }}
      className={`pointer-events-none absolute inset-0 -z-[15] overflow-hidden transition-opacity duration-1000 ${
        loaded ? "opacity-100" : "opacity-0"
      }`}
    >
      {/* 16:9 frame scaled to always cover the hero, cropping the overflow. */}
      <iframe
        src={src}
        title="Life at Sheboygan Senior Community"
        tabIndex={-1}
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => window.setTimeout(() => setLoaded(true), 1200)}
        className="absolute left-1/2 top-1/2 h-[max(100cqh,56.25cqw)] w-[max(100cqw,177.78cqh)] -translate-x-1/2 -translate-y-1/2 border-0"
      />
    </div>
  )
}
