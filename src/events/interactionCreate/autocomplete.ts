import type { Event } from '../../types/events'
import logger from '../../utils/logger'
import { hasPermission } from '../../services/permissions'

export default {
  async execute(interaction, client) {
    if (!interaction.isAutocomplete()) return

    const command = client.slashCommands.get(interaction.commandName)
    if (!command?.autocomplete) return

    try {
      if (!await hasPermission(interaction, command.permission)) return await interaction.respond([])
      await command.autocomplete(interaction, client)
    } catch (error) {
      await interaction.respond([]).catch(() => {})
      logger.error('Autocomplete failed', {
        command: interaction.commandName,
        message: error instanceof Error ? error.message : 'Unknown error'
      })
    }
  }
} satisfies Event<'interactionCreate'>
