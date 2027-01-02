import Asociacion from '../models/Asociacion'
import logger from '../utils/logger'
import mongoose from 'mongoose'
import { observeDue } from './staff'
import { staffChannels } from '../config/staffChannels'
import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  ContainerBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MessageFlags,
  type Client,
  type Message,
  type MessageActionRowComponentBuilder,
  ChannelType,
  type Guild,
  PermissionFlagsBits
} from 'discord.js'
import type { AsociacionDocument } from '../models/Asociacion'
import { guildId as botGuildId } from '../config/env'
import { staffRank } from './permissions'
import { createServer } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'

// Paneles y renovaciones

// Re-export logger for consumers
export { logger }

// Type alias for Discord.js Container (Components V2)
export type Container = InstanceType<typeof ContainerBuilder>

// Canal donde se registran logs, avisos de renovación y salidas de representantes
export const ASOCIACIONES_LOG_CHANNEL_ID = staffChannels.associationLog

// Categoría donde se crean los canales de asociación
export const ASOCIACIONES_CATEGORY_ID = staffChannels.associationCategory

// Rol que silencia el ping del aviso de renovación automática
export const ASOCIACIONES_PING_ROLE_ID = '1219196487011930194'

export const ASOCIACIONES_COLOR = 0x2ecc71

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_CONTAINER_CHARS = 3800

export const EMOJI = {
  asociacion: '🤝',
  representante: '👤',
  renovacion: '⏱️',
  canal: '📢',
  proxima: '📅',
  ultima: '⏮️',
  staff: '🛠️',
  servidor: '🏰',
  avisada: '🔔',
  creada: '🗓️'
} as const

export function greenEmbed(): EmbedBuilder {
  return new EmbedBuilder().setColor(ASOCIACIONES_COLOR)
}

export function unix(date: Date | string | number): number {
  return Math.floor(new Date(date).getTime() / 1000)
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS)
}

// Quita la decoración del nombre del canal (bullets, corchetes, emojis). Ej: "•〔🪽〕etheria" -> "etheria"
export function cleanChannelName(rawName: string): string {
  return rawName
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[-_]+/g, ' ')
    .trim()
}

// Nombre display a partir del canal: "「❤」el-sotano-oficial" -> "El Sotano Oficial"
export function titleFromChannelName(rawName: string): string {
  return capitalizeName(cleanChannelName(rawName))
}

// Monosílabo aproximado: una sola agrupación de vocales (o ninguna, tipo "TS")
function isMonosyllable(word: string): boolean {
  const groups = word.toLowerCase().match(/[aeiouáéíóúü]+/g)
  return !groups || groups.length <= 1
}

// Nombre para mostrar: primera letra de cada palabra en mayúscula, salvo monosílabos.
// Respeta mayúsculas ya existentes (siglas, nombres propios). "la casa de papel" -> "La Casa de Papel"
export function capitalizeName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return trimmed
  return trimmed
    .split(/\s+/)
    .map((word, index) => {
      if (!word) return word
      // Si el usuario ya puso mayúsculas (siglas, nombres propios...), no las tocamos
      if (word !== word.toLowerCase()) return word
      if (index > 0 && isMonosyllable(word)) return word
      return word.charAt(0).toUpperCase() + word.slice(1)
    })
    .join(' ')
}

// Nombre de canal en formato minúsculas-con-guiones: "El Sótano Oficial" -> "el-sotano-oficial"
export function toChannelSlug(display: string): string {
  return display
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Búsqueda por "servidor" ignorando mayúsculas/minúsculas
export function servidorFilter(servidor: string) {
  return { servidor: new RegExp(`^${escapeRegExp(servidor)}$`, 'i') }
}

// Los embeds de un mismo mensaje no pueden superar 10 embeds ni 6000 caracteres combinados
const MAX_EMBEDS_PER_MESSAGE = 10
const MAX_CHARS_PER_MESSAGE = 6000
export const FIELDS_PER_EMBED = 8

function embedCharLength(embed: EmbedBuilder): number {
  const data = embed.data
  let length = 0
  if (data.title) length += data.title.length
  if (data.description) length += data.description.length
  if (data.footer?.text) length += data.footer.text.length
  if (data.author?.name) length += data.author.name.length
  for (const field of data.fields ?? []) length += field.name.length + field.value.length
  return length
}

export function packEmbedsIntoMessages(embeds: EmbedBuilder[]): EmbedBuilder[][] {
  const batches: EmbedBuilder[][] = []
  let current: EmbedBuilder[] = []
  let currentLength = 0

  for (const embed of embeds) {
    const len = embedCharLength(embed)
    if (current.length > 0 && (current.length >= MAX_EMBEDS_PER_MESSAGE || currentLength + len > MAX_CHARS_PER_MESSAGE)) {
      batches.push(current)
      current = []
      currentLength = 0
    }
    current.push(embed)
    currentLength += len
  }
  if (current.length > 0) batches.push(current)

  return batches
}

export async function sendAsociacionesLog(client: Client, embed: EmbedBuilder): Promise<void> {
  try {
    const channel = await client.channels.fetch(ASOCIACIONES_LOG_CHANNEL_ID).catch(() => null)
    if (channel?.isSendable()) await channel.send({ embeds: [embed] }).catch(() => {})
  } catch (error) {
    logger.error('Asociaciones: error enviando log', {
      message: error instanceof Error ? error.message : 'Unknown error'
    })
  }
}

// Comprueba si algún representante de asociación ha salido del servidor y avisa con embed rojo.
// Se ejecuta cada 1 h: si sigue ausente, vuelve a avisar (el aviso es idempotente a propósito).
export async function checkRepresentantesAusentes(client: Client): Promise<void> {
  const guild = await resolveGuild(client)
  if (!guild) return

  const conRepresentante = await Asociacion.find({ representanteId: { $ne: null } })
  if (!conRepresentante.length) return

  const ausentes: AsociacionDocument[] = []
  for (const asociacion of conRepresentante) {
    const repId = asociacion.representanteId as string
    // Primero la caché de miembros (sin coste); fetch solo si no está
    const esta = guild.members.cache.has(repId) ||
      (await guild.members.fetch(repId).catch(() => null)) !== null
    if (!esta) ausentes.push(asociacion)
  }

  if (!ausentes.length) return

  const embed = new EmbedBuilder()
    .setColor(0xED4245)
    .setTitle('❌ Representantes que salieron del servidor')
    .setDescription(
      ausentes
        .map(a => `${EMOJI.canal} **${capitalizeName(a.servidor)}** (<#${a.canalId}>)\n${EMOJI.representante} Representante: <@${a.representanteId}> ya no está en el servidor`)
        .join('\n\n')
    )
    .addFields({ name: 'Acción sugerida', value: 'Asigna un nuevo representante con `/asociaciones editar`.' })
    .setTimestamp()

  logger.warn('Asociaciones: representantes ausentes detectados', { cantidad: ausentes.length })
  await sendAsociacionesLog(client, embed)
}

// Avisa al staff de las asociaciones cuya fecha de renovación ya llegó
export async function checkDueAsociaciones(client: Client): Promise<void> {
  const due = await Asociacion.find({
    nextRenovationDate: { $lte: new Date() },
    renovacionAvisada: false
  })
  if (!due.length) return
  for(const row of due)await observeDue(String(row._id),row.nextRenovationDate)

  const channel = await client.channels.fetch(ASOCIACIONES_LOG_CHANNEL_ID).catch(() => null)
  if (!channel?.isSendable()) {
    logger.warn('Asociaciones: no se encontró el canal de avisos', { channelId: ASOCIACIONES_LOG_CHANNEL_ID })
    return
  }

  for (const asociacion of due) {
    const staffMention = asociacion.staffEncargadoId ? `<@${asociacion.staffEncargadoId}>` : null

    const embed = greenEmbed()
      .setTitle('🔄 Toca Renovar Asociación')
      .setDescription(
        `Ha llegado la fecha de renovación de la asociación con **${capitalizeName(asociacion.servidor)}**.\n\n` +
        `${EMOJI.representante} **Representante:** ${asociacion.representanteId ? `<@${asociacion.representanteId}>` : 'Sin asignar'}\n` +
        `${EMOJI.canal} **Canal:** <#${asociacion.canalId}>\n` +
        `${EMOJI.renovacion} **Frecuencia:** Cada ${asociacion.renovacionDias} días\n` +
        `${EMOJI.staff} **Staff Encargado:** ${staffMention ?? 'Sin asignar'}`
      )
      .setTimestamp()

    await channel.send({
      content: staffMention ?? '⚠️ Esta asociación no tiene staff encargado asignado.',
      embeds: [embed]
    }).catch(() => {})

    asociacion.renovacionAvisada = true
    await asociacion.save()
  }
}

// Funciones de editor (fusionadas de asociacionesEditor.ts)
export function buildEditorPayload(
  a: AsociacionLike,
  { canDelete = false } = {}
): { flags: number, components: Container[] } {
  const next = unix(a.nextRenovationDate)
  const dotId = asocId(a)

  const campos = [
    new StringSelectMenuOptionBuilder().setLabel('Nombre').setValue('nombre').setEmoji('🏷️'),
    new StringSelectMenuOptionBuilder().setLabel('Representante').setValue('representante').setEmoji('👤'),
    new StringSelectMenuOptionBuilder().setLabel('Staff encargado').setValue('staff-encargado').setEmoji('🛠️'),
    new StringSelectMenuOptionBuilder().setLabel('Canal').setValue('canal').setEmoji('📢'),
    new StringSelectMenuOptionBuilder().setLabel('Frecuencia de renovación').setValue('renovacion').setEmoji('⏱️')
  ]
  if (a.representanteId) {
    campos.push(new StringSelectMenuOptionBuilder().setLabel('Quitar representante').setValue('quitar-representante').setEmoji('🚫'))
  }
  if (a.staffEncargadoId) {
    campos.push(new StringSelectMenuOptionBuilder().setLabel('Quitar staff encargado').setValue('quitar-staff-encargado').setEmoji('🚫'))
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId(`asoc-edit-campo:${dotId}`)
    .setPlaceholder('Selecciona el campo a editar')
    .addOptions(campos)

  const buttons: ButtonBuilder[] = [new ButtonBuilder().setCustomId(`asoc-btn-ver:${dotId}`).setLabel('Ver tarjeta').setStyle(ButtonStyle.Secondary)]
  if (canDelete) {
    buttons.push(new ButtonBuilder().setCustomId(`asoc-btn-eliminar:${dotId}`).setLabel('Eliminar').setStyle(ButtonStyle.Danger))
  }

  const container = new ContainerBuilder()
    .setAccentColor(0x2ecc71)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ✏️ Editar: ${capitalizeName(a.servidor)}\n-# <#${a.canalId}>. Próxima renovación <t:${next}:R>`)
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('Selecciona **un campo** del menú para editarlo. Los cambios se guardan al momento y los paneles se actualizan solos.')
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons))

  return { flags: MessageFlags.IsComponentsV2, components: [container] }
}

// Tarjeta V2 simple (texto + acción opcional)
export function buildMessageCard(
  content: string,
  { color = ASOCIACIONES_COLOR, actionRow }: {
    color?: number
    actionRow?: ActionRowBuilder<MessageActionRowComponentBuilder>
  } = {}
): { flags: number, components: Container[] } {
  const container = new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content))

  if (actionRow) container.addActionRowComponents(actionRow)

  return { flags: MessageFlags.IsComponentsV2, components: [container] }
}

// Mensaje de texto fuera de cualquier contenedor (confirmaciones simples)
export function buildNoticePayload(text: string): { flags: number, components: TextDisplayBuilder[] } {
  return { flags: MessageFlags.IsComponentsV2, components: [new TextDisplayBuilder().setContent(text)] }
}

// Confirmación previa a eliminar (texto fuera y botones en un contenedor)
export function buildRemoveConfirmPayload(a: AsociacionLike): { flags: number, components: Array<TextDisplayBuilder | Container> } {
  const dotId = asocId(a)

  const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`asoc-btn-eliminar-confirmar:${dotId}`).setLabel('🗑️ Confirmar').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`asoc-btn-eliminar-cancelar:${dotId}`).setLabel('✖️ Cancelar').setStyle(ButtonStyle.Secondary)
  )

  const buttons = new ContainerBuilder()
    .setAccentColor(0xE74C3C)
    .addActionRowComponents(actionRow)

  return {
    flags: MessageFlags.IsComponentsV2,
    components: [
      new TextDisplayBuilder().setContent(
        `## 🗑️ Eliminar asociación - ${capitalizeName(a.servidor)}\n\n` +
        `${EMOJI.canal} **Canal:** <#${a.canalId}>\n\n` +
        `Confirmar **borra** la asociación de la lista y de los paneles.\n` +
        `El canal de Discord **no** se borra.\n\n` +
        `Si no es eso, pulsa **Cancelar**.`
      ),
      buttons
    ]
  }
}

// Tarjeta V2 de una asociación (mismo estilo que la lista del hilo en vivo)
export function buildAssociationDetailPayload(
  a: AsociacionLike,
  { canEdit = false, canDelete = false, hint, intro, showLastRenewal = true }: {
    canEdit?: boolean
    canDelete?: boolean
    hint?: string | null
    intro?: string
    showLastRenewal?: boolean
  } = {}
): { flags: number, components: Array<TextDisplayBuilder | Container> } {
  const next = unix(a.nextRenovationDate)
  const last = unix(a.lastRenovationDate)
  const dotId = asocId(a)

  const container = new ContainerBuilder()
    .setAccentColor(ASOCIACIONES_COLOR)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ${EMOJI.asociacion} ${capitalizeName(a.servidor)}`)
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))

  const lines = [
    `${EMOJI.canal} **Canal:** <#${a.canalId}>`,
    `${EMOJI.staff} **Staff encargado:** ${a.staffEncargadoId ? `<@${a.staffEncargadoId}>` : '*Sin asignar*'}`,
    `${EMOJI.renovacion} **Frecuencia:** cada ${a.renovacionDias} día(s)`,
    `${EMOJI.representante} **Representante:** ${a.representanteId ? `<@${a.representanteId}>` : '*Sin asignar*'}`,
    `${EMOJI.proxima} **Próxima renovación:** <t:${next}:R>`
  ]
  if (showLastRenewal) lines.push(`${EMOJI.ultima} **Última renovación:** <t:${last}:R>`)

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')))

  const buttons: ButtonBuilder[] = []
  if (canEdit) {
    buttons.push(
      new ButtonBuilder().setCustomId(`asoc-btn-editar:${dotId}`).setLabel('Editar').setStyle(ButtonStyle.Secondary)
    )
  }
  if (canDelete) {
    buttons.push(
      new ButtonBuilder().setCustomId(`asoc-btn-eliminar:${dotId}`).setLabel('Eliminar').setStyle(ButtonStyle.Danger)
    )
  }

  if (buttons.length > 0) {
    container
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
      .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons))
  } else if (hint !== null) {
    container
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(
        hint ?? '-# Para editar esta asociación usa `/asociaciones editar`. Para retirar su registro usa `/asociaciones quitar`.'
      ))
  }

  const components: Array<TextDisplayBuilder | Container> = []
  if (intro) components.push(new TextDisplayBuilder().setContent(intro))
  components.push(container)

  return { flags: MessageFlags.IsComponentsV2, components }
}

// Lista V2 de asociaciones (mismo estilo que el hilo en vivo, sin estado de renovación)
const MAX_MESSAGE_COMPONENTS = 40
const MAX_MESSAGE_TEXT = 3900

export function buildAssociationsListPayload(
  asociaciones: AsociacionLike[],
  { title, menu }: { title: string, menu?: StringSelectMenuBuilder } = { title: 'Asociaciones' }
): { flags: number, components: Container[] } {
  const header = `## ${EMOJI.asociacion} ${title} (${asociaciones.length})`
  const container = new ContainerBuilder().setAccentColor(ASOCIACIONES_COLOR)
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(header))
  container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))

  // El contenedor, la cabecera y su separador ya ocupan 3 componentes.
  let componentCount = 3
  let textLength = header.length
  // Reserva para el menú (ActionRow + select) y para el aviso de truncado.
  const reservedComponents = (menu ? 2 : 0) + 1
  const reservedText = 120

  const contents: string[] = []
  for (const a of asociaciones.slice(0, 25)) {
    const next = unix(a.nextRenovationDate)
    const last = unix(a.lastRenovationDate)
    const content = [
      `### ${EMOJI.servidor} ${capitalizeName(a.servidor)}`,
      `${EMOJI.canal} **Canal:** <#${a.canalId}>`,
      `${EMOJI.staff} **Staff encargado:** ${a.staffEncargadoId ? `<@${a.staffEncargadoId}>` : '*Sin asignar*'}`,
      `${EMOJI.renovacion} **Frecuencia:** cada ${a.renovacionDias} día(s)`,
      `${EMOJI.representante} **Representante:** ${a.representanteId ? `<@${a.representanteId}>` : '*Sin asignar*'}`,
      `${EMOJI.proxima} **Próxima renovación:** <t:${next}:R>`,
      `${EMOJI.ultima} **Última renovación:** <t:${last}:R>`
    ].join('\n')

    // El primer bloque no lleva separador; los siguientes sí.
    const addedComponents = contents.length === 0 ? 1 : 2
    if (
      componentCount + addedComponents + reservedComponents > MAX_MESSAGE_COMPONENTS ||
      textLength + content.length + reservedText > MAX_MESSAGE_TEXT
    ) break

    contents.push(content)
    componentCount += addedComponents
    textLength += content.length
  }

  contents.forEach((content, index) => {
    if (index > 0) container.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
  })

  if (contents.length < asociaciones.length) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `-# Mostrando ${contents.length} de ${asociaciones.length} asociaciones. Usa el menú para consultar el resto.`
    ))
  }

  if (menu) container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu))

  return { flags: MessageFlags.IsComponentsV2, components: [container] }
}

// ===== Panel types & functions (fusionados de asociacionesPanel.ts) =====

// Canal/hilo donde vive el panel "en vivo" del estado de asociaciones
export const ASOCIACIONES_LIVE_THREAD_ID = staffChannels.associationBoard
// Canal anfitrión del hilo en vivo (no se trata como asociación)
export const ASOCIACIONES_THREAD_CHANNEL_ID = '1436773704980758548'
// Icono decorativo de canales de staff en desuso (se eliminan automáticamente en cada sync)
export const STAFF_CHANNEL_PREFIX = '﹏︿'
// Roles encargados de alianzas / cazas (IDs configurados)
export const ALIANZAS_ROLE_IDS = [
  '1170449867823382649',
  '1305269600962871367',
  '1305272031729680444',
  '1305273508921737226'
]

// En Components V2 el límite de texto por mensaje es 4000 chars

export interface StaffGroup {
  staffId: string | null
  nombre: string
  items: AssociationBlockData[]
}

export interface AssociationBlockData {
  servidor: string
  canalId: string
  representanteId: string | null
  renovacionDias: number
  nextRenovationDate: Date
  emoji: string
}

export interface AsociacionLike {
  id?: string
  _id?: unknown
  servidor: string
  canalId: string
  representanteId: string | null
  staffEncargadoId: string | null
  renovacionDias: number
  lastRenovationDate: Date
  nextRenovationDate: Date
  createdAt: Date
}

export function asocId(a: AsociacionLike): string {
  return a.id ?? String(a._id ?? '')
}

function emojiFromChannelName(channelName: string | undefined): string {
  const match = /「(.+?)」/.exec(channelName ?? '')
  return match?.[1] ?? '☕'
}

// Estado de renovación (lógica del bot viejo): ✅ renovada, ⚠️ expira en <= 2 días, ❌ sin renovar
export function renewalState(nextRenovation: Date | string, now = Date.now()): { icon: string, diasRestantes: number } {
  const nextMs = new Date(nextRenovation).getTime()
  if (Number.isNaN(nextMs)) return { icon: '❌', diasRestantes: 0 }
  const diasRestantes = (nextMs - now) / DAY_MS
  return {
    icon: diasRestantes > 0 && diasRestantes <= 2 ? '⚠️' : (diasRestantes > 2 ? '✅' : '❌'),
    diasRestantes
  }
}

// Contenedores de un grupo de staff (diseño exacto del bot viejo: un mensaje V2 por asignado)
function groupContainers(group: StaffGroup): Container[] {
  const now = Date.now()
  const assigned = group.staffId !== null
  const accent = assigned ? 0x00b0f4 : 0xffcc00
  const renovadas = group.items.filter(i => renewalState(i.nextRenovationDate, now).icon !== '❌').length
  const header = assigned
    ? `### 📌 <@${group.staffId}> - ${renovadas}/${group.items.length}`
    : `### 📋 Sin asignar - ${group.items.length}`

  const containers: Container[] = []

  if (!group.items.length) {
    const empty = new ContainerBuilder().setAccentColor(accent)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(header))
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(
        assigned ? '> *El usuario no tiene asociaciones asignadas.*' : '> *No hay asociaciones sin asignar.*'
      ))
    containers.push(empty)
    return containers
  }

  let builder: ContainerBuilder | null = null
  let length = 0
  let firstInCard = true

  const startCard = () => {
    builder = new ContainerBuilder().setAccentColor(accent)
    containers.push(builder!)
    builder!.addTextDisplayComponents(new TextDisplayBuilder().setContent(header))
    // Separador entre el nombre del staff y sus asociaciones
    builder!.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    length = header.length
    firstInCard = true
  }

  for (const item of group.items) {
    const estado = renewalState(item.nextRenovationDate, now)
    const content = assigned
      ? [
          `**${estado.icon} Canal:** <#${item.canalId}>`,
          `**${EMOJI.proxima} Próxima Renovación:** <t:${unix(item.nextRenovationDate)}:R>`,
          `**${EMOJI.representante} Representante:** ${item.representanteId ? `<@${item.representanteId}>` : '*Sin representante*'}`
        ].join('\n')
      : `${EMOJI.canal} <#${item.canalId}>`

    if (!builder || length + content.length + 30 > MAX_CONTAINER_CHARS) startCard()
    const current = builder!
    if (!firstInCard) {
      current.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    }
    current.addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    length += content.length + 30
    firstInCard = false
  }

  return containers
}

// Un mensaje V2 por grupo de staff (igual que createContainerForAsociation del bot viejo)
export function renderStaffCenter(groups: StaffGroup[]): Container[] {
  return groups.flatMap(groupContainers)
}

// Embed resumen con estadísticas (igual que createSummaryEmbed del bot viejo)
export function createSummaryEmbed(groups: StaffGroup[]): EmbedBuilder {
  const now = Date.now()
  const items = groups.flatMap(g => g.items)
  const total = items.length
  const sinAsignarCount = groups.filter(g => g.staffId === null).reduce((sum, g) => sum + g.items.length, 0)

  let sinRenovar = 0
  let vencenPronto = 0
  for (const item of items) {
    const { icon } = renewalState(item.nextRenovationDate, now)
    if (icon === '❌') sinRenovar++
    else if (icon === '⚠️') vencenPronto++
  }
  const renovadas = total - sinRenovar
  const porcentajeRenovacion = total > 0 ? Math.round((renovadas / total) * 100) : 0

  return new EmbedBuilder()
    .setDescription('## 🏠 Resumen de asociaciones')
    .setColor(0x7289DA)
    .addFields(
      { name: '📈 Total', value: `\`${total}\``, inline: true },
      { name: '📋 Sin asignar', value: `\`${sinAsignarCount}\``, inline: true },
      { name: '📊 % Renovación', value: `\`${porcentajeRenovacion}%\``, inline: true },
      { name: '✅ Renovadas', value: `\`${renovadas}\``, inline: true },
      { name: '⚠️ Expiran en < 2 días', value: `\`${vencenPronto}\``, inline: true },
      { name: '❌ Sin Renovar', value: `\`${sinRenovar}\``, inline: true }
    )
    .setTimestamp()
}

export function normalizeSortKey(input: string): string {
  return input
    .normalize('NFKC')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function compareNames(a: string, b: string): number {
  return normalizeSortKey(a).localeCompare(normalizeSortKey(b), 'es')
}

// Staff ordenado por n.º de asociaciones (de más a menos); "Sin asignar" siempre al final
function sortStaffGroupsByLoad(groups: StaffGroup[]): StaffGroup[] {
  return groups.sort((a, b) => {
    if (!a.staffId) return 1
    if (!b.staffId) return -1
    if (b.items.length !== a.items.length) return b.items.length - a.items.length
    return compareNames(a.nombre, b.nombre)
  })
}

let staffCache: { at: number, groups: StaffGroup[] } | null = null
const STAFF_CACHE_TTL = 5 * 60 * 1000

// Diggestos de los mensajes del hilo en vivo por id de mensaje: evita edits idénticos en cada sync
const liveMessagesDigest = new Map<string, string>()

export async function fetchStaffGroups(client: Client): Promise<StaffGroup[]> {
  if (staffCache && Date.now() - staffCache.at < STAFF_CACHE_TTL) return staffCache.groups

  const all = await Asociacion.find()
  const grouped = new Map<string, AsociacionDocument[]>()
  for (const a of all) {
    const key = a.staffEncargadoId ?? 'sin-asignar'
    const list = grouped.get(key)
    if (list) list.push(a)
    else grouped.set(key, [a])
  }

  const guild = client.guilds.cache.get(botGuildId) ?? await client.guilds.fetch(botGuildId).catch(() => null)

  const groups: StaffGroup[] = []
  for (const [key, items] of grouped.entries()) {
    items.sort((a, b) => compareNames(a.servidor, b.servidor))
    const enriched = items.map(item => ({
      servidor: item.servidor,
      canalId: item.canalId,
      representanteId: item.representanteId,
      renovacionDias: item.renovacionDias,
      nextRenovationDate: item.nextRenovationDate,
      emoji: emojiFromChannelName(guild?.channels.cache.get(item.canalId)?.name)
    } satisfies AssociationBlockData))

    if (key === 'sin-asignar') {
      groups.push({ staffId: null, nombre: 'Sin asignar', items: enriched })
      continue
    }
    // Caché de miembros primero: evita una llamada a la API por cada staff en cada sync
    const member = guild ? (guild.members.cache.get(key) ?? await guild.members.fetch(key).catch(() => null)) : null
    groups.push({
      staffId: key,
      nombre: member?.displayName ?? `ID ${key}`,
      items: enriched
    })
  }

  sortStaffGroupsByLoad(groups)

  if (!groups.some(g => !g.staffId)) {
    groups.push({ staffId: null, nombre: 'Sin asignar', items: [] })
  }

  // Igual que en el bot viejo: los canales de la categoría que no están registrados en la DB aparecen en "Sin asignar"
  const unassignedGroup = groups.find(g => g.staffId === null)
  if (guild && unassignedGroup) {
    const category = await guild.channels.fetch(ASOCIACIONES_CATEGORY_ID).catch(() => null)
    if (category && category.type === ChannelType.GuildCategory) {
      const registered = new Set(all.map(a => a.canalId))
      const children = guild.channels.cache.filter(c => c.parentId === category.id) as unknown as Map<string, { id: string, type: number, name: string }>
      for (const child of children.values()) {
        if (child.type !== ChannelType.GuildText) continue
        if (child.id === ASOCIACIONES_THREAD_CHANNEL_ID) continue
        if (child.name.startsWith(STAFF_CHANNEL_PREFIX)) continue
        if (registered.has(child.id)) continue
        unassignedGroup.items.push({
          servidor: cleanChannelName(child.name) || child.name,
          canalId: child.id,
          representanteId: null,
          renovacionDias: 0,
          nextRenovationDate: new Date(0),
          emoji: emojiFromChannelName(child.name)
        })
      }
      unassignedGroup.items.sort((a, b) => compareNames(a.servidor, b.servidor))
    }
  }

  staffCache = { at: Date.now(), groups }
  return groups
}

export function invalidateStaffCache(): void {
  staffCache = null
}

function containerDigest(container: Container): string {
  return JSON.stringify(container.toJSON())
}

// Detecta si un mensaje ya fue enviado con Components V2 (igual que en el bot viejo)
function isV2(message: unknown): boolean {
  const flags = BigInt((message as { flags?: number | bigint } | null)?.flags ?? 0)
  return (flags & BigInt(MessageFlags.IsComponentsV2)) !== 0n
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function resolveGuild(client: Client) {
  return client.guilds.cache.get(botGuildId) ?? await client.guilds.fetch(botGuildId).catch(() => null)
}

const FAST_SYNC_DELAY_MS = 10_000
const SLOW_SYNC_DELAY_MS = 30 * 60 * 1000

let fastTimer: NodeJS.Timeout | null = null
let slowTimer: NodeJS.Timeout | null = null
let syncPending = false
// Si llega una petición de sync mientras hay otra en curso, se repite al terminar (si no, ese cambio se perdía)
let syncRequestedAgain = false

function runSync(client: Client): void {
  fastTimer = null
  slowTimer = null
  void syncPanels(client).catch(() => {})
}

export function schedulePanelsSync(client: Client, delayMs = FAST_SYNC_DELAY_MS): void {
  if (slowTimer) { clearTimeout(slowTimer); slowTimer = null }
  if (fastTimer) return
  fastTimer = setTimeout(() => runSync(client), delayMs).unref?.() ?? null
}

export function scheduleRenewalPanelSync(client: Client): void {
  if (fastTimer || slowTimer) return
  slowTimer = setTimeout(() => runSync(client), SLOW_SYNC_DELAY_MS).unref?.() ?? null
}

export async function syncPanels(client: Client): Promise<void> {
  if (syncPending) {
    syncRequestedAgain = true
    return
  }
  syncPending = true
  syncRequestedAgain = false
  try {
    invalidateStaffCache()
    const groups = await fetchStaffGroups(client)
    logger.info('AsociacionesPanel: sync iniciada', {
      grupos: groups.length,
      conAsignaciones: groups.filter(g => g.items.length > 0).length
    })

    await syncLiveThread(client, groups)
    logger.info('AsociacionesPanel: sync completada')
  } catch (error) {
    logger.error('AsociacionesPanel: error sincronizando paneles', {
      message: error instanceof Error ? error.message : 'Unknown error'
    })
  } finally {
    syncPending = false
  }
  if (syncRequestedAgain) {
    syncRequestedAgain = false
    await syncPanels(client)
  }
}

export async function syncLiveThread(client: Client, groups: StaffGroup[]): Promise<void> {
  if (!client.user) return
  const thread = await client.channels.fetch(ASOCIACIONES_LIVE_THREAD_ID).catch(() => null)
  if (!thread || !('isThread' in thread) || !thread.isThread()) {
    logger.warn('AsociacionesPanel: no se encontró el hilo en vivo de asociaciones', { threadId: ASOCIACIONES_LIVE_THREAD_ID })
    return
  }

  type MessageLike = { id: string, author: { id: string }, createdTimestamp: number, flags: number | bigint, edit: (p?: unknown) => Promise<unknown>, delete: (r?: string) => Promise<unknown> }
  type ThreadLike = { messages: { fetch: (opts: { limit: number }) => Promise<Map<string, MessageLike>> }, send: (p: Record<string, unknown>) => Promise<unknown> }

  const t = thread as unknown as ThreadLike
  const fetched = await t.messages.fetch({ limit: 100 }).catch(() => null)
  if (!fetched) return
  const botMsgs = Array.from(fetched.values())
    .filter(m => m.author.id === client.user!.id)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)

  // Igual que en el bot viejo: el resumen es el único mensaje clásico, el resto son V2 (uno por asignado)
  const summary = botMsgs.find(m => !isV2(m))
  const v2s = botMsgs.filter(m => isV2(m))
  const containers = renderStaffCenter(groups)

  // La lista nombra a encargados y representantes: se ven como mención, pero nunca avisan
  const allowedMentions = { parse: [] as never[] }
  const summaryEmbed = createSummaryEmbed(groups)
  const sendSection = (container: Container) =>
    t.send({ flags: MessageFlags.IsComponentsV2, components: [container], allowedMentions })

  // Sin resumen no hay orden que conservar: borrar todo y recrear
  if (!summary) {
    liveMessagesDigest.clear()
    for (const msg of botMsgs) {
      await msg.delete().catch(() => {})
      await sleep(100)
    }
    try {
      await t.send({ embeds: [summaryEmbed], allowedMentions })
      await sleep(200)
      for (const container of containers) {
        await sendSection(container)
        await sleep(200)
      }
    } catch (error) {
      logger.warn('AsociacionesPanel: fallo recreando la lista de asociaciones', {
        message: error instanceof Error ? error.message : 'Unknown error'
      })
    }
    logger.info('AsociacionesPanel: lista de asociaciones recreada en el hilo', { secciones: containers.length })
    return
  }

  // Solo se actualiza el contenido que cambió (digest en caché = cero llamadas)
  const summaryDigest = JSON.stringify(summaryEmbed.toJSON())
  let edited = 0
  if (liveMessagesDigest.get(summary.id) !== summaryDigest) {
    await summary.edit({ embeds: [summaryEmbed], allowedMentions }).catch(() => {})
    liveMessagesDigest.set(summary.id, summaryDigest)
    edited++
    await sleep(150)
  }
  // Si cambia el número de secciones se reutilizan los mensajes: se añaden o borran solo los del final
  for (let i = 0; i < containers.length; i++) {
    const message = v2s[i]
    if (!message) {
      try {
        await sendSection(containers[i])
      } catch (error) {
        logger.warn('AsociacionesPanel: fallo añadiendo una sección a la lista', {
          message: error instanceof Error ? error.message : 'Unknown error'
        })
        break
      }
      edited++
      await sleep(200)
      continue
    }
    const digest = containerDigest(containers[i])
    if (liveMessagesDigest.get(message.id) === digest) continue
    await message.edit({ flags: MessageFlags.IsComponentsV2, components: [containers[i]], allowedMentions }).catch(() => {})
    liveMessagesDigest.set(message.id, digest)
    edited++
    await sleep(150)
  }
  for (const extra of v2s.slice(containers.length)) {
    await extra.delete().catch(() => {})
    liveMessagesDigest.delete(extra.id)
    edited++
    await sleep(100)
  }
  if (edited > 1) logger.info('AsociacionesPanel: hilo en vivo actualizado', { mensajes: edited })
}

// Edición de asociaciones

export class AssociationIssue extends Error {
  constructor(public status:number,message:string){super(message)}
}
export async function persistAssociation(row:AsociacionDocument,guild:Guild,actor:string,key:string) {
  if(!(await staffRank({guild,user:{id:actor}})).instructor) throw new AssociationIssue(403,'Se requiere Instructor o superior.')
  if(row.isModified('staffEncargadoId') && row.staffEncargadoId && !(await staffRank({guild,user:{id:row.staffEncargadoId}})).staff) throw new AssociationIssue(400,'Selecciona un encargado del equipo.')
  if(row.isModified('representanteId') && row.representanteId && !await guild.members.fetch(row.representanteId).catch(()=>null)) throw new AssociationIssue(400,'El representante debe pertenecer al servidor.')
  row.ultimaOperacion=key
  try{await row.save()}catch(e){
    if(e instanceof mongoose.Error.VersionError || (e as {code:number}).code===11000)throw new AssociationIssue(409,'Ha cambiado la asociación o el nombre ya existe.')
    throw e
  }
  const target='/asociaciones/'+row.id
  await mongoose.connection.db!.collection('panel_activity').updateOne({key:'association:'+key},{$setOnInsert:{key:'association:'+key,guildId:guild.id,actorId:actor,actor,section:'asociaciones',action:'Editó la asociación',detail:row.servidor,href:target,destinationId:row.canalId,at:new Date()}},{upsert:true})
  schedulePanelsSync(guild.client)
}
export async function editAssociation(client:Client,actor:string,id:string,body:Record<string,unknown>) {
  const guild=await client.guilds.fetch(staffChannels.guild)
  if(!(await staffRank({guild,user:{id:actor}})).instructor)throw new AssociationIssue(403,'Se requiere Instructor o superior.')
  const row=mongoose.isValidObjectId(id)?await Asociacion.findById(id):null
  const channel=row && await guild.channels.fetch(row.canalId).catch(()=>null)
  const member=await guild.members.fetch({user:actor,force:true})
  if(!row||!channel||channel.guildId!==guild.id||!channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory]))throw new AssociationIssue(404,'Asociación no disponible.')
  const key=String(body.requestId||'')
  if(!/^[\w-]{12,80}$/.test(key))throw new AssociationIssue(400,'Falta la clave de operación.')
  if(row.ultimaOperacion===actor+':'+key)return {id:row.id,revision:row.__v}
  if(!Number.isSafeInteger(body.revision)||Number(row.__v||0)!==body.revision)throw new AssociationIssue(409,'La ficha ha cambiado. Compara tu edición.')
  const name=String(body.servidor||'').trim(),days=Number(body.renovacionDias)
  if(!name||name.length>64||!Number.isInteger(days)||days<1||days>365)throw new AssociationIssue(400,'Revisa el nombre y la frecuencia (1–365 días).')
  if(await Asociacion.exists({...servidorFilter(name),_id:{$ne:row._id}}))throw new AssociationIssue(409,'El nombre ya existe.')
  for(const field of ['representanteId','staffEncargadoId'] as const){
    const value=body[field]
    if(value!==null && (typeof value!=='string'||!/^\d{5,25}$/.test(value)))throw new AssociationIssue(400,'Identificador de miembro no válido.')
    row[field]=value
  }
  row.servidor=capitalizeName(name)
  if(row.renovacionDias!==days){row.renovacionDias=days;row.nextRenovationDate=addDays(row.lastRenovationDate,days);row.renovacionAvisada=false}
  await persistAssociation(row,guild,actor,actor+':'+key)
  await sendAsociacionesLog(client,greenEmbed().setTitle('Asociación editada').setDescription('<@'+actor+'> actualizó '+row.servidor+' desde el panel.').setTimestamp())
  return {id:row.id,revision:row.__v}
}

// Servicio HTTP interno

export function startAssociationHttp(client:Client) {
  const secret=process.env.INTERNAL_API_KEY
  if(!secret || !process.env.STAFF_MANAGER_PORT)return
  const hash=(s:string)=>createHash('sha256').update(s).digest()
  const server=createServer(async(req,res)=>{
    const send=(status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
    const path=req.url?.match(/^\/internal\/staff\/associations\/([0-9a-f]{24})$/)
    if(req.method!=='PATCH'||!path)return send(404,{error:'Operación no disponible.'})
    if(!timingSafeEqual(hash(secret),hash(String(req.headers['x-internal-key']||''))))return send(401,{error:'No autorizado.'})
    try {
      let raw=''
      for await(const part of req){raw+=part;if(Buffer.byteLength(raw)>8192)throw new AssociationIssue(413,'Formulario demasiado grande.')}
      let body;try{body=JSON.parse(raw)}catch{throw new AssociationIssue(400,'Formulario no válido.')}
      send(200,await editAssociation(client,String(req.headers['x-discord-id']||''),path[1],body))
    } catch(e){send(e instanceof AssociationIssue?e.status:503,{error:e instanceof AssociationIssue?e.message:'Manager no pudo completar la operación.'})}
  })
  server.on('error',e=>console.error('Servicio local de asociaciones:',e.message))
  server.listen(Number(process.env.STAFF_MANAGER_PORT),'127.0.0.1')
}
