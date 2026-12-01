import type {Event} from '../../types/events'
import {retireSource} from '../../services/staff'
export default {async execute(message){await retireSource(message)}} satisfies Event<'messageDelete'>
