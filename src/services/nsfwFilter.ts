/**
 * Filtro de imágenes NSFW con nsfwjs (MobileNetV2) ejecutado localmente.
 * Ninguna imagen sale del VPS. Las clasificaciones se serializan en una cola
 * para no saturar la CPU (backend JS puro de TensorFlow).
 */
import { createRequire } from 'node:module'
import * as tf from '@tensorflow/tfjs'
import sharp from 'sharp'
import logger from '@/utils/logger'

const require = createRequire(import.meta.url)

type Label = 'Drawing' | 'Hentai' | 'Neutral' | 'Porn' | 'Sexy'
type Prediction = { className: Label; probability: number }
type Model = { classify: (img: tf.Tensor3D) => Promise<Prediction[]> }

/** Umbrales: Porn/Hentai explícitos; Sexy solo si es muy alto. */
export const NSFW_THRESHOLDS: Partial<Record<Label, number>> = { Porn: 0.6, Hentai: 0.7, Sexy: 0.9 }
const COMBINED_EXPLICIT_MIN = 0.4
const COMBINED_TOTAL_MIN = 0.8
export const NSFW_MAX_BYTES = 15 * 1024 * 1024

let modelPromise: Promise<Model> | null = null
let queue: Promise<unknown> = Promise.resolve()

function loadModel(): Promise<Model> {
  if (!modelPromise) {
    tf.enableProdMode()
    const nsfw = require('nsfwjs') as { load: (name: string) => Promise<Model> }
    modelPromise = nsfw.load('MobileNetV2').catch(error => {
      modelPromise = null
      throw error
    })
  }
  return modelPromise
}

export interface NsfwVerdict {
  nsfw: boolean
  label: Label
  probability: number
  predictions: Prediction[]
}

async function classifyNow(buffer: Buffer): Promise<NsfwVerdict> {
  const model = await loadModel()
  // Primer frame si es GIF/WebP animado.
  const { data, info } = await sharp(buffer, { pages: 1, failOn: 'none' })
    .removeAlpha()
    .resize(224, 224, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true })

  const tensor = tf.tensor3d(new Uint8Array(data), [info.height, info.width, 3], 'int32')
  try {
    const predictions = await model.classify(tensor)
    let hit: Prediction | undefined
    for (const p of predictions) {
      const limit = NSFW_THRESHOLDS[p.className]
      if (limit !== undefined && p.probability >= limit && (!hit || p.probability > hit.probability)) hit = p
    }
    // Regla combinada: el modelo a menudo reparte la puntuación entre Sexy y Porn
    // en desnudos reales. Si casi todo es NSFW y hay parte explícita, se marca.
    if (!hit) {
      const prob = (l: Label) => predictions.find(p => p.className === l)?.probability ?? 0
      const explicit = prob('Porn') + prob('Hentai')
      const total = explicit + prob('Sexy')
      const combined = explicit >= COMBINED_EXPLICIT_MIN && total >= COMBINED_TOTAL_MIN
      const nearlyAllNsfw = explicit >= 0.1 && total >= 0.95
      const mostlyExplicit = explicit >= 0.5
      if (combined || nearlyAllNsfw || mostlyExplicit) {
        hit = { className: prob('Porn') >= prob('Hentai') ? 'Porn' : 'Hentai', probability: explicit + prob('Sexy') }
      }
    }
    const top = hit ?? predictions[0]
    return { nsfw: Boolean(hit), label: top.className, probability: top.probability, predictions }
  } finally {
    tensor.dispose()
  }
}

/** Clasifica una imagen (cola serializada). */
export function classifyImage(buffer: Buffer): Promise<NsfwVerdict> {
  const run = queue.then(() => classifyNow(buffer))
  queue = run.catch(() => undefined)
  return run
}

export async function fetchImage(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return null
    const len = Number(res.headers.get('content-length') ?? 0)
    if (len > NSFW_MAX_BYTES) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return buf.length > NSFW_MAX_BYTES ? null : buf
  } catch (error) {
    logger.warn('NSFW: no se pudo descargar la imagen', { message: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/** Precarga el modelo en segundo plano al arrancar. */
export function warmupNsfwModel(): void {
  loadModel()
    .then(() => logger.info('NSFW: modelo cargado'))
    .catch(error => logger.error('NSFW: error cargando modelo', { message: error instanceof Error ? error.message : String(error) }))
}
