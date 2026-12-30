// Only Dependabot's exact wording, with a plain version: the result is written back as the PR title.
const SDK_BUMP = /^chore\(deps\): Bump @anthropic-ai\/claude-agent-sdk from \S+ to (\d+\.\d+\.\d+)$/

/**
 * New Claude models ship inside the SDK's embedded Claude Code, so its bumps must reach users.
 * Dependabot titles them `chore(deps)`, which triggers no release: returns the `fix` title to give
 * the PR instead (it becomes the squash commit), or null for any other title.
 */
export function sdkPrTitle(title: string): string | null {
  const version = SDK_BUMP.exec(title)?.[1]
  return version ? `fix(sessions): update the Claude Agent SDK to ${version} for the latest models` : null
}
