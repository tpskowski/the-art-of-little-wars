// Keep the host controls in React's light DOM. Older editors can replace the
// entire rail while rendering, so only the projection slot lives in their tree.
export function mountEditorFooter(shadow: ShadowRoot, root: HTMLElement) {
  const slot = document.createElement('slot')
  slot.name = 'editor-footer'
  const style = document.createElement('style')
  style.textContent = `
    slot[name="editor-footer"] {
      display: block;
      position: sticky;
      bottom: 0;
      z-index: 2;
      margin-top: auto;
      flex: none;
      background: var(--surface, var(--paper-raised));
    }
    @media (min-width: 941px) {
      .hh-editor:not([data-layout=columns]) #sidebar:has(> slot[name="editor-footer"]) {
        display: flex;
        flex-direction: column;
        min-height: calc(100dvh - 59px);
        max-height: calc(100dvh - 59px);
        padding-bottom: 0;
      }
      #sidebar:has(> slot[name="editor-footer"]) > section { flex: none; }
    }
    @media print { slot[name="editor-footer"] { display: none; } }
  `
  shadow.append(style)

  function place() {
    // Horizontal outlines and collapsed panels don't have space for a footer.
    const rail = Array.from(root.querySelectorAll<HTMLElement>(
      'aside#sidebar, aside.outline, aside.catalog-panel, .columns > .panel, div:has(+ aside[aria-label="Ship details"])'
    )).find(node => {
      const box = node.getBoundingClientRect()
      const parent = node.parentElement!.getBoundingClientRect()
      return box.width > 0 && box.width < parent.width * .8 && box.left < parent.left + parent.width * .1
    })
    const target = rail ?? shadow
    if (slot.parentNode !== target || slot !== target.lastElementChild) target.append(slot)
  }

  const changes = new MutationObserver(place)
  changes.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-layout', 'class'] })
  const resize = new ResizeObserver(place)
  resize.observe(root)
  place()
  return () => {
    changes.disconnect()
    resize.disconnect()
    slot.remove()
    style.remove()
  }
}
