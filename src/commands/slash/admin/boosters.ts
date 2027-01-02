import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js'
import type { SlashCommand } from '../../../types/commands'
import Booster from '../../../models/Booster'
import { guildId } from '../../../config/env'
import { BOOSTER_ANCHOR_ROLE_ID } from '../../../config/boosters'
import { getGuildConfig } from '../../../services/guild'
import {
  BoosterError, adjustBoosterCount, configureBoosters, linkCustomBoosterRole,
  setCustomBoosterRole, syncBoosters
} from '../../../services/boosters'
import logger from '../../../utils/logger'
import { centralizeCommand } from '../../../utils/commandActions'

export default centralizeCommand({
  data: new SlashCommandBuilder()
    .setName('boosters')
    .setDescription('Admin · gestionar los beneficios de los boosters')
    .addSubcommand(sub => sub.setName('configurar').setDescription('Admin · elegir el rol del doble boost')
      .addRoleOption(opt => opt.setName('rol-doble').setDescription('Rol decorativo que se asignará con dos boosts registrados').setRequired(true)))
    .addSubcommand(sub => sub.setName('rol').setDescription('Crear o editar el rol personalizado de un booster activo')
      .addUserOption(opt => opt.setName('usuario').setDescription('Booster que recibirá el rol').setRequired(true))
      .addStringOption(opt => opt.setName('nombre').setDescription('Nombre del rol personalizado').setMinLength(1).setMaxLength(100).setRequired(true))
      .addStringOption(opt => opt.setName('color').setDescription('Color principal, por ejemplo #FF73FA').setRequired(true))
      .addStringOption(opt => opt.setName('color-secundario').setDescription('Segundo color del degradado; omitir para usar color normal'))
      .addAttachmentOption(opt => opt.setName('icono').setDescription('Imagen PNG, JPEG o WebP de hasta 256 KB'))
      .addBooleanOption(opt => opt.setName('quitar-icono').setDescription('Eliminar el icono actual del rol')))
    .addSubcommand(sub => sub.setName('vincular').setDescription('Registrar un rol personal existente y eliminarlo al perder el boost')
      .addUserOption(opt => opt.setName('usuario').setDescription('Booster que ya tiene el rol personal').setRequired(true))
      .addRoleOption(opt => opt.setName('rol').setDescription('Rol personal existente, sin compartir con otros miembros').setRequired(true)))
    .addSubcommand(sub => sub.setName('ajustar').setDescription('Corregir los boosts estimados; Discord no informa de retiradas parciales')
      .addUserOption(opt => opt.setName('usuario').setDescription('Booster cuyo contador se corregirá').setRequired(true))
      .addIntegerOption(opt => opt.setName('cantidad').setDescription('Boosts actuales comprobados por un administrador').setMinValue(0).setMaxValue(1000).setRequired(true)))
    .addSubcommand(sub => sub.setName('ver').setDescription('Ver la configuración o el estado registrado de un booster')
      .addUserOption(opt => opt.setName('usuario').setDescription('Miembro que quieres consultar'))),

  async execute(interaction, client) {
    if (!interaction.guild || interaction.guild.id !== guildId) return interaction.reply({ content: 'Usa este comando en el servidor configurado.', flags: MessageFlags.Ephemeral })
    const guild = interaction.guild
    const sub = interaction.options.getSubcommand()
    if (sub === 'configurar' && !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: 'La configuración de roles requiere Administrador.', flags: MessageFlags.Ephemeral })
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })
    const reply = (content: string) => interaction.editReply({ content, allowedMentions: { parse: [] } })
    try {
      if (sub === 'configurar') {
        await configureBoosters(guild, interaction.options.getRole('rol-doble', true).id)
        const result = await syncBoosters(client)
        return reply(`Configuración guardada. Revisados: ${result.checked}. Incidencias pendientes: ${result.failed}.`)
      }
      const user = interaction.options.getUser('usuario')
      if (sub === 'ver') {
        const config = await getGuildConfig()
        const lines = [
          `Rol doble: ${config.boosterDoubleRoleId ? `<@&${config.boosterDoubleRoleId}>` : 'Sin configurar'}`,
          `Canal de avisos de Discord: ${guild.systemChannelId ? `<#${guild.systemChannelId}>` : 'Sin configurar en los ajustes del servidor'}`,
          `Los nuevos roles personales se insertan justo encima de <@&${BOOSTER_ANCHOR_ROLE_ID}>.`
        ]
        if (user) {
          const member = await guild.members.fetch({ user: user.id, force: true }).catch(error => {
            if (error.code === 10007) return null
            throw error
          })
          const row = await Booster.findOne({ guildId: guild.id, userId: user.id })
          lines.push(`Miembro: <@${user.id}>`, `Booster activo en Discord: ${member?.premiumSince ? 'Sí' : 'No'}`,
            `Último recuento estimado guardado: ${row ? row.estimatedBoosts : 'Sin registro; no indica cuántos boosts tiene en Discord'}`,
            `Rol personalizado: ${row?.customRoleId ? `<@&${row.customRoleId}>` : 'Ninguno'}`,
            `Rol doble registrado: ${row?.doubleRoleId ? `<@&${row.doubleRoleId}>` : 'Ninguno'}`)
        }
        lines.push('El estado de booster se consulta directamente en Discord. El contador doble se basa en sus mensajes automáticos «X ha mejorado el servidor» y en ajustes de administradores. Discord no comunica las bajadas de 2 boosts a 1; usa /boosters accion:ajustar para corregirlas.',
          'El canal se toma de los ajustes de Discord. Activa los mensajes cuando alguien mejora el servidor y permite al bot ver y leer su historial. Se revisan hasta 1000 mensajes en la primera recuperación y los últimos 100 en las siguientes, cada 15 minutos.')
        return reply(lines.join('\n'))
      }
      if (!user) throw new BoosterError('Selecciona un usuario.')
      if (sub === 'vincular') {
        const role = await linkCustomBoosterRole(guild, user.id, interaction.options.getRole('rol', true).id)
        return reply(`Rol <@&${role.id}> vinculado a <@${user.id}> conservando su aspecto. Se coloca junto a los personalizados encima de <@&${BOOSTER_ANCHOR_ROLE_ID}> y se eliminará si deja de boostear o sale del servidor.`)
      }
      if (sub === 'rol') {
        const role = await setCustomBoosterRole(guild, user.id, {
          name: interaction.options.getString('nombre', true), color: interaction.options.getString('color', true),
          secondaryColor: interaction.options.getString('color-secundario'), icon: interaction.options.getAttachment('icono'),
          removeIcon: interaction.options.getBoolean('quitar-icono') ?? false
        })
        return reply(`Rol <@&${role.id}> creado o actualizado para <@${user.id}>. Se eliminará automáticamente cuando deje de boostear o salga del servidor.`)
      }
      if (sub === 'ajustar') {
        const count = interaction.options.getInteger('cantidad', true)
        await adjustBoosterCount(guild, user.id, count, interaction.user.id)
        return reply(`Contador de <@${user.id}> ajustado a ${count}. Los nuevos avisos posteriores se sumarán desde este ajuste.`)
      }
    } catch (error) {
      if (error instanceof BoosterError) return reply(error.message)
      logger.error('Booster: falló el comando', { subcommand: sub, error: String(error) })
      return reply('No se pudo completar la operación. Revisa los permisos y la jerarquía del bot. Los cambios registrados se reintentarán en la próxima sincronización.')
    }
  }
} satisfies SlashCommand, { defaultAction: 'ver' })
