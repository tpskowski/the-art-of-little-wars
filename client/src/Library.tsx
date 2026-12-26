import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Archive, ArchiveRestore, ArrowRight, ArrowUpCircle, ChevronDown, Copy, Download, FilePlus2, Plus, Search, Trash2, Upload } from 'lucide-react'
import type { Data, Report } from '../../sdk/index.ts'
import type { Entry, Release } from './api.ts'
import { errorMessage } from './api.ts'
import { forgetDraft } from './drafts.ts'
import type { Draft } from './drafts.ts'
import { backup, costText, download, inspect, label, loadModule, readBackupFile, summarize } from './modules.ts'
import type { SaveQueue } from './queue.ts'
import { Busy, Dialog, IconButton, picture, Problem, SummaryDetails, useTask, Verdict, When } from './ui.tsx'
import { libraryUrl, rosterUrl, useWorkspace } from './workspace.ts'

type Candidate = { document: Data; report: Report }
type Preview = Candidate & { release: Release; changes?: string[] }

export function Library({ system, archive }: { system?: string; archive: boolean }) {
  const { account, api, index, refresh, notify, queues } = useWorkspace()
  const { releases, lists } = index!
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState<Release | 'pick'>()
  const [preview, setPreview] = useState<Preview>()
  const fileInput = useRef<HTMLInputElement>(null)
  const task = useTask()
  const systems = new Map<string, string>()
  for (const item of lists) systems.set(item.release.id, item.release.title || item.release.id)
  for (const { manifest } of [...releases].reverse()) systems.set(manifest.id, manifest.title)
  const selected = system && systems.has(system) ? system : systems.size === 1 ? systems.keys().next().value : undefined
  const defaults = releases.filter(r => r.available && r.isDefault)
  const current = defaults.find(r => r.manifest.id === selected)
  const labels = current?.manifest.labels
  const plural = labels?.plural ?? 'lists'
  const singular = labels?.singular ?? 'list'
  const subset = lists.filter(item => !selected || item.release.id === selected)
  const entries = subset.filter(item => item.archived === archive)
  const filtered = entries.filter(item => [item.summary.name, item.summary.description, item.release.title]
    .some(value => value?.toLowerCase().includes(query.trim().toLowerCase())))
  const empty = !systems.size

  async function create(release: Release, candidate: Candidate, source: 'new' | 'copy' | 'backup') {
    const receipt = await api.create(release.digest, {
      document: candidate.document, summary: summarize(candidate.report),
    }, source)
    setPreview(undefined)
    setCreating(undefined)
    refresh()
    location.hash = rosterUrl(release.manifest.id, receipt.id)
  }

  async function start(release?: Release) {
    if (!release) return setCreating('pick')
    if (release.manifest.examples?.length) return setCreating(release)
    const { rules } = await loadModule(release)
    const document = rules.create({})
    await create(release, { document, report: inspect(rules, document) }, 'new')
  }

  async function importBackup(file: File) {
    const { release, document } = await readBackupFile(file, releases)
    const { rules } = await loadModule(release)
    setPreview({ release, document, report: inspect(rules, document) })
  }

  async function duplicate(item: Entry, release: Release, migrate: boolean) {
    const [{ rules }, original] = await Promise.all([loadModule(release), api.open(item.id)])
    if (migrate) {
      if (!rules.migrate) throw new Error('This release has no migration tool.')
      const { document, changes } = rules.migrate(original.release, original.document)
      if (!Array.isArray(changes) || !changes.every(change => typeof change === 'string')) {
        throw new Error('This release returned an unreadable upgrade report.')
      }
      setPreview({ release, changes, document, report: inspect(rules, document) })
    } else {
      const { document } = original
      await create(release, { document, report: inspect(rules, document) }, 'copy')
    }
  }

  const changeArchive = async (item: Entry) => {
    await api.archive(item)
    notify(item.archived ? 'Restored to your library.' : 'Moved to the archive.')
    refresh()
  }
  function close() { setPreview(undefined); setCreating(undefined); task.setError('') }

  if (empty) return <div className="empty-host appear">
    <img src={picture} alt="" />
    <h1>No game systems installed</h1>
    {account.role === 'admin' ? <>
      <p>Install your first game to start building lists.</p>
      <a className="primary" href="#/admin"><Upload /> Install a game system</a>
    </> : <p>Your administrator can install a game system for this library.</p>}
  </div>

  return <div className="library appear">
    <div className="page-heading">
      <div>
        <div className="picker">
          {systems.size > 1 ? <>
            <select aria-label="Game system" value={selected ?? ''}
              onChange={e => { location.hash = libraryUrl(e.target.value, archive) }}>
              <option value="">All systems</option>
              {[...systems].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select><ChevronDown />
          </> : systems.get(selected!)}
        </div>
        <h1>My library</h1>
      </div>
      <div className="actions">
        <input type="file" ref={fileInput} hidden accept=".json,application/json" aria-label="Roster backup" onChange={event => {
          const file = event.target.files?.[0]
          if (file) void task.run(() => importBackup(file))
          event.target.value = ''
        }} />
        <button className="secondary" onClick={() => fileInput.current?.click()} disabled={task.busy}>
          <Upload /> Import JSON
        </button>
        {!!(selected ? current : defaults.length) && <button className="primary" disabled={task.busy}
          onClick={() => void task.run(() => start(current))}>
          <Plus /> New {singular}
        </button>}
      </div>
    </div>
    <Drafts selected={selected} />
    <div className="library-tools">
      <nav className="tabs" aria-label="Library">
        <a href={libraryUrl(selected)} aria-current={!archive ? 'page' : undefined}>
          {label(plural)} <span>{subset.filter(i => !i.archived).length}</span>
        </a>
        <a href={libraryUrl(selected, true)} aria-current={archive ? 'page' : undefined}>
          Archived <span>{subset.filter(i => i.archived).length}</span>
        </a>
      </nav>
      {entries.length > 0 && <label className="search"><Search />
        <input type="search" placeholder={'Search ' + plural} aria-label={'Search ' + plural}
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>}
    </div>
    {!creating && !preview && <Problem retry={() => { task.setError(''); refresh() }}>{task.error}</Problem>}
    {selected && !current && <p className="advisory">New lists are paused for this game. Saved lists keep their original releases.</p>}
    {entries.length > 0 ? <ul className="rows list-rows">
      {filtered.map(item => {
        const pin = releases.find(r => r.digest === item.release.digest && r.available)
        const destination = defaults.find(r => r.manifest.id === item.release.id)
        const url = rosterUrl(item.release.id, item.id)
        const queue = queues.get(item.id)
        const pending = queue && queue.get().status !== 'saved'
        const name = item.summary.name
        return <li key={item.id} className="list-row">
          <a className="list-name" href={url}>
            <h3>{name}</h3>
            <small>{!selected && (item.release.title + ' · ')}v{item.release.version}
              {item.summary.description && ' · ' + item.summary.description}</small>
            {queue && <PendingStatus queue={queue} />}
          </a>
          <div className="list-data">
            {item.summary.cost ? <strong>{costText(item.summary.cost)}</strong> :
              item.summary.count != null && <strong>{item.summary.count} {pin?.manifest.labels.count ?? 'items'}</strong>}
            {pin ? <Verdict status={item.summary.status} /> : <small>Historical · release unavailable</small>}
          </div>
          <When time={item.updatedAt} />
          <div className="row-actions" role="group" aria-label={'Actions for ' + name}>
            <IconButton title="Download JSON" onClick={() => void task.run(async () => download(await api.backup(item.id), name))}>
              <Download />
            </IconButton>
            {pin && <IconButton title="Duplicate" disabled={task.busy || pending}
              onClick={() => void task.run(() => duplicate(item, pin, false))}><Copy /></IconButton>}
            {pin && destination && destination.digest !== pin.digest && destination.manifest.capabilities?.includes('migrate') &&
              <IconButton title="Preview upgrade" disabled={task.busy || pending}
                onClick={() => void task.run(() => duplicate(item, destination, true))}><ArrowUpCircle /></IconButton>}
            <IconButton title={archive ? 'Restore from archive' : 'Archive'} disabled={task.busy || pending}
              onClick={() => void task.run(() => changeArchive(item))}>
              {archive ? <ArchiveRestore /> : <Archive />}
            </IconButton>
          </div>
        </li>
      })}
      {!filtered.length && <li className="no-results">No matches for “{query}”.</li>}
    </ul> : <div className="empty-library">
      {!archive && <img src={picture} alt="" />}
      <h2>{archive ? 'The archive is empty' : 'No ' + plural + ' yet'}</h2>
      {!archive && (current?.manifest.examples?.length ?
        <button className="text-button" onClick={() => setCreating(current)}>Browse example {plural} <ArrowRight /></button> :
        <p>Your saved {plural} will appear here.</p>)}
    </div>}
    {creating && <Dialog title={creating === 'pick' ? 'Choose a game' : 'New ' + creating.manifest.labels.singular}
      close={close} busy={task.busy}>
      <Problem>{task.error}</Problem>
      {creating === 'pick' ? <div className="choices">{defaults.map(r =>
        <button key={r.digest} onClick={() => void task.run(() => start(r))}>{r.manifest.title}<ArrowRight /></button>)}</div> :
        <Examples release={creating} choose={candidate => void task.run(() => create(creating, candidate, 'new'))} />}
    </Dialog>}
    {preview && <Dialog title={preview.changes ? 'Preview upgrade' : 'Restore a backup'} close={close} busy={task.busy}>
      <p>{preview.release.manifest.title} · v{preview.release.manifest.version}</p>
      <SummaryDetails summary={summarize(preview.report)} />
      {preview.changes && <ul>{preview.changes.map((change, i) => <li key={i}>{change}</li>)}</ul>}
      {preview.report.findings.map((f, i) => <p key={i}>{f.message}</p>)}
      <p>The original stays unchanged. A copy will be added to your library.</p>
      <Problem>{task.error}</Problem>
      <div className="actions end"><button className="secondary" disabled={task.busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={task.busy}
          onClick={() => void task.run(() => create(preview.release, preview, preview.changes ? 'copy' : 'backup'))}>
          {preview.changes ? 'Create upgraded copy' : 'Import as copy'}
        </button>
      </div>
    </Dialog>}
  </div>
}

function PendingStatus({ queue }: { queue: SaveQueue }) {
  const state = useSyncExternalStore(queue.subscribe, queue.get)
  return state.status !== 'saved' ? <small className="pending-label">
    {state.status === 'saving' || state.status === 'pending' ? 'Saving…' : 'Unsaved changes · open to review'}
  </small> : null
}

function Drafts({ selected }: { selected?: string }) {
  const { drafts, queues, refresh } = useWorkspace()
  const recover = drafts.filter(item => (!selected || item.release.id === selected) &&
    queues.get(item.roster)?.key !== item.key)
  const task = useTask()
  if (!recover.length) return null
  async function discard(draft: Draft) {
    if (!confirm('Delete this local draft? The saved list will stay in your library.')) return
    await forgetDraft(draft)
    refresh()
  }
  return <aside className="recovery">
    <h3>Unsaved drafts on this device</h3>
    <Problem>{task.error}</Problem>
    {recover.map(draft => <div key={draft.key}>
      <span>{draft.name} · <When time={draft.time} /></span>
      <a className="text-button" href={rosterUrl(draft.release.id, draft.roster, draft.key)}>Review draft</a>
      <IconButton title="Download local draft" onClick={() => download(backup(draft.release, draft.document), draft.name)}>
        <Download />
      </IconButton>
      <IconButton title="Discard local draft" onClick={() => void task.run(() => discard(draft))}><Trash2 /></IconButton>
    </div>)}
  </aside>
}

function Examples({ release, choose }: { release: Release; choose: (candidate: Candidate) => void }) {
  const [examples, setExamples] = useState<Candidate[]>()
  const [blank, setBlank] = useState<Candidate>()
  const [error, setError] = useState('')
  useEffect(() => {
    let ignore = false
    async function load() {
      const { rules, json } = await loadModule(release)
      const document = rules.create({})
      if (!ignore) setBlank({ document, report: inspect(rules, document) })
      const items = await Promise.all((release.manifest.examples || []).map(async path => {
        const document = await json(path)
        return { document, report: inspect(rules, document) }
      }))
      if (!ignore) setExamples(items)
    }
    load().catch(err => { if (!ignore) setError(errorMessage(err)) })
    return () => { ignore = true }
  }, [release])
  return <>
    <Problem>{error}</Problem>
    {blank && <button className="blank-choice secondary" onClick={() => choose(blank)}>
      <FilePlus2 /> Start with a blank {release.manifest.labels.singular}
    </button>}
    {!examples && !error && <Busy>Loading examples…</Busy>}
    {!!examples?.length && <>
      <h3 className="eyebrow">Example {release.manifest.labels.plural}</h3>
      <div className="choices">{examples.map((item, i) =>
        <button key={i} onClick={() => choose(item)}>
          <span>{item.report.summary.name}<small>{item.report.summary.description}</small></span>
          <ArrowRight />
        </button>)}
      </div>
    </>}
  </>
}
