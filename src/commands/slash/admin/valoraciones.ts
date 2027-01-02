import { SlashCommandBuilder, EmbedBuilder } from 'discord.js'
import type { SlashCommand } from '../../../types/commands'
import Review from '../../../models/Review'
import { SERVICE_LABEL } from '../../../services/tickets'

export default {
  data: new SlashCommandBuilder()
    .setName('valoraciones')
    .setDescription('Ver las valoraciones del servicio'),

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'Este comando solo puede ser usado en servidores.',
        ephemeral: true
      })
    }

    await interaction.deferReply({ ephemeral: true })
    const [stats, reviews] = await Promise.all([
      Review.aggregate<{ total: number; average: number }>([
        { $match: { guildId: interaction.guild.id } },
        { $group: { _id: null, total: { $sum: 1 }, average: { $avg: '$rating' } } }
      ]),
      Review.find({ guildId: interaction.guild.id }).sort({ createdAt: -1 }).limit(5).lean()
    ])
    if (!stats[0]?.total) {
      return interaction.editReply({
        content: 'Aún no se han registrado valoraciones.',
      })
    }

    const { average, total } = stats[0]
    const lines = reviews.slice(0, 5).map(review => {
      const stars = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating)
      const comment = review.comment ? ` ${review.comment.slice(0, 200)}` : ''
      return `${stars} <@${review.userId}> \`${SERVICE_LABEL[review.service]}\`${comment}`
    })

    const embed = new EmbedBuilder()
      .setColor('#FEE75C')
      .setTitle('Valoraciones del servicio')
      .setDescription(`★ ${average.toFixed(1)}. ${total} valoraciones.\n\n${lines.join('\n')}`)
    return interaction.editReply({ embeds: [embed] })
  }
} satisfies SlashCommand
