import { sameRepo, type ReviewQueueItem, type ReviewQueuePr } from '../../shared/reviewQueue'
import { git } from '../git/exec'

export interface RepoSlug { owner: string; name: string }

/** A repo open in Canopy (its main checkout) and the GitHub repos its remotes point to. */
export interface LocalRepo { repo: string; remotes: RepoSlug[] }

// scp-like (`git@github.com:o/n`, user optional) or URL (`https://`, `ssh://`, `git://`, user and port allowed).
// `ssh.github.com` is GitHub's ssh over 443. An alias of ~/.ssh/config (`github-work:o/n`) is not recognised: its PRs show « non ouverte ».
const SCP = /^(?:[^@/\s]+@)?(?:ssh\.)?github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i
const URL_FORM = /^(?:https?|ssh|git):\/\/(?:[^@/\s]+@)?(?:ssh\.)?github\.com(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i

/** The GitHub repo a remote URL points to; null for another host or a local path. */
export function parseGithubRemote(url: string): RepoSlug | null {
  const m = SCP.exec(url) ?? URL_FORM.exec(url)
  return m ? { owner: m[1], name: m[2] } : null
}

/** The GitHub repos of every remote of `repo`, in git's order. Never runs the repo's hooks or filters. */
export async function githubRemotes(repo: string): Promise<RepoSlug[]> {
  // exit 1: no remote at all
  const out = await git(repo, ['config', '--get-regexp', '^remote\\..*\\.url$'], { okCodes: [1] })
  return out.split('\n').flatMap((line) => {
    const url = line.slice(line.indexOf(' ') + 1).trim()
    const slug = line.includes(' ') ? parseGithubRemote(url) : null
    return slug ? [slug] : []
  })
}

/** The name of the first remote of `repo` pointing to the GitHub repo `slug`; null when none does. */
export async function remoteNameFor(repo: string, slug: RepoSlug): Promise<string | null> {
  const out = await git(repo, ['config', '--get-regexp', '^remote\\..*\\.url$'], { okCodes: [1] })
  for (const line of out.split('\n')) {
    const sp = line.indexOf(' ')
    const remote = parseGithubRemote(sp < 0 ? '' : line.slice(sp + 1).trim())
    if (remote && sameRepo(remote, slug)) return line.slice('remote.'.length, sp - '.url'.length)
  }
  return null
}

/** Each PR with the first open repo (in `locals`' order) whose remotes include its base; null when none does. */
export function attachRepos(prs: ReviewQueuePr[], locals: LocalRepo[]): ReviewQueueItem[] {
  return prs.map((pr) => ({ ...pr, repo: locals.find((l) => l.remotes.some((r) => sameRepo(r, pr)))?.repo ?? null }))
}

/** Every repo of `repos` (main checkouts, most recent first) with its GitHub remotes; one that cannot be read has none. */
export function localRepos(repos: string[]): Promise<LocalRepo[]> {
  return Promise.all([...new Set(repos)].map(async (repo) => ({ repo, remotes: await githubRemotes(repo).catch((): RepoSlug[] => []) })))
}
