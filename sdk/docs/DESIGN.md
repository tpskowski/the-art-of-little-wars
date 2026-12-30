# Designing a module editor

Choose a representative player task before drawing the editor. Document how a player finds a choice, compares its cost, adds it, locates a restriction and fixes it. Test the longest labels, largest realistic force and an empty list.

- Keep game terminology and visual identity. Let the shell provide navigation, save state, history and account controls. Use the [session lifecycle and theme variables](../README.md#editor-lifecycle).
- Use semantic controls with accessible names. Show visible keyboard focus and errors in text. Keep focus and scroll stable when the host acknowledges a save. Implement focus(target) when findings point into nested selections.
- Test narrow and wide viewports, light and dark themes, keyboard-only editing, zoom, and touch. Avoid making hover or color the only way to retrieve information. Check text contrast and overflow with actual content.
- Use release-local imagery and fonts. Check a prefixed host path. Review attribution and fallbacks for unavailable assets.
- When offering print, render the full roster from any editor state. Hide controls, avoid clipped columns and check page breaks, grayscale and blank sections. Advertise only supported capabilities.

Record viewport sizes, example documents, screenshots or observations and known differences in verification notes. A DOM test alone cannot establish visual fidelity.
