/** @type {import('alw-sdk').UI['mount']} */
export function mount(root, session) {
  const label = document.createElement('label')
  label.textContent = 'Force name'
  const input = document.createElement('input')
  input.maxLength = 100
  label.append(input)
  root.append(label)
  const fallback = document.createElement('h1')
  fallback.className = 'print-title'
  fallback.textContent = session.snapshot.report.summary.name
  root.append(fallback)
  let current = session.snapshot.document
  input.value = String(current.name)
  const edit = () => session.change({ ...current, name: input.value })
  input.addEventListener('input', edit)
  return {
    update(snapshot) {
      fallback.textContent = snapshot.report.summary.name
      current = snapshot.document
      if (input.value !== current.name) input.value = String(current.name)
    },
    focus(target) { if (target === 'name') input.focus() },
    dispose() {
      input.removeEventListener('input', edit)
      label.remove()
      fallback.remove()
    },
  }
}

/** @type {import('alw-sdk').Printing} */
export const printing = {
  layouts: [{ id: 'roster', title: 'Roster' }],
  options: [{ id: 'findings', title: 'Include rule findings', type: 'checkbox', default: false }],
  render(root, { report }, { options }) {
    const doc = root.ownerDocument
    const header = doc.createElement('header')
    header.className = 'alw-print-header'
    const title = doc.createElement('h1')
    title.textContent = report.summary.name
    header.append(title)
    root.append(header)
    // Add the game's selections here using snapshot.document and the release catalog.
    if (options.findings && report.findings.length) {
      const section = doc.createElement('section')
      section.className = 'alw-print-section'
      const heading = doc.createElement('h2')
      heading.textContent = 'Rule findings'
      section.append(heading)
      for (const finding of report.findings) {
        const line = doc.createElement('p')
        line.textContent = finding.message
        section.append(line)
      }
      root.append(section)
    }
  },
}
