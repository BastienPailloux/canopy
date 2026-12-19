import { git } from './exec'

/*
 * A fetch the user did not type: of the base branch in the background (deps), of a PR to review. It must neither hang
 * on a prompt nor run a command the repo's own config names.
 */

/** Never prompts (credentials, host keys): an unattended fetch must fail rather than hang. */
export const FETCH_ENV = {
  GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
  GIT_ASKPASS: '/usr/bin/false', SSH_ASKPASS: '/usr/bin/false',
  // Wins over every protocol.*.allow in config, and children inherit it.
  GIT_ALLOW_PROTOCOL: 'https:ssh:git:file'
}
/** Only the plain transports: `ext::` and the like would run a command named by the remote URL. */
const FETCH_PROTOCOLS = ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', '-c', 'protocol.git.allow=always', '-c', 'protocol.file.allow=always']
/**
 * An allowlist, not a denylist: git has too many settings that run a command or reroute a fetch
 * (credential helpers, proxies, uploadpack, alternateRefsCommand, protocol.*.allow, includes...) to name them all.
 * Any repo-local key outside this list skips the fetch. Keys are lowercase here, as `git config --list` prints
 * the section and variable names (the subsection keeps its case, hence `.+`).
 */
const SAFE_LOCAL_KEYS = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|quotepath|sparsecheckout|sparsecheckoutcone)$/,
  /^extensions\.(worktreeconfig|objectformat|refstorage|partialclone)$/,
  /^remote\..+\.(url|pushurl|fetch|tagopt|prune|mirror|promisor|partialclonefilter)$/,
  /^branch\..+\.(remote|merge|rebase|pushremote|description|vscode-merge-base|github-pr-owner-number)$/,
  /^(user|pull|color|lfs|maintenance)\./,
  /^push\.(default|autosetupremote|followtags)$/,
  /^init\.defaultbranch$/,
  // Fetch runs no filter, and the untrusted git() blanks them anyway.
  /^filter\.lfs\.(clean|smudge|process|required)$/,
  /^submodule\..+\.(url|active)$/,
  /^gc\.auto$/,
  /^rerere\.enabled$/,
  /^merge\.(ff|conflictstyle)$/,
  // Included files report as local, so their keys are checked too.
  /^(include|includeif\..+)\.path$/,
  // Written by `git init` here and by many setups; fetch never signs.
  /^commit\.gpgsign$/
]
const OWN_SCOPES = new Set(['local', 'worktree'])

/** The repo's own (local and worktree scope) config keys. Reads no object. */
export async function localConfig(root: string): Promise<{ key: string }[]> {
  const out = await git(root, ['config', '--list', '--show-scope', '--name-only', '-z'], { okCodes: [1] })
  const fields = out.split('\0')
  const entries: { key: string }[] = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (OWN_SCOPES.has(fields[i])) entries.push({ key: fields[i + 1] })
  }
  return entries
}

export function hasUnknownLocalConfig(config: { key: string }[]): boolean {
  return config.some(({ key }) => !SAFE_LOCAL_KEYS.some((re) => re.test(key.toLowerCase())))
}

/**
 * Any read of a missing object would fetch it from the promisor remote, running the repo's own config.
 * GIT_NO_LAZY_FETCH forbids that only from git 2.45: older git (Apple's) ignores it, so such a repo is never read.
 * Presence, not value: git reads any non-zero int as true, and a partialclonefilter alone makes a promisor remote.
 */
export function isPartialClone(config: { key: string }[]): boolean {
  return config.some(({ key }) => {
    const k = key.toLowerCase()
    return k === 'extensions.partialclone' || (k.startsWith('remote.') && (k.endsWith('.promisor') || k.endsWith('.partialclonefilter')))
  })
}

/**
 * `git fetch` of `refspecs` from `remote` (a configured remote's name, never a URL or a flag): plain transports only,
 * no tags, no submodules, no maintenance, no FETCH_HEAD.
 */
export const fetchArgs = (refspecs: string[], remote = 'origin'): string[] =>
  [...FETCH_PROTOCOLS, 'fetch', '--quiet', '--no-tags', '--refmap=', '--no-recurse-submodules', '--no-auto-maintenance', '--no-write-fetch-head', '--upload-pack=git-upload-pack', remote, ...refspecs]
