"use client"

import { getCroppedImageBlob, MAX_IMAGE_EDGE, outputType } from "@/lib/cms/crop-image"

/** Vercel rejects request bodies over 4.5 MB, so anything bigger is scaled down first. */
export const UPLOAD_LIMIT_BYTES = 4.5 * 1024 * 1024
export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]
const MAX_SOURCE_BYTES = 40 * 1024 * 1024

function readDimensions(file: Blob): Promise<{ width: number; height: number; src: string }> {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight, src })
    image.onerror = () => {
      URL.revokeObjectURL(src)
      reject(new Error("This file couldn't be read as an image."))
    }
    image.src = src
  })
}

/**
 * Scales an image so its long edge is at most 2400px and it fits under the
 * upload limit. GIFs are left alone (resizing would drop the animation).
 */
export async function prepareImageForUpload(file: File): Promise<Blob> {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) throw new Error("Use a JPG, PNG, WEBP, GIF or AVIF image.")
  if (file.size > MAX_SOURCE_BYTES) throw new Error("This image is larger than 40 MB. Please use a smaller copy.")
  if (file.type === "image/gif") {
    if (file.size > UPLOAD_LIMIT_BYTES) throw new Error("GIFs must be under 4.5 MB.")
    return file
  }

  const { width, height, src } = await readDimensions(file)
  try {
    if (Math.max(width, height) <= MAX_IMAGE_EDGE && file.size <= UPLOAD_LIMIT_BYTES) return file
    const type = outputType(file.type)
    let edge = Math.min(MAX_IMAGE_EDGE, Math.max(width, height))
    let blob = await getCroppedImageBlob(src, null, type, edge)
    // Very detailed PNGs can still be large: step down until it fits, then fall back to JPEG.
    while (blob.size > UPLOAD_LIMIT_BYTES && edge > 800) {
      edge = Math.round(edge * 0.8)
      blob = await getCroppedImageBlob(src, null, edge <= 1200 ? "image/jpeg" : type, edge)
    }
    if (blob.size > UPLOAD_LIMIT_BYTES) throw new Error("This image is too large to upload, even after resizing.")
    return blob
  } finally {
    URL.revokeObjectURL(src)
  }
}

/** Resizes if needed and uploads to the media library. Returns the public URL. */
export async function uploadImage(file: File): Promise<string> {
  const prepared = await prepareImageForUpload(file)
  const extension = prepared.type.split("/")[1] || "jpg"
  const body = new FormData()
  body.append("file", prepared, `${file.name.replace(/\.[^.]*$/, "") || "image"}.${extension}`)
  body.append("name", file.name)
  const response = await fetch("/api/admin/upload", { method: "POST", body })
  const json = (await response.json().catch(() => ({}))) as { url?: string; error?: string }
  if (!response.ok || !json.url) {
    throw new Error(response.status === 413 ? "This image is too large to upload." : json.error ?? "Upload failed")
  }
  return json.url
}
