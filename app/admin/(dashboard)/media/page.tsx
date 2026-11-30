import type { Metadata } from "next"

import { MediaGrid } from "@/components/admin/media/media-grid"
import { getSessionUser } from "@/lib/cms/auth-helpers"

export const metadata: Metadata = { title: "Media library" }

export default async function MediaPage() {
  const user = await getSessionUser()
  const isAdmin = user?.role === "admin"
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-foreground">Media</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Every image uploaded for the site. Drag files onto the grid, use Upload, or paste an image to add it. Large photos are
          resized automatically. Click an image to see where it&apos;s used.
          {isAdmin ? " Images still in use are protected from accidental deletion." : " Only admins can delete images."}
        </p>
      </div>
      <MediaGrid canDelete={isAdmin} />
    </div>
  )
}
