import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  claimId: { type: String, required: true }
})
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
export default mongoose.model('CommandCooldown', schema)
