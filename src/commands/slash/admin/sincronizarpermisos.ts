import { EmbedBuilder, SlashCommandBuilder } from 'discord.js'
import type { NonThreadGuildBasedChannel } from 'discord.js'
import type { SlashCommand } from '../../../types/commands'

const SOURCE_ROLE_ID = '1107329826982989906'
const TARGET_ROLE_ID = '1577092700136808468'
const EDIT_INTERVAL_MS = 1500
const MAX_RECENT = 8

function buildOverwriteOptions(allow: string[], deny: string[]): Record<string, boolean> {
  const options: Record<string, boolean> = {}
  for (const permission of allow) options[permission] = true
  for (const permission of deny) options[permission] = false
  return options
}

export default {
  data: new SlashCommandBuilder()
    .setName('sincronizarpermisos')
    .setDescription('Copia los permisos del rol de moderador al rol de ayudante en cada canal'),

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'Este comando solo puede ser usado en servidores.'
      })
    }

    const guild = interaction.guild
    await interaction.deferReply()

    const [sourceRole, targetRole] = await Promise.all([
      guild.roles.fetch(SOURCE_ROLE_ID).catch(() => null),
      guild.roles.fetch(TARGET_ROLE_ID).catch(() => null)
    ])

    if (!sourceRole || !targetRole) {
      const missing = [
        !sourceRole ? `<@&${SOURCE_ROLE_ID}>` : null,
        !targetRole ? `<@&${TARGET_ROLE_ID}>` : null
      ].filter(Boolean).join(' y ')

      const embed = new EmbedBuilder()
        .setColor('Red')
        .setTitle('Sincronización de permisos')
        .setDescription(`No se encontraron los roles: ${missing}.`)

      return interaction.editReply({ embeds: [embed] })
    }

    const allChannels = await guild.channels.fetch()
    const channels = [...allChannels.values()]
      .filter((channel): channel is NonThreadGuildBasedChannel =>
        channel !== null
        && 'permissionOverwrites' in channel
        && channel.permissionOverwrites.cache.has(SOURCE_ROLE_ID)
      )

    let updated = 0
    let failed = 0
    let processed = 0
    const recent: string[] = []

    const render = (finished: boolean) => {
      const color = finished ? (failed > 0 ? 'Yellow' : 'Green') : 'Blue'
      const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle('Sincronización de permisos')
        .setDescription(
          `Copiando los permisos de ${sourceRole} a ${targetRole} en los canales donde está configurado.`
        )
        .addFields(
          { name: 'Procesados', value: `${processed}/${channels.length}`, inline: true },
          { name: 'Actualizados', value: String(updated), inline: true },
          { name: 'Fallidos', value: String(failed), inline: true }
        )
        .setTimestamp()

      if (recent.length > 0) {
        embed.addFields({
          name: finished ? 'Últimos canales actualizados' : 'Aplicando en',
          value: recent.join('\n')
        })
      }

      embed.setFooter({
        text: finished
          ? failed > 0
            ? 'Algunos canales no se pudieron actualizar.'
            : 'Todos los canales fueron sincronizados.'
          : 'Actualizando...'
      })

      return embed
    }

    let lastEdit = 0
    const updateMessage = async (force = false, finished = false) => {
      const now = Date.now()
      if (!force && now - lastEdit < EDIT_INTERVAL_MS) return
      lastEdit = now
      await interaction.editReply({ embeds: [render(finished)] }).catch(() => {})
    }

    await updateMessage(true)

    for (const channel of channels) {
      processed++

      const source = channel.permissionOverwrites.cache.get(SOURCE_ROLE_ID)
      if (!source) continue

      try {
        await channel.permissionOverwrites.create(
          TARGET_ROLE_ID,
          buildOverwriteOptions(source.allow.toArray(), source.deny.toArray()),
          { reason: `Sincronización de permisos desde el rol moderador (${interaction.user.tag})` }
        )

        updated++
        recent.unshift(`• ${channel.toString()}`)
        if (recent.length > MAX_RECENT) recent.pop()
      } catch {
        failed++
      }

      await updateMessage()
    }

    processed = channels.length
    await updateMessage(true, true)
  }
} satisfies SlashCommand
