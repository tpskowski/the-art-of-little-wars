import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Printer, RotateCcw } from 'lucide-react'
import type { PrintSettings } from '../../sdk/index.ts'
import sheetStyles from '../../sdk/print.css?inline'
import { errorMessage } from './api.ts'
import { pageChoices, pageStyle, printSettings, renderSheet, summaryLayout, visibleOptions } from './printing.ts'
import type { PrintSource } from './printing.ts'
import { Dialog, Problem } from './ui.tsx'
import { pref } from './workspace.ts'
import './print.css'

const labels = {
  paper: 'Paper', orientation: 'Orientation', margin: 'Margins',
  colour: 'Colour mode', textSize: 'Text size', density: 'Spacing',
}

export function PrintDialog({ source, storageKey, close }: {
  source: PrintSource; storageKey: string; close: () => void
}) {
  const { printing } = source
  const layouts = printing?.layouts ?? [summaryLayout]
  function load(id: string) {
    const layout = layouts.find(l => l.id === id) ?? layouts[0]
    return printSettings(printing, layout.id, pref(storageKey + ':' + layout.id))
  }
  const [settings, setSettings] = useState(() => load(pref(storageKey) ?? ''))
  const [ready, setReady] = useState<PrintSettings>()
  const [error, setError] = useState('')
  const [missingArtwork, setMissingArtwork] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const options = visibleOptions(printing, settings.layout)
  function change(next: PrintSettings) {
    setError('')
    setSettings(next)
  }
  function option(id: string, value: string | boolean) {
    change({ ...settings, options: { ...settings.options, [id]: value } })
  }
  const print = () => {
    if (ready === settings) frame.current?.contentWindow?.print()
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault()
        print()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [ready, settings])

  useLayoutEffect(() => {
    const iframe = frame.current!
    const view = viewport.current!
    const doc = iframe.contentDocument!
    const controller = new AbortController()
    const { signal } = controller
    const { width, height } = pageStyle(settings)
    const px = 96 / 25.4
    iframe.style.width = width + 'mm'
    iframe.style.height = height + 'mm'
    view.scrollTop = 0
    function resize() {
      const scale = Math.min(1, view.clientWidth / (width * px))
      const fullHeight = Math.max(height * px, doc.body.offsetHeight)
      iframe.style.height = Math.ceil(fullHeight) + 'px'
      iframe.style.transform = 'scale(' + scale + ')'
      iframe.parentElement!.style.height = Math.ceil(fullHeight * scale) + 'px'
      iframe.parentElement!.style.width = width * px * scale + 'px'
    }
    const observer = new ResizeObserver(resize)
    observer.observe(view)
    observer.observe(doc.body)
    const timeout = setTimeout(() => {
      controller.abort()
      setError('The preview timed out. Try another layout or restore defaults.')
    }, 20000)
    renderSheet(doc, source, settings, signal, sheetStyles).then(missing => {
      if (signal.aborted) return
      resize()
      pref(storageKey + ':' + settings.layout, JSON.stringify(settings))
      pref(storageKey, settings.layout)
      setMissingArtwork(missing)
      setReady(settings)
    }).catch(err => {
      if (!signal.aborted) setError('Could not prepare the preview. ' + errorMessage(err))
    }).finally(() => clearTimeout(timeout))
    return () => {
      controller.abort()
      clearTimeout(timeout)
      observer.disconnect()
      doc.head.replaceChildren()
      doc.body.replaceChildren()
    }
  }, [settings, source, storageKey])

  return <Dialog title="Print list" close={close}>
    <div className="print-layout">
      <div className="print-controls">
        <label>Layout
          <select value={settings.layout} onChange={e => change(load(e.target.value))}>
            {layouts.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
          </select>
        </label>
        <div className="print-grid">
          {(Object.keys(labels) as (keyof typeof labels)[]).map(key =>
            <label key={key}>{labels[key]}
              <select value={settings[key]} onChange={e => change({ ...settings, [key]: e.target.value })}>
                {Object.entries(pageChoices[key]).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
              </select>
            </label>)}
        </div>
        {options.length > 0 && <fieldset><legend>Include in this layout</legend>
          {options.map(o => o.type === 'checkbox' ?
            <label key={o.id} className="print-check">
              <input type="checkbox" checked={settings.options[o.id] === true}
                onChange={e => option(o.id, e.target.checked)} />{o.title}
            </label> :
            <label key={o.id}>{o.title}
              <select value={String(settings.options[o.id])} onChange={e => option(o.id, e.target.value)}>
                {o.choices.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            </label>)}
        </fieldset>}
        <button className="text-button" onClick={() => change(printSettings(printing, layouts[0].id))}>
          <RotateCcw /> Restore defaults
        </button>
      </div>
      <div className="print-pane">
        <div className="print-viewport" ref={viewport}>
          <div className="print-paper">
            <iframe ref={frame} title="Print preview" tabIndex={-1} style={{ visibility: ready === settings ? 'visible' : 'hidden' }} />
          </div>
        </div>
        <Problem>{error}</Problem>
        {ready === settings && missingArtwork && <small role="alert">Some artwork could not load. Check the preview before printing.</small>}
        <small role="status">{ready === settings ? 'Continuous preview. Use Print / Save PDF below to check page breaks.' :
          !error && 'Preparing preview…'}</small>
      </div>
    </div>
    <div className="actions end">
      <button className="secondary" onClick={close}>Cancel</button>
      <button className="primary" disabled={ready !== settings} onClick={print}><Printer /> Print / Save PDF</button>
    </div>
  </Dialog>
}
