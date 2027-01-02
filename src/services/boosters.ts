import { GuildFeature, MessageType, PermissionFlagsBits } from 'discord.js'
import type { Attachment, Client, Guild, GuildMember, Message, Role, RoleEditOptions } from 'discord.js'
import mongoose from 'mongoose'
import { guildId } from '../config/env'
import { BOOSTER_ANCHOR_ROLE_ID } from '../config/boosters'
import Booster from '../models/Booster'
import type { BoosterDocument } from '../models/Booster'
import BoostEvent from '../models/BoostEvent'
import GuildModel from '../models/Guild'
import type { GuildDocument } from '../models/Guild'
import { getGuildConfig, setGuildConfigCache } from './guild'
import logger from '../utils/logger'

export class BoosterError extends Error {}

// Los comandos, eventos y reconciliaciones no deben crear/eliminar el mismo rol a la vez.
const queues = new Map<string, Promise<unknown>>()
const recoveredHistory = new WeakSet<Guild>()
async function exclusive<T>(guild: Guild, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(guild.id) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(task)
  queues.set(guild.id, next)
  try { return await next } finally { if (queues.get(guild.id) === next) queues.delete(guild.id) }
}

const boostTypes = new Set([
  MessageType.GuildBoost, MessageType.GuildBoostTier1,
  MessageType.GuildBoostTier2, MessageType.GuildBoostTier3
])

/** Solo mensajes de sistema auténticos; nunca texto escrito por usuarios/webhooks. */
export function boostAmount(message: Pick<Message, 'type' | 'content' | 'system' | 'webhookId'>): number {
  if (!message.system || message.webhookId || !boostTypes.has(message.type)) return 0
  const content = message.content.trim()
  if (!content) return 1
  // Discord puede agrupar varios boosts en un aviso con contenido numérico.
  if (!/^\d+$/.test(content)) return 0
  const amount = Number(content)
  return Number.isSafeInteger(amount) && amount > 0 ? amount : 0
}

export function parseBoosterColor(value: string): number {
  if (!/^#?[\da-f]{6}$/i.test(value)) throw new BoosterError('Usa un color hexadecimal de seis dígitos, por ejemplo #FF73FA.')
  return Number.parseInt(value.replace('#', ''), 16)
}

async function memberOrNull(guild: Guild, userId: string): Promise<GuildMember | null> {
  try { return await guild.members.fetch({ user: userId, force: true }) }
  catch (error) {
    if ((error as { code?: number }).code === 10007) return null
    throw error
  }
}

async function prepare(guild: Guild): Promise<GuildDocument> {
  if (guild.id !== guildId) throw new BoosterError('Este servidor no está configurado para el bot.')
  await guild.roles.fetch()
  const me = await guild.members.fetchMe()
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) throw new BoosterError('El bot necesita el permiso Gestionar roles.')
  return getGuildConfig()
}

function manageable(role: Role): void {
  if (role.id === role.guild.id || role.managed || !role.editable) {
    throw new BoosterError('El rol debe estar por debajo del bot y no puede ser un rol administrado por Discord.')
  }
}

function cosmetic(role: Role, config: GuildDocument): void {
  manageable(role)
  if (role.permissions.bitfield !== 0n || config.staffRoleIds.includes(role.id)) {
    throw new BoosterError('Los roles de boosters deben ser decorativos, sin permisos y sin ser roles de staff.')
  }
}

async function record(guild: Guild, userId: string): Promise<BoosterDocument> {
  return Booster.findOneAndUpdate({ guildId: guild.id, userId }, { $setOnInsert: { guildId: guild.id, userId } },
    { upsert: true, new: true, setDefaultsOnInsert: true })
}

async function deleteCustom(guild: Guild, row: BoosterDocument, config: GuildDocument): Promise<void> {
  if (!row.customRoleId) return
  const role = guild.roles.cache.get(row.customRoleId)
  if (role) {
    if ([config.boosterDoubleRoleId, BOOSTER_ANCHOR_ROLE_ID].includes(role.id)) throw new BoosterError('El rol personalizado coincide con un rol de configuración; revisa /boosters accion:configurar.')
    cosmetic(role, config)
    // Eliminar el rol también lo retira de todos los miembros, incluso si su dueño salió.
    await role.delete('Fin del rol personalizado de booster')
  }
  row.customRoleId = null
  await row.save()
}

async function removeDouble(guild: Guild, member: GuildMember | null, row: BoosterDocument): Promise<void> {
  if (!row.doubleRoleId) return
  const role = guild.roles.cache.get(row.doubleRoleId)
  if (role && member?.roles.cache.has(role.id)) {
    manageable(role)
    await member.roles.remove(role, 'Fin o cambio del doble boost registrado')
  }
  row.doubleRoleId = null
  await row.save()
}

/** Se ejecuta dentro de la cola del servidor, usando el estado actual obtenido por REST. */
async function reconcileRow(guild: Guild, row: BoosterDocument, config: GuildDocument): Promise<GuildMember | null> {
  const member = await memberOrNull(guild, row.userId)
  const since = member?.premiumSince ?? null
  if (!since || row.premiumSince?.getTime() !== since.getTime()) {
    // Un personalizado fuera de jerarquía no debe impedir retirar el doble rol.
    let cleanupError: unknown
    try { await deleteCustom(guild, row, config) } catch (error) { cleanupError = error }
    try { await removeDouble(guild, member, row) } catch (error) { cleanupError ??= error }
    if (cleanupError) throw cleanupError
    row.manualBoosts = null
    row.manualSince = null
    row.adjustedBy = null
    row.estimatedBoosts = 0
    row.premiumSince = since
    await row.save()
  }
  if (!member || !since || member.user.bot) return member

  // premium_since y el mensaje pueden diferir en milisegundos durante el primer boost.
  const from = row.manualSince ?? new Date(since.getTime() - 1_000)
  const events = await BoostEvent.find({ guildId: guild.id, userId: row.userId,
    occurredAt: row.manualSince ? { $gt: from } : { $gte: from } }).lean()
  row.estimatedBoosts = (row.manualBoosts ?? 0) + events.reduce((sum, event) => sum + event.amount, 0)
  const desiredDouble = row.estimatedBoosts >= 2 ? config.boosterDoubleRoleId : null
  if (row.doubleRoleId && row.doubleRoleId !== desiredDouble) await removeDouble(guild, member, row)
  if (desiredDouble) {
    const role = guild.roles.cache.get(desiredDouble)
    if (!role) throw new BoosterError('El rol de doble booster ya no existe; actualiza /boosters accion:configurar.')
    cosmetic(role, config)
    // Persistir antes de asignar permite reintentar si falla Discord o se reinicia el proceso.
    row.doubleRoleId = role.id
    await row.save()
    if (!member.roles.cache.has(role.id)) await member.roles.add(role, 'Doble boost estimado por avisos o ajustado por administración')
  }
  if (row.customRoleId) {
    const role = guild.roles.cache.get(row.customRoleId)
    if (!role) row.customRoleId = null
    else {
      cosmetic(role, config)
      await positionCustom(guild, role)
      if (!member.roles.cache.has(role.id)) await member.roles.add(role, 'Rol personalizado de booster')
    }
  }
  await row.save()
  return member
}

function boosterAnchor(guild: Guild): Role {
  const anchor = guild.roles.cache.get(BOOSTER_ANCHOR_ROLE_ID)
  if (!anchor) throw new BoosterError(`No se encuentra el rol de referencia ${BOOSTER_ANCHOR_ROLE_ID}.`)
  const me = guild.members.me!
  if (me.roles.highest.comparePositionTo(anchor) <= 0) {
    throw new BoosterError(`Coloca el rol más alto del bot por encima del rol ${BOOSTER_ANCHOR_ROLE_ID}.`)
  }
  return anchor
}

async function positionCustom(guild: Guild, role: Role): Promise<void> {
  const anchor = boosterAnchor(guild)
  // Al subir desde debajo del separador, Discord desplaza el separador hacia abajo.
  const target = anchor.position + (role.comparePositionTo(anchor) > 0 ? 1 : 0)
  if (role.comparePositionTo(anchor) > 0 && role.position > target) {
    const customIds = await Booster.distinct('customRoleId', { guildId: guild.id, customRoleId: { $ne: null } })
    const between = guild.roles.cache.filter(other => other.position < role.position && other.position > anchor.position)
    if (between.size === role.position - anchor.position - 1 && between.every(other => customIds.includes(other.id))) return
  }
  if (role.position !== target) await role.setPosition(target, { reason: `Rol de booster encima de ${BOOSTER_ANCHOR_ROLE_ID}` })
}

export async function configureBoosters(guild: Guild, doubleId: string): Promise<void> {
  return exclusive(guild, async () => {
    const config = await prepare(guild)
    const role = guild.roles.cache.get(doubleId)
    if (!role) throw new BoosterError('No se encuentra el rol de doble booster.')
    if (doubleId === BOOSTER_ANCHOR_ROLE_ID) throw new BoosterError('El separador no puede ser el rol de doble booster.')
    cosmetic(role, config)
    if (await Booster.exists({ guildId: guild.id, customRoleId: doubleId })) throw new BoosterError('El rol de doble booster no puede ser un rol personalizado.')
    const updated = await GuildModel.findOneAndUpdate({ guildId: guild.id }, { $set: { boosterDoubleRoleId: doubleId } }, { new: true })
    if (!updated) throw new Error('No se pudo guardar la configuración de boosters')
    setGuildConfigCache(updated)
  })
}

export interface CustomBoosterRole {
  name: string
  color: string
  secondaryColor?: string | null
  icon?: Attachment | null
  removeIcon?: boolean
}

export async function setCustomBoosterRole(guild: Guild, userId: string, input: CustomBoosterRole): Promise<Role> {
  return exclusive(guild, async () => {
    const config = await prepare(guild)
    const name = input.name.trim()
    if (!name || name.length > 100) throw new BoosterError('El nombre del rol debe tener entre 1 y 100 caracteres.')
    const primaryColor = parseBoosterColor(input.color)
    const secondaryColor = input.secondaryColor ? parseBoosterColor(input.secondaryColor) : null
    if (secondaryColor !== null && !guild.features.includes(GuildFeature.EnhancedRoleColors)) throw new BoosterError('Este servidor no tiene habilitados los colores degradados de roles.')
    if (input.icon && input.removeIcon) throw new BoosterError('Elige entre subir un icono o quitar el actual.')
    if (input.icon && !guild.features.includes(GuildFeature.RoleIcons)) throw new BoosterError('Este servidor no tiene habilitados los iconos de roles.')
    if (input.icon && (input.icon.size > 256 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(input.icon.contentType ?? ''))) throw new BoosterError('Sube un icono PNG, JPEG o WebP de hasta 256 KB.')
    boosterAnchor(guild)
    const row = await record(guild, userId)
    const member = await reconcileRow(guild, row, config)
    if (!member?.premiumSince || member.user.bot) throw new BoosterError('Ese miembro no está boosteando actualmente el servidor.')
    const existing = row.customRoleId ? guild.roles.cache.get(row.customRoleId) : null
    const options: RoleEditOptions = {
      name, colors: { primaryColor, secondaryColor, tertiaryColor: null },
      permissions: 0n, mentionable: false, hoist: false, reason: `Rol personalizado de booster para ${userId}`
    }
    if (input.icon) { options.icon = input.icon.url; options.unicodeEmoji = null }
    else if (input.removeIcon) { options.icon = null; options.unicodeEmoji = null }
    let role: Role
    if (existing) {
      cosmetic(existing, config)
      role = await existing.edit(options)
    } else {
      const { colors: _colors, ...base } = options
      role = await guild.roles.create({ ...base, colors: { primaryColor, ...(secondaryColor !== null ? { secondaryColor } : {}) } })
      row.customRoleId = role.id
      try { await row.save() }
      catch (error) {
        await role.delete('No se pudo registrar el rol de booster en la base de datos').catch(cleanup => logger.error('Booster: rol pendiente de borrar', { roleId: role.id, error: String(cleanup) }))
        throw error
      }
    }
    await positionCustom(guild, role)
    await member.roles.add(role, 'Rol personalizado de booster')
    // Comprueba otra vez por si perdió el boost mientras Discord creaba el rol.
    const current = await reconcileRow(guild, row, config)
    if (!current?.premiumSince || !row.customRoleId) throw new BoosterError('El miembro dejó de boostear durante la operación; se ha retirado el rol.')
    return role
  })
}

/** Adopta un rol personal existente conservando nombre, colores e icono. */
export async function linkCustomBoosterRole(guild: Guild, userId: string, roleId: string): Promise<Role> {
  return exclusive(guild, async () => {
    const config = await prepare(guild)
    const role = guild.roles.cache.get(roleId)
    if (!role) throw new BoosterError('Ese rol ya no existe.')
    if ([config.boosterDoubleRoleId, BOOSTER_ANCHOR_ROLE_ID].includes(roleId)) throw new BoosterError('Selecciona el rol personal, no el rol doble ni el separador.')
    cosmetic(role, config)
    boosterAnchor(guild)
    const owner = await Booster.findOne({ guildId: guild.id, customRoleId: roleId })
    if (owner && owner.userId !== userId) throw new BoosterError('Ese rol ya está vinculado a otro miembro.')
    const row = await record(guild, userId)
    const member = await reconcileRow(guild, row, config)
    if (!member?.premiumSince || member.user.bot) throw new BoosterError('Ese miembro no está boosteando actualmente el servidor.')
    if (row.customRoleId && row.customRoleId !== roleId) throw new BoosterError('Ese miembro ya tiene otro rol personalizado registrado. Elimínalo antes de vincular este.')
    if (!member.roles.cache.has(roleId)) throw new BoosterError('El miembro debe tener ya asignado el rol que quieres vincular.')
    // La caché de role.members puede estar incompleta: comprobar todos los miembros
    // evita adoptar un rol compartido que después se borraría al terminar el boost.
    const members = await guild.members.fetch()
    if (members.some(other => other.id !== userId && other.roles.cache.has(roleId))) throw new BoosterError('Ese rol está compartido con otros miembros; solo se pueden vincular roles personales.')
    row.customRoleId = roleId
    await row.save()
    const current = await reconcileRow(guild, row, config)
    if (!current?.premiumSince || !row.customRoleId) throw new BoosterError('El miembro dejó de boostear durante la vinculación; se ha retirado el rol.')
    return role
  })
}

export async function adjustBoosterCount(guild: Guild, userId: string, count: number, actorId: string): Promise<void> {
  return exclusive(guild, async () => {
    if (!Number.isSafeInteger(count) || count < 0) throw new BoosterError('La cantidad debe ser un entero igual o mayor que cero.')
    const config = await prepare(guild)
    const row = await record(guild, userId)
    const member = await reconcileRow(guild, row, config)
    if (!member?.premiumSince || member.user.bot) throw new BoosterError('Ese miembro no está boosteando actualmente el servidor.')
    row.manualBoosts = count
    row.manualSince = new Date()
    row.adjustedBy = actorId
    await row.save()
    await reconcileRow(guild, row, config)
  })
}

export async function trackBoostMessage(message: Message, reconcile = true): Promise<boolean> {
  const amount = boostAmount(message)
  const guild = message.guild
  if (!amount || !guild || guild.id !== guildId || message.author.bot) return false
  return exclusive(guild, async () => {
    if (mongoose.connection.readyState !== 1) return false
    await BoostEvent.updateOne({ messageId: message.id }, { $setOnInsert: {
      messageId: message.id, guildId: guild.id, userId: message.author.id,
      occurredAt: message.createdAt, amount
    } }, { upsert: true })
    await record(guild, message.author.id)
    if (reconcile) {
      const config = await prepare(guild)
      const row = await Booster.findOne({ guildId: guild.id, userId: message.author.id })
      if (row) await reconcileRow(guild, row, config)
    }
    return true
  })
}

export async function reconcileBoosterMember(guild: Guild, userId: string): Promise<void> {
  if (guild.id !== guildId || mongoose.connection.readyState !== 1) return
  return exclusive(guild, async () => {
    const row = await Booster.findOne({ guildId: guild.id, userId })
    if (row) await reconcileRow(guild, row, await prepare(guild))
  })
}

export async function syncBoosters(client: Client): Promise<{ checked: number; failed: number }> {
  const guild = await client.guilds.fetch(guildId)
  let historyFailed = 0
  try {
    // El canal es el de mensajes del sistema de Discord. La primera recuperación
    // alcanza 1000 mensajes; las siguientes solo necesitan comprobar los 100 recientes.
    if (guild.systemChannel) {
      await importBoostHistory(guild.systemChannel, recoveredHistory.has(guild) ? 100 : 1000)
      recoveredHistory.add(guild)
    }
  } catch (error) {
    historyFailed = 1
    logger.error('Booster: no se pudo recuperar el historial de avisos', { error: String(error) })
  }
  return exclusive(guild, async () => {
    const config = await prepare(guild)
    const rows = await Booster.find({ guildId: guild.id })
    let failed = historyFailed
    for (const row of rows) {
      try { await reconcileRow(guild, row, config) }
      catch (error) { failed++; logger.error('Booster: no se pudo sincronizar el miembro', { userId: row.userId, error: String(error) }) }
    }
    return { checked: rows.length, failed }
  })
}

/** Importación acotada y repetible: los IDs de mensaje evitan duplicar avisos. */
export async function importBoostHistory(channel: import('discord.js').GuildTextBasedChannel, limit: number): Promise<number> {
  if (channel.guild.id !== guildId) throw new BoosterError('Canal de otro servidor.')
  let before: string | undefined
  let imported = 0
  for (let scanned = 0; scanned < limit;) {
    const messages = await channel.messages.fetch({ limit: Math.min(100, limit - scanned), before })
    if (!messages.size) break
    for (const message of messages.values()) if (await trackBoostMessage(message, false)) imported++
    scanned += messages.size
    before = messages.last()!.id
  }
  return imported
}
