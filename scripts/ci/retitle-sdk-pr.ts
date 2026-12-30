import { appendFileSync } from 'node:fs'
import { sdkPrTitle } from './sdkPrTitle.ts'

// The title comes through the environment, never interpolated in the workflow script (injection).
const title = sdkPrTitle(process.env.PR_TITLE ?? '')
if (title && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `title=${title}\n`)
console.log(title ? `Nouveau titre : ${title}` : 'Titre inchangé.')
