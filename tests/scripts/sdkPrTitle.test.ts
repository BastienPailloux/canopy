import { describe, expect, it } from 'vitest'
import { sdkPrTitle } from '../../scripts/ci/sdkPrTitle.ts'
import { checkPrTitle } from '../../scripts/ci/prTitle.ts'
import { parseCommit } from '../../scripts/release/versioning.ts'

describe('sdkPrTitle', () => {
  it('turns a Dependabot bump of the Claude SDK into a fix', () => {
    expect(sdkPrTitle('chore(deps): Bump @anthropic-ai/claude-agent-sdk from 0.3.350 to 0.3.358'))
      .toBe('fix(sessions): update the Claude Agent SDK to 0.3.358 for the latest models')
  })

  it('gives a valid title that triggers a release', () => {
    const title = sdkPrTitle('chore(deps): Bump @anthropic-ai/claude-agent-sdk from 0.3.350 to 0.3.358')!
    expect(checkPrTitle(title)).toBeNull()
    expect(parseCommit({ subject: title, body: '' })?.type).toBe('fix')
  })

  it.each([
    'chore(deps): Bump @modelcontextprotocol/sdk from 1.32.2 to 1.32.3',
    'chore(deps): Bump @anthropic-ai/claude-agent-sdk-darwin-arm64 from 0.3.350 to 0.3.358',
    'chore(deps-dev): Bump the dev-dependencies group with 3 updates',
    'fix(sessions): update the Claude Agent SDK to 0.3.358 for the latest models',
    'chore(deps): Bump @anthropic-ai/claude-agent-sdk from 0.3.350 to 0.3.358; rm -rf /'
  ])('leaves %s alone', (title) => {
    expect(sdkPrTitle(title)).toBeNull()
  })
})
