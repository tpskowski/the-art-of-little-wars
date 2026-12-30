import { useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Copy, Download } from 'lucide-react'
import { Dialog, IconButton } from './ui.tsx'
import { discordMessages } from './rosterText.ts'

export function ExportDialog({ text, download, close }: {
  text: string; download: () => void; close: () => void
}) {
  const [messages] = useState(() => discordMessages(text))
  const [page, setPage] = useState(0)
  const [copied, setCopied] = useState<number[]>([])
  const [manual, setManual] = useState(false)
  const preview = useRef<HTMLTextAreaElement>(null)
  const primary = useRef<HTMLButtonElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(messages[page]!)
      setCopied(previous => [...previous, page])
    } catch {
      setManual(true)
      preview.current?.focus()
      preview.current?.select()
    }
  }
  return <Dialog title="Export list" close={close} onShown={() => primary.current?.focus()}>
    <label htmlFor="discord-preview">Discord text</label>
    <textarea id="discord-preview" className="export-preview" readOnly ref={preview}
      value={messages[page]} onFocus={event => event.target.select()} />
    {messages.length > 1 && <div className="actions">
      <IconButton title="Previous message" disabled={!page} onClick={() => setPage(page - 1)}><ArrowLeft /></IconButton>
      <span aria-live="polite">Message {page + 1} of {messages.length}</span>
      <IconButton title="Next message" disabled={page === messages.length - 1} onClick={() => setPage(page + 1)}><ArrowRight /></IconButton>
    </div>}
    {manual && <p role="status">Clipboard unavailable. Copy the selected text manually.</p>}
    <div className="actions end">
      <button className="secondary" onClick={download}><Download /> Export JSON</button>
      <button className="primary" ref={primary} onClick={copy} aria-live="polite">
        {copied.includes(page) ? <><Check /> Copied</> : <><Copy /> Copy for Discord</>}
      </button>
    </div>
  </Dialog>
}
