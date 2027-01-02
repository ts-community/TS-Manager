import {MessageFlags,type ModalSubmitInteraction} from 'discord.js'
import {staffApi} from '../../services/staff'
import {staffRank} from '../../services/permissions'
export default {async execute(i:ModalSubmitInteraction){
  await i.deferReply({flags:MessageFlags.Ephemeral})
  if(!(await staffRank(i)).instructor)return i.editReply('Se requiere Instructor o superior.')
  const member=i.customId.split(':')[1]
  await staffApi(i.user.id,'tracking/members/'+member+'/notes',{text:i.fields.getTextInputValue('text'),requestId:i.id})
  await i.editReply('Observación guardada. https://panel.tscommunity.es/seguimiento?miembro='+member)
}}
