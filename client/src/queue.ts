import { ApiError, errorMessage } from './api.ts'
import type { Edit, Receipt, Roster, Summary } from './api.ts'
import { forgetDraft, storeDraft, uniqueKey } from './drafts.ts'
import type { Draft } from './drafts.ts'
import { inspect, summarize } from './modules.ts'
import type { Data, Report, Rules, SaveStatus } from '../../sdk/index.ts'

interface State {
  revision: number
  document: Data
  report: Report
  status: SaveStatus
  message?: string
  storageFailed: boolean
  canUndo: boolean
  canRedo: boolean
}

interface Options {
  account: string
  roster: Roster
  rules: Rules
  send: (id: string, revision: number, edit: Edit) => Promise<Receipt>
  committed: (receipt: Receipt, summary: Summary) => void
  persist?: typeof storeDraft
  forget?: typeof forgetDraft
  debounce?: number
}

/** Lifetime is the signed-in workspace, independent of the mounted editor. */
export class SaveQueue {
  readonly key = uniqueKey()
  readonly options: Options
  private state: State
  private sequence = 0
  private recoveryBase?: number
  private past: Data[] = []
  private future: Data[] = []
  private listeners = new Set<() => void>()
  private timer?: ReturnType<typeof setTimeout>
  private inFlight?: Promise<void>
  private journal: Promise<void> = Promise.resolve()
  private closed = false

  constructor(options: Options) {
    this.options = options
    const { document, revision } = options.roster
    this.state = {
      document, revision, report: inspect(options.rules, document),
      status: 'saved', storageFailed: false, canUndo: false, canRedo: false,
    }
  }

  get = () => this.state
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }

  private update(changes: Partial<State>) {
    this.state = { ...this.state, ...changes, canUndo: !!this.past.length, canRedo: !!this.future.length }
    for (const notify of this.listeners) notify()
  }

  private remember(clear = false, recovered?: Draft) {
    const { document, report, revision } = this.state
    const { persist = storeDraft, forget = forgetDraft, account, roster } = this.options
    const draft = clear ? undefined : {
      key: this.key, token: uniqueKey(), account, roster: roster.id, release: roster.release,
      revision: this.recoveryBase ?? revision, document, name: report.summary.name, time: Date.now(),
    }
    // Order IDB operations exactly like edits, including the clear after a save.
    this.journal = this.journal.then(async () => {
      await persist(this.key, draft)
      if (recovered) await forget(recovered)
      if (this.state.storageFailed) this.update({ storageFailed: false })
    }).catch(() => this.update({ storageFailed: true }))
    return this.journal
  }

  private replace(document: Data, report: Report, recovered?: Draft) {
    this.sequence++
    let { status, message } = this.state
    if (recovered) {
      // Keep the original base through edits, undo and subsequent recoveries.
      this.recoveryBase = recovered.revision
      status = recovered.revision === this.state.revision ? 'recovered' : 'conflict'
      message = status === 'conflict' ? 'This draft was based on an older revision.' : 'Review the recovered draft before saving.'
    } else if (status === 'saved' || status === 'pending' || status === 'saving') {
      status = this.inFlight ? 'saving' : 'pending'
    }
    this.update({ document, report, status, message })
    void this.remember(false, recovered)
    if (status === 'pending') this.schedule()
  }

  change = (next: Data, recovered?: Draft) => {
    if (this.closed) return
    const document = structuredClone(next)
    const report = inspect(this.options.rules, document)
    this.past.push(this.state.document)
    if (this.past.length > 80) this.past.shift()
    this.future = []
    this.replace(document, report, recovered)
  }

  undo = () => this.step(this.past, this.future)
  redo = () => this.step(this.future, this.past)

  private step(from: Data[], to: Data[]) {
    const document = from.at(-1)
    if (this.closed || !document) return
    const report = inspect(this.options.rules, document)
    from.pop()
    to.push(this.state.document)
    this.replace(document, report)
  }

  private schedule() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), this.options.debounce ?? 550)
  }

  retry = () => {
    if (!['failed', 'recovered'].includes(this.state.status)) return
    this.update({ status: 'pending', message: undefined })
    void this.flush()
  }

  flush = async () => {
    clearTimeout(this.timer)
    if (this.inFlight) return this.inFlight
    if (this.closed || this.state.status !== 'pending') return
    this.inFlight = this.send()
    try {
      await this.inFlight
    } finally {
      this.inFlight = undefined
      if (!this.closed && this.state.status === 'pending') this.schedule()
    }
  }

  private async send() {
    const sequence = this.sequence
    const { document, report, revision } = this.state
    this.update({ status: 'saving' })
    let receipt: Receipt
    try {
      receipt = await this.options.send(this.options.roster.id, revision, { document, summary: summarize(report) })
    } catch (error) {
      this.update({
        status: error instanceof ApiError && error.status === 412 ? 'conflict' : 'failed',
        message: errorMessage(error),
      })
      return
    }
    // A delayed response acknowledges the snapshot we sent, never more recent edits.
    const upToDate = sequence === this.sequence
    this.recoveryBase = undefined
    this.update({ revision: receipt.revision, status: upToDate ? 'saved' : 'pending', message: undefined })
    void this.remember(upToDate)
    if (!this.closed) this.options.committed(receipt, summarize(report))
  }

  async saveCopy<T>(create: (edit: Edit) => Promise<T>) {
    const sequence = this.sequence
    const { document, report } = this.state
    const copy = await create({ document, summary: summarize(report) })
    if (this.closed || sequence !== this.sequence) return
    await this.discard()
    return copy
  }

  /** Closing never discards an unsynced draft (sign-out, navigation, session expiry). */
  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.listeners.clear()
  }

  async discard() {
    this.close()
    await this.inFlight
    await this.remember(true)
  }
}

export function canReviewDraft(queue?: SaveQueue) {
  return !queue || queue.get().status === 'saved'
}
