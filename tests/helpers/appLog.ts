import type { ElectronApplication, Page, TestInfo } from '@playwright/test'
import { writeFile } from 'node:fs/promises'

/** Longest payload kept per line: a transcript event can be large, its start is enough to follow the flow. */
const MAX_PAYLOAD = 300

/**
 * Journal of what the app did during an E2E test, attached to the report when the test fails:
 * main process console and stderr, renderer console and errors, IPC calls from the renderer
 * (channel, duration, outcome) and events pushed to it. A Playwright trace only holds the test's
 * own steps, which says nothing about where the app stalled. Spans several launches of one test.
 */
export function createAppLog(): { watch(app: ElectronApplication, page: Page): Promise<void>; attachOnFailure(info: TestInfo): Promise<void> } {
  let lines: string[] = []
  let start = Date.now()
  const add = (source: string, text: string): void => { lines.push(`+${String(Date.now() - start).padStart(6)}ms [${source}] ${text.trimEnd()}`) }

  return {
    async watch(app, page) {
      // Not stdout: the main console already comes through `console` below, stdout would repeat every line.
      app.process().stderr?.on('data', (d: Buffer) => add('main:stderr', d.toString()))
      app.on('console', (m) => add(`main:${m.type()}`, m.text()))
      page.on('console', (m) => add(`renderer:${m.type()}`, m.text()))
      page.on('pageerror', (e) => add('renderer:error', e.stack ?? e.message))
      // Logged by the main process itself, so the lines come back through its console above.
      await app.evaluate(({ BrowserWindow, ipcMain }, max) => {
        const cut = (v: unknown): string => { const s = JSON.stringify(v) ?? String(v); return s.length > max ? `${s.slice(0, max)}…` : s }
        for (const w of BrowserWindow.getAllWindows()) {
          const send = w.webContents.send.bind(w.webContents)
          w.webContents.send = (channel: string, ...args: unknown[]) => {
            console.log(`ipc→renderer ${channel} ${cut(args)}`)
            send(channel, ...args)
          }
        }
        // Electron keeps `invoke` handlers in this private map: wrapped when present, skipped otherwise.
        const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
        if (!(handlers instanceof Map)) { console.log('ipc←renderer: invoke handlers not reachable'); return }
        for (const [channel, handler] of handlers) {
          handlers.set(channel, async (event: unknown, ...args: unknown[]) => {
            const t0 = Date.now()
            console.log(`ipc←renderer ${channel} ${cut(args)}`)
            try {
              const result = await handler(event, ...args)
              console.log(`ipc←renderer ${channel} ok ${Date.now() - t0}ms ${cut(result)}`)
              return result
            } catch (e) {
              console.log(`ipc←renderer ${channel} threw ${Date.now() - t0}ms ${String(e)}`)
              throw e
            }
          })
        }
      }, MAX_PAYLOAD)
      add('log', 'watching')
    },

    async attachOnFailure(info) {
      if (info.status !== info.expectedStatus) {
        // A file in the test's output dir: the `list` reporter keeps no `body` attachment, CI uploads test-results/.
        const path = info.outputPath('app-log.txt')
        await writeFile(path, lines.join('\n') + '\n')
        await info.attach('app-log', { path, contentType: 'text/plain' })
      }
      lines = []
      start = Date.now()
    }
  }
}
