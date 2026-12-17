import siteFallback from "@/content/site.json"
import { getPageRow } from "@/lib/cms/pages"
import { requirePermission, userCan } from "@/lib/cms/auth-helpers"
import { NavigationEditor } from "@/components/admin/navigation-editor"

export default async function NavigationPage() {
  const user = await requirePermission("manage_navigation")
  const row = await getPageRow("site")
  const content = (row?.draftContent ?? row?.content ?? siteFallback) as typeof siteFallback
  return <NavigationEditor initialNav={content.nav} initialFooter={content.footer} canPublish={userCan(user, "publish_content")} />
}
