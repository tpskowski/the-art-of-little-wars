import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlertCircle, ArrowLeft, Check, Download, History, Info, LoaderCircle, Printer, Redo2, Undo2 } from 'lucide-react'
import type { Data, Editor, Session, Snapshot } from '../../sdk/index.ts'
import type { Release, Revision, Roster } from './api.ts'
import { errorMessage } from './api.ts'
import { draftsFor } from './drafts.ts'
import { backup, download, loadModule, object, summarize } from './modules.ts'
import type { Module } from './modules.ts'
import { SaveQueue } from './queue.ts'
import { Busy, Dialog, IconButton, Problem, SummaryDetails, useTask, When } from './ui.tsx'
import { libraryUrl, pref, rosterUrl, useWorkspace } from './workspace.ts'

export function EditorPage({ id, system, draftKey }: { id: string; system: string; draftKey: string | null }) {
  const { api, index, refresh } = useWorkspace()
  const [roster, setRoster] = useState<Roster>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let ignore = false
    api.open(id).then(row => {
      if (ignore) return
      if (row.release.id !== system) { setError('This list belongs to a different game.'); return }
      setRoster(row)
    }).catch(err => { if (!ignore) setError(errorMessage(err)) })
    return () => { ignore = true }
  }, [api, id, system, attempt])
  function restart() {
    setRoster(undefined)
    setError('')
    setAttempt(n => n + 1)
    refresh()
  }
  if (error) return <><Back system={system} /><Problem retry={restart}>{error}</Problem></>
  if (!roster) return <Busy>Opening list…</Busy>
  const release = index!.releases.find(r => r.digest === roster.release.digest)
  if (!release?.available) return <Recovery roster={roster} retry={restart}
    message="This release is disabled or missing. An administrator can restore the original package." />
  return <LoadEditor roster={roster} release={release} restart={restart} draftKey={draftKey} />
}

function Back({ system }: { system: string }) {
  return <a className="back" href={libraryUrl(system)}><ArrowLeft /> My library</a>
}

function Recovery({ roster, message, retry }: { roster: Roster; message: string; retry: () => void }) {
  const { api, queues } = useWorkspace()
  const task = useTask()
  const local = queues.get(roster.id)?.get()
  return <div className="unavailable">
    <Back system={roster.release.id} />
    <h1>{roster.summary.name}</h1>
    <Problem retry={retry}>{message}</Problem>
    <p>Historical summary · {roster.release.title} v{roster.release.version} · Revision {roster.revision}</p>
    <SummaryDetails summary={roster.summary} />
    <div className="actions">
      <button className="primary" onClick={() => void task.run(async () => {
        download(await api.backup(roster.id), roster.summary.name)
      })}><Download /> Download saved JSON</button>
      {local && local.status !== 'saved' && <button className="secondary"
        onClick={() => download(backup(roster.release, local.document), local.report.summary.name)}>
        <Download /> Export local draft
      </button>}
    </div>
    <Problem>{task.error}</Problem>
    <details><summary>View saved document</summary><pre>{JSON.stringify(roster.document, null, 2)}</pre></details>
  </div>
}

type Ready = { module: Module; queue: SaveQueue }

function LoadEditor({ roster, release, restart, draftKey }: {
  roster: Roster; release: Release; restart: () => void; draftKey: string | null
}) {
  const { queues, account, api, committed } = useWorkspace()
  const [ready, setReady] = useState<Ready>()
  const [error, setError] = useState('')
  useEffect(() => {
    let ignore = false
    async function open() {
      const module = await loadModule(release)
      const draft = draftKey ? (await draftsFor(account.id)).find(item =>
        item.key === draftKey && item.roster === roster.id && item.release.digest === release.digest) : undefined
      if (ignore) return
      let queue = queues.get(roster.id)
      if (!queue || queue.get().status === 'saved') {
        queue?.close()
        queue = new SaveQueue({ roster, account: account.id, rules: module.rules, send: api.save, committed })
        if (draft) queue.change(draft.document, draft)
        queues.set(roster.id, queue)
      }
      setReady({ module, queue })
    }
    open().catch(err => { if (!ignore) setError(errorMessage(err)) })
    return () => { ignore = true }
    // Refreshing summaries must never remount an active release or reset its undo history.
  }, [roster, release.digest, queues, account, api, committed, draftKey])
  if (error) return <Recovery roster={roster} retry={restart} message={'The editor could not open this list. ' + error} />
  if (!ready) return <Busy>Loading {release.manifest.title}…</Busy>
  return <LiveEditor {...ready} restart={restart} fail={setError} />
}

const saveLabels = {
  saved: 'Saved', saving: 'Saving…', pending: 'Unsaved', conflict: 'Conflict',
  failed: 'Save failed', recovered: 'Recovered draft',
}

function LiveEditor({ module, queue, restart, fail }: Ready & { restart: () => void; fail: (message: string) => void }) {
  const { api, theme, account, queues, refresh, notify, drafts } = useWorkspace()
  const { roster } = queue.options
  const { release } = module
  const state = useSyncExternalStore(queue.subscribe, queue.get)
  const [historyOpen, setHistory] = useState(false)
  const [issues, setIssues] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [invalid, setInvalid] = useState('')
  const settingsKey = account.id + ':settings:' + release.digest
  const [settings, setSettings] = useState<Data>(() => {
    try {
      const settings = JSON.parse(pref(settingsKey) || '{}')
      return object(settings) ? settings : {}
    } catch { return {} }
  })
  const task = useTask()
  const editor = useRef<Editor | null>(null)
  const shell = useRef<HTMLDivElement>(null)
  const status = state.status
  const recovered = status === 'recovered'
  const pending = status === 'saving' || status === 'pending'
  const local = drafts.find(d => d.roster === roster.id && d.key !== queue.key && d.release.digest === release.digest)
  const printable = release.manifest.capabilities?.includes('print')
  const findings = state.report.findings
  const hasWarnings = findings.some(f => f.severity !== 'info')
  const snapshot = useMemo<Snapshot>(() => ({
    document: state.document, report: state.report, theme, settings, saveStatus: status,
  }), [state.document, state.report, theme, settings, status])
  const current = useRef(snapshot)

  useLayoutEffect(() => {
    current.current = snapshot
    try { editor.current?.update(structuredClone(snapshot)) }
    catch (err) { fail(errorMessage(err)) }
  }, [snapshot, fail])

  useEffect(() => {
    let closed = false
    const host = shell.current!
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
    const root = document.createElement('div')
    const style = document.createElement('link')
    style.rel = 'stylesheet'
    style.href = module.asset(release.manifest.styles)
    const loaded = new Promise<void>((resolve, reject) => {
      style.onload = () => resolve()
      style.onerror = () => reject(new Error('Could not load the editor stylesheet.'))
    })
    shadow.replaceChildren(style, root)
    const session: Session = {
      get snapshot() { return structuredClone(current.current) },
      asset: module.asset,
      catalog: module.catalog,
      change(next) {
        if (closed) return
        try {
          queue.change(next)
          setInvalid('')
        } catch (err) {
          setInvalid('This edit could not be evaluated. The previous document is unchanged. ' + errorMessage(err))
          editor.current?.update(structuredClone(current.current))
        }
      },
      setSettings(next) {
        if (closed) return
        setSettings(structuredClone(next))
        pref(settingsKey, JSON.stringify(next))
      },
    }
    const timeout = window.setTimeout(() => {
      if (!closed) fail('Timed out while loading the editor.')
    }, 20000)
    Promise.all([module.editor(), loaded]).then(([ui]) => {
      if (closed) return
      clearTimeout(timeout)
      editor.current = ui.mount(root, session)
      if (!editor.current?.update || !editor.current?.dispose) throw new Error('Incomplete editor interface.')
      setMounted(true)
    }).catch(err => { if (!closed) fail(errorMessage(err)) })
    return () => {
      closed = true
      clearTimeout(timeout)
      try { editor.current?.dispose() }
      catch (err) { console.warn('Editor cleanup failed', err) }
      editor.current = null
      shadow.replaceChildren()
      void queue.flush()
    }
  }, [module, queue, fail, release, settingsKey])

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || historyOpen || !(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 's') { e.preventDefault(); void queue.flush() }
      if (key === 'z' || key === 'y') {
        e.preventDefault()
        if (key === 'y' || e.shiftKey) queue.redo()
        else queue.undo()
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [queue, historyOpen])

  async function discard() {
    await queue.discard()
    queues.delete(roster.id)
    restart()
  }
  async function copy() {
    const newList = await api.create(release.digest, { document: state.document, summary: summarize(state.report) }, 'copy')
    await queue.discard()
    queues.delete(roster.id)
    refresh()
    location.hash = rosterUrl(release.manifest.id, newList.id)
    notify('A separate copy was saved.')
  }
  const exportLocal = () => download(backup(roster.release, state.document), state.report.summary.name)

  return <div className="editor-page">
    <div className="editor-toolbar">
      <Back system={roster.release.id} />
      <span className="pinned">{release.manifest.title} · v{release.manifest.version}</span>
      <div className="editor-actions">
        {findings.length > 0 && <IconButton title={(issues ? 'Hide' : 'Show') + ' rule findings (' + findings.length + ')'}
          aria-expanded={issues} onClick={() => setIssues(!issues)}>
          {hasWarnings ? <AlertCircle className="danger" /> : <Info />}
        </IconButton>}
        <span className={'save-state ' + status} role="status" title={'Revision ' + state.revision}>
          {status === 'saved' ? <Check /> : pending ? <LoaderCircle className="spin" /> : <AlertCircle />}
          {saveLabels[status]}
        </span>
        <IconButton title="Undo" disabled={!state.canUndo} onClick={queue.undo}><Undo2 /></IconButton>
        <IconButton title="Redo" disabled={!state.canRedo} onClick={queue.redo}><Redo2 /></IconButton>
        <IconButton title="Revision history" onClick={() => setHistory(true)}><History /></IconButton>
        <IconButton title="Export JSON" onClick={exportLocal}><Download /></IconButton>
        {printable && <button className="print-action" disabled={!mounted} onClick={() => window.print()} aria-label="Print">
          <Printer /><span>Print</span>
        </button>}
      </div>
    </div>
    {state.storageFailed && <Problem>Could not store a local draft. Export your changes before closing this tab.</Problem>}
    <Problem>{invalid}</Problem>
    <Problem>{task.error}</Problem>
    {status === 'saved' && local && <aside className="recovery">
      <div><span>An unsaved draft is available on this device.</span>
        <a href={rosterUrl(roster.release.id, roster.id, local.key)} className="text-button">Review draft</a>
      </div>
    </aside>}
    {state.message && <aside className="recovery" role="alert">
      <p>{state.message}</p>
      <div className="actions">
        {status !== 'conflict' && <button className="primary" disabled={task.busy} onClick={queue.retry}>
          {recovered ? 'Save recovered draft' : 'Retry save'}</button>}
        <button className="secondary" disabled={task.busy} onClick={() => void task.run(copy)}>Save as copy</button>
        <button className="secondary" onClick={exportLocal}>Export draft</button>
        <button className="text-button" disabled={task.busy} onClick={() => {
          if (confirm('Discard local changes and reload the saved version?')) void task.run(discard)
        }}>Reload saved version</button>
      </div>
    </aside>}
    {issues && findings.length > 0 && <aside className="findings">
      <ul>{findings.map((finding, i) =>
        <li key={i}>
          {finding.targets?.length && editor.current?.focus ?
            <button className="text-button" onClick={() => editor.current?.focus?.(finding.targets![0])}>{finding.message}</button> :
            finding.message}
          {finding.source && <small>{finding.source}</small>}
        </li>)}</ul>
    </aside>}
    {!mounted && <Busy>Opening editor…</Busy>}
    <div className="game" ref={shell} data-theme={theme} inert={task.busy || historyOpen} />
    {historyOpen && <HistoryDialog id={roster.id} revision={state.revision} saved={status === 'saved'}
      close={() => setHistory(false)} restored={discard} />}
  </div>
}

function HistoryDialog({ id, revision, saved, close, restored }: {
  id: string; revision: number; saved: boolean; close: () => void; restored: () => Promise<void>
}) {
  const { api, notify } = useWorkspace()
  const [items, setItems] = useState<Revision[]>()
  const task = useTask()
  useEffect(() => {
    void task.run(async () => setItems(await api.history(id)))
  }, [api, id])
  async function restore(number: number) {
    await api.restore(id, revision, number)
    notify('Restored revision ' + number + ' as a new revision.')
    await restored()
  }
  return <Dialog title="Revision history" close={close} busy={task.busy}>
    <p>{saved ? 'Restoring an earlier document creates a new revision.' : 'Save or resolve your draft before restoring a revision.'}</p>
    <Problem>{task.error}</Problem>
    {!items && !task.error && <Busy />}
    <ol className="rows history">
      {items?.map(item => <li key={item.revision}>
        <div>
          <small>Revision {item.revision} · <When time={item.savedAt} /></small>
          <SummaryDetails summary={item.summary} />
        </div>
        {item.revision === revision ? <small>Current</small> :
          <button className="secondary" disabled={!saved || task.busy} onClick={() => void task.run(() => restore(item.revision))}>
            Restore
          </button>}
      </li>)}
    </ol>
  </Dialog>
}
