import test from 'node:test'
import assert from 'node:assert/strict'
import CommandCooldown from '../src/models/CommandCooldown'
import { releaseCommand, reserveCommand } from '../src/services/commandCooldown'

test('la reserva persistida permite un solo envío concurrente y solo su dueño puede liberarla', async t => {
  const store = new Map<string, { claimId: string; expiresAt: Date }>()
  t.mock.method(CommandCooldown, 'findOneAndUpdate', async (filter: any, update: any) => {
    const old = store.get(filter._id)
    if (old && old.expiresAt > filter.expiresAt.$lte) throw Object.assign(new Error('duplicate'), { code: 11000 })
    store.set(filter._id, update.$set)
    return {} as any
  })
  t.mock.method(CommandCooldown, 'findById', ((key: string) => ({ lean: async () => store.get(key) })) as any)
  t.mock.method(CommandCooldown, 'deleteOne', async (filter: any) => {
    if (store.get(filter._id)?.claimId === filter.claimId) store.delete(filter._id)
    return {} as any
  })
  const now = new Date('2027-01-02T12:00:00Z')
  const results = await Promise.all(['one', 'two'].map(id => reserveCommand('revivirchat:guild:channel', id, 86_400_000, now)))
  assert.equal(results.filter(result => result.allowed).length, 1)
  await releaseCommand('revivirchat:guild:channel', 'wrong-owner')
  assert.equal(store.size, 1)
  assert.equal((await reserveCommand('revivirchat:guild:channel', 'after-restart', 86_400_000, now)).allowed, false)
  const owner = store.get('revivirchat:guild:channel')!.claimId
  await releaseCommand('revivirchat:guild:channel', owner)
  assert.equal((await reserveCommand('revivirchat:guild:channel', 'retry', 86_400_000, now)).allowed, true)
  assert.equal((await reserveCommand('revivirchat:guild:channel', 'next-day', 86_400_000, new Date(now.getTime() + 86_400_001))).allowed, true)
})
