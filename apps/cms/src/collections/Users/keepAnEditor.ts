import { sql } from '@payloadcms/db-postgres'
import {
  type Access,
  APIError,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type PayloadRequest,
  ValidationError,
} from 'payload'

import { isEditorUser } from '@/access/isEditor'
import type { User } from '@/payload-types'

const LAST_EDITOR = 'At least one editor must remain, or nobody can open the admin.'

type Executor = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> }

/**
 * Serializes every check below with the others until the request's
 * transaction ends: without it, two editors demoted (or deleted) in
 * overlapping requests could each count the other and leave none. The second
 * request waits here, and its count then sees the first one's commit. Outside
 * a transaction (none to hold the lock) it does nothing.
 */
const lockEditors = async (req: PayloadRequest): Promise<void> => {
  const id = await req.transactionID
  if (id === undefined || id === null) return
  const sessions = (req.payload.db as unknown as { sessions?: Record<string, { db?: Executor }> })
    .sessions
  const db = sessions?.[String(id)]?.db
  if (!db) return
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('users.keep-an-editor'))`)
}

const otherEditors = async (req: PayloadRequest, ids: User['id'][]): Promise<number> =>
  (
    await req.payload.count({
      collection: 'users',
      overrideAccess: true,
      req,
      where: { and: [{ role: { equals: 'editor' } }, { id: { not_in: ids } }] },
    })
  ).totalDocs

/**
 * Only editors can open the admin or manage users, so the CMS must never be
 * left without one: the first user is always an editor, and the last editor
 * can be neither demoted nor deleted.
 */
export const keepAnEditor: CollectionBeforeChangeHook<User> = async ({
  context,
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (operation === 'create') {
    await lockEditors(req)
    const { totalDocs } = await req.payload.count({
      collection: 'users',
      overrideAccess: true,
      req,
    })
    return totalDocs === 0 ? { ...data, role: 'editor' } : data
  }

  if (originalDoc?.role === 'editor' && data.role && data.role !== 'editor') {
    // A bulk edit runs these hooks together in one transaction (the lock is
    // the same session's, so it does not separate them): each one counts the
    // editors outside every user this request is demoting, so the last hook
    // to count refuses when the selection holds every editor.
    context.demotingUserIds = [
      ...((context.demotingUserIds as User['id'][] | undefined) ?? []),
      originalDoc.id,
    ]
    await lockEditors(req)
    if ((await otherEditors(req, context.demotingUserIds as User['id'][])) === 0) {
      throw new ValidationError({ errors: [{ message: LAST_EDITOR, path: 'role' }], req })
    }
  }
  return data
}

/**
 * Editors may delete users, but while only one editor is left the delete
 * query skips editors. A filter rather than an error: Payload's bulk delete
 * drops the preferences of every selected user, even ones a hook refused.
 */
export const canDeleteUser: Access<User> = async ({ req }) => {
  if (!isEditorUser(req.user)) return false
  await lockEditors(req)
  const { totalDocs } = await req.payload.count({
    collection: 'users',
    overrideAccess: true,
    req,
    where: { role: { equals: 'editor' } },
  })
  return totalDocs > 1 || { role: { not_equals: 'editor' } }
}

/** Backstop for calls that skip access. */
export const keepAnEditorOnDelete: CollectionBeforeDeleteHook = async ({ context, id, req }) => {
  // A bulk delete runs these hooks concurrently: each one counts the editors
  // outside every user this request has started deleting, so the last hook
  // to count refuses when the selection holds every editor.
  const deleting = [
    ...((context.deletingUserIds as User['id'][] | undefined) ?? []),
    id as User['id'],
  ]
  context.deletingUserIds = deleting
  await lockEditors(req)
  const user = (await req.payload.findByID({
    collection: 'users',
    depth: 0,
    id,
    overrideAccess: true,
    req,
  })) as User
  if (
    user.role === 'editor' &&
    (await otherEditors(req, context.deletingUserIds as User['id'][])) === 0
  ) {
    throw new APIError(LAST_EDITOR, 400)
  }
}
