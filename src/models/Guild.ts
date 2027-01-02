import mongoose from 'mongoose'

export interface PurgeChannelConfig {
  channelId: string
  intervalMinutes: number
}

export interface ClubTagEntry {
  tag: string
  countryCode: string
  /** Rol de Discord asignado a los miembros de este club. */
  roleId?: string | null
}

export interface GuildConfig {
  guildId: string
  staffRoleIds: string[]
  clubTags: Array<string | ClubTagEntry>
  purgeChannels: PurgeChannelConfig[]
  starboardThreshold: number
  verifiedRoleId: string | null
  verificationThreadId: string | null
  tournamentInscriptionChannelId: string | null
  inscriptionPanelMessageId: string | null
  verificationPanelMessageId: string | null
  tournamentPanelChannelId: string | null
  tournamentPanelMessageId: string | null
  tournamentPanelHash: string | null
  boosterDoubleRoleId: string | null
}

const purgeChannelSchema = new mongoose.Schema<PurgeChannelConfig>({
  channelId: { type: String, required: true },
  intervalMinutes: { type: Number, required: true }
}, { _id: false })

const guildSchema = new mongoose.Schema<GuildConfig>({
  guildId: { type: String, required: true, unique: true },
  staffRoleIds: { type: [String], default: [] },
  clubTags: { type: [mongoose.Schema.Types.Mixed], default: [] },
  purgeChannels: { type: [purgeChannelSchema], default: [] },
  starboardThreshold: { type: Number, default: 3 },
  verifiedRoleId: { type: String, default: null },
  verificationThreadId: { type: String, default: null },
  tournamentInscriptionChannelId: { type: String, default: null },
  inscriptionPanelMessageId: { type: String, default: null },
  verificationPanelMessageId: { type: String, default: null },
  tournamentPanelChannelId: { type: String, default: null },
  tournamentPanelMessageId: { type: String, default: null },
  tournamentPanelHash: { type: String, default: null },
  boosterDoubleRoleId: { type: String, default: null }
})

export type GuildDocument = mongoose.HydratedDocument<GuildConfig>
export default mongoose.model('Guild', guildSchema)
