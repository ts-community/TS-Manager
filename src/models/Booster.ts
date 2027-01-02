import mongoose from 'mongoose'

export interface BoosterData {
  guildId: string
  userId: string
  premiumSince: Date | null
  customRoleId: string | null
  doubleRoleId: string | null
  estimatedBoosts: number
  manualBoosts: number | null
  manualSince: Date | null
  adjustedBy: string | null
}

const schema = new mongoose.Schema<BoosterData>({
  guildId: { type: String, required: true },
  userId: { type: String, required: true },
  premiumSince: { type: Date, default: null },
  customRoleId: { type: String, default: null },
  doubleRoleId: { type: String, default: null },
  estimatedBoosts: { type: Number, default: 0 },
  manualBoosts: { type: Number, default: null },
  manualSince: { type: Date, default: null },
  adjustedBy: { type: String, default: null }
})
schema.index({ guildId: 1, userId: 1 }, { unique: true })
schema.index({ guildId: 1, customRoleId: 1 }, { unique: true, partialFilterExpression: { customRoleId: { $type: 'string' } } })

export type BoosterDocument = mongoose.HydratedDocument<BoosterData>
export default mongoose.model<BoosterData>('Booster', schema)
