import {
  MessageFlags, SlashCommandBuilder, SlashCommandStringOption, SlashCommandIntegerOption,
  SlashCommandBooleanOption, SlashCommandUserOption, SlashCommandRoleOption,
  SlashCommandChannelOption, SlashCommandAttachmentOption, SlashCommandNumberOption,
  SlashCommandMentionableOption
} from 'discord.js'
import type { AutocompleteInteraction, ChatInputCommandInteraction } from 'discord.js'
import type { SlashCommand } from '../types/commands'

interface Field {
  name: string
  description: string
  type: number
  required?: boolean
  autocomplete?: boolean
  choices?: Array<{ name: string; value: string | number }>
  [key: string]: unknown
}
interface Action extends Field { options?: Field[] }
interface ActionConfig {
  defaultAction: string
  /** Nombre interno de la operación → nombre público. */
  names?: Record<string, string>
  /** Nombre interno de sus campos → nombre público, por operación. */
  fields?: Record<string, Record<string, string>>
}

/** Valida combinaciones antes de ejecutar efectos, también en comandos sin subcomandos. */
export function actionOptionsError(
  provided: readonly { name: string; value?: unknown }[], allowed: string[], required: string[] = [], fields: Field[] = []
): string | null {
  const names = new Set(provided.map(option => option.name))
  const missing = required.filter(name => !names.has(name))
  if (missing.length) return `Para esta acción debes indicar: ${missing.map(name => `\`${name}\``).join(', ')}.`
  const extra = [...names].filter(name => name !== 'accion' && !allowed.includes(name))
  if (extra.length) return `Esta acción no utiliza: ${extra.map(name => `\`${name}\``).join(', ')}. Elige otra acción o quita esas opciones.`
  for (const field of fields) {
    const value = provided.find(option => option.name === field.name)?.value
    if (value === undefined) continue
    if (field.choices && !field.choices.some(choice => choice.value === value)) return `El valor de \`${field.name}\` no es válido para esta acción.`
    if (typeof value === 'string' && (value.length < Number(field.min_length ?? 0) || value.length > Number(field.max_length ?? Infinity))) return `La longitud de \`${field.name}\` no es válida para esta acción.`
    if (typeof value === 'number' && (value < Number(field.min_value ?? -Infinity) || value > Number(field.max_value ?? Infinity))) return `El valor de \`${field.name}\` está fuera del rango permitido.`
  }
  return null
}

/**
 * Publica un único selector accion y conserva la definición/validación por operación.
 * Los servicios existentes reciben sus nombres internos mediante el adaptador;
 * no se registran subcomandos en Discord.
 */
export function centralizeCommand(command: SlashCommand, config: ActionConfig): SlashCommand {
  const json = command.data.toJSON()
  const actions = (json.options ?? []) as unknown as Action[]
  if (actions.some(action => action.type !== 1)) throw new Error(`Acciones inválidas en ${json.name}`)
  const publicName = (name: string) => config.names?.[name] ?? name
  const fieldName = (action: string, field: string) => config.fields?.[action]?.[field] ?? field
  if (!actions.some(action => action.name === config.defaultAction)) throw new Error(`Acción por defecto inválida en ${json.name}`)
  const fields = new Map<string, Field>()
  for (const action of actions) {
    const used = new Set<string>()
    for (const field of action.options ?? []) {
      const name = fieldName(action.name, field.name)
      if (used.has(name)) throw new Error(`Campo duplicado: ${json.name}/${action.name}/${name}`)
      used.add(name)
      const existing = fields.get(name)
      if (existing && existing.type !== field.type) throw new Error(`Tipo incompatible: ${json.name}/${name}`)
      const combined = { ...field, ...existing, name, required: false }
      if (field.autocomplete || existing?.autocomplete) combined.autocomplete = true
      if (field.choices || existing?.choices) {
        const choices = [...(existing?.choices ?? []), ...(field.choices ?? [])]
        combined.choices = [...new Map(choices.map(choice => [choice.value, choice])).values()]
      }
      fields.set(name, combined)
    }
  }
  const data = new SlashCommandBuilder().setName(json.name).setDescription(json.description)
    .addStringOption(option => option.setName('accion')
      .setDescription(`Qué hacer (por defecto: ${publicName(config.defaultAction)})`)
      .addChoices(...actions.map(action => ({ name: publicName(action.name), value: publicName(action.name) }))))
  for (const field of fields.values()) {
    const restore = <T extends object>(option: T): T => Object.assign(option, field)
    switch (field.type) {
      case 3: data.addStringOption(restore(new SlashCommandStringOption())); break
      case 4: data.addIntegerOption(restore(new SlashCommandIntegerOption())); break
      case 5: data.addBooleanOption(restore(new SlashCommandBooleanOption())); break
      case 6: data.addUserOption(restore(new SlashCommandUserOption())); break
      case 7: data.addChannelOption(restore(new SlashCommandChannelOption())); break
      case 8: data.addRoleOption(restore(new SlashCommandRoleOption())); break
      case 9: data.addMentionableOption(restore(new SlashCommandMentionableOption())); break
      case 10: data.addNumberOption(restore(new SlashCommandNumberOption())); break
      case 11: data.addAttachmentOption(restore(new SlashCommandAttachmentOption())); break
      default: throw new Error(`Tipo de campo desconocido: ${json.name}/${field.name}`)
    }
  }

  const resolve = (interaction: ChatInputCommandInteraction | AutocompleteInteraction) => {
    const selected = interaction.options.getString('accion') ?? publicName(config.defaultAction)
    return actions.find(action => publicName(action.name) === selected)
  }
  const adapt = <T extends ChatInputCommandInteraction | AutocompleteInteraction>(interaction: T, action: Action): T => {
    const options = new Proxy(interaction.options, {
      get(target, property) {
        if (property === 'getSubcommand') return () => action.name
        const value = Reflect.get(target, property, target)
        if (typeof value !== 'function') return value
        if (String(property).startsWith('get') && property !== 'getFocused') {
          return (name: string, ...args: unknown[]) => value.call(target, fieldName(action.name, name), ...args)
        }
        return value.bind(target)
      }
    })
    return new Proxy(interaction, {
      get(target, property) {
        if (property === 'options') return options
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
  }
  return {
    ...command, data,
    async execute(interaction, client) {
      const action = resolve(interaction)
      const options = action?.options ?? []
      const error = !action ? 'Acción no válida.' : actionOptionsError(
        interaction.options.data, options.map(field => fieldName(action.name, field.name)),
        options.filter(field => field.required).map(field => fieldName(action.name, field.name)),
        options.map(field => ({ ...field, name: fieldName(action.name, field.name) }))
      )
      if (error) return interaction.reply({ content: error, flags: MessageFlags.Ephemeral })
      return command.execute(adapt(interaction, action!), client)
    },
    ...(command.autocomplete ? { async autocomplete(interaction: AutocompleteInteraction, client: Parameters<NonNullable<SlashCommand['autocomplete']>>[1]) {
      const action = resolve(interaction)
      if (!action) return interaction.respond([])
      return command.autocomplete!(adapt(interaction, action), client)
    } } : {})
  }
}
