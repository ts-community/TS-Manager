import test from 'node:test'
import assert from 'node:assert/strict'
import { MessageFlags } from 'discord.js'
import { staffChannels } from '../src/config/staffChannels'

test('la lista de asociaciones no avisa a nadie ni se recrea al cambiar de tamaño', async () => {
  Object.assign(process.env, { GUILD_ID: staffChannels.guild, PREFIX: '!', TOKEN: 'fixture', MONGO_URL: 'mongodb://127.0.0.1/x' })
  const { syncLiveThread } = await import('../src/services/asociaciones')
  const messages = new Map<string, any>()
  const payloads: any[] = []
  let next = 0, deleted = 0
  const thread = {
    isThread: () => true,
    messages: { fetch: async () => new Map(messages) },
    send: async (payload: any) => {
      payloads.push(payload)
      const id = String(++next)
      messages.set(id, { id, author: { id: 'bot' }, createdTimestamp: next, flags: payload.flags ?? 0,
        edit: async (p: any) => { payloads.push(p) }, delete: async () => { deleted++; messages.delete(id) } })
    }
  }
  const client: any = { user: { id: 'bot' }, channels: { fetch: async () => thread } }
  const group = (n: number): any => ({ staffId: String(n), nombre: 'Staff ' + n, items: [
    { servidor: 'S' + n, canalId: '9' + n, representanteId: '8' + n, renovacionDias: 7, nextRenovationDate: new Date(2030, 0, 1), emoji: null }] })
  const sections = () => [...messages.values()].filter(m => m.flags === MessageFlags.IsComponentsV2).length

  await syncLiveThread(client, [group(1), group(2)])
  const base = sections(), first = [...messages.keys()]
  assert.ok(base >= 2)

  await syncLiveThread(client, [group(1), group(2), group(3)])
  assert.equal(sections(), base + 1)
  assert.equal(deleted, 0)
  assert.deepEqual([...messages.keys()].slice(0, first.length), first)

  await syncLiveThread(client, [group(1), group(2)])
  assert.deepEqual([...messages.keys()], first)
  assert.equal(deleted, 1)

  const before = payloads.length
  await syncLiveThread(client, [group(1), group(2)])
  assert.ok(payloads.length - before <= 1) // como mucho, la hora del resumen
  for (const payload of payloads) assert.deepEqual(payload.allowedMentions, { parse: [] })
})
