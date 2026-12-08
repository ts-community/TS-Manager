import mongoose from 'mongoose'

export interface CallNoticeData {
  discordId: string
  notifiedAt: Date
}

const callNoticeSchema = new mongoose.Schema<CallNoticeData>({
  discordId: { type: String, required: true, unique: true },
  notifiedAt: { type: Date, default: Date.now }
})

export type CallNoticeDocument = mongoose.HydratedDocument<CallNoticeData>

export default mongoose.model<CallNoticeData>('CallNotice', callNoticeSchema)
