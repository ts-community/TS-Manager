import assert from 'node:assert/strict'
import test from 'node:test'
import { Collection, type ChatInputCommandInteraction } from 'discord.js'
import { staffChannels } from '../src/config/staffChannels'
import { interactionOptions } from './interactionOptions'

Object.assign(process.env, {
  TOKEN: 'fixture', MONGO_URL: 'mongodb://127.0.0.1:37191',
  GUILD_ID: staffChannels.guild, PREFIX: '!'
})

const { default: command } = await import('../src/commands/slash/admin/staff')
const { default: Guild } = await import('../src/models/Guild')
const { getGuildConfig, setGuildConfigCache } = await import('../src/services/guild')
const { hasPermission, staffRank } = await import('../src/services/permissions')

for (const adding of [true, false]) {
  test(`${adding ? 'añadir' : 'quitar'} un rol actualiza permisos y rango sin esperar a la caché`, async t => {
    const role = { id: 'new-staff', comparePositionTo: () => -1 }
    const previous = new Guild({ guildId: staffChannels.guild, staffRoleIds: adding ? ['existing'] : ['existing', role.id] })
    const config = new Guild({ guildId: staffChannels.guild, staffRoleIds: [...previous.staffRoleIds] })
    setGuildConfigCache(previous)
    assert.equal(await getGuildConfig(), previous)

    t.mock.method(Guild, 'findOne', async () => config)
    const save = t.mock.method(config, 'save', async () => config)
    let replied = false
    const interaction = {
      guild: { id: staffChannels.guild },
      options: interactionOptions({ accion: adding ? 'añadir' : 'quitar', rol: role }),
      deferReply: async () => {}, editReply: async () => { replied = true }
    } as unknown as ChatInputCommandInteraction

    await command.execute(interaction)
    assert.equal(save.mock.callCount(), 1)
    assert.equal(replied, true)
    assert.equal(await getGuildConfig(), config)
    assert.equal(config.staffRoleIds.includes(role.id), adding)
    assert.deepEqual([...previous.staffRoleIds], adding ? ['existing'] : ['existing', role.id])

    const permissionContext = { member: { permissions: '0', roles: [role.id] } } as Parameters<typeof hasPermission>[0]
    assert.equal(await hasPermission(permissionContext, 'staff'), adding)

    const member = { user: { bot: false }, roles: { cache: new Collection([[role.id, role]]) } }
    const guild = {
      id: staffChannels.guild,
      members: { fetch: async () => member },
      roles: { fetch: async () => new Collection([[process.env.PANEL_MIN_ROLE_ID || '1202685031219200040', {}]]) }
    }
    assert.deepEqual(await staffRank({ guild, user: { id: 'member' } } as Parameters<typeof staffRank>[0]), {
      staff: adding, instructor: false
    })
  })
}
