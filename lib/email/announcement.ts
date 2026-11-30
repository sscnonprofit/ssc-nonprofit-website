/**
 * Pure helpers for subscriber announcements, shared by the server (sending)
 * and the admin composer (live counts, checks, formatting toolbar). No
 * database or environment access here.
 */

/* ---------------------------------- Types ---------------------------------- */

export type AnnouncementContent = {
  subject: string
  preheader: string
  heading: string
  /** Light markdown: **bold**, *italic*, [links](https://…), ## headings, - lists, 1. lists, > quotes, --- dividers. */
  message: string
  imageUrl: string
  imageAlt: string
  buttonLabel: string
  buttonUrl: string
  replyTo: string
}

export const EMPTY_CONTENT: AnnouncementContent = {
  subject: "",
  preheader: "",
  heading: "",
  message: "",
  imageUrl: "",
  imageAlt: "",
  buttonLabel: "",
  buttonUrl: "",
  replyTo: "",
}

/**
 * Who receives a send. `lists` are combined (anyone on any of them);
 * `emails`, when non-empty, replaces the lists with a hand-picked set.
 * Only active subscribers are ever included.
 */
export type AudienceSpec = {
  lists: string[]
  joinedAfter: string
  exclude: string[]
  emails: string[]
}

export const DEFAULT_AUDIENCE: AudienceSpec = { lists: ["all"], joinedAfter: "", exclude: [], emails: [] }

export type AudienceSubscriber = {
  email: string
  name: string
  source: "calendar" | "newsletter"
  calendarId: string | null
  list: string
  status: "active" | "pending" | "unsubscribed"
  subscribedAt: string
}

export type Recipient = { email: string; name: string }

/* -------------------------------- Audiences -------------------------------- */

function matchesList(row: AudienceSubscriber, list: string) {
  if (list === "all") return true
  if (list === "newsletter") return row.source === "newsletter"
  if (list === "calendars") return row.source === "calendar"
  if (list.startsWith("calendar:")) return row.source === "calendar" && row.calendarId === list.slice("calendar:".length)
  return false
}

export function normalizeEmailList(value: string | string[]) {
  const parts = Array.isArray(value) ? value : value.split(/[,;\s]+/)
  return Array.from(new Set(parts.map((item) => item.trim().toLowerCase()).filter(Boolean)))
}

/** Resolves a spec to unique recipients. Pending and unsubscribed addresses never qualify. */
export function resolveRecipients(rows: AudienceSubscriber[], spec: AudienceSpec): Recipient[] {
  const exclude = new Set(normalizeEmailList(spec.exclude))
  const picked = new Set(normalizeEmailList(spec.emails))
  const joinedAfter = /^\d{4}-\d{2}-\d{2}$/.test(spec.joinedAfter) ? spec.joinedAfter : ""
  const byEmail = new Map<string, Recipient>()
  for (const row of rows) {
    if (row.status !== "active" || exclude.has(row.email)) continue
    if (picked.size) {
      if (!picked.has(row.email)) continue
    } else {
      if (!spec.lists.some((list) => matchesList(row, list))) continue
      if (joinedAfter && row.subscribedAt.slice(0, 10) < joinedAfter) continue
    }
    const existing = byEmail.get(row.email)
    if (!existing) byEmail.set(row.email, { email: row.email, name: row.name.trim() })
    else if (!existing.name && row.name.trim()) existing.name = row.name.trim()
  }
  return Array.from(byEmail.values())
}

export function describeAudience(spec: AudienceSpec, listLabels: Record<string, string>) {
  if (spec.emails.length) return `${spec.emails.length} hand-picked subscriber${spec.emails.length === 1 ? "" : "s"}`
  const lists = spec.lists.map((list) => listLabels[list] ?? list).join(" + ") || "No lists"
  const parts = [lists]
  if (spec.joinedAfter) parts.push(`joined on or after ${spec.joinedAfter}`)
  if (spec.exclude.length) parts.push(`${spec.exclude.length} excluded`)
  return parts.join(", ")
}

/* ------------------------------ Personalization ----------------------------- */

export const MERGE_TAGS = [
  { tag: "{{first_name|there}}", label: "First name" },
  { tag: "{{name|friend}}", label: "Full name" },
  { tag: "{{email}}", label: "Email" },
] as const

const TAG_PATTERN = /\{\{\s*([a-z_]+)\s*(?:\|([^}]*))?\}\}/gi
const KNOWN_TAGS = new Set(["first_name", "name", "email"])

/** Replaces {{first_name|fallback}}, {{name|fallback}} and {{email}} for one recipient. */
export function personalize(text: string, recipient: Recipient) {
  const name = recipient.name.trim()
  return text.replace(TAG_PATTERN, (match, rawTag: string, fallback: string | undefined) => {
    const tag = rawTag.toLowerCase()
    const value = tag === "first_name" ? name.split(/\s+/)[0] ?? "" : tag === "name" ? name : tag === "email" ? recipient.email : null
    if (value === null) return match
    return value || (fallback ?? "").trim()
  })
}

export function personalizeContent(content: AnnouncementContent, recipient: Recipient): AnnouncementContent {
  return {
    ...content,
    subject: personalize(content.subject, recipient),
    preheader: personalize(content.preheader, recipient),
    heading: personalize(content.heading, recipient),
    message: personalize(content.message, recipient),
  }
}

/* --------------------------------- Markdown -------------------------------- */

export type EmailPalette = { link: string; muted: string; rule: string; heading: string }

export function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function inline(text: string, palette: EmailPalette) {
  const tokens: string[] = []
  const stash = (html: string) => `\u0000${tokens.push(html) - 1}\u0000`
  let out = escapeHtml(text)
  // [label](https://url)
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) =>
    stash(`<a href="${url}" style="color:${palette.link};">${label}</a>`),
  )
  // Bare URLs
  out = out.replace(/\bhttps?:\/\/[^\s<\u0000]+[^\s<.,;:!?)\]'"\u0000]/g, (url) => stash(`<a href="${url}" style="color:${palette.link};">${url}</a>`))
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
  return out.replace(/\u0000(\d+)\u0000/g, (_m, index: string) => tokens[Number(index)] ?? "")
}

/** Converts the composer's light markdown into email-safe inline-styled HTML. */
export function markdownToEmailHtml(markdown: string, palette: EmailPalette) {
  const blocks = markdown.replace(/\r\n/g, "\n").split(/\n{2,}/).map((block) => block.trim()).filter(Boolean)
  return blocks
    .map((block) => {
      const lines = block.split("\n")
      if (/^-{3,}$/.test(block)) return `<hr style="border:none;border-top:1px solid ${palette.rule};margin:24px 0;">`
      const heading = block.match(/^(#{1,3})\s+(.+)$/)
      if (heading && lines.length === 1) {
        const size = heading[1].length === 1 ? 22 : heading[1].length === 2 ? 19 : 17
        return `<h2 style="margin:24px 0 10px;font-size:${size}px;line-height:1.3;color:${palette.heading};">${inline(heading[2], palette)}</h2>`
      }
      if (lines.every((line) => /^[-*]\s+/.test(line))) {
        return `<ul style="margin:0 0 14px;padding-left:22px;">${lines.map((line) => `<li style="margin:0 0 6px;">${inline(line.replace(/^[-*]\s+/, ""), palette)}</li>`).join("")}</ul>`
      }
      if (lines.every((line) => /^\d+[.)]\s+/.test(line))) {
        return `<ol style="margin:0 0 14px;padding-left:22px;">${lines.map((line) => `<li style="margin:0 0 6px;">${inline(line.replace(/^\d+[.)]\s+/, ""), palette)}</li>`).join("")}</ol>`
      }
      if (lines.every((line) => /^>\s?/.test(line))) {
        return `<blockquote style="margin:0 0 14px;padding:4px 0 4px 16px;border-left:3px solid ${palette.rule};color:${palette.muted};font-style:italic;">${lines.map((line) => inline(line.replace(/^>\s?/, ""), palette)).join("<br>")}</blockquote>`
      }
      return `<p style="margin:0 0 14px;">${lines.map((line) => inline(line, palette)).join("<br>")}</p>`
    })
    .join("")
}

/** Plain-text version for the text/plain part: strips markdown markers but keeps link URLs. */
export function markdownToText(markdown: string) {
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1$2")
    .replace(/^#{1,3}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .trim()
}

/* ------------------------------ Pre-send checks ----------------------------- */

export type ContentIssue = { level: "error" | "warning"; message: string }

export function isHttpUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:"
  } catch {
    return false
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isEmail(value: string) {
  return EMAIL_PATTERN.test(value.trim())
}

/** Problems that block sending (errors) and things worth a second look (warnings). */
export function checkContent(content: AnnouncementContent): ContentIssue[] {
  const issues: ContentIssue[] = []
  const subject = content.subject.trim()
  if (!subject) issues.push({ level: "error", message: "Add a subject line." })
  if (!content.message.trim()) issues.push({ level: "error", message: "Write a message." })
  if (Boolean(content.buttonLabel.trim()) !== Boolean(content.buttonUrl.trim())) {
    issues.push({ level: "error", message: "The button needs both a label and a link, or leave both empty." })
  }
  if (content.buttonUrl.trim() && !isHttpUrl(content.buttonUrl.trim())) {
    issues.push({ level: "error", message: "The button link must be a full web address starting with https://" })
  }
  if (content.imageUrl.trim() && !content.imageUrl.trim().startsWith("/") && !isHttpUrl(content.imageUrl.trim())) {
    issues.push({ level: "error", message: "The header image must be uploaded or be a full https:// address." })
  }
  if (content.imageUrl.trim() && !content.imageAlt.trim()) {
    issues.push({ level: "warning", message: "Describe the header image (alt text) for people using screen readers or with images turned off." })
  }
  if (content.replyTo.trim() && !isEmail(content.replyTo)) issues.push({ level: "error", message: "The reply-to address isn't a valid email." })

  const all = [content.subject, content.preheader, content.heading, content.message].join("\n")
  for (const match of all.matchAll(TAG_PATTERN)) {
    if (!KNOWN_TAGS.has(match[1].toLowerCase())) issues.push({ level: "error", message: `Unknown personalization tag ${match[0]}.` })
  }
  if (/\{\{(?![^}]*\}\})/.test(all)) issues.push({ level: "warning", message: "There's an unclosed {{ tag. Check your personalization." })
  if (subject.length > 80) issues.push({ level: "warning", message: `The subject is ${subject.length} characters. Most inboxes cut it off around 60.` })
  const letters = subject.replace(/[^a-z]/gi, "")
  if (letters.length >= 8 && letters === letters.toUpperCase()) issues.push({ level: "warning", message: "An all-caps subject can look like spam. Consider sentence case." })
  if ((subject.match(/!/g) ?? []).length > 1) issues.push({ level: "warning", message: "Several exclamation marks in the subject can trip spam filters." })
  if (/\[[^\]]+\]\((?!https?:\/\/)[^)]*\)/.test(content.message)) {
    issues.push({ level: "warning", message: "A link in the message doesn't start with https:// and won't be clickable." })
  }
  if (!content.preheader.trim() && subject) issues.push({ level: "warning", message: "Add preview text so inboxes show a helpful line after the subject." })
  return issues
}

/* --------------------------------- Templates -------------------------------- */

export const STARTER_TEMPLATES: { id: string; label: string; content: Partial<AnnouncementContent> }[] = [
  {
    id: "event",
    label: "Event invitation",
    content: {
      subject: "You're invited: [event name] at SSC",
      preheader: "Join us on [date] at [time]",
      heading: "Join us for [event name]",
      message:
        "Hi {{first_name|there}},\n\nWe'd love for you to join us for **[event name]**.\n\n- **When:** [day, date] at [time]\n- **Where:** [location]\n- **Cost:** Free and open to the community\n\n[A sentence or two about what to expect.]\n\nWe hope to see you there!",
      buttonLabel: "See event details",
      buttonUrl: "https://",
    },
  },
  {
    id: "newsletter",
    label: "Monthly newsletter",
    content: {
      subject: "News from Sheboygan Senior Community: [month]",
      preheader: "Stories, events and updates from our community",
      heading: "[Month] at SSC",
      message:
        "Hi {{first_name|there}},\n\nHere's what's been happening around our community this month.\n\n## Resident spotlight\n\n[Short story about a resident or team member.]\n\n## Coming up\n\n- [Event one, date]\n- [Event two, date]\n- [Event three, date]\n\n## From our team\n\n[A short note or thank-you.]\n\nWarmly,\nSheboygan Senior Community",
      buttonLabel: "Browse upcoming events",
      buttonUrl: "https://",
    },
  },
  {
    id: "notice",
    label: "Important notice",
    content: {
      subject: "Important update: [topic]",
      preheader: "Please read: [one-line summary]",
      heading: "[Topic]",
      message:
        "Hi {{first_name|there}},\n\nWe want to let you know about **[the change or situation]**.\n\n- **What's happening:** [details]\n- **When:** [dates]\n- **What you need to do:** [action, or \"Nothing, this is just for your awareness\"]\n\nIf you have questions, please call us at (920) 458-2137.",
    },
  },
  {
    id: "appeal",
    label: "Fundraising appeal",
    content: {
      subject: "A gift of care for our residents",
      preheader: "Every gift helps enhance resident programs and services",
      heading: "A gift of care. A legacy of compassion.",
      message:
        "Dear {{first_name|friend}},\n\n[Open with a short, specific story about a resident or program.]\n\nAs a 501(c)(3) nonprofit, Sheboygan Senior Community relies on the generosity of donors, families and community partners. Your gift helps fund:\n\n- Resident programs and activities\n- Facility improvements\n- Specialized care services\n\n> [Optional quote from a resident or family member.]\n\nThank you for helping our residents live with dignity and joy.",
      buttonLabel: "Make a gift",
      buttonUrl: "https://secure.qgiv.com/for/sheboyganseniorcommunity",
    },
  },
]
