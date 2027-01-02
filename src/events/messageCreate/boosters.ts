import type { Event } from '../../types/events'
import { trackBoostMessage } from '../../services/boosters'
import logger from '../../utils/logger'

export default {
  async execute(message) {
    try { await trackBoostMessage(message) }
    catch (error) { logger.error('Booster: no se pudo registrar el aviso', { messageId: message.id, error: String(error) }) }
  }
} satisfies Event<'messageCreate'>
