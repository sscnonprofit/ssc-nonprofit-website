import "server-only"

import { pool } from "@/lib/db"
import { normalizeOverrides, type PermissionOverrides } from "@/lib/cms/roles"

/**
 * Per-user permission overrides live in the nullable jsonb column
 * "user"."permissionOverrides", added by scripts/add-permission-overrides.mjs.
 *
 * The column is read with plain SQL rather than through the Drizzle `user` table so
 * the rest of the app keeps working before the script has been run: until then
 * everyone simply has their role's default permissions.
 */

const MISSING_COLUMN = "42703"
const SETUP_HINT = "Per-user permissions are not set up yet. Run scripts/add-permission-overrides.mjs against the database first."

let warned = false
function isMissingColumn(error: unknown) {
  const missing = (error as { code?: string } | null)?.code === MISSING_COLUMN
  if (missing && !warned) {
    warned = true
    console.warn(`[permissions] ${SETUP_HINT}`)
  }
  return missing
}

export async function loadOverrides(userId: string): Promise<unknown> {
  try {
    const { rows } = await pool.query<{ permissionOverrides: unknown }>(
      'select "permissionOverrides" from "user" where id = $1 limit 1',
      [userId],
    )
    return rows[0]?.permissionOverrides ?? null
  } catch (error) {
    if (isMissingColumn(error)) return null
    throw error
  }
}

export async function loadAllOverrides(): Promise<Map<string, unknown>> {
  try {
    const { rows } = await pool.query<{ id: string; permissionOverrides: unknown }>(
      'select id, "permissionOverrides" from "user" where "permissionOverrides" is not null',
    )
    return new Map(rows.map((row) => [row.id, row.permissionOverrides]))
  } catch (error) {
    if (isMissingColumn(error)) return new Map()
    throw error
  }
}

/** True once the column exists, so the UI can offer per-user customization. */
export async function overridesAvailable(): Promise<boolean> {
  try {
    await pool.query('select "permissionOverrides" from "user" limit 0')
    return true
  } catch (error) {
    if (isMissingColumn(error)) return false
    throw error
  }
}

export async function saveOverrides(userId: string, role: string, overrides: unknown): Promise<PermissionOverrides | null> {
  const clean = normalizeOverrides(role, overrides)
  try {
    await pool.query('update "user" set "permissionOverrides" = $2::jsonb, "updatedAt" = now() where id = $1', [
      userId,
      clean ? JSON.stringify(clean) : null,
    ])
  } catch (error) {
    if (isMissingColumn(error)) {
      if (!clean) return null // Nothing to store, and nothing stored yet.
      throw new Error(SETUP_HINT)
    }
    throw error
  }
  return clean
}
