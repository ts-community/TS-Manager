import type { Message } from 'discord.js'

export const BUSCAR_EQUIPO_CHANNEL_ID = '1096162299837939834'
export const BUSCAR_EQUIPO_ROLE_ID = '1180483997281824768'

/** Cooldown base entre búsquedas válidas. */
export const SEARCH_COOLDOWN_MS = 2 * 60 * 60 * 1000

/** Cooldown según las infracciones acumuladas en las últimas 24 h. */
const COOLDOWN_PHASES_MS = [
  SEARCH_COOLDOWN_MS,
  SEARCH_COOLDOWN_MS,
  8 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000
]

/** Timeout según las infracciones acumuladas en las últimas 24 h. */
const TIMEOUT_PHASES_MS = [
  5 * 60 * 1000,
  30 * 60 * 1000,
  60 * 60 * 1000
]

/** Timeout para usar el ping de buscar equipo fuera de su canal: más grave que el cooldown normal. */
const ROLE_PING_TIMEOUT_PHASES_MS = [
  15 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000
]

/** Tiempo que una infracción sigue contando. */
const VIOLATION_WINDOW_MS = 24 * 60 * 60 * 1000

interface SearchState {
  lastPublishedAt: number
  violations: number[]
  rolePingViolations: number[]
}

const searchStates = new Map<string, SearchState>()

function getSearchState(userId: string): SearchState {
  let state = searchStates.get(userId)
  if (!state) {
    state = { lastPublishedAt: 0, violations: [], rolePingViolations: [] }
    searchStates.set(userId, state)
  }
  return state
}

function recentViolations(state: SearchState, now: number): number[] {
  state.violations = state.violations.filter(timestamp => now - timestamp < VIOLATION_WINDOW_MS)
  return state.violations
}

function recentRolePingViolations(state: SearchState, now: number): number[] {
  state.rolePingViolations = state.rolePingViolations.filter(timestamp => now - timestamp < VIOLATION_WINDOW_MS)
  return state.rolePingViolations
}

function phaseFor(count: number, phases: number[]): number {
  return phases[Math.min(count, phases.length - 1)] ?? phases[phases.length - 1] ?? 0
}

function cooldownFor(state: SearchState, now: number): number {
  return phaseFor(recentViolations(state, now).length, COOLDOWN_PHASES_MS)
}

export function isSearchOnCooldown(userId: string, now = Date.now()): boolean {
  const state = getSearchState(userId)
  return state.lastPublishedAt > 0 && now < state.lastPublishedAt + cooldownFor(state, now)
}

export function registerSearch(userId: string, now = Date.now()): void {
  getSearchState(userId).lastPublishedAt = now
}

/**
 * Solo para pings manuales al rol: bloquea, avisa y aplica el castigo por fases.
 * Las búsquedas detectadas automáticamente no cuentan como infracción.
 */
export async function enforceManualSearchCooldown(message: Message<true>, now = Date.now()): Promise<boolean> {
  const userId = message.author.id
  const state = getSearchState(userId)

  if (isSearchOnCooldown(userId, now)) {
    recentViolations(state, now).push(now)
    const violations = state.violations.length
    const cooldownMs = phaseFor(violations, COOLDOWN_PHASES_MS)
    const timeoutMs = message.member?.moderatable ? phaseFor(violations - 1, TIMEOUT_PHASES_MS) : 0
    const until = Math.floor((state.lastPublishedAt + cooldownMs) / 1000)
    const payload = {
      content: `⚠️ <@${userId}> aún no puedes publicar otra búsqueda debido a que te encuentras en cooldown. Podrás volver a publicar <t:${until}:R>.`,
      allowedMentions: { users: [userId] }
    }

    await message.reply(payload).catch(() => null)
    await message.delete().catch(() => null)

    if (timeoutMs > 0) {
      await message.member?.timeout(timeoutMs, 'Spam en el canal de Buscar Equipo').catch(() => null)
    }

    return false
  }

  registerSearch(userId, now)
  return true
}

/**
 * Penaliza usar el ping del rol de buscar equipo fuera de su canal (o de sus hilos).
 * Dentro del canal lo gestiona el cooldown normal; en cualquier otro sitio es un ping
 * masivo no permitido. Aplica aviso, borrado y timeout con una escala más dura.
 */
export async function enforceBuscarEquipoRoleOutsideChannel(message: Message<true>, now = Date.now()): Promise<boolean> {
  if (!message.mentions.roles.has(BUSCAR_EQUIPO_ROLE_ID)) return true

  const inSearchChannel = message.channelId === BUSCAR_EQUIPO_CHANNEL_ID
  const inSearchThread = message.channel.isThread() && message.channel.parentId === BUSCAR_EQUIPO_CHANNEL_ID
  if (inSearchChannel || inSearchThread) return true

  const userId = message.author.id
  const state = getSearchState(userId)
  recentRolePingViolations(state, now).push(now)

  const infractions = state.rolePingViolations.length
  const timeoutMs = message.member?.moderatable ? phaseFor(infractions - 1, ROLE_PING_TIMEOUT_PHASES_MS) : 0
  const until = Math.floor((now + timeoutMs) / 1000)
  const base = `⚠️ <@${userId}> no puedes usar el ping de buscar equipo fuera de su canal. Tu mensaje ha sido eliminado`
  const content = timeoutMs > 0
    ? `${base} y has recibido un aislamiento. Podrás volver a hablar <t:${until}:R>.`
    : `${base}.`

  const payload = {
    content,
    allowedMentions: { users: [userId] }
  }

  await message.reply(payload).catch(() => null)
  await message.delete().catch(() => null)

  if (timeoutMs > 0) {
    await message.member?.timeout(timeoutMs, 'Ping de buscar equipo fuera de su canal').catch(() => null)
  }

  return false
}
