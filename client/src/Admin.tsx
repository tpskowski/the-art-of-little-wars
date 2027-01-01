import { useEffect, useRef, useState } from 'react'
import { Box, Check, Copy, CircleOff, PackageOpen, Plus, RefreshCw, Trash2, Upload, UserPlus } from 'lucide-react'
import { errorMessage, latestAvailable } from './api.ts'
import type { Account, Invitation, Release } from './api.ts'
import { PackageDialog } from './PackageDialog.tsx'
import { Backups } from './Backups.tsx'
import { rememberPackage } from './packageFiles.ts'
import { Busy, Dialog, Problem, useTask, When } from './ui.tsx'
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
  const [pending, setPending] = useState<Invitation[]>([])
  const [invite, setInvite] = useState<Invitation | null>()
  const task = useTask()
  const request = useRef(0)
  const [loadError, setLoadError] = useState('')
  async function load() {
    const id = ++request.current
    try {
      const [users, invitations] = await Promise.all([api.accounts(), api.invitations()])
      if (id !== request.current) return
      setPlayers(users)
      setPending(invitations)
      setLoadError('')
    } catch (err) {
      if (id === request.current) setLoadError(errorMessage(err))
    }
  }
  useEffect(() => {
    if (!pending.length) return
    const next = Math.min(...pending.map(item => item.expiresAt))
    const timer = window.setTimeout(() => {
      setPending(items => items.filter(item => item.expiresAt > Date.now()))
    }, Math.max(0, next - Date.now()) + 50)
    return () => window.clearTimeout(timer)
  }, [pending])
  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [api])
  function revoke(item: Invitation) {
    if (!confirm('Revoke the invitation for ' + item.email + '?')) return
    void task.run(async () => {
      try {
        await api.revoke(item.id)
        notify('Invitation revoked.')
      } finally {
        await load()
      }
    })
  }
  return <section>
    <div className="section-heading">
      <div><h2>Players</h2><p>Each player has a private library.</p></div>
      <button className="primary" onClick={() => setInvite(null)}><UserPlus /> Invite player</button>
    </div>
    <Problem retry={load}>{loadError}</Problem>
    <Problem>{task.error}</Problem>
    {(task.busy || (!players && !loadError)) && <Busy />}
    <ul className="rows">
      {players?.map(user => <li className="account-row" key={user.id}>
        <div>
          <strong>{user.displayName}</strong>{user.id === account.id && <small> (you)</small>}
          {user.email && <small className="account-email">{user.email}</small>}
        </div>
        <span>{user.role === 'admin' ? 'Administrator' : 'Player'}</span>
      </li>)}
    </ul>
    {pending.length > 0 && <>
      <div className="section-heading"><h2>Pending invitations</h2></div>
      <ul className="rows">
        {pending.map(item => <li className="account-row pending-invite" key={item.id}>
          <div><strong>{item.email}</strong><small className="account-email">Expires <When time={item.expiresAt} /></small></div>
          <div className="actions">
            <button className="secondary" onClick={() => setInvite(item)}>Replace link</button>
            <button className="text-button" disabled={task.busy} onClick={() => revoke(item)}>Revoke</button>
          </div>
        </li>)}
      </ul>
    </>}
    {invite !== undefined && <InviteDialog initial={invite} close={() => { setInvite(undefined); load() }} />}
  </section>
}

function InviteDialog({ initial, close }: { initial: Invitation | null; close: () => void }) {
  const { api } = useWorkspace()
  const task = useTask()
  const [email, setEmail] = useState(initial?.email ?? '')
  const [result, setResult] = useState<{ invitation: Invitation; url: string }>()
  const [copy, setCopy] = useState('')
  const link = useRef<HTMLInputElement>(null)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (!result) return
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, result.invitation.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [result])
  const local = /^(localhost|127\..*|\[::1\]|0\.0\.0\.0)$/.test(location.hostname)
  async function create() {
    const { invitation, token } = await api.invite(email.trim(), initial?.id)
    const url = new URL('./?join#' + token, document.baseURI)
    setResult({ invitation, url: url.href })
  }
  async function copyLink() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.url)
      setCopy('Copied')
    } catch {
      link.current?.select()
      setCopy('Copy the selected link manually.')
    }
  }
  return <Dialog title={expired ? 'Invitation expired' : result ? 'Invitation ready' : 'Invite player'} close={close} busy={task.busy}>
    {local && <p className="invite-warning">This address works only on this computer. For other devices, open the library at its shared address and create the link there.</p>}
    {expired ? <p>Close this dialog and create a new invitation.</p> : result ? <>
      <p>Share this link privately with <strong className="invite-address">{result.invitation.email}</strong>.
        Anyone with the link can claim the account once. It expires <When time={result.invitation.expiresAt} />.</p>
      <label>Invitation link
        <input ref={link} readOnly value={result.url} onFocus={e => e.target.select()} />
      </label>
      <p role="status">{copy}</p>
      <div className="actions end">
        <button className="secondary" onClick={close}>Done</button>
        <button className="primary" onClick={copyLink}>{copy === 'Copied' ? <Check /> : <Copy />} Copy link</button>
      </div>
    </> : <form className="credentials" onSubmit={e => { e.preventDefault(); void task.run(create) }}>
      <p>Create a link to share with the player. They choose their display name and password. No email is sent.</p>
      <label>Email
        <input type="email" required maxLength={254} autoComplete="off" readOnly={!!initial} value={email}
          onChange={e => setEmail(e.target.value)} disabled={task.busy} />
      </label>
      {initial && <small>This will invalidate the previous link.</small>}
      <Problem>{task.error}</Problem>
      <button className="primary" disabled={task.busy}>{initial ? 'Replace link' : 'Create invitation link'}</button>
    </form>}
  </Dialog>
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
