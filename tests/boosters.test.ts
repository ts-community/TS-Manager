import assert from 'node:assert/strict'
import test from 'node:test'
import type { TestContext } from 'node:test'
import mongoose from 'mongoose'
import { Collection, GuildFeature, MessageType } from 'discord.js'
import type { Guild, Message } from 'discord.js'
import { BOOSTER_ANCHOR_ROLE_ID } from '../src/config/boosters'
import { interactionOptions } from './interactionOptions'

Object.assign(process.env, { TOKEN: 'fixture', MONGO_URL: 'mongodb://127.0.0.1:37191', GUILD_ID: 'boost-test', PREFIX: '!' })
const { default: Booster } = await import('../src/models/Booster')
const { default: BoostEvent } = await import('../src/models/BoostEvent')
const { default: GuildModel } = await import('../src/models/Guild')
const { setGuildConfigCache } = await import('../src/services/guild')
const {
  adjustBoosterCount, boostAmount, configureBoosters, importBoostHistory, linkCustomBoosterRole, parseBoosterColor,
  reconcileBoosterMember, setCustomBoosterRole, trackBoostMessage, syncBoosters
} = await import('../src/services/boosters')

test('solo cuenta avisos auténticos de boost, individuales o agrupados', () => {
  const message = { type: MessageType.GuildBoost, content: '', system: true, webhookId: null }
  for (const type of [MessageType.GuildBoost, MessageType.GuildBoostTier1, MessageType.GuildBoostTier2, MessageType.GuildBoostTier3]) {
    assert.equal(boostAmount({ ...message, type }), 1)
    assert.equal(boostAmount({ ...message, type, content: '2' }), 2)
  }
  assert.equal(boostAmount({ ...message, system: false }), 0)
  assert.equal(boostAmount({ ...message, webhookId: 'webhook' }), 0)
  assert.equal(boostAmount({ ...message, type: MessageType.Default, content: '2' }), 0)
  for (const content of ['-2', '0', '1.5', '2 boosts', '9007199254740992']) assert.equal(boostAmount({ ...message, content }), 0)
  assert.equal(parseBoosterColor('#ff73fa'), 0xff73fa)
  assert.equal(parseBoosterColor('000000'), 0)
  assert.throws(() => parseBoosterColor('#123'), /seis dígitos/)
})

function fixture(t: TestContext) {
  const readyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState')
  Object.defineProperty(mongoose.connection, 'readyState', { configurable: true, get: () => 1 })
  t.after(() => {
    if (readyState) Object.defineProperty(mongoose.connection, 'readyState', readyState)
    else Reflect.deleteProperty(mongoose.connection, 'readyState')
  })
  const since = new Date('2026-12-01T12:00:00Z')
  const rows = new Map<string, InstanceType<typeof Booster>>()
  const events = new Map<string, { messageId: string; userId: string; guildId: string; occurredAt: Date; amount: number }>()
  let canFetch = true
  let missing = false
  let failDelete = false
  const otherRoles = new Collection<string, any>()
  const roles = new Collection<string, any>()
  const actions: string[] = []
  const member = {
    id: 'alice', user: { bot: false }, premiumSince: since as Date | null,
    roles: {
      cache: new Collection<string, any>(),
      add: async (role: any) => { member.roles.cache.set(role.id, role); actions.push(`add:${role.id}`) },
      remove: async (role: any) => { member.roles.cache.delete(role.id); actions.push(`remove:${role.id}`) }
    }
  }
  const makeRole = (id: string, position: number) => {
    const role: any = {
      id, position, permissions: { bitfield: 0n }, managed: false, editable: true,
      comparePositionTo: (other: any) => role.position - other.position,
      setPosition: async (value: number) => {
        const previous = role.position
        for (const other of roles.values()) {
          if (other.id === id) continue
          if (previous < value && other.position > previous && other.position <= value) other.position--
          if (previous > value && other.position >= value && other.position < previous) other.position++
        }
        role.position = value
        actions.push(`position:${id}`)
        return role
      },
      edit: async (options: any) => {
        Object.assign(role, options)
        if (options.permissions !== undefined) role.permissions = { bitfield: options.permissions }
        actions.push(`edit:${id}`)
        return role
      },
      delete: async () => {
        if (failDelete) throw new Error('Discord unavailable')
        roles.delete(id); member.roles.cache.delete(id); actions.push(`delete:${id}`); return role
      }
    }
    roles.set(id, role)
    return role
  }
  makeRole(BOOSTER_ANCHOR_ROLE_ID, 10)
  makeRole('double', 5)
  const me = { permissions: { has: () => true }, roles: { highest: makeRole('bot', 20) } }
  const guild: any = {
    id: 'boost-test', features: [GuildFeature.EnhancedRoleColors, GuildFeature.RoleIcons], systemChannel: null,
    members: { me, fetchMe: async () => me, fetch: async (options?: unknown) => {
      if (!options) return new Collection([[member.id, member], ['bob', { id: 'bob', roles: { cache: otherRoles } }]])
      if (!canFetch) throw Object.assign(new Error('Missing access'), { code: 50001 })
      if (missing) throw Object.assign(new Error('Unknown member'), { code: 10007 })
      return member
    } },
    roles: { cache: roles, fetch: async () => roles, create: async (options: any) => {
      actions.push('create')
      const role = makeRole('custom', 1)
      Object.assign(role, options)
      role.permissions = { bitfield: options.permissions }
      role.guild = guild
      return role
    } }
  }
  for (const role of roles.values()) role.guild = guild
  const config = new GuildModel({ guildId: guild.id, boosterDoubleRoleId: 'double' })
  setGuildConfigCache(config)
  const store = (userId = 'alice') => {
    const row = new Booster({ guildId: guild.id, userId, premiumSince: since })
    t.mock.method(row, 'save', async () => row)
    rows.set(userId, row)
    return row
  }
  t.mock.method(Booster, 'findOneAndUpdate', async (filter: any) => rows.get(filter.userId) ?? store(filter.userId))
  t.mock.method(Booster, 'findOne', async (filter: any) => filter.userId
    ? rows.get(filter.userId) ?? null
    : [...rows.values()].find(row => row.customRoleId === filter.customRoleId) ?? null)
  t.mock.method(Booster, 'find', async () => [...rows.values()])
  t.mock.method(Booster, 'distinct', async () => [...rows.values()].map(row => row.customRoleId))
  t.mock.method(Booster, 'exists', async (filter: any) => [...rows.values()].some(row => row.customRoleId === filter.customRoleId) ? { _id: 'present' } : null)
  t.mock.method(BoostEvent, 'updateOne', async (filter: any, update: any) => {
    if (!events.has(filter.messageId)) events.set(filter.messageId, update.$setOnInsert)
    return {} as any
  })
  t.mock.method(BoostEvent, 'find', ((filter: any) => ({ lean: async () => [...events.values()].filter(event =>
    event.userId === filter.userId && event.guildId === filter.guildId &&
    (filter.occurredAt.$gt ? event.occurredAt > filter.occurredAt.$gt : event.occurredAt >= filter.occurredAt.$gte)
  ) })) as any)
  const message = (id: string, content = '', date = new Date(since.getTime() + 500)) => ({
    id, content, createdAt: date, guild, author: { id: 'alice', bot: false }, system: true, webhookId: null, type: MessageType.GuildBoost
  }) as unknown as Message
  return {
    guild: guild as Guild, member, otherRoles, roles, rows, store, events, actions, config, since, makeRole, message,
    setMissing: () => { missing = true }, setFetchError: () => { canFetch = false }, setDeleteError: (value: boolean) => { failDelete = value }
  }
}

test('dos avisos o uno agrupado asignan el doble rol; repetir avisos no duplica el contador', async t => {
  const f = fixture(t)
  const row = f.store()
  await Promise.all([trackBoostMessage(f.message('one')), trackBoostMessage(f.message('one'))])
  assert.equal(row.estimatedBoosts, 1)
  assert.equal(row.doubleRoleId, null)
  await trackBoostMessage(f.message('two'))
  assert.equal(row.estimatedBoosts, 2)
  assert.equal(row.doubleRoleId, 'double')
  assert.equal(f.actions.filter(action => action === 'add:double').length, 1)
  await trackBoostMessage(f.message('two'))
  assert.equal(row.estimatedBoosts, 2)
  assert.equal(f.events.size, 2)
})

test('un aviso agrupado con dos boosts activa el rol', async t => {
  const f = fixture(t)
  await trackBoostMessage(f.message('batch', '2'))
  assert.equal(f.rows.get('alice')?.estimatedBoosts, 2)
  assert.equal(f.rows.get('alice')?.doubleRoleId, 'double')
})

test('importa varias páginas sin duplicar avisos y excluye boosts de un período anterior', async t => {
  const f = fixture(t)
  const page = Array.from({ length: 100 }, (_, index) => {
    const message = { ...f.message(`message-${index}`), type: MessageType.Default, system: false }
    return [message.id, message] as const
  })
  page[0] = ['current-one', f.message('current-one')]
  page[1] = ['previous-session', f.message('previous-session', '10', new Date(f.since.getTime() - 86_400_000))]
  const second = f.message('current-two')
  const requests: Array<{ limit: number; before?: string }> = []
  const channel = {
    guild: f.guild,
    messages: { fetch: async (options: { limit: number; before?: string }) => {
      requests.push(options)
      return options.before ? new Collection([[second.id, second]]) : new Collection(page)
    } }
  } as unknown as Parameters<typeof importBoostHistory>[0]
  const client = { guilds: { fetch: async () => f.guild } } as any
  assert.equal(await importBoostHistory(channel, 101), 3)
  assert.deepEqual(requests, [{ limit: 100, before: undefined }, { limit: 1, before: 'message-99' }])
  await syncBoosters(client)
  assert.equal(f.rows.get('alice')?.estimatedBoosts, 2)
  assert.equal(f.rows.get('alice')?.doubleRoleId, 'double')
  assert.equal(await importBoostHistory(channel, 101), 3)
  await syncBoosters(client)
  assert.equal(f.rows.get('alice')?.estimatedBoosts, 2)
  assert.equal(f.events.size, 3)
})

test('recupera automáticamente avisos anteriores a los últimos cien mensajes del canal del sistema', async t => {
  const f = fixture(t)
  const recent = Array.from({ length: 100 }, (_, index) => ({
    ...f.message(`recent-${index}`), type: MessageType.Default, system: false
  }))
  const history = [...recent, f.message('old-one'), f.message('old-two')]
  const requests: Array<{ limit: number; before?: string }> = []
  Object.assign(f.guild, { systemChannel: {
    guild: f.guild,
    messages: { fetch: async (options: { limit: number; before?: string }) => {
      requests.push(options)
      const start = options.before ? history.findIndex(message => message.id === options.before) + 1 : 0
      return new Collection(history.slice(start, start + options.limit).map(message => [message.id, message]))
    } }
  } })
  const client = { guilds: { fetch: async () => f.guild } } as any
  await syncBoosters(client)
  assert.equal(f.rows.get('alice')?.estimatedBoosts, 2)
  assert.equal(f.rows.get('alice')?.doubleRoleId, 'double')
  assert.equal(requests.length, 3)
  requests.length = 0
  await syncBoosters(client)
  assert.equal(requests.length, 1)
  assert.equal(f.events.size, 2)
})

test('un fallo al asignar el doble rol conserva el seguimiento y se recupera al sincronizar', async t => {
  const f = fixture(t)
  let failing = true
  const add = f.member.roles.add
  t.mock.method(f.member.roles, 'add', async role => {
    if (failing) throw new Error('Discord unavailable')
    return add(role)
  })
  await assert.rejects(trackBoostMessage(f.message('batch', '2')), /Discord unavailable/)
  assert.equal(f.rows.get('alice')?.doubleRoleId, 'double')
  assert.equal(f.member.roles.cache.has('double'), false)
  failing = false
  await syncBoosters({ guilds: { fetch: async () => f.guild } } as any)
  assert.equal(f.member.roles.cache.has('double'), true)
  assert.equal(f.rows.get('alice')?.estimatedBoosts, 2)
})

test('el ajuste a uno retira el doble rol y no vuelve a contar avisos anteriores', async t => {
  const f = fixture(t)
  await trackBoostMessage(f.message('batch', '2'))
  await adjustBoosterCount(f.guild, 'alice', 1, 'staff')
  const row = f.rows.get('alice')!
  assert.equal(row.estimatedBoosts, 1)
  assert.equal(row.doubleRoleId, null)
  assert.equal(f.member.roles.cache.has('double'), false)
  await trackBoostMessage(f.message('batch', '2'))
  assert.equal(row.estimatedBoosts, 1)
  await trackBoostMessage(f.message('new', '', new Date(row.manualSince!.getTime() + 1)))
  assert.equal(row.estimatedBoosts, 2)
  assert.equal(row.doubleRoleId, 'double')
})

for (const mode of ['unboost', 'leave', 'new-session'] as const) {
  test(`${mode}: elimina el rol personalizado y retira el doble sin reutilizar boosts antiguos`, async t => {
    const f = fixture(t)
    await trackBoostMessage(f.message('batch', '2'))
    const row = f.rows.get('alice')!
    const custom = f.makeRole('custom', 9)
    custom.guild = f.guild
    row.customRoleId = 'custom'
    f.member.roles.cache.set('custom', custom)
    if (mode === 'leave') f.setMissing()
    else f.member.premiumSince = mode === 'new-session' ? new Date('2026-12-10T12:00:00Z') : null
    await reconcileBoosterMember(f.guild, 'alice')
    assert.equal(row.customRoleId, null)
    assert.equal(row.doubleRoleId, null)
    assert.equal(row.estimatedBoosts, 0)
    assert.equal(f.roles.has('custom'), false)
    assert.equal(f.roles.has('double'), true)
    if (mode !== 'leave') assert.equal(f.member.roles.cache.has('double'), false)
  })
}

test('un fallo de REST al consultar al miembro conserva el rol y los datos para reintentar', async t => {
  const f = fixture(t)
  const row = f.store()
  row.customRoleId = 'custom'
  const custom = f.makeRole('custom', 9)
  custom.guild = f.guild
  f.setFetchError()
  await assert.rejects(reconcileBoosterMember(f.guild, 'alice'), /Missing access/)
  assert.equal(row.customRoleId, 'custom')
  assert.equal(f.roles.has('custom'), true)
})

test('un borrado fallido conserva el registro y la sincronización posterior completa la limpieza', async t => {
  const f = fixture(t)
  const row = f.store()
  row.customRoleId = 'custom'
  const custom = f.makeRole('custom', 9)
  custom.guild = f.guild
  f.member.premiumSince = null
  f.setDeleteError(true)
  await assert.rejects(reconcileBoosterMember(f.guild, 'alice'), /unavailable/)
  assert.equal(row.customRoleId, 'custom')
  f.setDeleteError(false)
  const result = await syncBoosters({ guilds: { fetch: async () => f.guild } } as any)
  assert.deepEqual(result, { checked: 1, failed: 0 })
  assert.equal(row.customRoleId, null)
})

test('el fallo al borrar el personalizado permite retirar igualmente el doble rol', async t => {
  const f = fixture(t)
  await trackBoostMessage(f.message('batch', '2'))
  const row = f.rows.get('alice')!
  row.customRoleId = 'custom'
  const custom = f.makeRole('custom', 9)
  custom.guild = f.guild
  f.member.premiumSince = null
  f.setDeleteError(true)
  await assert.rejects(reconcileBoosterMember(f.guild, 'alice'), /unavailable/)
  assert.equal(row.customRoleId, 'custom')
  assert.equal(row.doubleRoleId, null)
  assert.equal(f.member.roles.cache.has('double'), false)
})

test('crear y editar conserva un único rol con posición, color normal/degradado e icono', async t => {
  const f = fixture(t)
  const row = f.store()
  const role = await setCustomBoosterRole(f.guild, 'alice', {
    name: 'Rosa', color: '#FF73FA', secondaryColor: '#000000',
    icon: { url: 'https://cdn.discordapp.com/attachments/icon.png', contentType: 'image/png', size: 100 } as any
  })
  assert.equal(row.customRoleId, role.id)
  assert.equal(role.position, f.roles.get(BOOSTER_ANCHOR_ROLE_ID)!.position + 1)
  assert.equal(f.member.roles.cache.has(role.id), true)
  assert.deepEqual((role as any).colors, { primaryColor: 0xff73fa, secondaryColor: 0 })
  assert.match((role as any).icon, /cdn.discordapp.com/)
  await setCustomBoosterRole(f.guild, 'alice', { name: 'Azul', color: '#0011FF', removeIcon: true })
  assert.equal(f.actions.filter(action => action === 'create').length, 1)
  assert.deepEqual((role as any).colors, { primaryColor: 0x0011ff, secondaryColor: null, tertiaryColor: null })
  assert.equal((role as any).icon, null)
})

test('rechaza roles para no boosters y degradados/iconos sin la función del servidor', async t => {
  const f = fixture(t)
  f.member.premiumSince = null
  await assert.rejects(setCustomBoosterRole(f.guild, 'alice', { name: 'Rosa', color: '#FF73FA' }), /no está boosteando/)
  f.member.premiumSince = f.since
  f.guild.features.length = 0
  await assert.rejects(setCustomBoosterRole(f.guild, 'alice', { name: 'Rosa', color: '#FF73FA', secondaryColor: '#123456' }), /degradados/)
  await assert.rejects(setCustomBoosterRole(f.guild, 'alice', { name: 'Rosa', color: '#FF73FA', icon: {} as any }), /iconos/)
  assert.equal(f.actions.includes('create'), false)
})

test('la configuración rechaza roles con permisos, roles fuera de jerarquía y roles personalizados', async t => {
  const f = fixture(t)
  const double = f.roles.get('double')!
  double.permissions.bitfield = 8n
  await assert.rejects(configureBoosters(f.guild, 'double'), /sin permisos/)
  double.permissions.bitfield = 0n
  double.editable = false
  await assert.rejects(configureBoosters(f.guild, 'double'), /por debajo del bot/)
  await assert.rejects(configureBoosters(f.guild, BOOSTER_ANCHOR_ROLE_ID), /separador/)
  double.editable = true
  f.store().customRoleId = 'double'
  await assert.rejects(configureBoosters(f.guild, 'double'), /no puede ser un rol personalizado/)
})

test('coloca el personalizado justo encima del separador aunque inicialmente estuviera debajo o muy arriba', async t => {
  const f = fixture(t)
  const row = f.store()
  const custom = f.makeRole('custom', 1)
  custom.guild = f.guild
  row.customRoleId = 'custom'
  await reconcileBoosterMember(f.guild, 'alice')
  assert.equal(custom.position, f.roles.get(BOOSTER_ANCHOR_ROLE_ID)!.position + 1)
  await custom.setPosition(15)
  f.makeRole('unrelated', 12).guild = f.guild
  await reconcileBoosterMember(f.guild, 'alice')
  assert.equal(custom.position, f.roles.get(BOOSTER_ANCHOR_ROLE_ID)!.position + 1)
})

test('mantiene el orden de un bloque de personalizados encima del separador', async t => {
  const f = fixture(t)
  const row = f.store()
  const custom = f.makeRole('custom', 12)
  custom.guild = f.guild
  row.customRoleId = 'custom'
  f.makeRole('other-custom', 11).guild = f.guild
  f.store('bob').customRoleId = 'other-custom'
  await reconcileBoosterMember(f.guild, 'alice')
  assert.equal(custom.position, 12)
  assert.equal(f.actions.includes('position:custom'), false)
})

test('rechaza crear roles si falta el separador fijo o si está por encima del bot', async t => {
  const f = fixture(t)
  const anchor = f.roles.get(BOOSTER_ANCHOR_ROLE_ID)!
  anchor.position = 30
  await assert.rejects(setCustomBoosterRole(f.guild, 'alice', { name: 'Rosa', color: '#FF73FA' }), /Coloca el rol/)
  f.roles.delete(BOOSTER_ANCHOR_ROLE_ID)
  await assert.rejects(setCustomBoosterRole(f.guild, 'alice', { name: 'Rosa', color: '#FF73FA' }), /No se encuentra el rol de referencia/)
  assert.equal(f.actions.includes('create'), false)
})

test('vincula un rol existente conservando aspecto, sin crear otro, y lo limpia al perder el boost', async t => {
  const f = fixture(t)
  const legacy = f.makeRole('legacy', 15)
  Object.assign(legacy, { guild: f.guild, name: 'Actual', colors: { primaryColor: 123 }, icon: 'icon-hash' })
  f.member.roles.cache.set(legacy.id, legacy)
  await linkCustomBoosterRole(f.guild, 'alice', legacy.id)
  assert.equal(f.rows.get('alice')?.customRoleId, legacy.id)
  assert.equal(legacy.position, f.roles.get(BOOSTER_ANCHOR_ROLE_ID)!.position + 1)
  assert.equal(legacy.name, 'Actual')
  assert.deepEqual(legacy.colors, { primaryColor: 123 })
  assert.equal(legacy.icon, 'icon-hash')
  assert.equal(f.actions.includes('create'), false)
  f.member.premiumSince = null
  await reconcileBoosterMember(f.guild, 'alice')
  assert.equal(f.roles.has(legacy.id), false)
})

test('no vincula el separador, el rol doble, roles compartidos ni el rol de otro dueño', async t => {
  const f = fixture(t)
  await assert.rejects(linkCustomBoosterRole(f.guild, 'alice', BOOSTER_ANCHOR_ROLE_ID), /rol personal/)
  await assert.rejects(linkCustomBoosterRole(f.guild, 'alice', 'double'), /rol personal/)
  const legacy = f.makeRole('legacy', 11)
  legacy.guild = f.guild
  await assert.rejects(linkCustomBoosterRole(f.guild, 'alice', legacy.id), /debe tener ya asignado/)
  f.member.roles.cache.set(legacy.id, legacy)
  f.otherRoles.set(legacy.id, legacy)
  await assert.rejects(linkCustomBoosterRole(f.guild, 'alice', legacy.id), /compartido/)
  assert.equal(f.rows.get('alice')?.customRoleId, null)
  f.otherRoles.clear()
  f.store('bob').customRoleId = legacy.id
  await assert.rejects(linkCustomBoosterRole(f.guild, 'alice', legacy.id), /otro miembro/)
})

test('ver consulta el estado de un booster actual aunque todavía no esté registrado en MongoDB', async t => {
  const f = fixture(t)
  const { default: command } = await import('../src/commands/slash/admin/boosters')
  let response = ''
  await command.execute({
    guild: f.guild, options: interactionOptions({ usuario: { id: 'alice' } }),
    deferReply: async () => {}, editReply: async (data: any) => { response = data.content }
  } as any, {} as any)
  assert.match(response, /Booster activo en Discord: Sí/)
  assert.match(response, /Sin registro/)
  assert.equal(f.rows.size, 0)
})

test('ver muestra el canal de avisos y consulta sin cambiar roles ni registros', async t => {
  const f = fixture(t)
  Object.assign(f.guild, { systemChannelId: 'boost-notices' })
  const row = f.store()
  row.customRoleId = 'custom'
  row.doubleRoleId = 'double'
  const custom = f.makeRole('custom', 11)
  custom.guild = f.guild
  f.member.premiumSince = null
  const { default: command } = await import('../src/commands/slash/admin/boosters')
  let response = ''
  await command.execute({
    guild: f.guild, options: interactionOptions({ usuario: { id: 'alice' } }),
    deferReply: async () => {}, editReply: async (data: any) => { response = data.content }
  } as any, {} as any)
  assert.match(response, /Canal de avisos de Discord: <#boost-notices>/)
  assert.match(response, /Booster activo en Discord: No/)
  assert.equal(row.customRoleId, 'custom')
  assert.equal(row.doubleRoleId, 'double')
  assert.equal(f.roles.has('custom'), true)
  assert.deepEqual(f.actions, [])
})

test('el comando se serializa y restringe la configuración a administradores', async () => {
  const { default: command } = await import('../src/commands/slash/admin/boosters')
  const json = command.data.toJSON()
  assert.equal(json.name, 'boosters')
  assert.ok(json.options?.every(option => option.type !== 1 && option.type !== 2))
  const action = json.options?.find(option => option.name === 'accion') as { choices?: { value: string }[] }
  assert.deepEqual(action.choices?.map(choice => choice.value), ['configurar', 'rol', 'vincular', 'ajustar', 'ver'])
  let response = ''
  await command.execute({
    guild: { id: 'boost-test' }, options: interactionOptions({ accion: 'configurar', 'rol-doble': { id: 'double' } }),
    memberPermissions: { has: () => false }, reply: async (data: any) => { response = data.content }
  } as any, {} as any)
  assert.match(response, /requiere Administrador/)
})
