/** Resolver mínimo para comprobar los comandos con sus opciones públicas reales. */
export function interactionOptions(values: Record<string, unknown> = {}) {
  const get = (name: string, required = false) => {
    const value = values[name] ?? null
    if (required && value === null) throw new Error(`Missing option: ${name}`)
    return value
  }
  return {
    data: Object.entries(values).filter(([, value]) => value !== undefined && value !== null).map(([name, value]) => ({ name, value })),
    getString: get, getInteger: get, getBoolean: get, getUser: get, getRole: get,
    getChannel: get, getAttachment: get,
    getFocused: () => ({ name: 'asociacion', value: '' })
  }
}

export function subcommandOptions(name: string, values: Record<string, unknown> = {}) {
  const options = interactionOptions(values)
  return { ...options, data: [{ name, type: 1, options: options.data }], getSubcommand: () => name }
}
