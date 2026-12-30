import { Check, Monitor } from 'lucide-react'
import type { Theme } from '../../sdk/index.ts'
import { Dialog } from './ui.tsx'

export type Preference = Theme | 'system'
export const themeNames = { light: 'Ivory', dark: 'Umber', system: 'System' }

export function ThemePicker({ value, preview, apply, close }: {
  value: Preference; preview: (mode: Preference) => void; apply: () => void; close: () => void
}) {
  return <Dialog title="Choose a theme" close={close}>
    <fieldset className="theme-picker" aria-label="Appearance">
      {(['light', 'dark'] as const).map(mode =>
        <label className="theme-sample" data-sample={mode} key={mode}>
          <input type="radio" name="appearance" value={mode} checked={value === mode}
            onChange={() => preview(mode)} />
          <span className="theme-check"><Check /></span>
          <span className="theme-emblem" aria-hidden="true" />
          <span className="theme-name">{themeNames[mode]}</span>
          <span className="theme-tone">{mode} parchment</span>
        </label>
      )}
      <label className="theme-system">
        <input type="radio" name="appearance" value="system" checked={value === 'system'}
          onChange={() => preview('system')} />
        <Monitor /> Follow system appearance
        <span className="theme-check"><Check /></span>
      </label>
    </fieldset>
    <div className="actions end">
      <button className="secondary" onClick={close}>Cancel</button>
      <button className="primary" onClick={apply}>Apply theme</button>
    </div>
  </Dialog>
}
