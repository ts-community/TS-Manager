import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import { Client, Guild as DiscordGuild, GuildMember, Collection, ChannelType } from 'discord.js'
import { staffChannels } from '../src/config/staffChannels'
import { interactionOptions, subcommandOptions } from './interactionOptions'

Object.assign(process.env, { TOKEN: 'fixture', MONGO_URL: 'mongodb://127.0.0.1:37191', GUILD_ID: staffChannels.guild, PREFIX: '!', BRAWL_STARS_API_TOKEN: '', INTERNAL_API_KEY: '' })
const { default: GuildModel } = await import('../src/models/Guild')
const { setGuildConfigCache } = await import('../src/services/guild')
const { hasPermission, staffRank } = await import('../src/services/permissions')
const { clubRoleIssue } = await import('../src/services/roleSafety')
const { parseSpainDateTime, getSpainParts } = await import('../src/utils/datetime')
const inventory: Array<{ permission: string; command: any }> = []
for (const permission of ['admin', 'staff', 'member']) {
  const dir = new URL(`../src/commands/slash/${permission}/`, import.meta.url)
  for (const file of await fs.readdir(dir)) {
    if (!file.endsWith('.ts')) continue
    inventory.push({ permission, command: (await import(new URL(file, dir).href)).default })
  }
}
const command = (name: string) => inventory.find(entry => entry.command.data.name === name)!.command

test('administración usa accion y asociaciones/encuestas tienen subcomandos con sus propios campos', () => {
  assert.equal(inventory.length, 15)
  assert.equal(inventory.some(entry => entry.command.data.name === 'tickets'), false)
  assert.equal(inventory.some(entry => entry.command.data.name === 'agenda'), false)
  assert.equal(inventory.some(entry => entry.command.data.name === 'enviarguia'), false)
  assert.equal(inventory.find(entry => entry.command.data.name === 'boosters')?.permission, 'admin')
  for (const { command: item } of inventory) {
    const json = item.data.toJSON()
    const options = json.options ?? []
    assert.ok(options.length <= 25, json.name)
    assert.equal(new Set(options.map((option: any) => option.name)).size, options.length)
    if (['asociaciones', 'encuestas'].includes(json.name)) {
      assert.ok(options.every((option: any) => option.type === 1), json.name)
      assert.equal(options.some((option: any) => option.name === 'accion'), false)
      if (json.name === 'asociaciones') {
        assert.deepEqual(options.map((option: any) => option.name), ['ver', 'crear', 'editar', 'quitar'])
        const edit = options.find((option: any) => option.name === 'editar')
        assert.equal(edit.options.find((field: any) => field.name === 'asociacion').required, true)
        assert.equal(edit.options.find((field: any) => field.name === 'nombre').max_length, 64)
      }
      continue
    }
    assert.ok(options.every((option: any) => option.type !== 1 && option.type !== 2), json.name)
    if (['ping', 'valoraciones', 'revivirchat'].includes(json.name)) continue
    assert.equal(options[0].name, 'accion', json.name)
    assert.ok(options[0].choices.length > 1, json.name)
    assert.ok(options.every((option: any) => !option.required), json.name)
  }
})

test('la acción valida campos obligatorios e incompatibles antes de cualquier efecto', async () => {
  let response = ''
  const interaction = (values: Record<string, unknown>) => ({
    options: interactionOptions(values), reply: async (data: any) => { response = data.content }
  })
  await command('staff').execute(interaction({ accion: 'añadir' }), {})
  assert.match(response, /rol/)
  await command('boosters').execute(interaction({ accion: 'ver', nombre: 'No corresponde' }), {})
  assert.match(response, /no utiliza.*nombre/)
})

test('@everyone no concede staff aunque exista una configuración antigua incorrecta', async t => {
  const client = new Client({ intents: [] })
  t.after(() => client.destroy())
  const guild = new (DiscordGuild as any)(client, { id: staffChannels.guild, name: 'Fixture', owner_id: '999999999999999999',
    roles: [{ id: staffChannels.guild, name: '@everyone', permissions: '0', position: 0, color: 0, hoist: false, managed: false, mentionable: false, flags: 0 }] })
  const member = new (GuildMember as any)(client, { user: { id: '111111111111111111', username: 'fixture', discriminator: '0', avatar: null }, roles: [], joined_at: new Date().toISOString(), flags: 0 }, guild)
  setGuildConfigCache(new GuildModel({ guildId: guild.id, staffRoleIds: [guild.id] }))
  assert.equal(member.roles.cache.has(guild.id), true)
  assert.equal(await hasPermission({ member }, 'staff'), false)
  assert.equal(await hasPermission({ guild, member: { permissions: '0', roles: [guild.id] } } as any, 'staff'), false)
})

test('staff rechaza guardar @everyone sin modificar la configuración', async t => {
  const config = new GuildModel({ guildId: staffChannels.guild })
  t.mock.method(GuildModel, 'findOne', async () => config)
  const save = t.mock.method(config, 'save', async () => config)
  let response = ''
  await command('staff').execute({
    guild: { id: staffChannels.guild }, options: interactionOptions({ accion: 'añadir', rol: { id: staffChannels.guild } }),
    deferReply: async () => {}, editReply: async (data: any) => { response = data.embeds[0].data.description }
  }, {})
  assert.match(response, /@everyone/)
  assert.equal(save.mock.callCount(), 0)
  assert.equal(config.staffRoleIds.length, 0)
})

test('los roles automáticos de club rechazan permisos, staff, administrados y jerarquía incorrecta', () => {
  const guild = { id: staffChannels.guild } as any
  const role = { id: 'club', managed: false, editable: true, permissions: { bitfield: 0n } } as any
  assert.equal(clubRoleIssue(role, guild, []), null)
  assert.match(clubRoleIssue({ ...role, id: guild.id }, guild, [])!, /@everyone/)
  assert.match(clubRoleIssue(role, guild, ['club'])!, /staff/)
  assert.match(clubRoleIssue({ ...role, permissions: { bitfield: 8n } }, guild, [])!, /sin permisos/)
  assert.match(clubRoleIssue({ ...role, managed: true }, guild, [])!, /administrado/)
  assert.match(clubRoleIssue({ ...role, editable: false }, guild, [])!, /debajo/)
})

test('clubes añadir respeta el rol seleccionado y reconoce la interacción antes de consultar MongoDB', async t => {
  const config = new GuildModel({ guildId: staffChannels.guild })
  let acknowledged = false
  t.mock.method(GuildModel, 'findOne', async () => { assert.equal(acknowledged, true); return config })
  t.mock.method(config, 'save', async () => config)
  const role = { id: 'selected-club', managed: false, editable: true, permissions: { bitfield: 0n } }
  await command('clubes').execute({
    guild: { id: staffChannels.guild, members: { fetchMe: async () => ({}) }, roles: { fetch: async () => role } },
    options: interactionOptions({ accion: 'añadir', tag: '#2PP', rol: role }),
    deferReply: async () => { acknowledged = true }, editReply: async () => {}
  }, {})
  assert.equal((config.clubTags[0] as any).roleId, role.id)
})

test('autocompletar también comprueba permisos antes de consultar datos', async () => {
  const { default: autocomplete } = await import('../src/events/interactionCreate/autocomplete')
  let responded = false
  await autocomplete.execute({
    isAutocomplete: () => true, commandName: 'clubes', member: { permissions: '0', roles: [] },
    respond: async (data: unknown[]) => { assert.deepEqual(data, []); responded = true }
  } as any, { slashCommands: new Map([['clubes', { permission: 'admin', autocomplete: () => { throw new Error('No debe ejecutarse') } }]]) } as any)
  assert.equal(responded, true)
})

test('enviar una nota revalida el rango aunque el formulario se hubiera abierto antes', async () => {
  setGuildConfigCache(new GuildModel({ guildId: staffChannels.guild }))
  const { default: modal } = await import('../src/interactions/modals/staff-note')
  let response = ''
  await modal.execute({
    guild: { id: staffChannels.guild, members: { fetch: async () => ({ user: { bot: false }, roles: { cache: new Collection() } }) }, roles: { fetch: async () => new Collection() } },
    user: { id: 'former-staff' }, deferReply: async () => {}, editReply: async (value: string) => { response = value }
  } as any)
  assert.match(response, /Instructor/)
})

for (const duplicate of [true, false]) {
  test(`crear asociación ${duplicate ? 'no crea canal para un duplicado' : 'deshace el canal si falla MongoDB'}`, async t => {
    const { default: Asociacion } = await import('../src/models/Asociacion')
    const floorId = process.env.PANEL_MIN_ROLE_ID || '1202685031219200040'
    const floor = { id: floorId, comparePositionTo: () => 0 }
    setGuildConfigCache(new GuildModel({ guildId: staffChannels.guild, staffRoleIds: [floorId] }))
    const created = { id: 'new-channel', lockPermissions: async () => {}, delete: async () => {}, messages: { fetch: async () => new Collection() } }
    const remove = t.mock.method(created, 'delete', async () => {})
    const channels = { fetch: async () => ({ id: 'category', type: ChannelType.GuildCategory }), create: async () => created }
    const createChannel = t.mock.method(channels, 'create', async () => created)
    t.mock.method(Asociacion, 'findOne', async () => duplicate ? ({ servidor: 'Atlas' } as any) : null)
    t.mock.method(Asociacion, 'create', async () => { throw new Error('Mongo unavailable') })
    const i = {
      guild: { id: staffChannels.guild, channels, members: { fetch: async () => ({ user: { bot: false }, roles: { cache: new Collection([[floorId, floor]]) } }) }, roles: { fetch: async () => new Collection([[floorId, floor]]) } },
      user: { id: 'instructor' }, options: subcommandOptions('crear', { representante: { id: 'representative', bot: false }, dias: 7, emoji: '🤝', nombre: 'Atlas' }),
      deferReply: async () => {}, editReply: async () => {}
    }
    if (duplicate) await command('asociaciones').execute(i, {})
    else await assert.rejects(command('asociaciones').execute(i, {}), /Mongo unavailable/)
    assert.equal(createChannel.mock.callCount(), duplicate ? 0 : 1)
    assert.equal(remove.mock.callCount(), duplicate ? 0 : 1)
  })
}

test('las fechas breves respetan Madrid y rechazan fechas y horas inexistentes', () => {
  assert.deepEqual(getSpainParts(parseSpainDateTime('15/07/2027', '20:30')), { year: 2027, month: 7, day: 15, hour: 20, minute: 30, second: 0 })
  assert.throws(() => parseSpainDateTime('31/02/2027', '20:30'), /no existe/)
  assert.throws(() => parseSpainDateTime('28/03/2027', '02:30'), /no existe/)
  assert.throws(() => parseSpainDateTime('15/07/2027', '24:10'), /no es válida/)
  assert.throws(() => parseSpainDateTime('15-07-2027', '20:30'), /DD\/MM/)
})

test('el rango Instructor sigue derivando de un rol de staff registrado', async () => {
  const floor = process.env.PANEL_MIN_ROLE_ID || '1202685031219200040'
  setGuildConfigCache(new GuildModel({ guildId: staffChannels.guild, staffRoleIds: [] }))
  const role = { id: floor, comparePositionTo: () => 0 }
  const guild = { id: staffChannels.guild, members: { fetch: async () => ({ user: { bot: false }, roles: { cache: new Collection([[floor, role]]) } }) }, roles: { fetch: async () => new Collection([[floor, role]]) } }
  assert.deepEqual(await staffRank({ guild, user: { id: 'member' } } as any), { staff: false, instructor: false })
})

test('una confirmación de ticket antigua no guarda el cierre ni elimina el canal', async t => {
  const { default: Ticket } = await import('../src/models/Ticket')
  const { confirmServiceTicketClose } = await import('../src/services/tickets')
  const ticket = new Ticket({ guildId: staffChannels.guild, channelId: 'ticket-channel', userId: 'client', service: 'discord', number: 1, status: 'solicitado' })
  t.mock.method(Ticket, 'findOne', async () => ticket)
  const save = t.mock.method(ticket, 'save', async () => ticket)
  let deleted = false, response = ''
  await confirmServiceTicketClose({
    guild: { id: staffChannels.guild, members: { fetch: async () => ({ permissions: { has: () => true } }) } },
    user: { id: 'admin' }, channel: { id: 'ticket-channel', delete: async () => { deleted = true } },
    message: { id: 'old-confirmation' }, deferReply: async () => {}, editReply: async (value: string) => { response = value }
  } as any)
  assert.match(response, /caducado/)
  assert.equal(save.mock.callCount(), 0)
  assert.equal(deleted, false)
})

test('la verificación no asigna ni retira un rol de club privilegiado de una configuración antigua', async () => {
  const { syncMemberRoles } = await import('../src/services/verification')
  setGuildConfigCache(new GuildModel({ guildId: staffChannels.guild, staffRoleIds: [] }))
  const privileged = { id: 'privileged-club', name: 'Club', managed: false, editable: true, permissions: { bitfield: 8n } }
  const added: string[] = [], removed: string[] = []
  const member = {
    id: 'member', guild: { id: staffChannels.guild, roles: { cache: new Collection([[privileged.id, privileged]]) } },
    roles: { cache: new Collection([[privileged.id, privileged]]), add: async (id: string) => { added.push(id) }, remove: async (id: string) => { removed.push(id) } }
  }
  await syncMemberRoles(member as any, { club: { tag: '#2PP' }, trophies: 0, '3vs3Victories': 0 } as any, null,
    [{ tag: '#2PP', roleId: privileged.id, countryCode: 'ES', explicitCountry: true }])
  assert.equal(added.includes(privileged.id), false)
  assert.equal(removed.includes(privileged.id), false)
})

test('un usuario con rol de staff no puede ejecutar ninguna acción de boosters', async () => {
  const { default: handler } = await import('../src/events/interactionCreate/slashCommands')
  let denied = false
  await handler.execute({
    isChatInputCommand: () => true, commandName: 'boosters', user: { id: 'staff-member' },
    member: { permissions: '0', roles: ['staff-role'] },
    reply: async (data: any) => { denied = data.embeds[0].data.description.includes('Administrador') }
  } as any, { slashCommands: new Map([['boosters', { ...command('boosters'), permission: 'admin' }]]) } as any)
  assert.equal(denied, true)
})

test('revivirchat es slash, conserva la reserva y solo permite mencionar su rol configurado', async t => {
  const { default: Cooldown } = await import('../src/models/CommandCooldown')
  let filter: any, sent: any
  t.mock.method(Cooldown, 'findOneAndUpdate', async (value: any) => { filter = value; return {} as any })
  let response = ''
  await command('revivirchat').execute({
    id: 'slash-id', guildId: staffChannels.guild, channelId: staffChannels.general,
    guild: { members: { cache: new Map() } }, user: { id: 'staff-member', username: 'Staff' },
    channel: { isSendable: () => true, send: async (data: any) => { sent = data } },
    options: interactionOptions({ mensaje: '¿Jugamos? @everyone' }),
    deferReply: async () => {}, editReply: async (value: string) => { response = value }
  }, {})
  assert.equal(filter._id, `revivirchat:${staffChannels.guild}:${staffChannels.general}`)
  assert.equal(sent.content, '<@&1173666295556866089> ¿Jugamos? @everyone')
  assert.deepEqual(sent.allowedMentions, { parse: [], roles: ['1173666295556866089'] })
  assert.match(response, /publicado/)
})

test('revivirchat fuera del canal general no reserva el envío ni publica mensajes', async () => {
  let response = ''
  await command('revivirchat').execute({
    guild: {}, channelId: 'other-channel', channel: { isSendable: () => true, send: () => { throw new Error('No debe publicar') } },
    options: interactionOptions({ mensaje: 'Hola' }), deferReply: async () => {},
    editReply: async (value: string) => { response = value }
  }, {})
  assert.match(response, /solo se puede usar/)
})

test('revivirchat libera su reserva si Discord rechaza el mensaje', async t => {
  const { default: Cooldown } = await import('../src/models/CommandCooldown')
  t.mock.method(Cooldown, 'findOneAndUpdate', async () => ({} as any))
  let released: any
  t.mock.method(Cooldown, 'deleteOne', async (filter: any) => { released = filter; return {} as any })
  await assert.rejects(command('revivirchat').execute({
    id: 'failed-slash-id', guildId: staffChannels.guild, channelId: staffChannels.general,
    guild: { members: { cache: new Map() } }, user: { id: 'staff-member', username: 'Staff' },
    channel: { isSendable: () => true, send: async () => { throw new Error('Missing Permissions') } },
    options: interactionOptions({ mensaje: 'Hola' }), deferReply: async () => {}
  }, {}), /Missing Permissions/)
  assert.deepEqual(released, {
    _id: `revivirchat:${staffChannels.guild}:${staffChannels.general}`, claimId: 'failed-slash-id'
  })
})
