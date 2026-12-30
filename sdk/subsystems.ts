import type { Rules, Subsystem } from './index.ts'

// Shared by the packer and the browser. The host never infers a mode from a saved document.
export function subsystemChoices(rules: Rules): readonly Subsystem[] {
  const choices = rules.subsystems
  if (choices === undefined) return []
  if (!Array.isArray(choices) || !choices.length) throw new Error('Expected a nonempty list of subsystems.')
  const ids = new Set<string>()
  for (const choice of choices) {
    if (!choice || typeof choice.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(choice.id) ||
        ids.has(choice.id) || typeof choice.title !== 'string' || !choice.title.trim() ||
        /\p{Cc}/u.test(choice.title)) throw new Error('Invalid subsystem title or duplicate or invalid ID.')
    ids.add(choice.id)
    if (choice.card !== undefined && (typeof choice.card !== 'string' ||
        !/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|avif|svg)$/.test(choice.card))) {
      throw new Error('Invalid subsystem card path.')
    }
  }
  return choices
}
