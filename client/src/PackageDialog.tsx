import { useEffect, useRef, useState } from 'react'
import { FileArchive, FolderOpen } from 'lucide-react'
import { errorMessage } from './api.ts'
import type { PackagePreview, Release, UpgradeProgress } from './api.ts'
import { browsePackage, previousPackage, rememberPackage } from './packageFiles.ts'
import { Busy, Dialog, Problem, useTask } from './ui.tsx'
import { useWorkspace } from './workspace.ts'

type Local = { file: File; handle?: FileSystemFileHandle }

export function PackageDialog({ release, close, done }: {
  release?: Release; close: () => void; done: () => void
}) {
  const { api, account, notify, refresh } = useWorkspace()
  const [url, setUrl] = useState(release?.sourceUrl ?? '')
  const [local, setLocal] = useState<Local>()
  const [preview, setPreview] = useState<PackagePreview>()
  const [progress, setProgress] = useState<UpgradeProgress>()
  const [checking, setChecking] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const task = useTask()
  const current = release?.digest
  const retry = preview?.installed && preview.automatic && preview.listCount > 0
  const upToDate = release && preview && !preview.newer && !retry
  const ready = preview && !upToDate

  // A slow check of the saved URL must not replace a later manual selection.
  function reset() {
    setChecking(false)
    setPreview(undefined)
    task.setError('')
    return ++request.current
  }

  async function check(source: Local | string) {
    const id = reset()
    setLocal(typeof source === 'string' ? undefined : source)
    setUrl(typeof source === 'string' ? source : '')
    setChecking(true)
    try {
      if (typeof source !== 'string' &&
        (!source.file.name.toLowerCase().endsWith('.lwmod') || source.file.size > 24 * 1024 * 1024)) {
        throw Error('Choose a .lwmod archive up to 24 MiB.')
      }
      const result = await api.checkPackage(typeof source === 'string' ? source : source.file, current)
      if (id === request.current) setPreview(result)
    } catch (error) {
      if (id === request.current) task.setError(errorMessage(error))
    } finally {
      if (id === request.current) setChecking(false)
    }
  }

  useEffect(() => {
    if (release?.sourceUrl) void check(release.sourceUrl)
    else if (release?.sourceFile) {
      const id = request.current
      void previousPackage(account.id, release.digest).then(source => {
        if (source && id === request.current) void check(source)
      })
    }
    return () => { request.current++ }
  }, [release])

  async function browse() {
    const handle = await browsePackage(fileInput.current!)
    if (!handle) return
    try { await check({ file: await handle.getFile(), handle }) }
    catch { reset(); task.setError('Could not read the file. Browse for another package.') }
  }

  async function recheck() {
    if (local?.handle) {
      try { await check({ ...local, file: await local.handle.getFile() }) }
      catch { reset(); task.setError('Could not reopen the file. Browse for the package again.') }
    } else if (local || url.trim()) await check(local ?? url.trim())
  }

  async function install() {
    if (!preview || upToDate) return
    let added
    let active = true
    let timer: number | undefined
    const digest = preview.digest
    async function poll() {
      const state = await api.progress(digest).catch(() => null)
      if (!active) return
      if (state && !state.done) setProgress(state)
      timer = window.setTimeout(poll, 300)
    }
    setProgress(undefined)
    if (preview.automatic) void poll()
    try { added = await api.install(local?.file ?? url, retry ? undefined : current, preview.digest) }
    catch (error) {
      // The source or installed version may have changed during review.
      setPreview(undefined)
      throw error
    }
    finally {
      active = false
      clearTimeout(timer)
    }
    await rememberPackage(account.id, added.digest, local?.handle)
    const result = added.migration
    const name = added.manifest.title + ' ' + added.manifest.version
    if (result?.failed) {
      refresh()
      setPreview(undefined)
      task.setError(name + ' installed. ' + (result.completed - result.failed) + ' of ' + result.total +
        ' lists updated. Lists that could not update kept their earlier versions. Reinstall to retry. List owners can download or delete them in the library.')
      return
    }
    notify(name + (!added.enabled ? ' remains disabled. Enable it before updating lists.' :
      preview.installed ? ' reinstalled.' : ' installed and enabled.') +
      (result?.total ? ' Updated ' + result.total + ' lists.' : ''))
    done()
  }

  return <Dialog title={release ? 'Update game system' : 'Install package'} close={close} busy={task.busy}>
    {release && <h3>{release.manifest.title} · v{release.manifest.version}</h3>}
    {release?.sourceFile && !local && !url &&
      <p>Last file · {release.sourceFile}. Browse for the latest package or enter a URL.</p>}
    <form className="package-form" onSubmit={event => {
      event.preventDefault()
      if (ready) void task.run(install)
      else if (!checking) void recheck()
    }}>
      <input hidden ref={fileInput} type="file" accept=".lwmod" aria-label="Game package" onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) void check({ file })
      }} />
      <div className="actions">
        <button type="button" className="secondary" disabled={task.busy} onClick={() => void browse()}>
          <FolderOpen /> Browse
        </button>
        {local ? <span className="package-name">{local.file.name}</span> : <small>.lwmod file up to 24 MiB</small>}
      </div>
      <label>Package URL
        <input type="url" placeholder="https://example.org/game.lwmod" value={url}
          maxLength={4096} autoComplete="off" spellCheck={false} disabled={task.busy}
          onChange={event => { reset(); setUrl(event.target.value); setLocal(undefined) }} />
      </label>
      <small>Public HTTPS links are saved for update checks.</small>
      {checking && <Busy>Checking package…</Busy>}
      {preview && <div className="package-result" role="status">
        <FileArchive />
        <div>
          <strong>{retry ? 'Update remaining lists' : upToDate ? 'No newer version found' : preview.installed ? 'Already installed' :
            release ? 'Update available' : preview.manifest.title}</strong>
          <div>{preview.manifest.id} · v{preview.manifest.version}</div>
          {preview.installed && !preview.enabled &&
            <p>This release is disabled. Enable it in Game systems before updating lists.</p>}
          {preview.installedVersion && preview.installedVersion !== release?.manifest.version &&
            <small>Latest installed · v{preview.installedVersion}</small>}
          {ready && <details><summary>SHA-256</summary><code>{preview.digest}</code></details>}
        </div>
      </div>}
      {ready && <>
        {preview.automatic ? <div className="install-progress" role="status" aria-live="polite">
          <strong>{task.busy ? 'Updating lists' : 'Lists to update'} · {task.busy ? (progress?.completed ?? 0) + ' / ' : ''}
            {progress?.total ?? preview.listCount}</strong>
          {task.busy ? <progress aria-label="Lists processed" max={Math.max(1, progress?.total ?? preview.listCount)}
            value={progress?.completed} /> : <p>Lists update in place. Earlier releases stay installed for draft recovery.</p>}
          {!!progress?.failed && <div>{progress.failed} could not be updated.</div>}
        </div> : <p>{preview.installed ? 'Reinstalling repairs files and keeps the enabled or disabled state.' :
          'Enabled on install. This package does not update existing lists.'}</p>}
        <p>Only install trusted packages. Editors run in players’ browsers and can access their libraries.</p>
      </>}
      <Problem>{task.error}</Problem>
      <div className="actions end">
        <button type="button" className="secondary" disabled={task.busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={checking || task.busy || (!local && !url.trim())}>
          {task.busy ? 'Installing…' : retry ? 'Update lists' : ready ? (release ? 'Install update' : preview.installed ? 'Reinstall' : 'Install package') :
            upToDate ? 'Check again' : release ? 'Check for update' : 'Check package'}
        </button>
      </div>
    </form>
  </Dialog>
}
