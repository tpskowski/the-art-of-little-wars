import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, LogOut, Palette, Settings2, UserRound } from 'lucide-react'
import { themeNames, type Preference } from './ThemePicker.tsx'
import { librarySystems } from './systems.ts'
import { Link } from './ui.tsx'
import { libraryUrl, rosterUrl, useWorkspace, type parseRoute } from './workspace.ts'

export const title = 'The Art of Little Wars'

type MenuProps = { current: Preference; openThemes: () => void; logout: () => void }

function AccountMenu({ current, openThemes, logout, admin }: MenuProps & { admin: boolean }) {
  const { account } = useWorkspace()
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
    <button aria-label={'Account menu for ' + account.displayName} aria-expanded={open} onClick={() => setOpen(!open)}>
      <UserRound /><span>{account.displayName}</span><ChevronDown />
    </button>
    {open && <div className="account-options">
      <strong>{account.displayName}</strong>
      <small>{account.role === 'admin' ? 'Administrator' : 'Player'}</small>
      <button className="account-action" aria-haspopup="dialog" onClick={() => {
        setOpen(false)
        menu.current?.querySelector('button')?.focus()
        openThemes()
      }}>
        <Palette /> Theme <span>{themeNames[current]}</span>
      </button>
      {account.role === 'admin' && <Link className="account-action" href="./#/admin"
        aria-current={admin ? 'page' : undefined} onClick={() => setOpen(false)}>
        <Settings2 /> Administration
      </Link>}
      <button className="account-action" onClick={() => { setOpen(false); logout() }}><LogOut /> Sign out</button>
    </div>}
  </div>
}

export function Masthead({ route, activeName, actionsRef, ...menu }: MenuProps & {
  actionsRef: (node: HTMLDivElement | null) => void
  route: ReturnType<typeof parseRoute>; activeName?: string
}) {
  const { account, index } = useWorkspace()
  const admin = route.admin && account.role === 'admin'
  const home = !admin && !route.system && !route.all
  const system = useMemo(() => !admin && route.system && index
    ? librarySystems(index).systems.find(item => item.id === route.system) : undefined,
  [admin, index, route.system])
  const roster = system && !route.versions && route.roster
  const listName = roster && (activeName || system.lists.find(item => item.id === roster)?.summary.name)
  const pageTitle = admin ? 'Administration' : route.all ? 'All lists' : listName || system?.title || title
  useEffect(() => { document.title = pageTitle }, [pageTitle])

  return <header className="masthead">
    <div className="wrap">
      <Link className="wordmark" href="./">
        <img alt={home ? '' : 'Home'} src="./standard.svg#white" />{home && title}
      </Link>
      <nav aria-label="Main">
        <Link href="./" aria-current={home ? 'page' : undefined}>Home</Link>
        {system && <Link href={libraryUrl(system.id)} title={system.title}
          aria-current={roster ? undefined : route.versions ? 'location' : 'page'}>
          <span>{system.title}</span>
        </Link>}
        {system && roster && listName && <Link href={rosterUrl(system.id, roster, route.draft ?? undefined)}
          title={listName} aria-current="page"><span>{listName}</span></Link>}
      </nav>
      <div className="masthead-tools">
        {roster && <div className="list-actions" ref={actionsRef} />}
        <AccountMenu {...menu} admin={admin} />
      </div>
    </div>
  </header>
}
