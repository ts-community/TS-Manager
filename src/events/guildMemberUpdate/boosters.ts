import type { Event } from '../../types/events'
import { reconcileBoosterMember } from '../../services/boosters'
import logger from '../../utils/logger'

export default {
  async execute(previous, member) {
    if (!previous.partial && previous.premiumSinceTimestamp === member.premiumSinceTimestamp) return
    try { await reconcileBoosterMember(member.guild, member.id) }
    catch (error) { logger.error('Booster: no se pudo actualizar el miembro', { userId: member.id, error: String(error) }) }
  }
} satisfies Event<'guildMemberUpdate'>
