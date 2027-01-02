import CommandCooldown from '../models/CommandCooldown'

/** _id único + reserva atómica: sobrevive a reinicios y evita dos envíos simultáneos. */
export async function reserveCommand(key: string, claimId: string, durationMs: number, now = new Date()): Promise<{ allowed: boolean; expiresAt: Date }> {
  try {
    const expiresAt = new Date(now.getTime() + durationMs)
    await CommandCooldown.findOneAndUpdate(
      { _id: key, expiresAt: { $lte: now } }, { $set: { expiresAt, claimId } },
      { upsert: true, new: true }
    )
    return { allowed: true, expiresAt }
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error
    const current = await CommandCooldown.findById(key).lean()
    // Puede caducar entre el conflicto y la lectura: reintentar la reserva.
    if (!current) return reserveCommand(key, claimId, durationMs, now)
    return { allowed: false, expiresAt: current.expiresAt }
  }
}

export async function releaseCommand(key: string, claimId: string): Promise<void> {
  await CommandCooldown.deleteOne({ _id: key, claimId })
}
