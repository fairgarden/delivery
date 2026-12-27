import type { AttachedFile } from './schema.ts'
import { storage } from './storage.ts'

/** What goes with a delivery, and mail that a mail server handed over: in the store, by key. The database has only what each is called. */

export interface FileToKeep {
  name: string
  type: string
  content: Buffer
}

export const fileKey = (tenant: string, deliveryId: string, place: number): string => `delivery/${tenant}/files/${deliveryId}/${place}`
export const messageKey = (tenant: string, id: string): string => `delivery/${tenant}/incoming/${id}`

export const keep = async (key: string, content: Uint8Array, contentType: string): Promise<void> => {
  await (await storage()).upload(key, Buffer.from(content), { contentType })
}

export const keptAt = async (key: string): Promise<Buffer> => Buffer.from(await (await (await storage()).download(key)).arrayBuffer())

/** Nobody needs it any more. One that is gone already is as good. */
export const letGoOf = async (keys: readonly string[]): Promise<void> => {
  if (keys.length === 0) return
  const store = await storage()
  await Promise.all(
    keys.map((key) =>
      store.delete(key).catch((error: unknown) => {
        if ((error as { code?: string }).code !== 'NotFound') throw error
      })
    )
  )
}

export const filesOf = (tenant: string, deliveryId: string, files: readonly AttachedFile[]): Promise<FileToKeep[]> =>
  Promise.all(files.map(async ({ name, type }, place) => ({ name: name ?? `${place + 1}`, type, content: await keptAt(fileKey(tenant, deliveryId, place)) })))
