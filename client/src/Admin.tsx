import { useEffect, useState } from 'react'
import { Box, CircleOff, PackageOpen, Plus, RefreshCw, Trash2, Upload, UserPlus } from 'lucide-react'
import { errorMessage, latestAvailable } from './api.ts'
import type { Account, Release } from './api.ts'
import { PackageDialog } from './PackageDialog.tsx'
import { Backups } from './Backups.tsx'
import { rememberPackage } from './packageFiles.ts'
import { Busy, Credentials, Dialog, Problem, useTask, When } from './ui.tsx'
import { useWorkspace } from './workspace.ts'

type Action = 'enable' | 'disable' | 'remove'
type Prompt = { action: Action; release: Release } | { action: 'package'; release?: Release }
const actions = { enable: 'Enable', disable: 'Disable', remove: 'Remove' }

export function Admin({ accounts, backups }: { accounts: boolean; backups: boolean }) {
  return <div className="appear">
    <div className="page-heading">
      <h1>Administration</h1>
    </div>
    <nav aria-label="Administration" className="tabs">
      <a href="#/admin" aria-current={!accounts && !backups ? 'page' : undefined}>Game systems</a>
      <a href="#/admin/accounts" aria-current={accounts ? 'page' : undefined}>Accounts</a>
      <a href="#/admin/backups" aria-current={backups ? 'page' : undefined}>Backups</a>
    </nav>
    {backups ? <Backups /> : accounts ? <Players /> : <Systems />}
  </div>
}

function Players() {
  const { api, account, notify } = useWorkspace()
  const [players, setPlayers] = useState<Account[]>()
  const [open, setOpen] = useState(false)
  const task = useTask()
  function load() { void task.run(async () => setPlayers(await api.accounts())) }
  useEffect(load, [api])
  return <section>
    <div className="section-heading">
      <div><h2>Players</h2><p>Each player has a private library.</p></div>
      <button className="primary" onClick={() => setOpen(true)}><UserPlus /> Add player</button>
    </div>
    <Problem retry={load}>{task.error}</Problem>
    {task.busy && <Busy />}
    <ul className="rows">
      {players?.map(user => <li className="account-row" key={user.id}>
        <div><strong>{user.username}</strong>{user.id === account.id && <small> (you)</small>}</div>
        <span>{user.role === 'admin' ? 'Administrator' : 'Player'}</span>
      </li>)}
    </ul>
    {open && <Dialog title="Add player" close={() => setOpen(false)}>
      <p>Choose the sign-in details for this player.</p>
      <Credentials kind="player" onSubmit={async (name, password) => {
        const newUser = await api.addPlayer(name, password)
        setOpen(false)
        notify(newUser.username + ' can now sign in.')
        load()
      }} />
    </Dialog>}
  </section>
}

function Systems() {
  const { api, account, index, notify, refresh } = useWorkspace()
  const [releases, setReleases] = useState<Release[]>()
  const [prompt, setPrompt] = useState<Prompt>()
  const latest = latestAvailable(releases ?? [])
  const [error, setError] = useState('')
  const task = useTask()
  function load() {
    setError('')
    api.releases().then(setReleases).catch(err => setError(errorMessage(err)))
  }
  useEffect(load, [api, index])
  function ask(next?: Prompt) {
    task.setError('')
    setPrompt(next)
  }
  function done() {
    ask()
    load()
    refresh()
  }
  async function apply(value: { action: Action; release: Release }) {
    if (value.action === 'remove') {
      await api.remove(value.release.digest)
      await rememberPackage(account.id, value.release.digest)
      notify('Release removed.')
    } else {
      await api.change(value.release.digest, value.action)
      notify({
        enable: 'Release enabled.',
        disable: 'Release disabled. Backups are still available.',
      }[value.action])
    }
    done()
  }

  return <section>
    <div className="section-heading">
      <div><h2>Installed releases</h2><p>New lists use the newest enabled version. Earlier releases support draft recovery.</p></div>
      <button className="primary" onClick={() => ask({ action: 'package' })}><Upload /> Install package</button>
    </div>
    <Problem retry={load}>{error}</Problem>
    {!releases && !error && <Busy />}
    {releases?.length === 0 && <div className="admin-empty">
      <PackageOpen /><h3>No game systems installed</h3>
      <p>Choose a trusted <strong>.lwmod</strong> file or enter its URL to add your first game.</p>
    </div>}
    <ul className="rows">
      {releases?.map((release, i) => {
        const { digest, manifest, enabled, available } = release
        const newest = releases[i - 1]?.manifest.id !== manifest.id
        const button = (action: Action) => <button
          className={action === 'remove' ? 'danger secondary' : 'secondary'}
          onClick={() => ask({ action, release })}>
          {action === 'remove' ? <Trash2 /> : action === 'disable' ? <CircleOff /> : <Plus />}
          {actions[action]}
        </button>
        return <li key={digest} className="release-row">
          <Box />
          <div className="release-info">
            <h3>{manifest.title} <span>v{manifest.version}</span></h3>
            <div className={'release-status ' + (enabled && available ? 'on' : '')}>
              {!available ? 'Files missing · reinstall the original package' :
                !enabled ? 'Disabled' : latest.get(manifest.id) === release ? 'Enabled · New lists' : 'Enabled'}
            </div>
            <details>
              <summary>Release details</summary>
              <p>{manifest.id} · Host API {manifest.hostApi} · Document schema {manifest.documentSchema}</p>
              <p>Installed <When time={release.installedAt * 1000} /></p>
              {(release.sourceUrl || release.sourceFile) && <p>Source · {release.sourceUrl ?? release.sourceFile}</p>}
              <code>SHA-256 {digest}</code>
            </details>
          </div>
          <div className="actions">
            {newest && <button className="secondary" onClick={() => ask({ action: 'package', release })}>
              <RefreshCw /> Update
            </button>}
            {available && !enabled && button('enable')}
            {button(enabled ? 'disable' : 'remove')}
          </div>
        </li>
      })}
    </ul>
    {prompt?.action === 'package' && <PackageDialog release={prompt.release} close={() => ask()} done={done} />}
    {prompt && prompt.action !== 'package' && <Dialog title={actions[prompt.action]} close={() => ask()} busy={task.busy}>
      <h3>{prompt.release.manifest.title} · v{prompt.release.manifest.version}</h3>
      <p>{{
        enable: 'Players can open lists saved with this release. New lists use the newest enabled version.',
        disable: 'Players will lose access to this editor and cannot recover drafts from this version until it is enabled again.',
        remove: 'Check that players have saved their drafts first. The server can detect saved lists, but cannot see drafts on other devices. Draft recovery will require reinstalling this exact package.',
      }[prompt.action]}</p>
      <Problem>{task.error}</Problem>
      <div className="actions end">
        <button className="secondary" disabled={task.busy} onClick={() => ask()}>Cancel</button>
        <button className="primary" disabled={task.busy} onClick={() => void task.run(() => apply(prompt))}>
          {task.busy ? 'Working…' : actions[prompt.action]}
        </button>
      </div>
    </Dialog>}
  </section>
}
