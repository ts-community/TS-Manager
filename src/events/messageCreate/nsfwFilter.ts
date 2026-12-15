import type { Client, Message } from 'discord.js'
import type { Event } from '../../types/events'
import { classifyImage, fetchImage, warmupNsfwModel, type NsfwVerdict } from '@/services/nsfwFilter'
import logger from '@/utils/logger'

const LOG_CHANNEL_ID = process.env.NSFW_LOG_CHANNEL_ID ?? ''
const TIMEOUT_MS = 10 * 60 * 1000
const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp)(?:\?|$)/i

warmupNsfwModel()

/** URLs de imágenes del mensaje: adjuntos + embeds de imagen/miniatura. */
function collectImageUrls(message: Message): string[] {
  const urls = new Set<string>()
  for (const a of message.attachments.values()) {
    const isImage = a.contentType ? a.contentType.startsWith('image/') : IMAGE_EXT.test(a.name ?? a.url)
    if (isImage) urls.add(a.proxyURL || a.url)
  }
  for (const e of message.embeds) {
    const img = e.image?.proxyURL ?? e.image?.url ?? e.thumbnail?.proxyURL ?? e.thumbnail?.url
    if (img) urls.add(img)
  }
  return [...urls].slice(0, 10)
}

function extFromUrl(url: string): string {
  const m = /\.(png|jpe?g|gif|webp|avif|bmp)(?:\?|$)/i.exec(url)
  return m ? m[1].toLowerCase() : 'png'
}

async function punish(message: Message<true>, verdict: NsfwVerdict, image: Buffer, url: string): Promise<void> {
  const pct = (verdict.probability * 100).toFixed(1)
  await message.delete().catch(() => null)

  const member = message.member
  let timedOut = false
  if (member?.moderatable) {
    timedOut = await member
      .timeout(TIMEOUT_MS, `Imagen NSFW detectada (${verdict.label} ${pct}%)`)
      .then(() => true)
      .catch(() => false)
  }

  await message.author
    .send(
      `Tu mensaje en **${message.guild.name}** se ha eliminado porque contenía una imagen inapropiada (NSFW). ` +
      (timedOut ? 'Has recibido un aislamiento de 10 minutos. ' : '') +
      'Si crees que es un error, contacta con el staff.'
    )
    .catch(() => null)

  if (!LOG_CHANNEL_ID) return
  const channel = await message.client.channels.fetch(LOG_CHANNEL_ID).catch(() => null)
  if (!channel?.isSendable()) return
  await channel
    .send({
      content:
        `🔞 **Imagen NSFW eliminada**\n` +
        `**Usuario:** <@${message.author.id}> (\`${message.author.id}\`)\n` +
        `**Canal:** <#${message.channelId}>\n` +
        `**Detección:** ${verdict.label} ${pct}%\n` +
        `**Timeout:** ${timedOut ? '10 min' : 'no aplicado'}`,
      // Imagen original como spoiler para que el staff pueda revisarla.
      files: [{ attachment: image, name: `SPOILER_nsfw_${message.id}.${extFromUrl(url)}` }],
      allowedMentions: { parse: [] }
    })
    .catch(() => null)
}

export default {
  async execute(message: Message, _client: Client) {
    if (!message.inGuild() || message.author.bot) return
    // Canales marcados NSFW en Discord quedan excluidos.
    if ('nsfw' in message.channel && message.channel.nsfw) return

    const urls = collectImageUrls(message)
    if (urls.length === 0) return

    try {
      for (const url of urls) {
        const buffer = await fetchImage(url)
        if (!buffer) continue
        const verdict = await classifyImage(buffer)
        if (verdict.nsfw) {
          logger.info('NSFW: imagen detectada', {
            user: message.author.id,
            channel: message.channelId,
            label: verdict.label,
            p: verdict.probability,
            scores: verdict.predictions.map(x => `${x.className}=${x.probability.toFixed(3)}`).join(" ")
          })
          await punish(message, verdict, buffer, url)
          return
        }
      }
    } catch (error) {
      logger.error('NSFW: error analizando mensaje', { message: error instanceof Error ? error.message : String(error) })
    }
  }
} satisfies Event<'messageCreate'>
