import { mlVoiceCall } from '../ml/index'
import CallNotice from '../models/CallNotice'

/** Canales de voz "crear": Dúo, Trío y Amistoso. */
const CALL_CHANNELS = [
  '1163774017975631892',
  '1163777101426597948',
  '1163778987122761728'
]

const CALL_CHANNEL_MENTIONS = CALL_CHANNELS.map(id => `<#${id}>`).join(', ').replace(/, ([^,]+)$/, ' y $1')

/** Texto del aviso. Se muestra una única vez por usuario. */
export const CALL_NOTICE_TEXT =
  `Si quieres realizar una llamada, puedes hacerla directamente desde los canales de voz del servidor: ${CALL_CHANNEL_MENTIONS}.`

const MAX_TEXT_LENGTH = 500

/** True si el mensaje expresa ganas de jugar en llamada. */
export function wantsCall(text: string): boolean {
  const content = text.trim()
  if (!content || content.length > MAX_TEXT_LENGTH) return false
  return mlVoiceCall.predict(content).decision === 'wants_call'
}

/**
 * Reserva atómicamente el aviso para el usuario. Devuelve el texto la primera vez
 * y null si ya se le había mostrado (así no se le repite y no resulta pesado).
 */
export async function claimCallNotice(userId: string): Promise<string | null> {
  try {
    const result = await CallNotice.updateOne(
      { discordId: userId },
      { $setOnInsert: { notifiedAt: new Date() } },
      { upsert: true }
    )
    return result.upsertedCount > 0 ? CALL_NOTICE_TEXT : null
  } catch {
    return null
  }
}
