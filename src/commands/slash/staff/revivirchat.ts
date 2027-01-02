import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder } from 'discord.js'
import type { SlashCommand } from '../../../types/commands'
import { staffChannels } from '../../../config/staffChannels'
import { releaseCommand, reserveCommand } from '../../../services/commandCooldown'

const ROLE_ID = '1173666295556866089'
const COOLDOWN_MS = 24 * 60 * 60 * 1000

export default {
  data: new SlashCommandBuilder().setName('revivirchat').setDescription('Staff · enviar un aviso para activar el chat')
    .addStringOption(option => option.setName('mensaje').setDescription('Texto del aviso')
      .setRequired(true).setMinLength(1).setMaxLength(2000 - ROLE_ID.length - 5)),

  async execute(interaction) {
    if (!interaction.guild || !interaction.channel?.isSendable()) {
      return interaction.reply({ content: 'Usa este comando en un canal del servidor.', flags: MessageFlags.Ephemeral })
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })
    if (interaction.channelId !== staffChannels.general) {
      return interaction.editReply(`Este comando solo se puede usar en <#${staffChannels.general}>.`)
    }
    const text = interaction.options.getString('mensaje', true).trim()
    if (!text) return interaction.editReply('Escribe el mensaje que quieres publicar.')
    const key = `revivirchat:${interaction.guildId}:${interaction.channelId}`
    const reservation = await reserveCommand(key, interaction.id, COOLDOWN_MS)
    if (!reservation.allowed) {
      return interaction.editReply(`Ya se envió un aviso. Podrás volver a usarlo <t:${Math.floor(reservation.expiresAt.getTime() / 1000)}:R>.`)
    }
    const authorName = interaction.guild.members.cache.get(interaction.user.id)?.displayName ?? interaction.user.username
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder()
      .setCustomId(`revivirchat:${interaction.user.id}`).setLabel(`Enviado por ${authorName}`.slice(0, 80))
      .setStyle(ButtonStyle.Secondary).setDisabled(true))
    try {
      await interaction.channel.send({
        content: `<@&${ROLE_ID}> ${text}`, components: [row], allowedMentions: { parse: [], roles: [ROLE_ID] }
      })
    } catch (error) {
      await releaseCommand(key, interaction.id)
      throw error
    }
    return interaction.editReply('Aviso publicado en el chat general.')
  }
} satisfies SlashCommand
