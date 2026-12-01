import type {ButtonInteraction} from 'discord.js'
import {readNotes} from '../../services/staff'
export default {async execute(i:ButtonInteraction){const [,id,...cursor]=i.customId.split(':');await readNotes(i,id,cursor.join(':'))}}
