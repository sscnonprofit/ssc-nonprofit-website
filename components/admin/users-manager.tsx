"use client"

import { useMemo, useState, useTransition } from "react"
import {
  BanIcon,
  CheckIcon,
  KeyRoundIcon,
  Loader2Icon,
  LogOutIcon,
  MinusIcon,
  MoreVerticalIcon,
  PencilIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  UserPlusIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import {
  createUserAction,
  deleteUserAction,
  resetUserPasswordAction,
  setUserDisabledAction,
  signOutUserEverywhereAction,
  updateUserAction,
  type ManagedUser,
  type UserActionResult,
} from "@/app/admin/user-actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  ALL_PERMISSIONS,
  PERMISSION_DESCRIPTIONS,
  PERMISSION_GROUPS,
  PERMISSION_LABELS,
  PERMISSION_REQUIRES,
  ROLES,
  ROLE_DETAILS,
  effectivePermissions,
  hasPermission,
  overridesFor,
  roleDefaults,
  type Permission,
  type PermissionOverrides,
  type Role,
} from "@/lib/cms/roles"
import { cn } from "@/lib/utils"

type DialogState =
  | { type: "create" }
  | { type: "edit"; user: ManagedUser }
  | { type: "access"; user: ManagedUser }
  | { type: "password"; user: ManagedUser }
  | { type: "suspend"; user: ManagedUser }
  | { type: "delete"; user: ManagedUser }
  | { type: "signout"; user: ManagedUser }
  | null

type Filter = Role | "all" | "custom"

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" })

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  )
}

function plural(count: number, word: string) {
  return `${count} ${count === 1 ? word : `${word}s`}`
}

export function UsersManager({
  users,
  currentUserId,
  overridesEnabled,
}: {
  users: ManagedUser[]
  currentUserId: string
  /** False until the permissionOverrides column exists in the database. */
  overridesEnabled: boolean
}) {
  const [dialog, setDialog] = useState<DialogState>(null)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")

  const counts = useMemo(
    () => ({
      total: users.length,
      admin: users.filter((u) => u.role === "admin").length,
      editor: users.filter((u) => u.role === "editor").length,
      viewer: users.filter((u) => u.role === "viewer").length,
      custom: users.filter((u) => u.overrides).length,
      suspended: users.filter((u) => u.disabled).length,
    }),
    [users],
  )

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return users.filter((u) => {
      if (filter === "custom" && !u.overrides) return false
      if (filter !== "all" && filter !== "custom" && u.role !== filter) return false
      if (!q) return true
      return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    })
  }, [users, query, filter])

  const filters: { value: Filter; label: string }[] = [
    { value: "all", label: "All" },
    ...ROLES.map((role) => ({ value: role, label: ROLE_DETAILS[role].label })),
    ...(counts.custom > 0 ? [{ value: "custom" as const, label: "Custom access" }] : []),
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-balance font-serif text-2xl font-semibold tracking-tight">Users and permissions</h1>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            Add team members, give each one a role, fine-tune what individual people can do, and remove access when someone
            leaves.
          </p>
        </div>
        <Button className="h-11 w-full sm:h-9 sm:w-auto" onClick={() => setDialog({ type: "create" })}>
          <UserPlusIcon data-icon="inline-start" />
          Add user
        </Button>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Total users" value={counts.total} />
        <Stat label="Admins" value={counts.admin} />
        <Stat label="Custom access" value={counts.custom} />
        <Stat label="Suspended" value={counts.suspended} />
      </dl>

      <section aria-label="Role permissions" className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <div className="mb-3 flex items-center gap-2">
          <ShieldCheckIcon className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">What each role can do</h2>
        </div>
        <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
          A role is a starting point. You can add or remove single permissions for one person from{" "}
          <span className="font-medium text-foreground">Edit details and access</span>.
        </p>
        <div className="grid gap-3 md:grid-cols-3">
          {ROLES.map((role) => {
            const allowed = ROLE_DETAILS[role].permissions
            return (
              <div key={role} className="flex flex-col gap-2 rounded-xl border border-border bg-background p-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{ROLE_DETAILS[role].label}</span>
                  <span className="text-xs text-muted-foreground">{plural(counts[role], "user")}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{ROLE_DETAILS[role].description}</p>
                <p className="text-xs font-medium">
                  {allowed.length} of {ALL_PERMISSIONS.length} permissions
                </p>
                <PermissionList permissions={allowed} hideMissing />
              </div>
            )
          })}
        </div>

        <details className="group mt-4 rounded-xl border border-border bg-background">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm font-medium">
            Compare roles side by side
            <span className="text-xs text-muted-foreground group-open:hidden">Show</span>
            <span className="hidden text-xs text-muted-foreground group-open:inline">Hide</span>
          </summary>
          <div className="overflow-x-auto border-t border-border">
            <table className="w-full min-w-[34rem] text-left text-xs">
              <thead>
                <tr className="bg-muted/50">
                  <th scope="col" className="px-3 py-2 font-medium">
                    Permission
                  </th>
                  {ROLES.map((role) => (
                    <th key={role} scope="col" className="px-3 py-2 text-center font-medium">
                      {ROLE_DETAILS[role].label}
                    </th>
                  ))}
                </tr>
              </thead>
              {PERMISSION_GROUPS.map((group) => (
                <tbody key={group.label}>
                  <tr>
                    <th
                      colSpan={ROLES.length + 1}
                      scope="colgroup"
                      className="bg-muted/30 px-3 py-1.5 text-[0.7rem] font-semibold uppercase tracking-wide text-muted-foreground"
                    >
                      {group.label}
                    </th>
                  </tr>
                  {group.permissions.map((permission) => (
                    <tr key={permission} className="border-t border-border">
                      <th scope="row" className="px-3 py-2 font-normal">
                        <span className="block font-medium">{PERMISSION_LABELS[permission]}</span>
                        <span className="block text-muted-foreground">{PERMISSION_DESCRIPTIONS[permission]}</span>
                      </th>
                      {ROLES.map((role) => {
                        const allowed = hasPermission(role, permission)
                        return (
                          <td key={role} className="px-3 py-2 text-center">
                            {allowed ? (
                              <CheckIcon className="mx-auto size-4 text-primary" aria-hidden />
                            ) : (
                              <MinusIcon className="mx-auto size-4 text-muted-foreground/60" aria-hidden />
                            )}
                            <span className="sr-only">{allowed ? "Allowed" : "Not allowed"}</span>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </details>
      </section>

      <section aria-label="Team members" className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or email"
              aria-label="Search users"
              className="h-11 pl-9 text-base sm:h-9 sm:text-sm"
            />
          </div>
          <div role="group" aria-label="Filter users" className="flex gap-1 overflow-x-auto">
            {filters.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className={cn(
                  "h-11 shrink-0 rounded-lg border border-border px-3 text-sm transition-colors sm:h-9",
                  filter === value ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <ul className="flex flex-col gap-2">
          {visible.map((user) => (
            <UserRow key={user.id} user={user} isSelf={user.id === currentUserId} onAction={setDialog} />
          ))}
        </ul>
        {visible.length === 0 && (
          <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            No users match your search.
          </p>
        )}
      </section>

      <UserFormDialog
        key={dialog?.type === "edit" ? dialog.user.id : dialog?.type === "create" ? "create" : "closed"}
        state={dialog?.type === "create" || dialog?.type === "edit" ? dialog : null}
        isSelf={dialog?.type === "edit" && dialog.user.id === currentUserId}
        overridesEnabled={overridesEnabled}
        onClose={() => setDialog(null)}
      />
      <AccessDialog
        user={dialog?.type === "access" ? dialog.user : null}
        isSelf={dialog?.type === "access" && dialog.user.id === currentUserId}
        onEdit={(user) => setDialog({ type: "edit", user })}
        onClose={() => setDialog(null)}
      />
      <PasswordDialog user={dialog?.type === "password" ? dialog.user : null} onClose={() => setDialog(null)} />
      <ConfirmDialog
        state={dialog?.type === "suspend" || dialog?.type === "delete" || dialog?.type === "signout" ? dialog : null}
        onClose={() => setDialog(null)}
      />
    </div>
  )
}

/**
 * Permissions grouped by area. With `role`, marks the ones that differ from that
 * role's defaults. With `hideMissing`, lists only what is allowed.
 */
function PermissionList({
  permissions,
  role,
  hideMissing,
}: {
  permissions: readonly Permission[]
  role?: string
  hideMissing?: boolean
}) {
  const defaults = role ? roleDefaults(role) : null
  return (
    <div className="flex flex-col gap-2">
      {PERMISSION_GROUPS.map((group) => {
        const items = hideMissing ? group.permissions.filter((p) => permissions.includes(p)) : group.permissions
        if (items.length === 0) return null
        return (
          <div key={group.label} className="flex flex-col gap-1">
            <p className="text-[0.7rem] font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</p>
            <ul className="flex flex-col gap-1">
              {items.map((permission) => {
                const allowed = permissions.includes(permission)
                const change = defaults && allowed !== defaults.includes(permission) ? (allowed ? "Added" : "Removed") : null
                return (
                  <li
                    key={permission}
                    title={PERMISSION_DESCRIPTIONS[permission]}
                    className={cn("flex items-start gap-1.5 text-xs", !allowed && "text-muted-foreground")}
                  >
                    {allowed ? (
                      <CheckIcon className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
                    ) : (
                      <XIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
                    )}
                    <span className={cn(!allowed && "line-through")}>{PERMISSION_LABELS[permission]}</span>
                    <span className="sr-only">{allowed ? " (allowed)" : " (not allowed)"}</span>
                    {change && (
                      <Badge variant="outline" className="h-4 px-1 text-[0.65rem]">
                        {change}
                      </Badge>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

function UserRow({
  user,
  isSelf,
  onAction,
}: {
  user: ManagedUser
  isSelf: boolean
  onAction: (state: DialogState) => void
}) {
  const role = ROLE_DETAILS[user.role as Role]
  const changes = (user.overrides?.grant.length ?? 0) + (user.overrides?.revoke.length ?? 0)
  return (
    <li
      className={cn(
        "flex items-center gap-3 rounded-2xl border border-border bg-card p-3 shadow-sm",
        user.disabled && "bg-muted/50",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary",
          user.disabled && "bg-muted text-muted-foreground",
        )}
      >
        {initials(user.name)}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("truncate text-sm font-semibold", user.disabled && "text-muted-foreground")}>
            {user.name}
          </span>
          {isSelf && <Badge variant="outline">You</Badge>}
        </div>
        <span className="truncate text-xs text-muted-foreground">{user.email}</span>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Badge variant={user.role === "admin" ? "default" : "secondary"}>{role?.label ?? user.role}</Badge>
          {changes > 0 && (
            <button
              type="button"
              onClick={() => onAction({ type: "access", user })}
              className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Badge variant="outline" className="gap-1">
                <SlidersHorizontalIcon className="size-3" />
                Custom access · {plural(changes, "change")}
              </Badge>
            </button>
          )}
          {user.disabled && (
            <Badge variant="outline" className="gap-1 text-destructive">
              <BanIcon className="size-3" />
              Suspended
            </Badge>
          )}
          <span className="text-xs text-muted-foreground">Added {dateFormat.format(new Date(user.createdAt))}</span>
        </div>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="size-11 shrink-0 sm:size-9" />}>
          <MoreVerticalIcon className="size-4" />
          <span className="sr-only">Actions for {user.name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuItem className="min-h-11 sm:min-h-8" onClick={() => onAction({ type: "access", user })}>
              <ShieldCheckIcon />
              View access
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-11 sm:min-h-8" onClick={() => onAction({ type: "edit", user })}>
              <PencilIcon />
              Edit details and access
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-11 sm:min-h-8" onClick={() => onAction({ type: "password", user })}>
              <KeyRoundIcon />
              Reset password
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-11 sm:min-h-8" onClick={() => onAction({ type: "signout", user })}>
              <LogOutIcon />
              Sign out everywhere
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {!isSelf && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem className="min-h-11 sm:min-h-8" onClick={() => onAction({ type: "suspend", user })}>
                  <BanIcon />
                  {user.disabled ? "Restore access" : "Suspend access"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="min-h-11 text-destructive sm:min-h-8"
                  onClick={() => onAction({ type: "delete", user })}
                >
                  <Trash2Icon />
                  Delete user
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}

function AccessDialog({
  user,
  isSelf,
  onEdit,
  onClose,
}: {
  user: ManagedUser | null
  isSelf: boolean
  onEdit: (user: ManagedUser) => void
  onClose: () => void
}) {
  const role = user ? ROLE_DETAILS[user.role as Role] : null
  return (
    <Dialog open={user !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>What {user?.name} can do</DialogTitle>
          <DialogDescription>
            {role?.label ?? user?.role} role
            {user?.overrides ? ", with changes made just for them." : ", with no changes."}{" "}
            {user?.disabled && "Their account is suspended, so none of this applies until access is restored."}
          </DialogDescription>
        </DialogHeader>
        {user && <PermissionList permissions={user.permissions} role={user.role} />}
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={onClose}>
            Close
          </Button>
          {user && !isSelf && (
            <Button type="button" className="h-11 sm:h-9" onClick={() => onEdit(user)}>
              <PencilIcon data-icon="inline-start" />
              Change access
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function useActionRunner(onDone: () => void) {
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function run(action: () => Promise<UserActionResult>, successMessage: string) {
    setError(null)
    startTransition(async () => {
      const result = await action()
      if (!result.ok) return setError(result.error)
      toast.success(successMessage)
      onDone()
    })
  }

  return { error, setError, pending, run }
}

function ErrorMessage({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {message}
    </p>
  )
}

function RolePicker({
  value,
  onChange,
  disabled,
}: {
  value: Role
  onChange: (role: Role) => void
  disabled?: boolean
}) {
  return (
    <div role="radiogroup" aria-label="Role" className="flex flex-col gap-2">
      {ROLES.map((role) => (
        <button
          key={role}
          type="button"
          role="radio"
          aria-checked={value === role}
          disabled={disabled}
          onClick={() => onChange(role)}
          className={cn(
            "flex min-h-11 flex-col gap-0.5 rounded-xl border border-border p-3 text-left transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60",
            value === role && "border-primary bg-primary/5 ring-1 ring-primary",
          )}
        >
          <span className="flex items-center justify-between gap-2 text-sm font-medium">
            {ROLE_DETAILS[role].label}
            <span className="text-xs font-normal text-muted-foreground">
              {ROLE_DETAILS[role].permissions.length} of {ALL_PERMISSIONS.length}
            </span>
          </span>
          <span className="text-xs leading-relaxed text-muted-foreground">{ROLE_DETAILS[role].description}</span>
        </button>
      ))}
    </div>
  )
}

/**
 * Checkbox list for one person's permissions. Starts from the role's defaults; every
 * box that differs from them becomes an override. A permission whose prerequisite is
 * unticked is disabled, because the server would ignore it anyway.
 */
function PermissionEditor({
  role,
  selected,
  onChange,
  disabled,
}: {
  role: Role
  selected: Set<Permission>
  onChange: (next: Set<Permission>) => void
  disabled?: boolean
}) {
  const defaults = new Set(roleDefaults(role))

  function toggle(permission: Permission, on: boolean) {
    const next = new Set(selected)
    if (on) {
      next.add(permission)
    } else {
      next.delete(permission)
      // Untick anything that depends on what was just removed.
      let changed = true
      while (changed) {
        changed = false
        for (const p of next) {
          const needed = PERMISSION_REQUIRES[p]
          if (needed && !next.has(needed)) {
            next.delete(p)
            changed = true
          }
        }
      }
    }
    onChange(next)
  }

  return (
    <div className="flex flex-col gap-3">
      {PERMISSION_GROUPS.map((group) => (
        <fieldset key={group.label} className="flex flex-col gap-1">
          <legend className="pb-1 text-[0.7rem] font-semibold uppercase tracking-wide text-muted-foreground">
            {group.label}
          </legend>
          {group.permissions.map((permission) => {
            const id = `perm-${permission}`
            const checked = selected.has(permission)
            const needed = PERMISSION_REQUIRES[permission]
            const blocked = Boolean(needed && !selected.has(needed))
            const differs = checked !== defaults.has(permission)
            return (
              <div
                key={permission}
                className={cn(
                  "flex items-start gap-3 rounded-lg p-2",
                  differs && "bg-primary/5 ring-1 ring-primary/30",
                )}
              >
                <Checkbox
                  id={id}
                  checked={checked}
                  disabled={disabled || blocked}
                  onCheckedChange={(value) => toggle(permission, value === true)}
                  className="mt-0.5"
                  aria-describedby={`${id}-desc`}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <Label htmlFor={id} className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {PERMISSION_LABELS[permission]}
                    {differs && (
                      <Badge variant="outline" className="h-4 px-1 text-[0.65rem]">
                        {checked ? "Added" : "Removed"}
                      </Badge>
                    )}
                  </Label>
                  <span id={`${id}-desc`} className="text-xs leading-relaxed text-muted-foreground">
                    {PERMISSION_DESCRIPTIONS[permission]}
                    {blocked && needed && ` Needs “${PERMISSION_LABELS[needed]}” first.`}
                  </span>
                </div>
              </div>
            )
          })}
        </fieldset>
      ))}
    </div>
  )
}

function UserFormDialog({
  state,
  isSelf,
  overridesEnabled,
  onClose,
}: {
  state: { type: "create" } | { type: "edit"; user: ManagedUser } | null
  isSelf: boolean
  overridesEnabled: boolean
  onClose: () => void
}) {
  const editing = state?.type === "edit" ? state.user : null
  const [name, setName] = useState(editing?.name ?? "")
  const [email, setEmail] = useState(editing?.email ?? "")
  const [password, setPassword] = useState("")
  const [role, setRole] = useState<Role>((editing?.role as Role) ?? "editor")
  const [customize, setCustomize] = useState(Boolean(editing?.overrides))
  const [selected, setSelected] = useState<Set<Permission>>(
    () => new Set(editing ? editing.permissions : roleDefaults("editor")),
  )
  const { error, pending, run } = useActionRunner(onClose)

  const overrides: PermissionOverrides | null = customize ? overridesFor(role, selected) : null
  const effective = effectivePermissions(role, overrides)
  const changeCount = (overrides?.grant.length ?? 0) + (overrides?.revoke.length ?? 0)

  function changeRole(next: Role) {
    setRole(next)
    // Keep this person's individual changes on top of the new role's defaults.
    const current = overridesFor(role, selected)
    setSelected(new Set(effectivePermissions(next, current)))
  }

  function setCustomizeOn(on: boolean) {
    setCustomize(on)
    if (!on) setSelected(new Set(roleDefaults(role)))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (editing) {
      run(() => updateUserAction(editing.id, { name, email, role, overrides }), "User updated")
    } else {
      run(() => createUserAction({ name, email, password, role, overrides }), "User created")
    }
  }

  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit user" : "Add a user"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Update their details or change what they can do. Changing their access signs them out so it takes effect right away."
                : "Create an account and share the password with them securely. They can sign in right away."}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="user-name">Full name</Label>
            <Input id="user-name" value={name} required maxLength={80} autoComplete="off" className="h-11 text-base sm:h-9 sm:text-sm" onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="user-email">Email</Label>
            <Input id="user-email" type="email" value={email} required autoComplete="off" className="h-11 text-base sm:h-9 sm:text-sm" onChange={(e) => setEmail(e.target.value)} />
          </div>
          {!editing && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="user-password">Temporary password</Label>
              <Input
                id="user-password"
                type="password"
                value={password}
                required
                minLength={8}
                autoComplete="new-password"
                className="h-11 text-base sm:h-9 sm:text-sm"
                onChange={(e) => setPassword(e.target.value)}
              />
              <span className="text-xs text-muted-foreground">At least 8 characters.</span>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label>Role</Label>
            <RolePicker value={role} onChange={changeRole} disabled={isSelf} />
            {isSelf && <span className="text-xs text-muted-foreground">You cannot change your own role or permissions.</span>}
          </div>

          <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <Label htmlFor="customize-permissions" className="text-sm font-medium">
                  Customize permissions for this person
                </Label>
                <span className="text-xs leading-relaxed text-muted-foreground">
                  {overridesEnabled
                    ? customize
                      ? changeCount > 0
                        ? `${plural(changeCount, "change")} from the ${ROLE_DETAILS[role].label} role.`
                        : `Same as the ${ROLE_DETAILS[role].label} role so far. Tick or untick to change it.`
                      : `They get exactly what the ${ROLE_DETAILS[role].label} role allows.`
                    : "Not available yet: the database needs a one-time update (scripts/add-permission-overrides.mjs)."}
                </span>
              </div>
              <Switch
                id="customize-permissions"
                checked={customize}
                onCheckedChange={(value) => setCustomizeOn(value === true)}
                disabled={isSelf || !overridesEnabled}
              />
            </div>

            {customize ? (
              <>
                <PermissionEditor role={role} selected={selected} onChange={setSelected} disabled={isSelf} />
                {changeCount > 0 && !isSelf && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-11 self-start sm:h-8"
                    onClick={() => setSelected(new Set(roleDefaults(role)))}
                  >
                    <RotateCcwIcon data-icon="inline-start" />
                    Reset to role defaults
                  </Button>
                )}
                {effective.includes("manage_users") && role !== "admin" && (
                  <p role="note" className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                    Managing users lets this person change everyone else&apos;s roles and permissions. Only give it to
                    someone you would trust as an admin.
                  </p>
                )}
              </>
            ) : (
              <div className="rounded-lg bg-muted/50 p-3" aria-live="polite">
                <PermissionList permissions={effective} hideMissing />
              </div>
            )}
          </div>

          <ErrorMessage message={error} />

          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="h-11 sm:h-9" disabled={pending}>
              {pending && <Loader2Icon className="size-4 animate-spin" />}
              {editing ? "Save changes" : "Create user"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PasswordDialog({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const [password, setPassword] = useState("")
  const { error, pending, run } = useActionRunner(() => {
    setPassword("")
    onClose()
  })

  return (
    <Dialog open={user !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (user) run(() => resetUserPasswordAction(user.id, password), "Password reset")
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>
              Set a new password for {user?.name}. They will be signed out on all devices.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="reset-password">New password</Label>
            <Input
              id="reset-password"
              type="password"
              value={password}
              required
              minLength={8}
              autoComplete="new-password"
              className="h-11 text-base sm:h-9 sm:text-sm"
              onChange={(e) => setPassword(e.target.value)}
            />
            <span className="text-xs text-muted-foreground">At least 8 characters.</span>
          </div>
          <ErrorMessage message={error} />
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="h-11 sm:h-9" disabled={pending}>
              {pending && <Loader2Icon className="size-4 animate-spin" />}
              Reset password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ConfirmDialog({
  state,
  onClose,
}: {
  state: { type: "suspend" | "delete" | "signout"; user: ManagedUser } | null
  onClose: () => void
}) {
  const { error, pending, run } = useActionRunner(onClose)
  if (!state) return <Dialog open={false} onOpenChange={() => {}} />

  const { type, user } = state
  const restoring = type === "suspend" && user.disabled

  const copy = {
    delete: {
      title: `Delete ${user.name}?`,
      description: "This permanently removes the account and signs them out. Pages they created are kept. This cannot be undone.",
      confirm: "Delete user",
      destructive: true,
      success: "User deleted",
      action: () => deleteUserAction(user.id),
    },
    suspend: restoring
      ? {
          title: `Restore access for ${user.name}?`,
          description: "They will be able to sign in again with their existing password and permissions.",
          confirm: "Restore access",
          destructive: false,
          success: "Access restored",
          action: () => setUserDisabledAction(user.id, false),
        }
      : {
          title: `Suspend ${user.name}?`,
          description: "They are signed out immediately and cannot sign in until you restore access. Nothing is deleted.",
          confirm: "Suspend access",
          destructive: true,
          success: "User suspended",
          action: () => setUserDisabledAction(user.id, true),
        },
    signout: {
      title: `Sign ${user.name} out everywhere?`,
      description: "Ends all of their active sessions. They can sign in again with their password.",
      confirm: "Sign out",
      destructive: false,
      success: "Signed out on all devices",
      action: () => signOutUserEverywhereAction(user.id),
    },
  }[type]

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <ErrorMessage message={error} />
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={copy.destructive ? "destructive" : "default"}
            className="h-11 sm:h-9"
            disabled={pending}
            onClick={() => run(copy.action, copy.success)}
          >
            {pending && <Loader2Icon className="size-4 animate-spin" />}
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
