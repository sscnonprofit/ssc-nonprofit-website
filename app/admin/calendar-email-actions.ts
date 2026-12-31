"use server"

import { revalidatePath } from "next/cache"

import { requirePermission } from "@/lib/cms/auth-helpers"
import { cleanNote, previewRelease, sendRelease, sendReleaseTest, type ReleasePreview, type ReleaseResult } from "@/lib/email/calendar-send"
import { isEmailConfigured, testRecipient } from "@/lib/email/config"

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

function fail(error: unknown, fallback: string): { ok: false; error: string } {
  return { ok: false, error: error instanceof Error ? error.message : fallback }
}

function assertConfigured() {
  if (!isEmailConfigured()) throw new Error("Email isn't configured yet (RESEND_API_KEY is missing).")
}

/** Who would get this calendar month, and whether it has been sent before. */
export async function previewCalendarEmailAction(calendarId: string, month: string): Promise<Result<{ preview: ReleasePreview; configured: boolean }>> {
  try {
    await requirePermission("manage_subscribers")
    return { ok: true, preview: await previewRelease(String(calendarId), String(month)), configured: isEmailConfigured() }
  } catch (error) {
    return fail(error, "Couldn't load the subscriber count.")
  }
}

/** Sends one [TEST] copy to the shared test inbox (see testRecipient). */
export async function sendCalendarEmailTestAction(calendarId: string, month: string, note: string): Promise<Result<{ to: string }>> {
  try {
    await requirePermission("manage_subscribers")
    assertConfigured()
    const to = testRecipient()
    await sendReleaseTest({ calendarId: String(calendarId), month: String(month), note: cleanNote(note), to })
    return { ok: true, to }
  } catch (error) {
    return fail(error, "Couldn't send the test email.")
  }
}

/**
 * Emails the published month to every confirmed subscriber of the calendar.
 * `expectedCount` is the number the admin confirmed in the dialog.
 */
export async function sendCalendarEmailAction(calendarId: string, month: string, note: string, expectedCount: number): Promise<Result<ReleaseResult>> {
  try {
    await requirePermission("manage_subscribers")
    assertConfigured()
    const result = await sendRelease({ calendarId: String(calendarId), month: String(month), note: cleanNote(note), expectedCount: Number(expectedCount) })
    revalidatePath("/admin/subscribers")
    return { ok: true, ...result }
  } catch (error) {
    return fail(error, "Couldn't send the calendar.")
  }
}
