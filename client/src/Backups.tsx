import { useEffect, useState } from 'react'
import { Archive, ArchiveRestore, RefreshCw, ShieldCheck } from 'lucide-react'
import type { BackupResult, BackupStatus } from './api.ts'
import { Busy, Dialog, Problem, useTask, When } from './ui.tsx'
import { useWorkspace } from './workspace.ts'

const titles = {
  create: 'Create full backup', prune: 'Prune older backups', recover: 'Recover a separate copy',
  inspect: 'Backup contents', verify: 'Verify backup', mirror: 'Copy to mirror',
}

type Prompt = { action: keyof typeof titles; id?: string }

export function Backups() {
  const { api, notify } = useWorkspace()
  const task = useTask()
  const [status, setStatus] = useState<BackupStatus>()
  const [prompt, setPrompt] = useState<Prompt>()
  const [detail, setDetail] = useState<BackupResult>()
  const [recovery, setRecovery] = useState<string>()
  const refresh = async () => setStatus(await api.backups())
  function load() { void task.run(refresh) }
  useEffect(load, [api])
  function perform({ action, id }: Prompt) {
    void task.run(async () => {
      const confirm = action === 'prune' ? 'PRUNE' : action === 'recover' ? id : undefined
      const result = await api.manageBackup(action, id, confirm)
      setPrompt(undefined)
      if (action === 'inspect') setDetail(result)
      else if (result.recovery) setRecovery(result.recovery)
      else if (result.candidates) notify('Backups removed · ' + result.candidates.length)
      else notify(action === 'mirror' ? 'Mirror verified.' : 'Backup verified and restore rehearsed.')
      await refresh()
    })
  }
  const close = () => { setPrompt(undefined); task.setError('') }
  return <section>
    <div className="section-heading">
      <div><h2>Recovery points</h2>
        <p>Full copies of all accounts, saved lists and installed games.</p></div>
      <div className="actions">
        <button className="secondary" disabled={task.busy} onClick={load}><RefreshCw /> Refresh</button>
        <button className="primary" disabled={task.busy} onClick={() => setPrompt({ action: 'create' })}>
          <Archive /> Create backup
        </button>
      </div>
    </div>
    {!prompt && <Problem retry={load}>{task.error}</Problem>}
    {task.busy && <Busy />}
    {status && <>
      <p className={'release-status' + (status.healthy ? ' on' : '')} role="status">
        {status.healthy ? 'Verified recovery point available' : status.stale ? 'No verified recovery point within the configured age limit' : status.entries.length ? 'Check backup health' : 'No recovery points yet'}
        {' · ALW ' + status.version}
      </p>
      {status.last && <p>Last operation · {status.last.command} · {status.last.state} · <When time={status.last.at} /></p>}
      <p>{status.keyConfigured ? 'Encryption key configured' : 'No encryption key configured'}
        {' · '}{status.mirrorConfigured ? 'Mirror configured' : 'Local storage only'}</p>
      <ul className="rows">
        {status.entries.map(point => <li className="release-row" key={point.file}>
          {point.verified ? <ShieldCheck /> : <Archive />}
          <div className="release-info">
            <h3>{point.created ? <When time={Date.parse(point.created)} /> : point.file}
              {point.reason && <span>{point.reason} · v{point.version}</span>}</h3>
            <div className={'release-status' + (point.verified ? ' on' : '')}>
              {point.verified ? 'Verified' : 'Needs verification'} · {point.encrypted ? 'Encrypted' : 'Unencrypted'}
              {point.mirrored && ' · Mirrored'}
            </div>
            <details><summary>Archive details</summary>
              <p><code>{point.file}</code></p>
              {point.sha256 && <code>SHA-256 {point.sha256}</code>}
            </details>
          </div>
          <div className="actions">
            <button className="secondary" disabled={task.busy} onClick={() => perform({ action: 'inspect', id: point.id })}>Inspect</button>
            <button className="secondary" disabled={task.busy} onClick={() => perform({ action: 'verify', id: point.id })}>Verify</button>
            {status.mirrorConfigured && <button className="secondary" disabled={task.busy}
              onClick={() => setPrompt({ action: 'mirror', id: point.id })}>Mirror</button>}
            <button className="secondary" disabled={task.busy} onClick={() => setPrompt({ action: 'recover', id: point.id })}>
              <ArchiveRestore /> Recover copy
            </button>
          </div>
        </li>)}
      </ul>
      <div className="actions"><p>Keep the newest {status.keep} verified local backups.</p>
        {status.entries.length > status.keep && <button className="danger secondary" disabled={task.busy}
          onClick={() => setPrompt({ action: 'prune' })}>Prune older backups</button>}
      </div>
    </>}
    {prompt && <Dialog title={titles[prompt.action]} close={close} busy={task.busy}>
      {prompt.id && <p className="release-info">{prompt.id}</p>}
      {prompt.action === 'create' && <p>Wait for Saved in open editors. This private archive includes password hashes and sessions.
        {!status?.keyConfigured && ' The archive will be unencrypted.'}</p>}
      {prompt.action === 'recover' && <p>Create a private copy in the server’s recovery folder. The live library stays open.
        Replacing the library requires stopping the server and using the command line.</p>}
      {prompt.action === 'mirror' && <p>Send the complete archive to the configured mirror and check its checksum.</p>}
      {prompt.action === 'prune' && <p>Permanently remove older local recovery points after checking the newest {status?.keep}.
        Mirror copies and rollback folders will stay in place.</p>}
      <Problem>{task.error}</Problem>
      <div className="actions end">
        <button className="secondary" disabled={task.busy} onClick={close}>Cancel</button>
        <button className={prompt.action === 'prune' ? 'danger' : 'primary'} disabled={task.busy}
          onClick={() => perform(prompt)}>{titles[prompt.action]}</button>
      </div>
    </Dialog>}
    {detail && <Dialog title="Backup contents" close={() => setDetail(undefined)}>
      <p>ALW {detail.version} · <When time={Date.parse(detail.created)} /></p>
      <p>{detail.alw.counts.accounts} accounts · {detail.alw.counts.rosters} lists · {detail.alw.counts.revisions} revisions · {detail.alw.counts.migrationReports} migration reports</p>
      <ul>{detail.alw.systems.map(game => <li key={game.digest}>{game.id} · v{game.version} · epoch {game.epoch}</li>)}</ul>
    </Dialog>}
    {recovery && <Dialog title="Separate copy recovered" close={() => setRecovery(undefined)}>
      <p>Find the verified copy under the server’s data directory. The live library is unchanged.</p>
      <code className="release-info">.alw-control/recovered/{recovery}</code>
    </Dialog>}
  </section>
}
