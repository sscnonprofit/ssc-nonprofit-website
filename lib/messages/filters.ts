/**
 * Spam rules for contact-form and newsletter submissions. Pure functions so the
 * public form actions, the admin Messages screen and the scan tool all agree on
 * what counts as spam. Settings are stored by `filter-store.ts`.
 */

export type MessageFilters = {
  /** Flag addresses whose name part is padded with dots, e.g. g.us.tavo.c.ru.z@gmail.com. */
  blockDottedEmails: boolean
  /** Flag when the part before "@" has at least this many dots. */
  maxEmailDots: number
  /** Exact addresses ("someone@example.com") or whole domains ("example.com" / "@example.com"). */
  blockedSenders: string[]
  /** Case-insensitive words or phrases; a match anywhere in the name, topic or message flags it. */
  blockedKeywords: string[]
  /** Flag messages containing more than `maxLinks` web links. */
  blockLinks: boolean
  maxLinks: number
}

export const DEFAULT_FILTERS: MessageFilters = {
  blockDottedEmails: true,
  maxEmailDots: 3,
  blockedSenders: [],
  blockedKeywords: [],
  blockLinks: true,
  maxLinks: 2,
}

export type SpamRule = "sender" | "dotted-email" | "keyword" | "links"

export type SpamVerdict = { rule: SpamRule; reason: string }

export type FilterableMessage = { name?: string; email: string; topic?: string; message?: string }

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"])
const MAX_LIST = 500

function cleanList(value: unknown, max = 200) {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== "string") continue
    const trimmed = item.trim().toLowerCase().slice(0, max)
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (out.length >= MAX_LIST) break
  }
  return out
}

function clampInt(value: unknown, fallback: number, min: number, max: number) {
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

/** Coerces stored or submitted settings into a valid filter object. */
export function sanitizeFilters(value: unknown): MessageFilters {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>
  return {
    blockDottedEmails: typeof raw.blockDottedEmails === "boolean" ? raw.blockDottedEmails : DEFAULT_FILTERS.blockDottedEmails,
    maxEmailDots: clampInt(raw.maxEmailDots, DEFAULT_FILTERS.maxEmailDots, 2, 20),
    blockedSenders: cleanList(raw.blockedSenders).map((entry) => entry.replace(/^\*?@/, "@")),
    blockedKeywords: cleanList(raw.blockedKeywords),
    blockLinks: typeof raw.blockLinks === "boolean" ? raw.blockLinks : DEFAULT_FILTERS.blockLinks,
    maxLinks: clampInt(raw.maxLinks, DEFAULT_FILTERS.maxLinks, 0, 50),
  }
}

export function splitEmail(email: string) {
  const value = email.trim().toLowerCase()
  const at = value.lastIndexOf("@")
  if (at < 0) return { local: value, domain: "" }
  return { local: value.slice(0, at), domain: value.slice(at + 1) }
}

/**
 * Gmail ignores dots and anything after "+", so g.us.tavo@gmail.com and
 * gustavo+x@gmail.com land in the same inbox. Normalising lets one blocked
 * address cover every dotted variant a bot generates.
 */
export function normalizeEmail(email: string) {
  const { local, domain } = splitEmail(email)
  if (GMAIL_DOMAINS.has(domain)) return `${local.split("+")[0].replace(/\./g, "")}@gmail.com`
  return domain ? `${local}@${domain}` : local
}

/** True when an entry in the blocked-senders list is a domain rather than one address. */
export function isDomainEntry(entry: string) {
  return entry.startsWith("@") || !entry.includes("@")
}

function matchesSender(email: string, entry: string) {
  const { domain } = splitEmail(email)
  if (isDomainEntry(entry)) {
    const blocked = entry.replace(/^@/, "")
    return Boolean(domain) && (domain === blocked || domain.endsWith(`.${blocked}`))
  }
  return normalizeEmail(email) === normalizeEmail(entry)
}

/** Explains why an address looks machine-generated, or returns null. */
export function dottedEmailReason(email: string, maxDots: number) {
  const { local } = splitEmail(email)
  if (!local) return null
  if (local.includes("..")) return "Email has repeated dots (..)"
  if (local.startsWith(".") || local.endsWith(".")) return "Email starts or ends with a dot"
  const dots = local.split(".").length - 1
  if (dots >= maxDots) return `Email is padded with ${dots} dots`
  return null
}

function countLinks(text: string) {
  return (text.match(/\b(?:https?:\/\/|www\.)\S+/gi) ?? []).length
}

/** Returns the first rule a submission breaks, or null when it looks legitimate. */
export function classifyMessage(input: FilterableMessage, filters: MessageFilters): SpamVerdict | null {
  const email = input.email ?? ""

  const sender = filters.blockedSenders.find((entry) => matchesSender(email, entry))
  if (sender) {
    return { rule: "sender", reason: isDomainEntry(sender) ? `Blocked domain ${sender.replace(/^@?/, "@")}` : `Blocked sender ${sender}` }
  }

  if (filters.blockDottedEmails) {
    const reason = dottedEmailReason(email, filters.maxEmailDots)
    if (reason) return { rule: "dotted-email", reason }
  }

  const haystack = [input.name, input.topic, input.message].filter(Boolean).join("\n").toLowerCase()
  const keyword = filters.blockedKeywords.find((word) => haystack.includes(word))
  if (keyword) return { rule: "keyword", reason: `Contains blocked phrase "${keyword}"` }

  if (filters.blockLinks) {
    const links = countLinks(input.message ?? "")
    if (links > filters.maxLinks) return { rule: "links", reason: `Contains ${links} links` }
  }

  return null
}
