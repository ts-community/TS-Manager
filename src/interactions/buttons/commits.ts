import { ComponentType, MessageFlags, type ButtonInteraction } from 'discord.js'
import { parseCommitsButton, readCommits, toggleDetails } from '../../services/commitDetails'
import logger from '../../utils/logger'

export default {
  async execute(interaction: ButtonInteraction) {
    const button = parseCommitsButton(interaction.customId)
    const card = interaction.message.components[0]?.toJSON()
    if (!button || card?.type !== ComponentType.Container) return

    let commits: Awaited<ReturnType<typeof readCommits>> = []
    if (button.open) {
      try {
        commits = await readCommits(button)
      } catch (error) {
        logger.warn('No se pudieron leer los commits del aviso', { reason: error instanceof Error ? error.message : 'Unknown error' })
      }
      if (!commits.length) {
        await interaction.reply({ content: 'Esos commits ya no están disponibles.', flags: MessageFlags.Ephemeral })
        return
      }
    }

    await interaction.update({
      components: [toggleDetails(card, button, commits)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] }
    })
  }
}
