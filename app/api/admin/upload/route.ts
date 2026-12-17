import { put } from "@vercel/blob"
import { type NextRequest, NextResponse } from "next/server"

import { requirePermission } from "@/lib/cms/auth-helpers"

// Vercel caps function request bodies at 4.5 MB; the admin scales images down before upload.
const MAX_BYTES = 4.5 * 1024 * 1024
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
}

/** Keeps a readable, URL-safe version of the original file name so the library is searchable. */
function safeBaseName(name: string) {
  const base = name.replace(/\.[^.]*$/, "")
  const slug = base
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return slug && slug !== "image" && slug !== "blob" ? slug : "image"
}

export async function POST(request: NextRequest) {
  try {
    await requirePermission("manage_media")
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const formData = await request.formData().catch(() => null)
  const file = formData?.get("file")

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 })
  }

  const extension = EXTENSIONS[file.type]
  if (!extension) {
    return NextResponse.json({ error: "Unsupported file type. Use JPG, PNG, WEBP, GIF or AVIF." }, { status: 400 })
  }

  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File is too large (max 4.5 MB)" }, { status: 400 })
  }

  try {
    const requested = formData?.get("name")
    const name = typeof requested === "string" && requested.trim() ? requested : file.name
    const filename = `content/${safeBaseName(name)}-${crypto.randomUUID().slice(0, 8)}.${extension}`

    const blob = await put(filename, file, {
      access: "public",
      addRandomSuffix: false,
      contentType: file.type,
    })

    return NextResponse.json({ url: blob.url, pathname: blob.pathname })
  } catch (error) {
    console.error("[v0] Image upload failed:", error)
    return NextResponse.json({ error: "Upload failed" }, { status: 500 })
  }
}
