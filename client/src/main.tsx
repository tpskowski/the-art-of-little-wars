import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check } from 'lucide-react'
import { client, errorMessage, refreshIndex } from './api.ts'
import type { Account, Index, Receipt, SessionInfo, Summary } from './api.ts'
import { draftsFor, uniqueKey, watchClearedDrafts } from './drafts.ts'
import type { Draft } from './drafts.ts'
import type { SaveQueue } from './queue.ts'
import { Masthead, title } from './Masthead.tsx'
import { ThemePicker, type Preference } from './ThemePicker.tsx'
import { Admin } from './Admin.tsx'
import { Library, VersionHistory } from './Library.tsx'
import { EditorPage } from './Editor.tsx'
import { Busy, Credentials, picture, Problem } from './ui.tsx'
import { parseRoute, pref, WorkspaceContext } from './workspace.ts'
import './base.css'
import './workspace.css'
import './library.css'
import './theme-picker.css'

const guest = client()

function readInvitation() {
  if (!new URLSearchParams(location.search).has('join')) return
  return location.hash.slice(1)
}

function Join({ token, account, signedIn }: {
  token: string; account: Account | null; signedIn: (player: Account) => void
}) {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (account) return
    guest.previewInvite(token).then(result => setEmail(result.email)).catch(err => setError(errorMessage(err)))
  }, [token, account])
  return <>
    <h2>Join the library</h2>
    {account ? <p>You’re signed in as <strong>{account.displayName}</strong>. Open the original invitation in a private window, or sign out and reopen the link.</p>
      : error ? <Problem>{error}</Problem> : !email ? <Busy>Checking invitation…</Busy> : <>
        <p>Choose a display name and password. You’ll sign in with <strong className="invite-address">{email}</strong>.</p>
        <Credentials kind="player" onSubmit={async (name, password) => {
          const player = await guest.acceptInvite(token, name, password)
          signedIn(player)
          pref('session-change', uniqueKey())
        }} />
      </>}
    <p><a href="./">{account ? 'Return to your library' : 'Already have an account? Sign in'}</a></p>
  </>
}

function App() {
  const [invitation, setInvitation] = useState(readInvitation)
  useEffect(() => {
    function update() { setInvitation(readInvitation()) }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  const [info, setInfo] = useState<SessionInfo>()
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  function check() {
    setError('')
    guest.session().then(setInfo).catch(err => setError(errorMessage(err)))
  }
  useEffect(check, [])
  const leave = useCallback((expired: boolean) => {
    setExpired(expired)
    setInfo({ account: null, needsSetup: false })
    if (!expired) {
      history.replaceState(null, '', './')
      pref('session-change', uniqueKey())
    }
    document.documentElement.removeAttribute('data-theme')
    document.title = title
  }, [])
  if (error) return <main className="center"><Problem retry={check}>{error}</Problem></main>
  if (!info) return <main className="center"><Busy>Opening the library…</Busy></main>
  if (info.account && invitation === undefined) return <Workspace key={info.account.id} account={info.account} leave={leave} />
  const setup = info.needsSetup
  return <main className="entry-page">
    <div className="entry-border">
      <div className="entry-layout">
        <div className="frontispiece">
          <h1><span>The Art of</span> Little Wars</h1>
          <img src={picture} alt="A painted toy lancer, infantry and field gun in the English countryside" fetchPriority="high" />
        </div>
        <section className="entry-form">
          <img className="entry-ornament" src="./standard.svg" alt="" />
          {invitation !== undefined ? <Join key={invitation} token={invitation} account={info.account} signedIn={account => {
            history.replaceState(null, '', './')
            setInvitation(undefined)
            setInfo({ account, needsSetup: false })
          }} /> : <>
          <h2>{setup ? 'Set up your library' : 'Welcome back'}</h2>
          <p>{setup ? 'Create the first administrator to install games and add players.' :
            expired ? 'Your session ended. Sign in again to continue.' : 'Sign in to your army library.'}</p>
          <Credentials kind={setup ? 'setup' : 'login'} onSubmit={async (name, password, email) => {
            try {
              const account = await guest.enter(setup, name, password, email)
              setInfo({ account, needsSetup: false })
              pref('session-change', uniqueKey())
            } catch (err) {
              if (setup && (err as {status?: number}).status === 409) check()
              throw err
            }
          }} />
          </>}
        </section>
      </div>
    </div>
  </main>
}

function Workspace({ account, leave }: { account: Account; leave: (expired: boolean) => void }) {
  const [queues] = useState(() => new Map<string, SaveQueue>())
  const [index, setIndex] = useState<Index>()
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [storageError, setStorageError] = useState(false)
  const [error, setError] = useState('')
  const [activeName, setActiveName] = useState<string>()
  const [listActions, setListActions] = useState<HTMLDivElement | null>(null)
  const [toast, notify] = useState('')
  const [url, setUrl] = useState(location.href)
  const onLocationChange = useCallback(() => {
    setUrl(location.href)
    window.scrollTo(0, 0)
  }, [])
  const navigate = useCallback((href: string, replace = false) => {
    if (replace) history.replaceState(null, '', href)
    else if (new URL(href, location.href).href !== location.href) history.pushState(null, '', href)
    onLocationChange()
  }, [onLocationChange])
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])
  const committed = useCallback((receipt: Receipt, summary: Summary) => {
    // A save returns everything needed to update this row. Avoid fetching the
    // whole library and release registry after every autosave.
    setIndex(previous => {
      if (!previous) return previous
      const lists = previous.lists.map(item =>
        item.id === receipt.id && item.revision < receipt.revision ? { ...item, ...receipt, summary } : item)
      return { ...previous, lists: lists.sort((a, b) => b.updatedAt - a.updatedAt) }
    })
  }, [])
  const route = parseRoute(url)
  const admin = route.admin && account.role === 'admin'
  const active = useRef(true)
  const api = useMemo(() => client({ account, expired: () => { if (active.current) leave(true) } }), [account, leave])
  const themeKey = account.id + ':theme'
  const [preference, setPreference] = useState<Preference>(() => {
    const saved = pref(themeKey)
    return saved === 'system' || saved === 'dark' ? saved : 'light'
  })
  const [media] = useState(() => matchMedia('(prefers-color-scheme: dark)'))
  const [dark, setDark] = useState(media.matches)
  const [preview, setPreview] = useState<Preference>()
  const mode = preview ?? preference
  const theme = mode === 'system' ? dark ? 'dark' : 'light' : mode

  useEffect(() => watchClearedDrafts(key => {
    setDrafts(drafts => drafts.filter(draft => draft.key !== key))
  }), [])

  useEffect(() => {
    for (const [id, queue] of queues) {
      if (id !== route.roster && queue.get().status === 'saved') {
        queue.close()
        queues.delete(id)
      }
    }
  }, [queues, route.roster, index])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    const change = () => setDark(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [media, theme])

  useEffect(() => {
    const sync = () => { if (!document.hidden) refresh() }
    function protect(event: BeforeUnloadEvent) {
      if ([...queues.values()].some(q => q.get().status !== 'saved')) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.addEventListener('popstate', onLocationChange)
    window.addEventListener('hashchange', onLocationChange)
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('beforeunload', protect)
    const checkSession = () => {
      api.session().then(info => {
        if (active.current && info.account?.id !== account.id) leave(true)
      }).catch(() => { /* An unreachable host is not a logout. */ })
    }
    const changed = (event: StorageEvent) => { if (event.key === 'lw:session-change') checkSession() }
    window.addEventListener('storage', changed)
    const check = setInterval(() => { if (!document.hidden) checkSession() }, 45000)
    return () => {
      active.current = false
      window.removeEventListener('popstate', onLocationChange)
      window.removeEventListener('hashchange', onLocationChange)
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('beforeunload', protect)
      window.removeEventListener('storage', changed)
      clearInterval(check)
      queues.forEach(q => q.close())
      queues.clear()
    }
  }, [api, account, leave, queues, refresh, onLocationChange])

  useEffect(() => {
    let ignore = false
    setError('')
    api.index().then(result => {
      if (!ignore) setIndex(previous => refreshIndex(previous, result))
    }).catch(err => { if (!ignore) setError(errorMessage(err)) })
    draftsFor(account.id).then(items => {
      if (!ignore) { setDrafts(items); setStorageError(false) }
    }).catch(() => { if (!ignore) setStorageError(true) })
    return () => { ignore = true }
  }, [account, api, url, reload])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => notify(''), 3600)
    return () => clearTimeout(timer)
  }, [toast])

  async function logout() {
    if ([...queues.values()].some(q => q.get().status !== 'saved') &&
      !confirm('Some edits have not reached the server. Sign out anyway?')) return
    try { await api.logout(); leave(false) }
    catch (err) { setError(errorMessage(err)) }
  }

  return <WorkspaceContext.Provider value={{ account, api, queues, index, drafts, storageError, refresh, navigate, committed, notify, theme, setActiveName, listActions }}>
    <Masthead route={route} activeName={activeName} current={preference} actionsRef={setListActions}
      openThemes={() => setPreview(preference)} logout={logout} />
    {preview && <ThemePicker value={preview} preview={setPreview} close={() => setPreview(undefined)}
      apply={() => {
        setPreference(preview)
        pref(themeKey, preview)
        setPreview(undefined)
      }} />}
    <main className="wrap page">
      <Problem retry={refresh}>{error}</Problem>
      {storageError && <Problem>Local draft storage is unavailable. Keep this tab open until changes are saved.</Problem>}
      {admin ? <Admin accounts={route.accounts} backups={route.backups} /> : !index ? !error && <Busy /> :
        route.versions && route.system ? <VersionHistory key={url} system={route.system} /> :
        route.roster ? <EditorPage key={url} id={route.roster} system={route.system!} draftKey={route.draft} /> :
          <Library key={url} system={route.system} all={route.all} />}
    </main>
    {toast && <div className="toast" role="status"><Check />{toast}</div>}
  </WorkspaceContext.Provider>
}

createRoot(document.getElementById('root')!).render(<App />)
