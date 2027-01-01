import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, Download, History, Info, Link2, LoaderCircle, Printer, Redo2, Undo2 } from 'lucide-react'
import { mountEditorFooter } from './editorFooter.ts'
import { ExportDialog } from './ExportDialog.tsx'
import { PrintDialog } from './PrintDialog.tsx'
import type { PrintSource } from './printing.ts'
import { checkPrinting } from '../../sdk/printing.ts'
import { rosterText } from './rosterText.ts'
import type { Data, Editor, Session, Snapshot } from '../../sdk/index.ts'
import type { Notice, Release, Revision, Roster } from './api.ts'
import { errorMessage } from './api.ts'
import { openList, presentUpdates, recoverDocument, startEditor } from './migration.ts'
import type { Opened } from './migration.ts'
import { draftsFor } from './drafts.ts'
import { backup, download, loadModule, object } from './modules.ts'
import type { Module } from './modules.ts'
import { canReviewDraft, SaveQueue } from './queue.ts'
import { Busy, Dialog, IconButton, Link, Problem, SummaryDetails, useTask, Verdict, When } from './ui.tsx'
import { libraryUrl, pref, rosterUrl, useWorkspace } from './workspace.ts'

export function EditorPage({ id, system, draftKey }: { id: string; system: string; draftKey: string | null }) {
  const { api, refresh } = useWorkspace()
  const [opened, setOpened] = useState<Opened>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let ignore = false
    openList(api, id, system).then(result => {
      if (ignore) return
      setOpened(result)
    }).catch(err => { if (!ignore) setError(errorMessage(err)) })
    return () => { ignore = true }
  }, [api, id, system, attempt])
  function restart() {
    setOpened(undefined)
    setError('')
    setAttempt(n => n + 1)
    refresh()
  }
  if (error) return <Problem retry={restart}>{error}</Problem>
  if (!opened) return <Busy>Opening list…</Busy>
  const { roster, release } = opened
  if (!release?.available) return <Recovery roster={roster} retry={restart}
    message="This release is disabled or missing. An administrator can restore the original package." />
  return <LoadEditor roster={roster} release={release} restart={restart} draftKey={draftKey} />
}

function Recovery({ roster, message, retry }: { roster: Roster; message: string; retry: () => void }) {
  const { api, queues } = useWorkspace()
  const task = useTask()
  const queue = queues.get(roster.id)
  const local = queue?.get()
  return <div className="unavailable">
    <h1>{roster.summary.name}</h1>
    <Problem retry={retry}>{message}</Problem>
    <p>Historical summary · {roster.release.title} v{roster.release.version} · Revision {roster.revision}</p>
    <SummaryDetails summary={roster.summary} />
    <div className="actions">
      <button className="primary" onClick={() => void task.run(async () => {
        download(await api.backup(roster.id), roster.summary.name)
      })}><Download /> Download saved JSON</button>
      {local && local.status !== 'saved' && <button className="secondary"
        onClick={() => download(backup(queue!.options.roster.release, local.document), local.report.summary.name)}>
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
  const { queues, account, api, committed, navigate } = useWorkspace()
  const [ready, setReady] = useState<Ready>()
  const [blocked, setBlocked] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let ignore = false
    async function open() {
      const module = await loadModule(release)
      const draft = draftKey ? (await draftsFor(account.id)).find(item =>
        item.key === draftKey && item.roster === roster.id && item.release.id === roster.release.id) : undefined
      if (ignore) return
      let queue = queues.get(roster.id)
      if (draftKey && !draft) throw new Error('This draft is no longer available. Return to the library to see current drafts.')
      if (draft && !canReviewDraft(queue)) {
        setBlocked(true)
        return
      }
      if (queue && !canReviewDraft(queue) && queue.options.roster.release.digest !== release.digest) {
        // A different tab updated the saved list. Let the old queue resolve its
        // conflict with the original rules and export the correct backup.
        const digest = queue.options.roster.release.digest
        const pin = (await api.systems()).find(r => r.digest === digest)
        if (!pin) throw new Error('The draft’s release is unavailable.')
        const original = await loadModule(pin)
        if (!ignore) setReady({ module: original, queue })
        return
      }
      if (!queue || canReviewDraft(queue)) {
        const recovered = draft && await recoverDocument(api, draft, module)
        if (ignore) return
        queue?.close()
        queue = new SaveQueue({ roster, account: account.id, rules: module.rules, send: api.save, committed })
        if (draft && recovered) queue.change(recovered, draft)
        queues.set(roster.id, queue)
        if (draft) {
          // The recovered draft now belongs to the live queue under a new key.
          navigate(rosterUrl(roster.release.id, roster.id), true)
          return
        }
      }
      setReady({ module, queue })
    }
    open().catch(err => { if (!ignore) setError(errorMessage(err)) })
    return () => { ignore = true }
    // Refreshing summaries must never remount an active release or reset its undo history.
  }, [roster, release.digest, queues, account, api, committed, draftKey, navigate])
  if (error) return <Recovery roster={queues.get(roster.id)?.options.roster ?? roster}
    retry={restart} message={'The editor could not open this list. ' + error} />
  if (blocked) return <aside className="recovery">
    <p>This tab already has unsaved changes to this list.</p>
    <Link className="text-button" href={rosterUrl(roster.release.id, roster.id)}>Continue editing here</Link>
    <a className="text-button" href={rosterUrl(roster.release.id, roster.id, draftKey!)}
      target="_blank" rel="noopener">Review selected draft in a new tab</a>
  </aside>
  if (!ready) return <Busy>Loading {release.manifest.title}…</Busy>
  return <LiveEditor {...ready} restart={restart} fail={setError} />
}

const saveLabels = {
  saved: 'Saved', saving: 'Saving…', pending: 'Unsaved', conflict: 'Conflict',
  failed: 'Save failed', recovered: 'Recovered draft',
}

function LiveEditor({ module, queue, restart, fail }: Ready & {
  restart: () => void; fail: (message: string) => void
}) {
  const { api, theme, account, queues, refresh, notify, drafts, navigate, setActiveName, listActions } = useWorkspace()
  const [exportText, setExportText] = useState<string>()
  const printSummary = useRef<HTMLPreElement>(null)
  const { roster } = queue.options
  const { release } = module
  const state = useSyncExternalStore(queue.subscribe, queue.get)
  useLayoutEffect(() => {
    setActiveName(state.report.summary.name)
    return () => setActiveName(undefined)
  }, [setActiveName, state.report.summary.name])
  const [historyOpen, setHistory] = useState(false)
  const [notices, setNotices] = useState<Notice[]>([])
  const [noticeError, setNoticeError] = useState('')
  const shown = useRef<((displayed: boolean) => void) | null>(null)
  const showUpdate = notices.length > 0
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
  const local = drafts.find(d => d.roster === roster.id && d.key !== queue.key)
  const printable = release.manifest.capabilities?.includes('print')
  const printing = useRef<PrintSource['printing']>(undefined)
  const [printSource, setPrintSource] = useState<PrintSource>()
  const textForList = () => rosterText(shell.current?.shadowRoot ?? null, release.manifest.title, state.report)
  useEffect(() => {
    if (printable) return
    function prepare() {
      if (printSummary.current) printSummary.current.textContent = textForList()
    }
    window.addEventListener('beforeprint', prepare)
    return () => window.removeEventListener('beforeprint', prepare)
  }, [printable, state.report, release])
  const findings = state.report.findings
  const hasWarnings = findings.some(f => f.severity !== 'info')
  const snapshot = useMemo<Snapshot>(() => ({
    document: state.document, report: state.report, theme, settings, saveStatus: status,
  }), [state.document, state.report, theme, settings, status])
  const current = useRef(snapshot)
  function openPrint() {
    if (printable && !printing.current) return window.print()
    setPrintSource({
      printing: printing.current, snapshot: current.current,
      summary: printable ? '' : textForList(),
      asset: module.asset, catalog: module.catalog, stylesheet: module.asset(release.manifest.styles),
    })
  }

  useEffect(() => {
    if (!mounted || queue.get().status !== 'saved') return
    let closed = false
    presentUpdates(api, roster.id, roster.revision, items => new Promise(resolve => {
      if (closed) return resolve(false)
      shown.current = resolve
      setNotices(items)
    }), navigator.locks).catch(err => {
      if (!closed) setNoticeError('Could not sync update notices. ' + errorMessage(err))
    })
    return () => { closed = true; shown.current?.(false) }
  }, [api, mounted, queue, roster])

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
    const removeFooter = mountEditorFooter(shadow, root)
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
      if (closed) return
      closed = true
      fail('Timed out while loading the editor.')
    }, 20000)
    const ui = module.editor().then(entry => {
      if (!closed && printable && entry.printing !== undefined) {
        try {
          checkPrinting(entry.printing)
          printing.current = entry.printing
        } catch (err) { console.warn('Using the original print stylesheet.', err) }
      }
      return entry
    })
    startEditor(ui, loaded, root, session, () => !closed).then(instance => {
      if (!instance) return
      if (closed) { instance.dispose(); return }
      clearTimeout(timeout)
      editor.current = instance
      setMounted(true)
    }).catch(err => {
      clearTimeout(timeout)
      if (closed) return
      fail(errorMessage(err))
    })
    return () => {
      closed = true
      clearTimeout(timeout)
      removeFooter()
      try { editor.current?.dispose() }
      catch (err) { console.warn('Editor cleanup failed', err) }
      editor.current = null
      printing.current = undefined
      shadow.replaceChildren()
      void queue.flush()
    }
  }, [module, queue, fail, release, settingsKey])

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || !mounted || task.busy || historyOpen || issues || exportText || printSource || showUpdate || !(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'p' && (!printable || printing.current)) { e.preventDefault(); openPrint() }
      if (key === 's') { e.preventDefault(); void queue.flush() }
      if (key === 'z' || key === 'y') {
        e.preventDefault()
        if (key === 'y' || e.shiftKey) queue.redo()
        else queue.undo()
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [queue, historyOpen, issues, exportText, printSource, showUpdate, task.busy, mounted, state.report, module])

  async function discard() {
    await queue.discard()
    queues.delete(roster.id)
    restart()
  }
  async function copy() {
    const newList = await queue.saveCopy(edit => api.create(release.digest, edit, 'copy'))
    if (!newList) {
      refresh()
      notify('A copy was saved. Your newer changes remain in the draft.')
      return
    }
    queues.delete(roster.id)
    refresh()
    navigate(rosterUrl(release.manifest.id, newList.id))
    notify('A separate copy was saved.')
  }
  const exportLocal = () => download(backup(roster.release, state.document), state.report.summary.name)

  return <div className="editor-page">
    {listActions && createPortal(<>
      <IconButton title="Export list" aria-haspopup="dialog" disabled={!mounted}
        onClick={() => setExportText(textForList())}><Link2 /></IconButton>
      <IconButton title="Print" disabled={!mounted} onClick={openPrint}><Printer /></IconButton>
    </>, listActions)}
    {exportText && <ExportDialog text={exportText} download={exportLocal} close={() => setExportText(undefined)} />}
    {printSource && <PrintDialog source={printSource} storageKey={account.id + ':print:' + release.manifest.id}
      close={() => setPrintSource(undefined)} />}
    {state.storageFailed && <Problem>Could not store a local draft. Export your changes before closing this tab.</Problem>}
    <Problem>{invalid}</Problem>
    <Problem>{task.error}</Problem>
    <Problem>{noticeError}</Problem>
    {status === 'saved' && local && <aside className="recovery">
      <div><span>An unsaved draft is available on this device.</span>
        <Link href={rosterUrl(roster.release.id, roster.id, local.key)} className="text-button">Review draft</Link>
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
    {issues && findings.length > 0 && <Dialog title="Rule findings" close={() => setIssues(false)}>
      <Verdict status={state.report.status} />
      <aside className="findings">
        <ul>{findings.map((finding, i) =>
          <li key={i}>
            {finding.targets?.length && editor.current?.focus ?
              <button className="text-button" onClick={() => {
                setIssues(false)
                requestAnimationFrame(() => editor.current?.focus?.(finding.targets![0]))
              }}>{finding.message}</button> :
              finding.message}
            {finding.source && <small>{finding.source}</small>}
          </li>)}</ul>
      </aside>
    </Dialog>}
    {!mounted && <Busy>Opening editor…</Busy>}
    {!printable && <pre className="print-summary" ref={printSummary} />}
    <div className="game" ref={shell} data-theme={theme} inert={!mounted || task.busy || historyOpen || showUpdate}>
      {mounted && <div slot="editor-footer" className="editor-footer">
        <div className="editor-actions">
          {findings.length > 0 && <IconButton title={'Show rule findings (' + findings.length + ') · ' + state.report.status}
            aria-haspopup="dialog" onClick={() => setIssues(true)}>
            {hasWarnings ? <AlertCircle className="danger" /> : <Info />}
          </IconButton>}
          <span className={'save-state ' + status} role="status" title={'Revision ' + state.revision}>
            {status === 'saved' ? <Check /> : pending ? <LoaderCircle className="spin" /> : <AlertCircle />}
            {saveLabels[status]}
          </span>
          <IconButton title="Undo" disabled={task.busy || !state.canUndo} onClick={queue.undo}><Undo2 /></IconButton>
          <IconButton title="Redo" disabled={task.busy || !state.canRedo} onClick={queue.redo}><Redo2 /></IconButton>
          <IconButton title="Revision history" onClick={() => setHistory(true)}><History /></IconButton>
        </div>
      </div>}
    </div>
    {showUpdate && <Dialog title="List updated" close={() => setNotices([])} onShown={() => shown.current?.(true)}>
      <p>Created with v{roster.createdVersion ?? notices[0].report.from} · Now using v{roster.release.version}</p>
      <SummaryDetails summary={roster.summary} />
      {notices.map(({ revision, report }) => <section key={revision}>
        <p>{release.manifest.title} · v{report.from} → v{report.to}</p>
        <ul className="update-changes">{report.changes.map((message, i) => <li key={i}>{message}</li>)}</ul>
      </section>)}
      <p>Your selections have been kept.</p>
      <Link className="text-button" href={libraryUrl(roster.release.id) + '?versions'}>View version history</Link>
      <div className="actions end">
        <button className={hasWarnings ? 'secondary' : 'primary'} onClick={() => setNotices([])}>Continue editing</button>
        {hasWarnings && <button className="primary" onClick={() => { setNotices([]); setIssues(true) }}>
          Review issues
        </button>}
      </div>
    </Dialog>}
    {historyOpen && <HistoryDialog roster={roster} id={roster.id} revision={state.revision} saved={status === 'saved'}
      close={() => setHistory(false)} restored={discard} />}
  </div>
}

function HistoryDialog({ roster, id, revision, saved, close, restored }: {
  roster: Roster; id: string; revision: number; saved: boolean; close: () => void; restored: () => Promise<void>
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
  const boundary = items?.find(item => item.migration)?.revision ?? 0
  return <Dialog title="Revision history" close={close} busy={task.busy}>
    <p>Created with v{roster.createdVersion ?? roster.release.version} · Currently using v{roster.release.version}</p>
    <Link className="text-button" href={libraryUrl(roster.release.id) + '?versions'}>Version history</Link>
    <p>{!saved ? 'Save or resolve your draft before restoring a revision.' : boundary ?
      'You can restore edits made under the current rules. Earlier rules are shown for reference.' :
      'Restoring an earlier document creates a new revision.'}</p>
    <Problem>{task.error}</Problem>
    {!items && !task.error && <Busy />}
    <ol className="rows history">
      {items?.map(item => <li key={item.revision}>
        <div>
          <small>Revision {item.revision} · <When time={item.savedAt} /></small>
          <SummaryDetails summary={item.summary} />
          {item.migration && <div className="update-history">
            System update · v{item.migration.from} → v{item.migration.to}
            {!!item.migration.changes.length && <details><summary>View changes</summary>
              <ul className="update-changes">{item.migration.changes.map((line, i) => <li key={i}>{line}</li>)}</ul>
            </details>}
          </div>}
        </div>
        {item.revision === revision ? <small>Current</small> : item.revision < boundary ? <small>Earlier rules</small> :
          <button className="secondary" disabled={!saved || task.busy} onClick={() => void task.run(() => restore(item.revision))}>
            Restore
          </button>}
      </li>)}
    </ol>
  </Dialog>
}
