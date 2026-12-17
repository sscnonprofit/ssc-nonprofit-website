/**
 * Roles and permissions for the admin area. Safe to import from client and server code.
 *
 * Each user has a role, which supplies a default set of permissions, plus optional
 * per-user overrides that grant extra permissions or take default ones away. Every
 * server-side check goes through the user's effective permissions, never the role name.
 */

export const ROLES = ["admin", "editor", "viewer"] as const
export type Role = (typeof ROLES)[number]

export const PERMISSIONS = [
  "view_content",
  "edit_content",
  "publish_content",
  "manage_media",
  "delete_media",
  "manage_design",
  "edit_custom_css",
  "manage_navigation",
  "manage_messages",
  "delete_messages",
  "delete_submissions",
  "manage_subscribers",
  "manage_calendars",
  "manage_users",
] as const
export type Permission = (typeof PERMISSIONS)[number]

export const PERMISSION_LABELS: Record<Permission, string> = {
  view_content: "View the admin area",
  edit_content: "Edit content and save drafts",
  publish_content: "Publish to the live site",
  manage_media: "Upload media",
  delete_media: "Delete media",
  manage_design: "Change the site design",
  edit_custom_css: "Edit custom CSS",
  manage_navigation: "Edit the site menu",
  manage_messages: "Handle contact messages",
  delete_messages: "Delete messages",
  delete_submissions: "Delete applications and submissions",
  manage_subscribers: "Email subscribers",
  manage_calendars: "Manage all activity calendars",
  manage_users: "Manage users and permissions",
}

export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  view_content:
    "Sign in to the admin area and read pages, events, jobs, exhibitions, applications, RSVPs and SEO reports without changing anything.",
  edit_content:
    "Edit pages, events, jobs, exhibitions, albums, the café menu and partners; save drafts; and update RSVPs, applications and submissions.",
  publish_content:
    "Make drafts live, change what is public, unpublish items, delete published items or pages, and confirm RSVPs past an event's capacity.",
  manage_media: "Add photos and files to the media library.",
  delete_media: "Remove images from the media library, including ones still in use on the site.",
  manage_design: "Adjust colors, fonts and layout in the Design studio and save them as a draft.",
  edit_custom_css: "Write custom CSS for the whole site. A mistake here can break the layout, so give it out sparingly.",
  manage_navigation: "Add, rename, reorder or remove links in the site menu and footer, as a draft.",
  manage_messages: "Read contact messages, change their status and add notes.",
  delete_messages: "Permanently delete contact messages and empty the spam folder.",
  delete_submissions: "Permanently delete job applications and artist submissions.",
  manage_subscribers: "See the subscriber list, write and send email announcements, and unsubscribe addresses.",
  manage_calendars:
    "Edit every activity calendar, change calendar settings and editors, publish months and restore history. Without it, people edit only the calendars they are assigned to.",
  manage_users:
    "Add team members, change roles and permissions, reset passwords, suspend or delete accounts. Anyone with this can give themselves any permission.",
}

export const PERMISSION_GROUPS: { label: string; permissions: Permission[] }[] = [
  { label: "Content", permissions: ["view_content", "edit_content", "publish_content"] },
  {
    label: "Site",
    permissions: ["manage_media", "delete_media", "manage_design", "edit_custom_css", "manage_navigation"],
  },
  {
    label: "Inbox and outreach",
    permissions: ["manage_messages", "delete_messages", "delete_submissions", "manage_subscribers"],
  },
  { label: "Calendars", permissions: ["manage_calendars"] },
  { label: "Administration", permissions: ["manage_users"] },
]

export const ALL_PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((group) => group.permissions)

/** Permissions that only make sense together with `requires`. */
export const PERMISSION_REQUIRES: Partial<Record<Permission, Permission>> = {
  edit_content: "view_content",
  publish_content: "edit_content",
  delete_media: "manage_media",
  edit_custom_css: "manage_design",
  delete_messages: "manage_messages",
}

export const ROLE_DETAILS: Record<Role, { label: string; description: string; permissions: Permission[] }> = {
  admin: {
    label: "Admin",
    description: "Full access, including publishing, deleting, email announcements and managing users.",
    permissions: [...PERMISSIONS],
  },
  editor: {
    label: "Editor",
    description: "Edits content and saves drafts. An admin publishes them.",
    permissions: ["view_content", "edit_content", "manage_media", "manage_design", "manage_navigation", "manage_messages"],
  },
  viewer: {
    label: "Viewer",
    description: "Read-only access to review content and drafts.",
    permissions: ["view_content"],
  },
}

export type PermissionOverrides = { grant: Permission[]; revoke: Permission[] }

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value)
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value)
}

export function roleDefaults(role: string | null | undefined): Permission[] {
  return isRole(role) ? ROLE_DETAILS[role].permissions : []
}

/**
 * Cleans stored or submitted overrides against a role: drops unknown permissions,
 * grants the role already has and revocations of things the role lacks.
 * Returns null when nothing is left, which means "use the role defaults".
 */
export function normalizeOverrides(role: string | null | undefined, raw: unknown): PermissionOverrides | null {
  if (!raw || typeof raw !== "object") return null
  const defaults = new Set(roleDefaults(role))
  const pick = (value: unknown) =>
    Array.isArray(value) ? [...new Set(value.filter(isPermission))].sort((a, b) => PERMISSIONS.indexOf(a) - PERMISSIONS.indexOf(b)) : []
  const grant = pick((raw as { grant?: unknown }).grant).filter((p) => !defaults.has(p))
  const revoke = pick((raw as { revoke?: unknown }).revoke).filter((p) => defaults.has(p))
  return grant.length || revoke.length ? { grant, revoke } : null
}

/**
 * The permissions a user actually has: role defaults, plus grants, minus revocations.
 * A permission whose prerequisite is missing is dropped too (no publishing without editing).
 */
export function effectivePermissions(role: string | null | undefined, overrides?: unknown): Permission[] {
  if (!isRole(role)) return []
  const clean = normalizeOverrides(role, overrides)
  const set = new Set<Permission>(roleDefaults(role))
  for (const p of clean?.grant ?? []) set.add(p)
  for (const p of clean?.revoke ?? []) set.delete(p)
  let changed = true
  while (changed) {
    changed = false
    for (const p of set) {
      const needed = PERMISSION_REQUIRES[p]
      if (needed && !set.has(needed)) {
        set.delete(p)
        changed = true
      }
    }
  }
  return PERMISSIONS.filter((p) => set.has(p))
}

/** Overrides that turn `role`'s defaults into exactly `wanted`. */
export function overridesFor(role: Role, wanted: Iterable<Permission>): PermissionOverrides | null {
  const target = new Set(wanted)
  const defaults = new Set(roleDefaults(role))
  return normalizeOverrides(role, {
    grant: PERMISSIONS.filter((p) => target.has(p) && !defaults.has(p)),
    revoke: PERMISSIONS.filter((p) => !target.has(p) && defaults.has(p)),
  })
}

/** Role-only check. Prefer `can()` with a user's effective permissions. */
export function hasPermission(role: string | null | undefined, permission: Permission) {
  return roleDefaults(role).includes(permission)
}

export function can(subject: { permissions?: readonly Permission[] } | readonly Permission[] | null | undefined, permission: Permission) {
  if (!subject) return false
  const list = Array.isArray(subject) ? subject : (subject as { permissions?: readonly Permission[] }).permissions
  return Boolean(list?.includes(permission))
}
