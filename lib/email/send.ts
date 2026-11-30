import { db } from "@/lib/db"
import { emailLog } from "@/lib/db/schema"

import { fromAddress, replyToAddress } from "./config"

export type EmailAttachment = {
  filename: string
  /** Raw text or bytes; encoded to base64 for Resend. */
  content: string | Buffer
  contentType?: string
}

export type SendEmailInput = {
  /** Short machine label recorded in the audit log, e.g. "rsvp-confirmation". */
  kind: string
  to: string | string[]
  subject: string
  html: string
  text?: string
  replyTo?: string
  attachments?: EmailAttachment[]
  headers?: Record<string, string>
  /** Prevents duplicate sends if a job is retried. */
  idempotencyKey?: string
}

export type SendEmailResult = { ok: true; id: string } | { ok: false; error: string }

async function record(entry: { kind: string; recipient: string; subject: string; status: string; providerId?: string; error?: string }) {
  try {
    await db.insert(emailLog).values({
      kind: entry.kind,
      recipient: entry.recipient.slice(0, 250),
      subject: entry.subject.slice(0, 250),
      status: entry.status,
      providerId: entry.providerId ?? null,
      error: entry.error?.slice(0, 500) ?? null,
    })
  } catch (error) {
    console.log("[v0] Failed to write email log:", error)
  }
}

/**
 * The single entry point for all SSC email. Never throws: callers decide
 * whether a failed send matters. Every attempt is recorded in email_log.
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const recipients = (Array.isArray(input.to) ? input.to : [input.to]).filter(Boolean)
  const recipientLabel = recipients.join(", ")
  const apiKey = process.env.RESEND_API_KEY

  if (!recipients.length) return { ok: false, error: "No recipient." }
  if (!apiKey) {
    await record({ kind: input.kind, recipient: recipientLabel, subject: input.subject, status: "skipped", error: "RESEND_API_KEY is not set" })
    return { ok: false, error: "Email is not configured." }
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: fromAddress(),
        to: recipients,
        subject: input.subject,
        html: input.html,
        text: input.text,
        reply_to: input.replyTo ?? replyToAddress(),
        headers: input.headers,
        attachments: input.attachments?.map((file) => ({
          filename: file.filename,
          content: Buffer.from(file.content).toString("base64"),
          ...(file.contentType ? { content_type: file.contentType } : {}),
        })),
      }),
    })

    const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string }
    if (!response.ok || !body.id) {
      const error = body.message || `Resend responded with ${response.status}`
      console.log("[v0] Resend send failed:", response.status, error)
      await record({ kind: input.kind, recipient: recipientLabel, subject: input.subject, status: "failed", error })
      return { ok: false, error }
    }

    await record({ kind: input.kind, recipient: recipientLabel, subject: input.subject, status: "sent", providerId: body.id })
    return { ok: true, id: body.id }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown email error"
    console.log("[v0] Resend request error:", message)
    await record({ kind: input.kind, recipient: recipientLabel, subject: input.subject, status: "failed", error: message })
    return { ok: false, error: message }
  }
}

export type BatchMessage = {
  to: string
  subject: string
  html: string
  text?: string
  replyTo?: string
  headers?: Record<string, string>
}

export type BatchResult = { sent: number; failed: { email: string; error: string }[] }

const RESEND_BATCH_LIMIT = 100
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Sends many individual emails (one recipient each, so every message can carry
 * its own unsubscribe link) through Resend's batch endpoint, 100 per request,
 * pausing between requests to stay under Resend's default rate limit. Never
 * throws; every recipient is recorded in email_log.
 */
export async function sendEmailBatch(input: { kind: string; messages: BatchMessage[]; idempotencyPrefix?: string }): Promise<BatchResult> {
  const apiKey = process.env.RESEND_API_KEY
  const result: BatchResult = { sent: 0, failed: [] }
  if (!input.messages.length) return result

  const logRows = async (rows: { recipient: string; subject: string; status: string; providerId?: string; error?: string }[]) => {
    try {
      await db.insert(emailLog).values(
        rows.map((row) => ({
          kind: input.kind,
          recipient: row.recipient.slice(0, 250),
          subject: row.subject.slice(0, 250),
          status: row.status,
          providerId: row.providerId ?? null,
          error: row.error?.slice(0, 500) ?? null,
        })),
      )
    } catch (error) {
      console.log("[v0] Failed to write email log:", error)
    }
  }

  if (!apiKey) {
    await logRows(input.messages.map((m) => ({ recipient: m.to, subject: m.subject, status: "skipped", error: "RESEND_API_KEY is not set" })))
    return { sent: 0, failed: input.messages.map((m) => ({ email: m.to, error: "Email is not configured." })) }
  }

  for (let start = 0; start < input.messages.length; start += RESEND_BATCH_LIMIT) {
    const chunk = input.messages.slice(start, start + RESEND_BATCH_LIMIT)
    if (start > 0) await wait(600)
    try {
      const response = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          ...(input.idempotencyPrefix ? { "Idempotency-Key": `${input.idempotencyPrefix}-${start / RESEND_BATCH_LIMIT}` } : {}),
        },
        body: JSON.stringify(
          chunk.map((m) => ({
            from: fromAddress(),
            to: [m.to],
            subject: m.subject,
            html: m.html,
            text: m.text,
            reply_to: m.replyTo || replyToAddress(),
            headers: m.headers,
          })),
        ),
      })
      const body = (await response.json().catch(() => ({}))) as { data?: { id?: string }[]; message?: string }
      if (!response.ok || !Array.isArray(body.data)) {
        const error = body.message || `Resend responded with ${response.status}`
        console.log("[v0] Resend batch failed:", response.status, error)
        result.failed.push(...chunk.map((m) => ({ email: m.to, error })))
        await logRows(chunk.map((m) => ({ recipient: m.to, subject: m.subject, status: "failed", error })))
        continue
      }
      result.sent += chunk.length
      await logRows(chunk.map((m, i) => ({ recipient: m.to, subject: m.subject, status: "sent", providerId: body.data?.[i]?.id })))
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown email error"
      console.log("[v0] Resend batch error:", message)
      result.failed.push(...chunk.map((m) => ({ email: m.to, error: message })))
      await logRows(chunk.map((m) => ({ recipient: m.to, subject: m.subject, status: "failed", error: message })))
    }
  }
  return result
}
