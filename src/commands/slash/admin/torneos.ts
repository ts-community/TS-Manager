import {
  ChannelType,
  EmbedBuilder,
  SlashCommandBuilder,
  type TextChannel
} from 'discord.js'

import type { SlashCommand } from '../../../types/commands'
import type { TournamentMode } from '@/types/tournament'
import {
  MAX_PLAYERS_OPTIONS,
  MAX_TEAMS_OPTIONS,
  cancelTournament,
  createTournament,
  getActiveTournament,
  getTournaments,
  syncTournamentEvent,
  updateTournament,
  configureTournamentPanel,
  scheduleTournamentPanelSync,
  syncInscriptionPanel,
  syncTournamentPanel
} from '@/services/tournament'

import logger from '@/utils/logger'
import { actionOptionsError } from '../../../utils/commandActions'
import {
  formatSpainDate,
  formatSpainDateTime,
  getSpainParts,
  parseSpainDateTime
} from '@/utils/datetime'

const MODE_CHOICES = [
  { name: 'Por equipos (por defecto)', value: 'teams' },
  { name: 'Individual (jugadores)', value: 'solo' }
]

function resolveTournamentMode(value: string | null): TournamentMode {
  if (value == null || value === 'teams') return 'teams'
  if (value === 'solo') return 'solo'
  throw new Error('La modalidad del torneo no es válida.')
}

function resolveTournamentLimit(
  mode: TournamentMode,
  slots: number
): number {
  if (!(mode === 'solo' ? MAX_PLAYERS_OPTIONS : MAX_TEAMS_OPTIONS).includes(slots as never)) throw new Error('Ese número de cupos no es válido para la modalidad del torneo.')
  return slots
}

function tournamentEmbed(
  tournament: {
    name: string
    startTime: Date
    mode: TournamentMode
    maxTeams: number
    maxPlayers: number
    teams: unknown[]
    players: unknown[]
  },
  eventId: string | null,
  durationHours: number
): EmbedBuilder {
  const timestamp = Math.floor(tournament.startTime.getTime() / 1000)
  const isSolo = tournament.mode === 'solo'
  const embed = new EmbedBuilder()
    .setColor('Green')
    .setTitle('🏆 Torneo creado')
    .setDescription(`**${tournament.name}**`)
    .addFields(
      {
        name: '🎮 Modalidad',
        value: isSolo ? '**Individual**' : '**Por equipos**',
        inline: true
      },
      { name: '📅 Inicio', value: `<t:${timestamp}:F>\n<t:${timestamp}:R>`, inline: true },
      {
        name: isSolo ? '👤 Jugadores' : '👥 Equipos',
        value: isSolo
          ? `**${tournament.players.length}/${tournament.maxPlayers}**`
          : `**${tournament.teams.length}/${tournament.maxTeams}**`,
        inline: true
      },
      { name: '⏱️ Duración', value: `**${durationHours} h**`, inline: true },
      {
        name: '📣 Evento de Discord',
        value: eventId ? 'Creado correctamente.' : 'No se ha creado ningún evento.',
        inline: false
      }
    )
    .setTimestamp()

  return embed
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    open: '🟢 Abierto',
    started: '🔵 En curso',
    finished: '🏁 Finalizado',
    cancelled: '🔴 Cancelado'
  }

  return labels[status] ?? status
}

function buildTournamentListEmbed(
  tournaments: Awaited<ReturnType<typeof getTournaments>>
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle('📋 Historial de torneos')
    .setTimestamp()

  if (!tournaments.length) {
    return embed.setDescription('Todavía no se ha creado ningún torneo.')
  }

  const lines = tournaments.slice(0, 15).map(tournament => {
    if (tournament.mode === 'solo') {
      return [
        `**${tournament.name}** · ${statusLabel(tournament.status)}`,
        `> ${formatSpainDate(tournament.startTime)} · Jugadores: **${tournament.players.length}/${tournament.maxPlayers}**`,
        '> Inscripción individual'
      ].join('\n')
    }

    const teamCount = tournament.teams.length
    const playerCount = tournament.teams.reduce(
      (total, team) => total + team.members.length,
      0
    )
    const starters = tournament.teams.reduce(
      (total, team) =>
        total + team.members.filter(member => member.role !== 'substitute').length,
      0
    )
    const substitutes = playerCount - starters

    return [
      `**${tournament.name}** · ${statusLabel(tournament.status)}`,
      `> ${formatSpainDate(tournament.startTime)} · Equipos: **${teamCount}/${tournament.maxTeams}**`,
      `> Jugadores: **${playerCount}** (${starters} titulares, ${substitutes} suplentes)`
    ].join('\n')
  })

  embed.setDescription(lines.join('\n\n'))

  if (tournaments.length > 15) {
    embed.setFooter({
      text: `Mostrando 15 de ${tournaments.length} torneos.`
    })
  } else {
    embed.setFooter({ text: `Total: ${tournaments.length} torneos.` })
  }

  return embed
}

export default {
  data: new SlashCommandBuilder().setName('torneos').setDescription('Crear y gestionar torneos')
    .addStringOption(o => o.setName('accion').setDescription('Qué hacer (por defecto: lista)').addChoices(
      {name:'crear',value:'crear'}, {name:'editar',value:'editar'}, {name:'configurar',value:'configurar'}, {name:'cancelar',value:'cancelar'}, {name:'lista',value:'lista'}))
    .addStringOption(o => o.setName('nombre').setDescription('Nombre del torneo (crear o cancelar)').setMaxLength(64))
    .addStringOption(o => o.setName('fecha').setDescription('Fecha DD/MM/AAAA'))
    .addStringOption(o => o.setName('hora').setDescription('Hora HH:mm, zona España peninsular'))
    .addIntegerOption(o => o.setName('cupos').setDescription('Máximo de equipos o jugadores según modalidad').addChoices(...[...new Set([...MAX_TEAMS_OPTIONS,...MAX_PLAYERS_OPTIONS])].map(value=>({name:String(value),value}))))
    .addStringOption(o => o.setName('modalidad').setDescription('Por equipos si se omite').addChoices(...MODE_CHOICES))
    .addIntegerOption(o => o.setName('duracion').setDescription('Horas del evento; por defecto 2 al crear').setMinValue(1).setMaxValue(12))
    .addBooleanOption(o => o.setName('evento').setDescription('Crear evento de Discord; por defecto sí'))
    .addChannelOption(o => o.setName('canal-inscripciones').setDescription('Panel de inscripción').addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement))
    .addChannelOption(o => o.setName('canal-inscritos').setDescription('Panel de inscritos').addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement))
    .addBooleanOption(o => o.setName('incluir-cancelados').setDescription('Incluir cancelados al listar')),
  async execute(interaction) {
    const guild = interaction.guild

    if (!guild) {
      await interaction.reply({
        content: 'Este comando solo puede ser usado en servidores.'
      })
      return
    }

    const selected = interaction.options.getString('accion') ?? 'lista'
    const subcommand = selected === 'editar' ? 'actualizar' : selected
    const allowed: Record<string,string[]> = {
      crear:['nombre','fecha','hora','cupos','modalidad','duracion','evento'],
      actualizar:['fecha','hora','cupos','duracion'], configurar:['canal-inscripciones','canal-inscritos'],
      cancelar:['nombre'], lista:['incluir-cancelados']
    }
    const error = allowed[subcommand] ? actionOptionsError(interaction.options.data,allowed[subcommand],subcommand==='crear'?['nombre','fecha','hora','cupos']:[]) : 'Acción no válida.'
    if(error)return interaction.reply({content:error,ephemeral:true})

    if (subcommand === 'crear' || subcommand === 'actualizar') {
      await interaction.deferReply({ephemeral:true})
      try {
        const active = await getActiveTournament()
        const creating = subcommand === 'crear'
        if(creating && active)return interaction.editReply(`Ya hay un torneo abierto: **${active.name}**.`)
        if(!creating && !active)return interaction.editReply('No hay ningún torneo abierto para editar.')
        const date = interaction.options.getString('fecha')
        const time = interaction.options.getString('hora')
        const slots = interaction.options.getInteger('cupos')
        const hours = interaction.options.getInteger('duracion')
        if(!creating && !date && !time && slots===null && hours===null)return interaction.editReply('Indica fecha, hora, cupos o duración para editar.')
        const mode = creating ? resolveTournamentMode(interaction.options.getString('modalidad')) : active!.mode
        const limit = slots===null ? undefined : resolveTournamentLimit(mode,slots)
        const current = active?.startTime ?? new Date()
        const parts = getSpainParts(current)
        const startTime = date || time ? parseSpainDateTime(date ?? formatSpainDate(current),time ?? `${String(parts.hour).padStart(2,'0')}:${String(parts.minute).padStart(2,'0')}`) : undefined
        if(creating){
          const tournament = await createTournament(interaction.options.getString('nombre',true),startTime!,mode,limit!)
          const duration = hours ?? 2
          const eventId = (interaction.options.getBoolean('evento')??true) ? await syncTournamentEvent(guild,tournament,duration) : null
          await interaction.editReply({embeds:[tournamentEmbed(tournament,eventId,duration)]})
        }else{
          const updated = await updateTournament(active!._id.toString(),{startTime,maxTeams:mode==='teams'?limit:undefined,maxPlayers:mode==='solo'?limit:undefined})
          if(startTime || hours!==null)await syncTournamentEvent(guild,updated,hours??undefined,false)
          await interaction.editReply({content:`Torneo **${updated.name}** actualizado. Inicio: ${formatSpainDateTime(updated.startTime)}. Cupos: ${mode==='solo'?updated.maxPlayers:updated.maxTeams}.`})
        }
        scheduleTournamentPanelSync(interaction.client)
      }catch(error){
        logger.error('No se pudo guardar el torneo',{reason:String(error)})
        await interaction.editReply({content:error instanceof Error?error.message:'No se pudo guardar el torneo.'})
      }
      return
    }
    if (subcommand === 'configurar') {
      const inscriptionSelected = interaction.options.getChannel('canal-inscripciones')
      const inscritosSelected = interaction.options.getChannel('canal-inscritos')
      const update = true

      await interaction.deferReply({ephemeral:true})

      try {
        if (inscriptionSelected) {
          const channel = await guild.channels.fetch(inscriptionSelected.id).catch(() => null)

          if (!channel || !channel.isTextBased() || channel.isDMBased()) {
            await interaction.editReply({
              content: '❌ El canal de inscripciones no es válido.'
            })
            return
          }

          await syncInscriptionPanel(interaction.client, channel as TextChannel)
        } else if (update) {
          await syncInscriptionPanel(interaction.client)
        }

        if (inscritosSelected) {
          const channel = await guild.channels.fetch(inscritosSelected.id).catch(() => null)

          if (!channel || !channel.isTextBased() || channel.isDMBased()) {
            await interaction.editReply({
              content: '❌ El canal de inscritos no es válido.'
            })
            return
          }

          await configureTournamentPanel(interaction.client, channel as TextChannel)
        } else if (update || inscriptionSelected) {
          await syncTournamentPanel(interaction.client, true)
        }

        const lines: string[] = []

        if (inscriptionSelected) {
          lines.push(`📝 Inscripciones: <#${inscriptionSelected.id}>`)
        }

        if (inscritosSelected) {
          lines.push(`🏆 Inscritos: <#${inscritosSelected.id}>`)
        }

        if (!lines.length) {
          lines.push('✅ Paneles actualizados con los datos actuales.')
        }

        await interaction.editReply({ content: lines.join('\n') })
      } catch (error) {
        logger.error('No se pudo configurar los paneles de torneos', {
          reason: error instanceof Error ? error.message : 'Unknown error'
        })
        await interaction.editReply({
          content: `❌ ${error instanceof Error ? error.message : 'No se pudieron configurar los paneles.'}`
        })
      }

      return
    }

    if (subcommand === 'cancelar') {
      const tournamentName = interaction.options.getString('nombre')
      await interaction.deferReply({ephemeral:true})

      try {
        const result = await cancelTournament(guild, tournamentName)
        const timestamp = Math.floor(result.tournament.startTime.getTime() / 1000)
        const isSolo = result.tournament.mode === 'solo'

        const embed = new EmbedBuilder()
          .setColor('Red')
          .setTitle('🚫 Torneo cancelado')
          .setDescription(`Se ha cancelado **${result.tournament.name}**.`)
          .addFields(
            {
              name: 'Inicio previsto',
              value: `**${formatSpainDateTime(result.tournament.startTime)}**\n<t:${timestamp}:R>`,
              inline: true
            },
            {
              name: isSolo ? 'Jugadores inscritos' : 'Equipos inscritos',
              value: isSolo
                ? `${result.tournament.players.length}/${result.tournament.maxPlayers}`
                : `${result.tournament.teams.length}/${result.tournament.maxTeams}`,
              inline: true
            },
            {
              name: 'Evento de Discord',
              value: !result.eventFound
                ? 'No había ningún evento programado.'
                : result.eventDeleted
                  ? 'El evento programado también se ha eliminado.'
                  : 'No se pudo eliminar el evento. Comprueba los permisos del bot.'
            }
          )
          .setTimestamp()

        await interaction.editReply({ embeds: [embed] })
        scheduleTournamentPanelSync(interaction.client)
      } catch (error) {
        logger.error('No se pudo cancelar el torneo', {
          reason: error instanceof Error ? error.message : 'Unknown error'
        })
        await interaction.editReply({
          content: `❌ ${error instanceof Error ? error.message : 'No se pudo cancelar el torneo.'}`
        })
      }

      return
    }

    if (subcommand === 'lista') {
      await interaction.deferReply({ephemeral:true})

      try {
        const includeCancelled = interaction.options.getBoolean('incluir-cancelados') ?? false
        const tournaments = await getTournaments(includeCancelled)
        await interaction.editReply({
          embeds: [buildTournamentListEmbed(tournaments)]
        })
      } catch (error) {
        logger.error('No se pudo obtener la lista de torneos', {
          reason: error instanceof Error ? error.message : 'Unknown error'
        })
        await interaction.editReply({
          content: 'No se pudo obtener el historial de torneos.'
        })
      }
    }
  }
} satisfies SlashCommand
