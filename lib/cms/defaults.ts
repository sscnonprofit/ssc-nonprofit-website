import challenge from "@/content/challenge.json"
import company from "@/content/company.json"
import donate from "@/content/donate.json"
import events from "@/content/events.json"
import gallery from "@/content/gallery.json"
import home from "@/content/home.json"
import pillars from "@/content/pillars.json"
import services from "@/content/services.json"
import site from "@/content/site.json"

/**
 * The bundled JSON each CMS document falls back to before an editor has ever
 * saved it. The admin editor starts from these so a newly registered page
 * (e.g. Donate) opens with its real live copy instead of an empty form.
 */
const bundledDefaults: Record<string, unknown> = { site, home, company, challenge, events, gallery, pillars, services, donate }

export function getBundledDefaults(slug: string): unknown {
  const value = bundledDefaults[slug]
  return value === undefined ? undefined : structuredClone(value)
}
