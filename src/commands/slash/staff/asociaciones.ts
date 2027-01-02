import { staffRank } from '../../../services/permissions'
import {
  persistAssociation,
  buildAssociationDetailPayload,
  buildAssociationsListPayload,
  buildMessageCard,
  buildRemoveConfirmPayload,
  capitalizeName,
  schedulePanelsSync,
  sendAsociacionesLog,
  ASOCIACIONES_CATEGORY_ID,
  EMOJI,
  addDays,
  greenEmbed,
  servidorFilter,
  titleFromChannelName,
  toChannelSlug,
  unix
} from '../../../services/asociaciones'
import { recordContribution } from '../../../services/staff'
import {
  ActionRowBuilder,
  ChannelType,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type Collection,
  type Message
} from 'discord.js'
import type { SlashCommand } from '../../../types/commands'
import Asociacion from '../../../models/Asociacion'
import type { AsociacionDocument } from '../../../models/Asociacion'

const STAFF_MENU_ID = 'asoc-select-staff'
const ASOCIACION_MENU_ID = 'asoc-select-asociacion'

async function getLastMessageDate(channel: unknown): Promise<Date | null> {
  const manager = (channel as { messages?: { fetch: (o: { limit: number }) => Promise<Collection<string, Message>> } }).messages
  const last = await manager?.fetch({ limit: 1 }).catch(() => null)
  const firstMessage = last?.values().next().value
  return firstMessage?.createdAt ?? null
}

// Tarjeta con las asociaciones de un staff + menú para entrar a cada una
async function buildAsociacionesStaffPayload(
  interaction: ChatInputCommandInteraction,
  memberId: string,
  manage: boolean
): Promise<unknown> {
  const member = await interaction.guild!.members.fetch(memberId).catch(() => null)
  const asociaciones = await Asociacion.find({ staffEncargadoId: memberId }).sort({ servidor: 1 })
  const staffName = member?.displayName ?? `<@${memberId}>`

  if (!asociaciones.length) {
    return buildMessageCard(
      `## ${EMOJI.asociacion} Sin asociaciones\n\n**${staffName}** todavía no participa en ninguna asociación.`
    )
  }

  if (asociaciones.length === 1) {
    return buildAssociationDetailPayload(asociaciones[0], { canEdit: manage, canDelete: manage })
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId(ASOCIACION_MENU_ID)
    .setPlaceholder('Selecciona una asociación para ver su información')
  for (const a of asociaciones.slice(0, 25)) {
    menu.addOptions({ label: capitalizeName(a.servidor).slice(0, 100), value: a.id.toString() })
  }

  return buildAssociationsListPayload(asociaciones, {
    title: `Asociaciones de ${staffName}`,
    menu
  })
}

async function findAsociacion(value: string) {
  const id = value.trim()
  // Solo buscar por _id si el valor es un ObjectId válido; si no, Mongoose lanza CastError
  if (/^[a-f\d]{24}$/i.test(id)) {
    const byId = await Asociacion.findById(id)
    if (byId) return byId
  }
  return await Asociacion.findOne(servidorFilter(value))
}

export default {
  data: new SlashCommandBuilder()
    .setName('asociaciones')
    .setDescription('Gestión de asociaciones')
    .addSubcommand(sub =>
      sub
        .setName('ver')
        .setDescription('Muestra la información de una asociación o de las que gestiona un staff')
        .addStringOption(o =>
          o
            .setName('asociacion')
            .setDescription('Ver una asociación concreta (búsqueda por nombre)')
            .setRequired(false)
            .setAutocomplete(true)
        )
        .addUserOption(o => o.setName('encargado').setDescription('Ver las asociaciones gestionadas por este staff').setRequired(false))
    )
    .addSubcommand(sub =>
      sub
        .setName('crear')
        .setDescription('Crea una asociación nueva o adosa un canal ya existente')
        .addUserOption(o => o.setName('representante').setDescription('Representante de la asociación').setRequired(true))
        .addIntegerOption(o => o.setName('dias').setDescription('Días entre renovaciones').setMinValue(1).setMaxValue(365).setRequired(true))
        .addStringOption(o => o.setName('emoji').setDescription('Emoji del canal nuevo (formato 「emoji」nombre-a-nombre)'))
        .addStringOption(o => o.setName('nombre').setDescription('Nombre de la asociación, con mayúsculas correctas').setMinLength(1).setMaxLength(64))
        .addChannelOption(o => o.setName('canal').setDescription('Canal ya existente (si no se crea uno nuevo)').addChannelTypes(ChannelType.GuildText))
        .addUserOption(o => o.setName('encargado').setDescription('Miembro del staff encargado de esta asociación (por defecto: tú)'))
    )
    .addSubcommand(sub =>
      sub
        .setName('editar')
        .setDescription('Edita los campos de una asociación')
        .addStringOption(o =>
          o
            .setName('asociacion')
            .setDescription('Asociación a editar')
            .setRequired(true)
            .setAutocomplete(true)
        )
        .addStringOption(o => o.setName('nombre').setDescription('Nuevo nombre de la asociación, con mayúsculas correctas').setMinLength(1).setMaxLength(64))
        .addUserOption(o => o.setName('representante').setDescription('Nuevo representante de la asociación'))
        .addUserOption(o => o.setName('encargado').setDescription('Nuevo miembro del staff encargado de la asociación'))
        .addIntegerOption(o => o.setName('dias').setDescription('Nueva frecuencia de renovación, en días').setMinValue(1).setMaxValue(365))
        .addChannelOption(o => o.setName('canal').setDescription('Nuevo canal de la asociación').addChannelTypes(ChannelType.GuildText))
    )
    .addSubcommand(sub =>
      sub
        .setName('quitar')
        .setDescription('Retira el registro de una asociación, conservando el canal')
        .addStringOption(o =>
          o
            .setName('asociacion')
            .setDescription('Asociación a eliminar')
            .setRequired(true)
            .setAutocomplete(true)
        )
    ),

  async autocomplete(interaction) {
    const rank=await staffRank(interaction)
    if(!rank.staff || interaction.options.getSubcommand()!=='ver' && !rank.instructor) return interaction.respond([])
    const focused = interaction.options.getFocused(true)
    const search = String(focused.value).toLowerCase()
    const asociaciones = await Asociacion.find().sort({ servidor: 1 })

    const seen = new Set<string>()
    const options: { name: string, value: string }[] = []
    for (const a of asociaciones) {
      if (!a.servidor.toLowerCase().includes(search)) continue
      const name = capitalizeName(a.servidor).slice(0, 100)
      if (seen.has(name.toLowerCase())) continue
      seen.add(name.toLowerCase())
      options.push({ name, value: a.id.toString() })
      if (options.length >= 25) break
    }

    await interaction.respond(options)
  },

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild) {
      return interaction.reply({ content: 'Este comando solo puede usarse en un servidor.' })
    }

    const sub = interaction.options.getSubcommand()

    await interaction.deferReply({ ephemeral: true })
    const rank=await staffRank(interaction), manage=rank.instructor
    if(!rank.staff || sub!=='ver' && !manage) return interaction.editReply({content:'Permiso insuficiente en TS.'})

    const reply = async (content: string) => {
      await interaction.editReply({ content })
    }

    /* ------------------- ver ------------------- */
    if (sub === 'ver') {
      const asociacionParam = interaction.options.getString('asociacion')
      const staffUser = interaction.options.getUser('encargado')
      if (asociacionParam && staffUser) return reply('Elige una asociación o un encargado, no ambos.')

      if (asociacionParam) {
        const asociacion = await findAsociacion(asociacionParam)
        if (!asociacion) {
          return reply(`No se encontró ninguna asociación con \`${asociacionParam}\`.`)
        }

        return interaction.editReply(
          buildAssociationDetailPayload(asociacion, { canEdit: manage, canDelete: manage }) as never
        )
      }

      if (staffUser) {
        return interaction.editReply(await buildAsociacionesStaffPayload(interaction, staffUser.id,manage) as never)
      }

      // Sin parámetros: menú para elegir el staff/miembro
      const menu = new UserSelectMenuBuilder()
        .setCustomId(STAFF_MENU_ID)
        .setPlaceholder('Selecciona el staff o miembro a consultar')
      return interaction.editReply(buildMessageCard(
        `# ${EMOJI.asociacion} ¿A quién consultamos?\n\n` +
        'Elige a un miembro del menú de abajo y verás sus asociaciones; si gestiona varias, podrás elegir una para ver toda la info con botones de editar/eliminar.',
        { actionRow: new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(menu) }
      ) as never)
    }

    /* ------------------- crear ------------------- */
    if (sub === 'crear') {
      const canalOpt = interaction.options.getChannel('canal')
      const emoji = interaction.options.getString('emoji')?.trim()
      const nombreRaw = interaction.options.getString('nombre')?.trim()
      const nombreOpt = nombreRaw ? capitalizeName(nombreRaw) : null
      const representante = interaction.options.getUser('representante', true)
      const dias = interaction.options.getInteger('dias', true)
      const staffEncargadoId = interaction.options.getUser('encargado')?.id ?? interaction.user.id
      if (representante.bot) return reply('El representante debe ser una persona.')
      if (!(await staffRank({ guild: interaction.guild, user: { id: staffEncargadoId } })).staff) return reply('El encargado debe ser un miembro del staff registrado.')

      let canal = canalOpt
      const servidorDisplay = nombreOpt ?? (canal ? titleFromChannelName(canal.name ?? '') : '')
      if (!servidorDisplay) return reply('Indica el nombre de la asociación.')
      if (await Asociacion.findOne(servidorFilter(servidorDisplay))) return reply(`Ya existe una asociación guardada con el nombre "${servidorDisplay}".`)
      if (canal && await Asociacion.exists({ canalId: canal.id })) return reply('Ese canal ya está vinculado a otra asociación.')
      let createdChannel: import('discord.js').TextChannel | null = null

      if (canal) {
        // Usamos un canal ya existente
      } else {
        // Creamos un canal nuevo con el formato 「emoji」nombre-con-guiones
        if (!emoji || !nombreOpt) {
          return reply('Si no eliges un canal existente, debes indicar `emoji` y `nombre` para crear el canal nuevo.')
        }
        const category = await interaction.guild.channels.fetch(ASOCIACIONES_CATEGORY_ID).catch(() => null)
        if (!category || category.type !== ChannelType.GuildCategory) {
          return reply('No se encontró la categoría de asociaciones configurada.')
        }

        const channelName = `「${emoji}」${toChannelSlug(servidorDisplay)}`
        const created = await interaction.guild.channels.create({
          name: channelName,
          type: ChannelType.GuildText,
          parent: category.id
        })
        createdChannel = created
        try { await created.lockPermissions() } catch (error) {
          await created.delete('No se pudieron aplicar permisos de la asociación').catch(() => {})
          throw error
        }
        canal = created
      }

      // Canal vacío: la renovación cuenta desde ahora, pero lastRenovationDate se deja
      // fuera del cooldown de plantillas para que el primer mensaje reciba la plantilla
      const lastMessage = await getLastMessageDate(canal)
      const lastMessageDate = lastMessage ?? new Date()
      let asociacion: AsociacionDocument
      try {
      asociacion = await Asociacion.create({
        servidor: servidorDisplay,
        representanteId: representante.id,
        renovacionDias: dias,
        canalId: canal.id,
        staffEncargadoId,
        lastRenovationDate: lastMessage ?? new Date(Date.now() - 10 * 60 * 1000),
        nextRenovationDate: addDays(lastMessageDate, dias)
      })
      } catch (error) {
        if (createdChannel) await createdChannel.delete('No se pudo guardar la asociación').catch(cleanup => console.error('Canal de asociación pendiente de borrar:', createdChannel!.id, cleanup))
        throw error
      }

      await recordContribution(interaction.guild, interaction.user.id, 'associations', asociacion.id, Date.now(), { responsibleId:staffEncargadoId,representativeId:asociacion.representanteId,associationId:asociacion.id,channelId:asociacion.canalId,interactionId:interaction.id })
        .catch(error => console.error('No se pudo registrar la alianza en el seguimiento:', error))

      await sendAsociacionesLog(
        interaction.client,
        greenEmbed().setTitle('📋 LOG: Asociación Creada').setDescription(
          `**Ejecutado por:** ${interaction.user}\n` +
          `${EMOJI.servidor} **Asociación:** ${capitalizeName(asociacion.servidor)}\n` +
          `${EMOJI.canal} **Canal:** <#${asociacion.canalId}>\n` +
          `${EMOJI.representante} **Representante:** ${representante}\n` +
          `${EMOJI.staff} **Staff encargado:** <@${staffEncargadoId}>\n` +
          `${EMOJI.renovacion} **Renovación:** cada ${dias} días`
        ).setTimestamp()
      )

      schedulePanelsSync(interaction.client)

      return interaction.editReply(buildAssociationDetailPayload(asociacion, {
        canEdit: true,
        canDelete: true,
        intro: '✅ **Asociación creada correctamente.**',
        showLastRenewal: false
      }) as never)
    }

    /* ------------------- editar ------------------- */
    if (sub === 'editar') {
      const nombreOpt = interaction.options.getString('asociacion', true)
      const asociacion = await findAsociacion(nombreOpt)
      if (!asociacion) return reply(`No se encontró ninguna asociación con \`${nombreOpt}\`.`)

      const nuevoNombreRaw = interaction.options.getString('nombre')?.trim()
      const nuevoNombre = nuevoNombreRaw ? capitalizeName(nuevoNombreRaw) : null
      const nuevoRepresentante = interaction.options.getUser('representante')
      const nuevoEncargado = interaction.options.getUser('encargado')
      const nuevaDuracion = interaction.options.getInteger('dias')
      const nuevoCanal = interaction.options.getChannel('canal')

      if (!nuevoNombre && !nuevoRepresentante && !nuevoEncargado && !nuevaDuracion && !nuevoCanal) {
        return reply('Indica al menos un cambio: `nombre`, `representante`, `encargado`, `dias` o `canal`.')
      }

      if (nuevoNombre && nuevoNombre.toLowerCase() !== asociacion.servidor.toLowerCase()) {
        const duplicada = await Asociacion.findOne({ ...servidorFilter(nuevoNombre), _id: { $ne: asociacion._id } })
        if (duplicada) {
          return reply(`Ya existe otra asociación guardada con el nombre "${nuevoNombre}".`)
        }
      }

      const cambios: string[] = []
      const antes = asociacion.servidor

      if (nuevoNombre && nuevoNombre !== asociacion.servidor) {
        asociacion.servidor = nuevoNombre
        cambios.push(`${EMOJI.servidor} **Nombre:** ${antes} → **${nuevoNombre}**`)
      }
      if (nuevoRepresentante && nuevoRepresentante.id !== asociacion.representanteId) {
        const anterior = asociacion.representanteId
        asociacion.representanteId = nuevoRepresentante.id
        cambios.push(`${EMOJI.representante} **Representante:** ${anterior ? `<@${anterior}>` : '*sin asignar*'} → ${nuevoRepresentante}`)
      }
      if (nuevoEncargado && nuevoEncargado.id !== asociacion.staffEncargadoId) {
        const anterior = asociacion.staffEncargadoId
        asociacion.staffEncargadoId = nuevoEncargado.id
        cambios.push(`${EMOJI.staff} **Staff encargado:** ${anterior ? `<@${anterior}>` : '*sin asignar*'} → ${nuevoEncargado}`)
      }
      if (nuevoCanal && nuevoCanal.id !== asociacion.canalId) {
        const anterior = asociacion.canalId
        asociacion.canalId = nuevoCanal.id
        cambios.push(`${EMOJI.canal} **Canal:** <#${anterior}> → <#${nuevoCanal.id}>`)
      }
      if (nuevaDuracion && nuevaDuracion !== asociacion.renovacionDias) {
        const anterior = asociacion.renovacionDias
        asociacion.renovacionDias = nuevaDuracion
        asociacion.nextRenovationDate = addDays(new Date(asociacion.lastRenovationDate as Date), nuevaDuracion)
        asociacion.renovacionAvisada = false
        const next = unix(asociacion.nextRenovationDate)
        cambios.push(`${EMOJI.renovacion} **Frecuencia:** cada ${anterior} → **cada ${nuevaDuracion}** día(s). ${EMOJI.proxima} Próxima: <t:${next}:R>`)
      }

      if (!cambios.length) {
        return reply('No hay nada que cambiar: todos los campos indicados ya tenían esos valores.')
      }

      await persistAssociation(asociacion,interaction.guild,interaction.user.id,interaction.id)

      await sendAsociacionesLog(
        interaction.client,
        greenEmbed().setTitle('📋 LOG: Asociación Editada').setDescription(
          `**Ejecutado por:** ${interaction.user}\n` +
          `${EMOJI.servidor} **Asociación:** ${capitalizeName(asociacion.servidor)} (<#${asociacion.canalId}>)\n\n` +
          cambios.join('\n')
        ).setTimestamp()
      )

      return interaction.editReply(buildAssociationDetailPayload(asociacion, {
        canEdit: true,
        canDelete: true,
        intro: `✏️ **Cambios aplicados**\n${cambios.join('\n')}`
      }) as never)
    }

    /* ------------------- quitar ------------------- */
    if (sub === 'quitar') {
      const nombreOpt = interaction.options.getString('asociacion', true)
      const asociacion = await findAsociacion(nombreOpt)
      if (!asociacion) return reply(`No se encontró ninguna asociación con \`${nombreOpt}\`.`)

      return interaction.editReply(buildRemoveConfirmPayload(asociacion) as never)
    }
  }
} satisfies SlashCommand
