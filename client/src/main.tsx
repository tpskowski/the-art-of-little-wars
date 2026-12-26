import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BookOpen, Check, ChevronDown, LogOut, Monitor, Moon, Settings2, Sun, UserRound } from 'lucide-react'
import { client, errorMessage, refreshIndex } from './api.ts'
import type { Account, Index, Receipt, SessionInfo, Summary } from './api.ts'
import { draftsFor, uniqueKey, watchClearedDrafts } from './drafts.ts'
import type { Draft } from './drafts.ts'
import type { SaveQueue } from './queue.ts'
import { Admin } from './Admin.tsx'
import { Library } from './Library.tsx'
import { EditorPage } from './Editor.tsx'
import { Busy, Credentials, flag, picture, Problem } from './ui.tsx'
import { parseRoute, pref, WorkspaceContext } from './workspace.ts'
import './base.css'
import './workspace.css'

const guest = client()
const title = 'The Art of Little Wars'

function App() {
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
      history.replaceState(null, '', '#/')
      pref('session-change', uniqueKey())
    }
    document.documentElement.removeAttribute('data-theme')
    document.title = title
  }, [])
  if (error) return <main className="center"><Problem retry={check}>{error}</Problem></main>
  if (!info) return <main className="center"><Busy>Opening the library…</Busy></main>
  if (info.account) return <Workspace key={info.account.id} account={info.account} leave={leave} />
  const setup = info.needsSetup
  return <main className="entry-page">
    <div className="entry-border">
      <div className="entry-layout">
        <div className="frontispiece">
          <h1><span>The Art of</span> Little Wars</h1>
          <img src={picture} alt="A painted toy lancer, infantry and field gun in the English countryside" fetchPriority="high" />
        </div>
        <section className="entry-form">
          <div className="entry-ornament"><img src={flag} alt="" /></div>
          <h2>{setup ? 'Set up your library' : 'Welcome back'}</h2>
          <p>{setup ? 'Create the first administrator to install games and add players.' :
            expired ? 'Your session ended. Sign in again to continue.' : 'Sign in to your army library.'}</p>
          <Credentials kind={setup ? 'setup' : 'login'} onSubmit={async (username, password) => {
            try {
              const account = await guest.enter(setup, username, password)
              setInfo({ account, needsSetup: false })
              pref('session-change', uniqueKey())
            } catch (err) {
              if (setup && (err as {status?: number}).status === 409) check()
              throw err
            }
          }} />
        </section>
      </div>
    </div>
  </main>
}

const themes = { light: Sun, dark: Moon, system: Monitor }
type Preference = keyof typeof themes

function AccountMenu({ account, current, choose, logout }: {
  account: Account; current: Preference; choose: (mode: Preference) => void; logout: () => void
}) {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(event: Event) { if (!menu.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return <div ref={menu} className="account-menu" onKeyDown={e => {
    if (e.key === 'Escape') { setOpen(false); menu.current?.querySelector('button')?.focus() }
  }}>
    <button aria-label={'Account menu for ' + account.username} aria-expanded={open} onClick={() => setOpen(!open)}>
      <UserRound /><span>{account.username}</span><ChevronDown />
    </button>
    {open && <div className="account-options">
      <strong>{account.username}</strong>
      <small>{account.role === 'admin' ? 'Administrator' : 'Player'}</small>
      <div className="theme-switch" role="group" aria-label="Theme">
        {(Object.keys(themes) as Preference[]).map(mode => {
          const Icon = themes[mode]
          return <button title={mode + ' theme'} aria-pressed={current === mode} key={mode}
            onClick={() => choose(mode)}><Icon /> {mode}</button>
        })}
      </div>
      <button className="sign-out" onClick={() => { setOpen(false); logout() }}><LogOut /> Sign out</button>
    </div>}
  </div>
}

function Workspace({ account, leave }: { account: Account; leave: (expired: boolean) => void }) {
  const [queues] = useState(() => new Map<string, SaveQueue>())
  const [index, setIndex] = useState<Index>()
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [storageError, setStorageError] = useState(false)
  const [error, setError] = useState('')
  const [toast, notify] = useState('')
  const [hash, setHash] = useState(location.hash)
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
  const route = parseRoute(hash)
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
  const theme = preference === 'system' ? dark ? 'dark' : 'light' : preference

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
    const navigate = () => { setHash(location.hash); window.scrollTo(0, 0) }
    const sync = () => { if (!document.hidden) refresh() }
    function protect(event: BeforeUnloadEvent) {
      if ([...queues.values()].some(q => q.get().status !== 'saved')) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.addEventListener('hashchange', navigate)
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
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('beforeunload', protect)
      window.removeEventListener('storage', changed)
      clearInterval(check)
      queues.forEach(q => q.close())
      queues.clear()
    }
  }, [api, account, leave, queues, refresh])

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
  }, [account, api, hash, reload])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => notify(''), 3600)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const name = admin ? 'Administration' : index?.lists.find(item => item.id === route.roster)?.summary.name || 'My library'
    document.title = name + ' · ' + title
  }, [index, route.roster, admin])

  async function logout() {
    if ([...queues.values()].some(q => q.get().status !== 'saved') &&
      !confirm('Some edits have not reached the server. Sign out anyway?')) return
    try { await api.logout(); leave(false) }
    catch (err) { setError(errorMessage(err)) }
  }

  return <WorkspaceContext.Provider value={{ account, api, queues, index, drafts, storageError, refresh, committed, notify, theme }}>
    <header className="masthead">
      <div className="wrap">
        <a className="wordmark" href="#/"><img alt="" src={flag} />{title}</a>
        <nav aria-label="Main">
          <a href="#/" aria-current={!admin ? 'page' : undefined}><BookOpen /> My library</a>
          {account.role === 'admin' && <a href="#/admin" aria-current={admin ? 'page' : undefined}>
            <Settings2 /> Administration
          </a>}
        </nav>
        <AccountMenu account={account} current={preference} choose={mode => {
          setPreference(mode); pref(themeKey, mode)
        }} logout={logout} />
      </div>
    </header>
    <main className="wrap page">
      <Problem retry={refresh}>{error}</Problem>
      {storageError && <Problem>Local draft storage is unavailable. Keep this tab open until changes are saved.</Problem>}
      {admin ? <Admin accounts={route.accounts} /> : !index ? !error && <Busy /> :
        route.roster ? <EditorPage key={hash} id={route.roster} system={route.system!} draftKey={route.draft} /> :
          <Library key={hash} system={route.system} archive={route.archive} />}
    </main>
    {toast && <div className="toast" role="status"><Check />{toast}</div>}
  </WorkspaceContext.Provider>
}

createRoot(document.getElementById('root')!).render(<App />)
