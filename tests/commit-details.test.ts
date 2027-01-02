import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { ContainerBuilder, type APIContainerComponent } from 'discord.js'
import { parseCommitsButton, readCommits, toggleDetails } from '../src/services/commitDetails'

const id = (action: string) => `commits:TS-API:aaaaaaa:bbbbbbb:${action}`
const card: APIContainerComponent = {
  type: 17, accent_color: 1,
  components: [
    { type: 10, id: 2, content: 'Título' },
    { type: 1, id: 3, components: [{ type: 2, style: 2, label: 'Ver mensajes completos', custom_id: id('open') }] },
    { type: 14, id: 5 },
    { type: 10, id: 6, content: 'Pie' }
  ]
}

test('solo acepta repositorios y hashes válidos', () => {
  assert.equal(parseCommitsButton(id('open'))?.open, true)
  for (const bad of ['commits:../x:aaaaaaa:bbbbbbb:open', 'commits:TS-API:--output=x:bbbbbbb:open', 'commits:TS-API:aaaaaaa:bbbbbbb:otro', id('open') + ':x']) {
    assert.equal(parseCommitsButton(bad), null, bad)
  }
})

test('despliega, no duplica y vuelve a ocultar', () => {
  const commits = [{ hash: 'bbbbbbb', subject: 'Arregla *algo*', body: 'Detalle uno\nDetalle dos' }, { hash: 'ccccccc', subject: 'Corto', body: '' }]
  const open = toggleDetails(card, parseCommitsButton(id('open'))!, commits)
  const text = JSON.stringify(open)
  assert.match(text, /> Detalle uno\\n> Detalle dos/)
  assert.doesNotMatch(text, /ccccccc/)
  assert.match(text, /Ocultar mensajes/)
  assert.equal(toggleDetails(open, parseCommitsButton(id('open'))!, commits).components.length, open.components.length)
  const closed = toggleDetails(open, parseCommitsButton(id('close'))!, [])
  assert.equal(closed.components.length, card.components.length)
  assert.doesNotMatch(JSON.stringify(closed), /Detalle/)
  new ContainerBuilder(open).toJSON()
  new ContainerBuilder(closed).toJSON()
})

test('no supera el límite de texto de Discord', () => {
  const open = toggleDetails(card, parseCommitsButton(id('open'))!, [{ hash: 'bbbbbbb', subject: 'x', body: 'largo '.repeat(2000) }])
  const total = open.components.reduce((sum, c) => sum + (c.type === 10 ? c.content.length : 0), 0)
  assert.ok(total <= 4000)
})

test('lee los mensajes de git y quita las firmas', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'commits-'))
  const dir = path.join(root, 'TS-API')
  fs.mkdirSync(dir)
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', ...args], { encoding: 'utf8' }).trim()
  try {
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'base')
    const from = git('rev-parse', 'HEAD')
    git('commit', '-q', '--allow-empty', '-m', 'Título', '-m', 'Línea uno\nLínea dos', '-m', 'Co-Authored-By: X <x@example.com>')
    const commits = await readCommits({ repo: 'TS-API', from, to: git('rev-parse', 'HEAD'), open: true }, root)
    assert.equal(commits.length, 1)
    assert.equal(commits[0].subject, 'Título')
    assert.equal(commits[0].body, 'Línea uno\nLínea dos')
  } finally {
    fs.rmSync(root, { recursive: true })
  }
})
