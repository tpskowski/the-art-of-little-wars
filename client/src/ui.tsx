import { useEffect, useId, useRef, useState } from 'react'
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, ArrowRight, Check, Eye, EyeOff, LoaderCircle, X } from 'lucide-react'
import type { Status } from '../../sdk/index.ts'
import type { Summary } from './api.ts'
import { errorMessage } from './api.ts'
import { costText } from './modules.ts'
import { useWorkspace } from './workspace.ts'

export const picture = './frontispiece.png'

// Leave modified clicks to the browser. Normal navigation keeps the workspace
// mounted so a list can finish autosaving in the background.
export function Link({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const { navigate } = useWorkspace()
  return <a {...props} href={href} onClick={event => {
    props.onClick?.(event)
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || props.target) return
    event.preventDefault()
    navigate(href)
  }} />
}

export function IconButton({ title, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { title: string }) {
  return <button className="icon-button" type="button" aria-label={title} title={title} {...props}>{children}</button>
}

export function Busy({ children = 'Loading…' }: { children?: ReactNode }) {
  return <div role="status" className="busy"><LoaderCircle className="spin" /> {children}</div>
}

export function Problem({ children, retry }: { children: ReactNode; retry?: () => void }) {
  if (!children) return null
  return <div role="alert" className="problem"><AlertCircle /><span>{children}</span>
    {retry && <button className="text-button" onClick={retry}>Try again</button>}
  </div>
}

export function useTask() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  async function run(task: () => Promise<unknown>) {
    if (active.current) return
    active.current = true
    setError('')
    setBusy(true)
    try { await task() }
    catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false); active.current = false }
  }
  return { run, busy, error, setError }
}

export function Dialog({ title, close, children, busy = false, onShown }: {
  title: string; close: () => void; children: ReactNode; busy?: boolean; onShown?: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    onShown?.()
    return () => dialog.close()
  }, [])
  return createPortal(
    <dialog className="dialog" aria-labelledby={id} ref={ref}
      onCancel={event => { event.preventDefault(); if (!busy) close() }}
      onClick={event => { if (!busy && event.target === ref.current) close() }}>
      <div className="dialog-inner">
        <header><h2 id={id}>{title}</h2>
          <IconButton disabled={busy} title="Close" onClick={close}><X /></IconButton></header>
        {children}
      </div>
    </dialog>, document.body,
  )
}

export function Credentials({ kind, onSubmit }: {
  kind: 'setup' | 'login' | 'player'
  onSubmit: (username: string, password: string) => Promise<unknown>
}) {
  const [visible, setVisible] = useState(false)
  const task = useTask()
  const passwordId = useId()
  const create = kind !== 'login'
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void task.run(() => onSubmit(String(data.get('username')).trim(), String(data.get('password'))))
  }
  const action = { setup: 'Create administrator', login: 'Sign in', player: 'Create player' }[kind]
  return <form className="credentials" onSubmit={submit}>
    <label>Username
      <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
        minLength={2} maxLength={48} required />
    </label>
    <div>
      <label htmlFor={passwordId}>Password</label>
      <div className="password">
        <input id={passwordId} name="password" type={visible ? 'text' : 'password'}
          autoComplete={create ? 'new-password' : 'current-password'}
          minLength={create ? 10 : 1} maxLength={512} required />
        <IconButton title={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(v => !v)}>
          {visible ? <EyeOff /> : <Eye />}
        </IconButton>
      </div>
      {create && <small>Use at least 10 characters.</small>}
    </div>
    <Problem>{task.error}</Problem>
    <button className="primary" disabled={task.busy}>
      {action} {task.busy ? <LoaderCircle className="spin" /> : <ArrowRight />}
    </button>
  </form>
}

export function When({ time, dateOnly = false }: { time: number; dateOnly?: boolean }) {
  const date = new Date(time)
  return <time title={date.toLocaleString()} dateTime={date.toISOString()}>
    {date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: dateOnly ? undefined : 'short' })}
  </time>
}

const verdicts = { valid: 'Valid', invalid: 'Invalid', incomplete: 'Incomplete', 'needs-review': 'Needs review' }

export function Verdict({ status }: { status?: Status }) {
  if (!status) return null
  return <span className={'verdict ' + status}>{status === 'valid' ? <Check /> : <AlertCircle />}{verdicts[status]}</span>
}

export function SummaryDetails({ summary }: { summary: Summary }) {
  return <div className="summary-details">
    <strong>{summary.name}</strong>
    {summary.description && <small>{summary.description}</small>}
    <div>{summary.cost && costText(summary.cost)} <Verdict status={summary.status} /></div>
  </div>
}
