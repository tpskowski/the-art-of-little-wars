import { type CSSProperties, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpCircle, ChevronRight, Copy, Download, Plus, ScrollText, Search, Trash2, Upload } from 'lucide-react'
import { subsystemChoices } from '../../sdk/subsystems.ts'
import type { Module } from './modules.ts'
import type { Data, Report, Subsystem } from '../../sdk/index.ts'
import type { Entry, Release } from './api.ts'
import { forgetDraft } from './drafts.ts'
import type { Draft } from './drafts.ts'
import { backup, costText, download, inspect, label, loadModule, readBackupFile, summarize } from './modules.ts'
import type { SaveQueue } from './queue.ts'
import { Busy, Dialog, IconButton, Link, picture, Problem, SummaryDetails, useTask, When } from './ui.tsx'
import { librarySystems } from './systems.ts'
import { copySource, newerRelease } from './migration.ts'
import type { System } from './systems.ts'
import { libraryUrl, rosterUrl, useWorkspace } from './workspace.ts'

function rowAccent(accent?: string) {
  return accent && /^#[0-9a-f]{6}$/i.test(accent)
    ? { '--row-accent': accent } as CSSProperties
    : undefined
}

function listDescription(description?: string) {
  return description?.replace(/ · (Loyalist|Traitor)$/i, '')
}

function artworkName(title: string) {
  return title.trim().toLowerCase().replace(/['’]/g, '').replace(/ +/g, '-')
}

function SubsystemLogo({ pin, title }: { pin?: Release; title?: string }) {
  const [failed, setFailed] = useState<string>()
  if (!pin?.available || !title) return null
  const file = 'assets/library/subsystems/' + artworkName(title) + '.png'
  if (!pin.subsystemLogos?.includes(file)) return null
  const src = './api/v1/' + pin.assetBase + file
  return failed === src ? null : <img className="subsystem-logo" src={src}
    alt={title} title={title} onError={() => setFailed(src)} />
}

function Insignia({ pin, description }: { pin?: Release; description?: string }) {
  if (!pin?.available || !pin.badges?.length || !description) return null
  const names = listDescription(description)!.split(' · ').map(artworkName)
  const paths = names.map(name => pin.badges?.find(path => path.endsWith('/' + name + '.svg')))
  return [...new Set(paths)].map(path => path && <img key={path} alt="" className="list-badge"
    src={'./api/v1/' + pin.assetBase + path} onError={event => { event.currentTarget.hidden = true }} />)
}

type Candidate = { document: Data; report: Report }
type Preview = Candidate & { release: Release; changes?: string[] }

function Artwork({ system, card = false }: { system: System; card?: boolean }) {
  const { current, title } = system
  const [failedCard, setFailedCard] = useState(false)
  const [failedBanner, setFailedBanner] = useState(false)
  const base = current && './api/v1/' + current.assetBase + 'assets/library/'
  if (card && current?.hasCard && !failedCard) {
    return <h2 className="title-art"><img src={base + 'card.jpg'} alt={title}
      onError={() => setFailedCard(true)} /></h2>
  }
  const cover = current?.hasBanner && !failedBanner
    ? <img className="cover" src={base + 'banner.jpg'} alt="" onError={() => setFailedBanner(true)} />
    : <span className="cover fallback"><img src={picture} alt="" /></span>
  return <>{cover}{card && <h2 className="card-title">{title}</h2>}</>
}

function SystemTitle({ system }: { system: System }) {
  const [failed, setFailed] = useState(false)
  const { current, title } = system
  return <h1>{current?.hasLogo && !failed
    ? <img className="system-logo" src={'./api/v1/' + current.assetBase + 'assets/library/logo.png'}
        alt={title} onError={() => setFailed(true)} />
    : title}</h1>
}

function ListCount({ system }: { system: System }) {
  const { active, current } = system
  const labels = current?.manifest.labels
  const noun = active === 1 ? labels?.singular ?? 'list' : labels?.plural ?? 'lists'
  return <span className="list-count">{active} {noun}</span>
}

function SystemCards({ systems }: { systems: System[] }) {
  return <ul className="system-cards" aria-label="Game systems">
    {systems.map(system => {
      const { id, current } = system
      return <li key={id}>
        <Link className="system-card" href={libraryUrl(id)}>
          <Artwork key={current?.digest} system={system} card />
          <div className="card-badges">
            {!current && <span className="card-unavailable">Unavailable</span>}
            <ListCount system={system} />
          </div>
        </Link>
      </li>
    })}
  </ul>
}

function SubsystemArt({ choice, asset }: { choice: Subsystem; asset: Module['asset'] }) {
  const [failed, setFailed] = useState(false)
  return choice.card && !failed
    ? <img className="cover" src={asset(choice.card)} alt={choice.title} onError={() => setFailed(true)} />
    : <span className="card-title">{choice.title}</span>
}

function ListSystem({ current, release }: { current?: Release; release: Entry['release'] }) {
  const { theme } = useWorkspace()
  const [failed, setFailed] = useState<string>()
  const title = current?.manifest.title || release.title || release.id
  const file = theme === 'dark' && current?.hasDarkListLogo ? 'list-logo-dark.png'
    : current?.hasListLogo ? 'list-logo.png' : current?.hasLogo ? 'logo.png' : undefined
  const src = current && file && './api/v1/' + current.assetBase + 'assets/library/' + file
  if (!src || failed === src) return <span className="recent-system">{title}</span>
  return <span className="recent-system list-wordmark" title={title}>
    <img src={src} alt={title} onError={() => setFailed(src)} />
  </span>
}

function RecentLists({ lists, systems, selected, setGame }: {
  lists: Entry[]; systems: System[]; selected?: System; setGame: (id: string) => void
}) {
  const { queues, index } = useWorkspace()
  const recent = (selected?.lists ?? lists).slice(0, 10)
  const plural = selected?.current?.manifest.labels.plural ?? 'lists'
  return <section className="recent">
    <div className="section-heading">
      <h2>Recent lists</h2>
      <select aria-label="Filter recent lists by game" value={selected?.id ?? ''}
        onChange={event => setGame(event.target.value)}>
        <option value="">All games</option>
        {systems.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select>
      <Link className="text-button" href={libraryUrl(selected?.id)}>View all {plural} <ArrowRight /></Link>
    </div>
    {recent.length ? <ul className="rows">
      {recent.map(item => {
        const { id, release, summary, updatedAt } = item
        const pin = index!.releases.find(r => r.digest === release.digest)
        const current = systems.find(s => s.id === release.id)?.current
        const target = newerRelease(item, pin, current)
        const queue = queues.get(id)
        return <li key={id}>
          <Link className="recent-list" style={rowAccent(summary.accent)} href={rosterUrl(release.id, id)}>
            <span className="recent-name">{summary.name}<Insignia pin={pin} description={summary.description} />{queue && <PendingStatus queue={queue} />}
              {target?.manifest.capabilities?.includes('auto-migrate') && <small className="pending-label">Earlier version</small>}</span>
            <ListSystem current={current} release={release} />
            <span className="list-data">
              <strong>{summary.cost && costText({ ...summary.cost, target: undefined })}</strong>
              <SubsystemLogo pin={pin} title={summary.subsystem} />
            </span>
            <When time={updatedAt} dateOnly />
            <ChevronRight />
          </Link>
        </li>
      })}
    </ul> : <p>{selected ? `No active ${plural} for ${selected.title}.` : 'Your recently edited lists will appear here.'}</p>}
  </section>
}

export function VersionHistory({ system }: { system: string }) {
  const { api, index } = useWorkspace()
  const [items, setItems] = useState<{ version: string; notes: string }[]>()
  const task = useTask()
  const current = index?.releases.find(r => r.manifest.id === system && r.enabled && r.available)
  async function load() { await task.run(async () => setItems(await api.versions(system))) }
  useEffect(() => { void load() }, [api, system])
  return <div className="library version-history appear">
    <Link href={libraryUrl(system)} className="back"><ArrowLeft /> Back to {current?.manifest.title ?? system}</Link>
    <h1>Version history</h1>
    <Problem retry={load}>{task.error}</Problem>
    {!items && !task.error && <Busy />}
    {items?.length === 0 && <p>No recorded releases.</p>}
    {items?.map(({version, notes}) => <section key={version}>
      <h2>v{version}{current?.manifest.version === version && <small> · Current</small>}</h2>
      <p>{notes || 'No release notes were supplied for this version.'}</p>
    </section>)}
  </div>
}

export function Library({ system, all }: { system?: string; all: boolean }) {
  const { account, api, index, refresh, navigate } = useWorkspace()
  const { releases, lists } = index!
  const [choosingGame, setChoosingGame] = useState(false)
  const [picker, setPicker] = useState<{ game: Module; choices: readonly Subsystem[] }>()
  const [game, setGame] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const fileInput = useRef<HTMLInputElement>(null)
  const task = useTask()
  const { systems, latest } = useMemo(() => librarySystems(index!), [index])
  const selected = systems.find(item => item.id === system)
  const home = !system && !all

  async function create(release: Release, candidate: Candidate, source: 'new' | 'copy' | 'backup') {
    const receipt = await api.create(release.digest, {
      document: candidate.document, summary: summarize(candidate.report),
    }, source)
    setPreview(undefined)
    setChoosingGame(false)
    setPicker(undefined)
    refresh()
    navigate(rosterUrl(release.manifest.id, receipt.id))
  }

  async function start(release?: Release) {
    if (!release) return setChoosingGame(true)
    const game = await loadModule(release)
    const choices = subsystemChoices(game.rules)
    if (!choices.length) return startList(game)
    setChoosingGame(false)
    setPicker({ game, choices })
  }

  async function startList({ rules, release }: Module, subsystem?: string) {
    const document = rules.create(subsystem ? { subsystem } : {})
    await create(release, { document, report: inspect(rules, document) }, 'new')
  }

  async function importBackup(file: File) {
    const { release, document } = await readBackupFile(file, releases)
    if (system && release.manifest.id !== system) {
      throw new Error('This backup belongs to ' + release.manifest.title + '. Open that system to import it.')
    }
    const { rules } = await loadModule(release)
    setPreview({ release, document, report: inspect(rules, document) })
  }

  async function duplicate(item: Entry, previewUpgrade: boolean) {
    const { original, release, latest } = await copySource(api, item)
    if (previewUpgrade) {
      const target = newerRelease(original, release, latest)
      if (!target?.manifest.capabilities?.includes('migrate') || target.manifest.capabilities.includes('auto-migrate')) {
        refresh()
        throw new Error('The available upgrade changed. Check the refreshed list.')
      }
      const { rules } = await loadModule(target)
      if (!rules.migrate) throw new Error('This release has no migration tool.')
      const { document, changes } = rules.migrate(original.release, original.document)
      if (!Array.isArray(changes) || !changes.every(change => typeof change === 'string')) {
        throw new Error('This release returned an unreadable upgrade report.')
      }
      setPreview({ release: target, changes, document, report: inspect(rules, document) })
    } else {
      const { rules } = await loadModule(release)
      const { document } = original
      await create(release, { document, report: inspect(rules, document) }, 'copy')
    }
  }

  function close() { setPicker(undefined); setPreview(undefined); setChoosingGame(false); task.setError('') }

  if (system && !selected) return <div className="empty-host appear">
    <h1>Game system unavailable</h1>
    <p>There’s no game system at this address in your library.</p>
    <Link className="text-button" href="./"><ArrowLeft /> All game systems</Link>
  </div>

  if (!systems.length) return <div className="empty-host appear">
    <img src={picture} alt="" />
    <h1>No game systems installed</h1>
    {account.role === 'admin' ? <>
      <p>Install your first game to start building lists.</p>
      <Link className="primary" href="./#/admin"><Upload /> Install a game system</Link>
    </> : <p>Your administrator can install a game system for this library.</p>}
  </div>

  const filteredGame = home ? systems.find(item => item.id === game) : undefined
  const creation = selected ? selected.current : latest.size === 1 ? latest.values().next().value : undefined
  const canCreate = selected ? !!creation : latest.size > 0
  return <div className="library appear">
    {all && <Link href="./" className="back"><ArrowLeft /> All game systems</Link>}
    {!home && <div className={selected ? 'system-heading' : 'page-heading'}>
      {selected && <Artwork key={'cover-' + selected.current?.digest} system={selected} />}
      {selected ? <SystemTitle key={selected.current?.digest} system={selected} />
        : <h1>All lists</h1>}
      <div className="actions">
        {selected && <Link className="text-button" href={libraryUrl(selected.id) + '?versions'}>Version history</Link>}
        <input type="file" ref={fileInput} hidden accept=".json,application/json" aria-label="Roster backup" onChange={event => {
          const file = event.target.files?.[0]
          if (file) void task.run(() => importBackup(file))
          event.target.value = ''
        }} />
        <button className="secondary" onClick={() => fileInput.current?.click()} disabled={task.busy}>
          <Upload /> Import JSON
        </button>
        {canCreate && <button className="primary" disabled={task.busy}
          onClick={() => void task.run(() => start(creation))}>
          <Plus /> New {creation?.manifest.labels.singular ?? 'list'}
        </button>}
      </div>
    </div>}
    <Drafts selected={system} />
    {!choosingGame && !picker && !preview && <Problem retry={() => { task.setError(''); refresh() }}>{task.error}</Problem>}
    {home ? <>
      <SystemCards systems={systems} />
      <RecentLists lists={lists} systems={systems} selected={filteredGame} setGame={setGame} />
    </> : <SavedLists selected={selected} latest={latest}
      task={task} duplicate={duplicate} />}
    {choosingGame && <Dialog title="Choose a game" close={close} busy={task.busy}>
      <Problem>{task.error}</Problem>
      <div className="choices">{[...latest.values()].map(r =>
        <button key={r.digest} disabled={task.busy} onClick={() => void task.run(() => start(r))}>
          {r.manifest.title}<ArrowRight />
        </button>)}</div>
    </Dialog>}
    {picker && <Dialog title="Choose a game type" close={close} busy={task.busy}>
      <Problem>{task.error}</Problem>
      <ul className="system-cards subsystem-cards" aria-label={picker.game.release.manifest.title}>
        {picker.choices.map(choice => <li key={choice.id}>
          <button className="system-card" disabled={task.busy}
            onClick={() => void task.run(() => startList(picker.game, choice.id))}>
            <SubsystemArt choice={choice} asset={picker.game.asset} />
          </button>
        </li>)}
      </ul>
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

function SavedLists({ selected, latest, task, duplicate }: {
  selected?: System
  latest: Map<string, Release>
  task: ReturnType<typeof useTask>
  duplicate: (item: Entry, previewUpgrade: boolean) => Promise<void>
}) {
  const { index, api, queues, notify, refresh } = useWorkspace()
  const { releases, lists } = index!
  const [query, setQuery] = useState('')
  const current = selected?.current
  const plural = current?.manifest.labels.plural ?? 'lists'
  const entries = selected?.lists ?? lists
  const [deleting, setDeleting] = useState<Entry>()
  const search = query.trim().toLowerCase()
  const filtered = search ? entries.filter(item => [item.summary.name, item.summary.description, item.release.title]
    .some(value => value?.toLowerCase().includes(search))) : entries

  async function remove(item: Entry) {
    setDeleting(undefined)
    await api.deleteList(item)
    notify('List permanently deleted.')
    refresh()
  }

  return <>
    {deleting && <Dialog title="Permanently delete this list?" close={() => setDeleting(undefined)}>
      <p>“{deleting.summary.name}” and all its saved revisions will be deleted. This cannot be undone.</p>
      <div className="actions end">
        <button className="secondary" onClick={() => setDeleting(undefined)}>Cancel</button>
        <button className="primary" disabled={task.busy}
          onClick={() => void task.run(() => remove(deleting))}><Trash2 /> Delete permanently</button>
      </div>
    </Dialog>}
    <div className="library-tools">
      <strong className="library-count">{label(plural)} <span>{entries.length}</span></strong>
      {entries.length > 0 && <label className="search"><Search />
        <input type="search" placeholder={'Search ' + plural} aria-label={'Search ' + plural}
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>}
    </div>
    {selected && !current && <p className="advisory">No enabled release is available. Saved lists keep their original releases.</p>}
    {entries.length > 0 ? <ul className="rows list-rows">
      {filtered.map(item => {
        const pin = releases.find(r => r.digest === item.release.digest && r.available)
        const target = newerRelease(item, pin, latest.get(item.release.id))
        const automatic = target?.manifest.capabilities?.includes('auto-migrate')
        const url = rosterUrl(item.release.id, item.id)
        const queue = queues.get(item.id)
        const pending = queue && queue.get().status !== 'saved'
        const name = item.summary.name
        return <li key={item.id} className="list-row" style={rowAccent(item.summary.accent)}>
          <Link className="list-name" href={url}>
            <h2>{name}<Insignia pin={pin} description={item.summary.description} /></h2>
            {(!selected || item.summary.description) && <small className="list-details">
              {!selected && <ListSystem current={latest.get(item.release.id)} release={item.release} />}
              {listDescription(item.summary.description)}
            </small>}
            {queue && <PendingStatus queue={queue} />}
            {target && <small className="pending-label">{automatic ? 'Earlier version · v' + item.release.version + ' · Keep, download or delete' : 'Automatic update unavailable'}</small>}
          </Link>
          <div className="list-data">
            {item.summary.cost ? <strong>{costText({ ...item.summary.cost, target: undefined })}</strong> :
              item.summary.count != null && <strong>{item.summary.count} {pin?.manifest.labels.count ?? 'items'}</strong>}
            <SubsystemLogo pin={pin} title={item.summary.subsystem} />
            {!pin && <small>Historical · release unavailable</small>}
          </div>
          <When time={item.updatedAt} dateOnly />
          <div className="row-actions" role="group" aria-label={'Actions for ' + name}>
            <IconButton title="Download JSON" onClick={() => void task.run(async () => download(await api.backup(item.id), name))}>
              <Download />
            </IconButton>
            {pin && <IconButton title="Duplicate" disabled={task.busy || pending}
              onClick={() => void task.run(() => duplicate(item, false))}><Copy /></IconButton>}
            {!automatic && target?.manifest.capabilities?.includes('migrate') &&
              <IconButton title="Preview upgrade" disabled={task.busy || pending}
                onClick={() => void task.run(() => duplicate(item, true))}><ArrowUpCircle /></IconButton>}
            <IconButton title={'Delete ' + name} className="icon-button danger" disabled={task.busy || pending}
              onClick={() => setDeleting(item)}><Trash2 /></IconButton>
          </div>
        </li>
      })}
      {!filtered.length && <li className="no-results">No matches for “{query}”.</li>}
    </ul> : <div className="empty-library">
      <ScrollText />
      <h2>{'No ' + plural + ' yet'}</h2>
      <p>Your saved {plural} will appear here.</p>
    </div>}
  </>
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
      <Link className="text-button" href={rosterUrl(draft.release.id, draft.roster, draft.key)}>Review draft</Link>
      <IconButton title="Download local draft" onClick={() => download(backup(draft.release, draft.document), draft.name)}>
        <Download />
      </IconButton>
      <IconButton title="Discard local draft" onClick={() => void task.run(() => discard(draft))}><Trash2 /></IconButton>
    </div>)}
  </aside>
}
