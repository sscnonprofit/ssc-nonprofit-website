import { cache } from "react"
import { headers } from "next/headers"

import { auth } from "@/lib/auth"
import { loadOverrides } from "@/lib/cms/permission-store"
import { effectivePermissions, type Permission } from "@/lib/cms/roles"

export type SessionUser = {
  id: string
  name: string
  email: string
  role: string
  disabled?: boolean
  /** Effective permissions: role defaults plus this user's overrides. */
  permissions: Permission[]
}

/** Returns the signed-in user, or null for signed-out and suspended accounts. Cached per request. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return null
  const user = session.user as unknown as Omit<SessionUser, "permissions">
  if (user.disabled) return null
  const overrides = await loadOverrides(user.id)
  return { ...user, permissions: effectivePermissions(user.role, overrides) }
})

export function userCan(user: SessionUser | null | undefined, permission: Permission) {
  return Boolean(user?.permissions.includes(permission))
}

export async function requirePermission(permission: Permission): Promise<SessionUser> {
  const user = await getSessionUser()
  if (!user) throw new Error("Unauthorized")
  if (!userCan(user, permission)) {
    throw new Error("You do not have permission to do this.")
  }
  return user
}

/** Editing content and saving drafts. Viewers are read-only. */
export async function requireEditor(): Promise<SessionUser> {
  return requirePermission("edit_content")
}
