import type { Event } from '../../types/events'
import { reconcileBoosterMember } from '../../services/boosters'
import logger from '../../utils/logger'

export default {
  async execute(member) {
    try { await reconcileBoosterMember(member.guild, member.id) }
    catch (error) { logger.error('Booster: no se pudo limpiar el miembro saliente', { userId: member.id, error: String(error) }) }
  }
} satisfies Event<'guildMemberRemove'>
