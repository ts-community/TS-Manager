import mongoose from 'mongoose'

export interface BoostEventData {
  messageId: string
  guildId: string
  userId: string
  occurredAt: Date
  amount: number
}

const schema = new mongoose.Schema<BoostEventData>({
  messageId: { type: String, required: true, unique: true },
  guildId: { type: String, required: true },
  userId: { type: String, required: true },
  occurredAt: { type: Date, required: true },
  amount: { type: Number, required: true, min: 1 }
})
schema.index({ guildId: 1, userId: 1, occurredAt: 1 })

export default mongoose.model<BoostEventData>('BoostEvent', schema)
