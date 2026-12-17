/** The message of an IPC rejection, without Electron's « Error invoking remote method » wrapper. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(e))
