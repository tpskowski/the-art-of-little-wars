/** @type {import('alw-sdk').UI['mount']} */
export function mount(root, session) {
  const label = document.createElement('label')
  label.textContent = 'Force name'
  const input = document.createElement('input')
  input.maxLength = 100
  label.append(input)
  root.append(label)
  let current = session.snapshot.document
  input.value = String(current.name)
  const edit = () => session.change({ ...current, name: input.value })
  input.addEventListener('input', edit)
  return {
    update(snapshot) {
      current = snapshot.document
      if (input.value !== current.name) input.value = String(current.name)
    },
    focus(target) { if (target === 'name') input.focus() },
    dispose() {
      input.removeEventListener('input', edit)
      label.remove()
    },
  }
}
