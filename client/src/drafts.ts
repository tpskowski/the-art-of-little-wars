import type { Data, ReleaseRef } from '../../sdk/index.ts'

// A distinct key for each live editing session prevents two tabs from
// overwriting one another's unsynced drafts, even when opened from the same link.
export interface Draft {
  key: string
  account: string
  roster: string
  release: ReleaseRef
  revision: number
  document: Data
  name: string
  time: number
  token: string
}

export function uniqueKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
}

let connection: Promise<IDBDatabase> | undefined
const cleared = new EventTarget()
let updates: BroadcastChannel | undefined

// Only the opaque key is broadcast. A saved or discarded draft should
// disappear from other windows, without copying the document to them.
export function watchClearedDrafts(remove: (key: string) => void) {
  const listener = (event: Event) => remove((event as MessageEvent<string>).data)
  try {
    updates = new BroadcastChannel('little-wars-drafts')
    updates.addEventListener('message', listener)
  } catch { /* Storage can be restricted. Navigation also refreshes drafts. */ }
  cleared.addEventListener('message', listener)
  return () => {
    cleared.removeEventListener('message', listener)
    updates?.close()
    updates = undefined
  }
}

function announceClear(key: string) {
  cleared.dispatchEvent(new MessageEvent('message', { data: key }))
  updates?.postMessage(key)
}

function open() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('little-wars-drafts', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('drafts', { keyPath: 'key' })
      store.createIndex('account', 'account')
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, done: (result: T) => void) => void) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('drafts', mode)
    let result: T
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error)
    tx.onerror = () => reject(tx.error)
    run(tx.objectStore('drafts'), value => { result = value })
  })
}

export function draftsFor(account: string) {
  return transaction<Draft[]>('readonly', (store, done) => {
    const request = store.index('account').getAll(account)
    request.onsuccess = () => done(request.result.sort((a, b) => b.time - a.time))
  })
}

export async function storeDraft(key: string, draft?: Draft) {
  await transaction<void>('readwrite', store => {
    if (draft) store.put(draft)
    else store.delete(key)
  })
  if (!draft) announceClear(key)
}

// Do not erase a newer edit if another tab kept working after recovery opened.
export async function forgetDraft(draft: Draft) {
  const deleted = await transaction<boolean>('readwrite', (store, done) => {
    const request = store.get(draft.key)
    request.onsuccess = () => {
      const matches = request.result?.token === draft.token
      if (matches) store.delete(draft.key)
      done(matches)
    }
  })
  if (deleted) announceClear(draft.key)
}
