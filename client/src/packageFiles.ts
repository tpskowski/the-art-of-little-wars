// A regular file input grants access to one snapshot. Where supported, keep a
// read-only handle in the installing browser so Update can reopen the same file.
type PackageHandle = FileSystemFileHandle & { requestPermission?: () => Promise<PermissionState> }
type Picker = (options: {
  types: { description: string; accept: Record<string, string[]> }[]
}) => Promise<PackageHandle[]>

export async function browsePackage(fallback: HTMLInputElement) {
  const picker = (window as Window & { showOpenFilePicker?: Picker }).showOpenFilePicker
  if (picker) {
    try {
      const [handle] = await picker.call(window, {
        types: [{ description: 'Game package', accept: { 'application/octet-stream': ['.lwmod'] } }],
      })
      return handle
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
    }
  }
  fallback.click()
}

async function handles<T>(run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('little-wars-packages', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite')
      const request = run(tx.objectStore('files'))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function rememberPackage(account: string, digest: string, handle?: FileSystemFileHandle) {
  const key = [account, digest]
  try {
    if (handle) await handles(store => store.put(handle, key))
    else await handles(store => store.delete(key))
  } catch { /* The installation still works with manual file selection. */ }
}

export async function previousPackage(account: string, digest: string) {
  try {
    const handle: PackageHandle | undefined = await handles(store => store.get([account, digest]))
    if (handle?.requestPermission && await handle.requestPermission() !== 'granted') return
    return handle && { file: await handle.getFile(), handle }
  } catch { return undefined }
}
