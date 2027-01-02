import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { ButtonStyle, ComponentType, type APIContainerComponent, type APIComponentInContainer } from 'discord.js'

const run = promisify(execFile)

// Los avisos los publica GitMaster con la cuenta de este bot. Los repositorios están junto al de TSManager en la VPS.
const REPOS = new Set(['TSManager', 'TS-API', 'TSFront-End', 'TS-Levelling'])
const HASH = /^[0-9a-f]{7,40}$/
const MAX_COMMITS = 10
const MAX_SUBJECT = 90
const MAX_TEXT = 3900 // Discord admite 4000 caracteres de texto por mensaje
const DETAILS_ID = 900

export interface CommitDetail { hash: string, subject: string, body: string }
export interface CommitsButton { repo: string, from: string, to: string, open: boolean }

export function parseCommitsButton(customId: string): CommitsButton | null {
  const [name, repo, from, to, action, ...rest] = customId.split(':')
  if (name !== 'commits' || rest.length || !REPOS.has(repo) || !HASH.test(from) || !HASH.test(to)) return null
  if (action !== 'open' && action !== 'close') return null
  return { repo, from, to, open: action === 'open' }
}

export function parseLog(output: string): CommitDetail[] {
  return output.split('\x1e').map(entry => entry.trim()).filter(Boolean).map(entry => {
    const [hash, subject = '', body = ''] = entry.split('\x1f')
    return { hash, subject, body: body.replace(/^(co-authored-by|signed-off-by):.*$/gim, '').replace(/\n{3,}/g, '\n\n').trim() }
  })
}

export async function readCommits({ repo, from, to }: CommitsButton, root = path.resolve('..')): Promise<CommitDetail[]> {
  const log = async (...extra: string[]) => parseLog((await run('git', [
    '-C', path.join(root, repo), 'log', `--max-count=${MAX_COMMITS}`, ...extra, '--format=%h%x1f%s%x1f%b%x1e', `${from}..${to}`, '--'
  ], { timeout: 2000, maxBuffer: 1024 * 1024 })).stdout)
  const commits = await log('--no-merges')
  return commits.length ? commits : log()
}

export function detailsText(commits: CommitDetail[], budget: number): string {
  const shown = commits.filter(commit => commit.body || commit.subject.length > MAX_SUBJECT)
  const text = ['### 📖 Mensajes completos', ...shown.map(({ hash, subject, body }) =>
    [`**\`${hash}\` ${subject.replace(/[\\`*_~|<>[\]]/g, '\\$&')}**`, ...(body ? body.split('\n').map(line => `> ${line}`) : [])].join('\n')
  )].join('\n')
  return text.length > budget ? text.slice(0, Math.max(0, budget - 1)) + '…' : text
}

/** Devuelve la misma tarjeta con los mensajes desplegados u ocultos y el botón cambiado */
export function toggleDetails(card: APIContainerComponent, button: CommitsButton, commits: CommitDetail[]): APIContainerComponent {
  const components = card.components.filter(component => component.id !== DETAILS_ID)
  const row = components.findIndex(component => component.type === ComponentType.ActionRow)
  const next: APIComponentInContainer = {
    type: ComponentType.ActionRow,
    components: [{
      type: ComponentType.Button,
      style: ButtonStyle.Secondary,
      label: button.open ? 'Ocultar mensajes' : 'Ver mensajes completos',
      emoji: { name: button.open ? '🔼' : '🔽' },
      custom_id: ['commits', button.repo, button.from, button.to, button.open ? 'close' : 'open'].join(':')
    }]
  }
  const used = components.reduce((total, component) => total + (component.type === ComponentType.TextDisplay ? component.content.length : 0), 0)
  const details: APIComponentInContainer[] = button.open
    ? [{ type: ComponentType.TextDisplay, id: DETAILS_ID, content: detailsText(commits, MAX_TEXT - used) }]
    : []
  components.splice(row, 1, ...details, next)
  return { ...card, components }
}
