/**
 * Vite alias that points Monaco's import of its vendored DOMPurify copy at the
 * `dompurify` package, so the `overrides` entry in package.json reaches the
 * editor that ships. Monaco bundles an unmodified DOMPurify build and lags
 * behind its security releases.
 */
export const monacoDompurifyAlias = { find: /^\.\/dompurify\/dompurify\.js$/, replacement: 'dompurify' }
