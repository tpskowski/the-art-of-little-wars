import { useEffect, useRef, useState } from 'react'
import { Box, Check, CircleOff, FileArchive, PackageOpen, Plus, Trash2, Upload, UserPlus } from 'lucide-react'
import { errorMessage } from './api.ts'
import type { Account, Release } from './api.ts'
import { Busy, Credentials, Dialog, Problem, useTask, When } from './ui.tsx'
import { useWorkspace } from './workspace.ts'

type Action = 'default' | 'enable' | 'retire' | 'disable' | 'remove'
type Prompt = { action: Action; release: Release } | { action: 'install'; file: File }
const actions = {
  default: 'Make default', enable: 'Enable', retire: 'Stop new lists',
  disable: 'Disable', remove: 'Remove', install: 'Install package',
}

export function Admin({ accounts }: { accounts: boolean }) {
  return <div className="appear">
    <div className="page-heading">
      <h1>Administration</h1>
    </div>
    <nav aria-label="Administration" className="tabs">
      <a href="#/admin" aria-current={!accounts ? 'page' : undefined}>Game systems</a>
      <a href="#/admin/accounts" aria-current={accounts ? 'page' : undefined}>Accounts</a>
    </nav>
    {accounts ? <Players /> : <Systems />}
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
  const { api, index, notify, refresh } = useWorkspace()
  const [releases, setReleases] = useState<Release[]>()
  const [prompt, setPrompt] = useState<Prompt>()
  const fileInput = useRef<HTMLInputElement>(null)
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
  function upload(file?: File) {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.lwmod') || file.size > 24 * 1024 * 1024) {
      setError('Choose a .lwmod archive up to 24 MiB.')
      return
    }
    setError('')
    ask({ action: 'install', file })
  }
  async function apply(value: Prompt) {
    if (value.action === 'install') {
      const added = await api.install(value.file)
      notify(added.manifest.title + ' ' + added.manifest.version + ' installed.')
    } else if (value.action === 'remove') {
      await api.remove(value.release.digest)
      notify('Release removed.')
    } else {
      await api.change(value.release.digest, value.action)
      notify({
        default: 'New lists will use this release.',
        enable: 'Release enabled for existing lists.',
        retire: 'New lists are paused for this game.',
        disable: 'Release disabled. Backups are still available.',
      }[value.action])
    }
    ask()
    load()
    refresh()
  }

  return <section>
    <div className="section-heading">
      <div><h2>Installed releases</h2><p>Make a release the default to use it for new lists.</p></div>
      <input hidden ref={fileInput} type="file" accept=".lwmod" aria-label="Game package" onChange={event => {
        upload(event.target.files?.[0]); event.target.value = ''
      }} />
      <button className="primary" onClick={() => fileInput.current?.click()}><Upload /> Install package</button>
    </div>
    <Problem retry={load}>{error}</Problem>
    {!releases && !error && <Busy />}
    {releases?.length === 0 && <div className="admin-empty">
      <PackageOpen /><h3>No game systems installed</h3>
      <p>Select a trusted <strong>.lwmod</strong> archive to add your first game.</p>
    </div>}
    <ul className="rows">
      {releases?.map(release => {
        const { digest, manifest, isDefault, enabled, available } = release
        const button = (action: Action) => <button
          className={action === 'default' ? 'primary' : action === 'remove' ? 'danger secondary' : 'secondary'}
          onClick={() => ask({ action, release })}>
          {action === 'remove' ? <Trash2 /> : action === 'disable' ? <CircleOff /> :
            action === 'default' ? <Check /> : action === 'enable' && <Plus />}
          {actions[action]}
        </button>
        return <li key={digest} className="release-row">
          <Box />
          <div className="release-info">
            <h3>{manifest.title} <span>v{manifest.version}</span></h3>
            <div className={'release-status ' + (enabled && available ? 'on' : '')}>
              {!available ? 'Files missing · reinstall the original package' :
                isDefault ? 'Default for new lists' : enabled ? 'Enabled for existing lists' : 'Disabled'}
            </div>
            <details>
              <summary>Release details</summary>
              <p>{manifest.id} · Host API {manifest.hostApi} · Document schema {manifest.documentSchema}</p>
              <p>Installed <When time={release.installedAt * 1000} /></p>
              <code>SHA-256 {digest}</code>
            </details>
          </div>
          <div className="actions">
            {available && !isDefault && button('default')}
            {available && !enabled && button('enable')}
            {isDefault && button('retire')}
            {button(enabled ? 'disable' : 'remove')}
          </div>
        </li>
      })}
    </ul>
    {prompt && <Dialog title={actions[prompt.action]} close={() => ask()} busy={task.busy}>
      {prompt.action === 'install' ? <>
        <div className="file-name"><FileArchive />{prompt.file.name}</div>
        <p>Install only packages from authors you trust. The editor runs in each player’s browser with access to their library.</p>
        <p>New releases start disabled. You can make one the default after installing it.</p>
      </> : <>
        <h3>{prompt.release.manifest.title} · v{prompt.release.manifest.version}</h3>
        <p>{{
          default: 'New lists will use this version. Existing lists keep their original release.',
          enable: 'Players can open lists pinned to this release. This keeps the current default for new lists.',
          retire: 'Pause new lists for this game. Players can still edit their existing lists.',
          disable: 'Players will lose access to this editor. They can still download their saved lists as JSON.',
          remove: 'Delete this release from the server. If any saved list uses it, the release will be kept.',
        }[prompt.action]}</p>
      </>}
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
