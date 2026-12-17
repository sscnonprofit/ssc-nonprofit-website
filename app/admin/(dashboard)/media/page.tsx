import type { Metadata } from "next"

import { MediaGrid } from "@/components/admin/media/media-grid"
import { getSessionUser, userCan } from "@/lib/cms/auth-helpers"

export const metadata: Metadata = { title: "Media library" }

export default async function MediaPage() {
  const user = await getSessionUser()
  const canDelete = userCan(user, "delete_media")
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-foreground">Media</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Every image uploaded for the site. Drag files onto the grid, use Upload, or paste an image to add it. Large photos are
          resized automatically. Click an image to see where it&apos;s used.
          {canDelete ? " Images still in use are protected from accidental deletion." : " You don't have permission to delete images."}
        </p>
      </div>
      <MediaGrid canDelete={canDelete} />
    </div>
  )
}
