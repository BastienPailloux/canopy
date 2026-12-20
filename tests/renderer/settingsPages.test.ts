import { describe, expect, it } from 'vitest'
import { leaveNow, resolvePage, settingsGroups } from '../../src/renderer/shell/settings/pages'

const APP = { label: 'Application', pages: [{ id: 'account', label: 'Compte Claude' }, { id: 'linear', label: 'Linear' }, { id: 'trusted', label: 'Dépôts approuvés' }, { id: 'workflows', label: 'Workflows' }] }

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

describe('leaving a settings page', () => {
  it('goes at once without edits, asks with some', () => {
    expect(leaveNow(false, { kind: 'close' }, 'launch')).toBe(true)
    expect(leaveNow(true, { kind: 'close' }, 'launch')).toBe(false)
    expect(leaveNow(true, { kind: 'page', page: 'linear' }, 'launch')).toBe(false)
  })

  it('the page already shown is no leaving', () => {
    expect(leaveNow(true, { kind: 'page', page: 'launch' }, 'launch')).toBe(true)
  })
})
