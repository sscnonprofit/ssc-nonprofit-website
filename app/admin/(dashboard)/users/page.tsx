import { redirect } from "next/navigation"

import { listUsersAction } from "@/app/admin/user-actions"
import { UsersManager } from "@/components/admin/users-manager"
import { getSessionUser, userCan } from "@/lib/cms/auth-helpers"
import { overridesAvailable } from "@/lib/cms/permission-store"

export default async function AdminUsersPage() {
  const current = await getSessionUser()
  if (!current || !userCan(current, "manage_users")) redirect("/admin")

  const [users, overridesEnabled] = await Promise.all([listUsersAction(), overridesAvailable()])

  return <UsersManager users={users} currentUserId={current.id} overridesEnabled={overridesEnabled} />
}
