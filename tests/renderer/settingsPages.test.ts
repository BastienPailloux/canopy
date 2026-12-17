import { describe, expect, it } from 'vitest'
import { resolvePage, settingsGroups } from '../../src/renderer/shell/settings/pages'

const APP = { label: 'Application', pages: [{ id: 'account', label: 'Compte Claude' }, { id: 'linear', label: 'Linear' }, { id: 'trusted', label: 'Dépôts approuvés' }] }

describe('settings pages', () => {
  it('without a repo, only the app pages', () => {
    expect(settingsGroups(null)).toEqual([APP])
  })

  it('with a repo, its pages under its folder name', () => {
    expect(settingsGroups('/Users/x/code/canopy')).toEqual([APP, {
      label: 'Dépôt', name: 'canopy', title: '/Users/x/code/canopy', pages: [{ id: 'tickets', label: 'Tickets' }, { id: 'launch', label: 'Tester la PR' }]
    }])
  })

  it('a repo page falls back to the first page once the repo is gone', () => {
    expect(resolvePage('launch', null)).toBe('account')
    expect(resolvePage('launch', '/r')).toBe('launch')
    expect(resolvePage('linear', null)).toBe('linear')
  })
})
