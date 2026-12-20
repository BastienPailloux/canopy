import { expect, it } from 'vitest'
import { HELP_GROUPS } from '../../src/renderer/shell/ShortcutHelp'
import { SHORTCUTS } from '../../src/shared/shortcuts'

it('the help lists every shortcut of the menu, once', () => {
  const listed = HELP_GROUPS.flatMap((g) => g.ids)
  expect([...listed].sort()).toEqual(SHORTCUTS.map((s) => s.id).sort())
})
