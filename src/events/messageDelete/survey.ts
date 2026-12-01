import type { Event } from '../../types/events'
import { staffChannels } from '../../config/staffChannels'
import { staffApi } from '../../services/staff'
import { nativePollsEnabled } from '../../services/surveys'
export default {async execute(message) {
  if(nativePollsEnabled() && message.guildId===staffChannels.guild && message.channelId===staffChannels.polls)
    await staffApi(null,'surveys/withdraw',{messageId:message.id})
}} satisfies Event<'messageDelete'>
