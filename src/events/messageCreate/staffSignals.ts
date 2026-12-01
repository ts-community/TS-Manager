import type {Event} from '../../types/events'
import {captureSignal} from '../../services/staff'
export default {async execute(message){await captureSignal(message)}} satisfies Event<'messageCreate'>
