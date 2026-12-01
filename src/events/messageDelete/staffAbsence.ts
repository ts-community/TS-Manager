import type {Event} from '../../types/events'
import {deletedAbsence} from '../../services/staff'
export default {async execute(msg){await deletedAbsence(msg)}} satisfies Event<'messageDelete'>
