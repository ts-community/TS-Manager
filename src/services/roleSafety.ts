import type { Guild, Role } from 'discord.js'

/** Los roles que se conceden por pertenecer a un club deben ser decorativos. */
export function clubRoleIssue(role: Role | undefined | null, guild: Guild, staffRoleIds: string[]): string | null {
  if (!role) return 'El rol ya no existe.'
  if (role.id === guild.id) return '@everyone no puede usarse como rol de club.'
  if (role.managed) return 'No se puede usar un rol administrado por Discord.'
  if (staffRoleIds.includes(role.id)) return 'Un rol de staff no puede concederse por pertenecer a un club.'
  if (role.permissions.bitfield !== 0n) return 'El rol del club debe estar sin permisos; los accesos del club se pueden dar mediante permisos del canal.'
  if (!role.editable) return 'El rol del club debe estar por debajo del rol más alto del bot.'
  return null
}
