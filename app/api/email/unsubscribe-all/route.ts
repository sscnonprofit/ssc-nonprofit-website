import { NextResponse } from "next/server"

import { siteUrl } from "@/lib/email/config"
import { unsubscribeEverywhere, verifyUnsubscribeSignature } from "@/lib/email/subscribers"

export const dynamic = "force-dynamic"

/** Validates the signed link from an announcement footer and removes the address from every list. */
async function handle(request: Request) {
  const params = new URL(request.url).searchParams
  const email = (params.get("email") ?? "").trim().toLowerCase()
  const sig = params.get("sig") ?? ""
  if (!email || !/^[0-9a-f]{64}$/.test(sig) || !verifyUnsubscribeSignature(email, sig)) return false
  await unsubscribeEverywhere(email)
  return true
}

/** Link clicks from the email footer. */
export async function GET(request: Request) {
  const done = await handle(request)
  const target = new URL("/email-preferences", siteUrl())
  target.searchParams.set("status", done ? "unsubscribed-all" : "invalid")
  return NextResponse.redirect(target)
}

/** RFC 8058 one-click unsubscribe used by Gmail and Apple Mail. */
export async function POST(request: Request) {
  const done = await handle(request)
  return NextResponse.json({ ok: done }, { status: done ? 200 : 404 })
}
