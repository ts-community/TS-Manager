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

/**
 * Umbrales sobre la puntuación de consenso (mínimo entre MobileNetV2 e InceptionV3).
 * MobileNetV2 da falsos positivos con miniaturas de GIF/memes (Porn 0.6-0.93 en
 * gatos, Kermit, etc.); InceptionV3 los descarta y coincide con él en NSFW real.
 */
export const NSFW_THRESHOLDS: Partial<Record<Label, number>> = { Porn: 0.75, Hentai: 0.8, Sexy: 0.95 }
/** Si MobileNetV2 no llega a esto en Porn/Hentai, no se consulta InceptionV3. */
const SCREEN_MIN = 0.5
const COMBINED_PORN_MIN = 0.5
const COMBINED_TOTAL_MIN = 0.9
export const NSFW_MAX_BYTES = 15 * 1024 * 1024

type ModelName = 'MobileNetV2' | 'InceptionV3'
const MODEL_SIZE: Record<ModelName, number> = { MobileNetV2: 224, InceptionV3: 299 }
const LABELS: Label[] = ['Drawing', 'Hentai', 'Neutral', 'Porn', 'Sexy']
const models = new Map<ModelName, Promise<Model>>()
let queue: Promise<unknown> = Promise.resolve()

function loadModel(name: ModelName): Promise<Model> {
  let promise = models.get(name)
  if (!promise) {
    tf.enableProdMode()
    const nsfw = require('nsfwjs') as { load: (name: string, opts?: { size: number }) => Promise<Model> }
    promise = nsfw.load(name, name === 'InceptionV3' ? { size: 299 } : undefined).catch(error => {
      models.delete(name)
      throw error
    })
    models.set(name, promise)
  }
  return promise
}

export interface NsfwVerdict {
  nsfw: boolean
  label: Label
  probability: number
  predictions: Prediction[]
  /** Puntuaciones de cada modelo, para el log. */
  scores: Partial<Record<ModelName, Prediction[]>>
}

async function predict(name: ModelName, buffer: Buffer): Promise<Prediction[]> {
  const model = await loadModel(name)
  const size = MODEL_SIZE[name]
  // Primer frame si es GIF/WebP animado; fondo blanco en transparentes.
  const { data, info } = await sharp(buffer, { pages: 1, failOn: 'none' })
    .flatten({ background: '#ffffff' })
    .resize(size, size, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const tensor = tf.tensor3d(new Uint8Array(data), [info.height, info.width, 3], 'int32')
  try {
    return await model.classify(tensor)
  } finally {
    tensor.dispose()
  }
}

const prob = (preds: Prediction[], l: Label) => preds.find(p => p.className === l)?.probability ?? 0

function judge(preds: Prediction[]): Prediction | undefined {
  let hit: Prediction | undefined
  for (const p of preds) {
    const limit = NSFW_THRESHOLDS[p.className]
    if (limit !== undefined && p.probability >= limit && (!hit || p.probability > hit.probability)) hit = p
  }
  // Desnudos reales a veces reparten la puntuación entre Sexy y Porn.
  const porn = prob(preds, 'Porn')
  if (!hit && porn >= COMBINED_PORN_MIN && porn + prob(preds, 'Sexy') >= COMBINED_TOTAL_MIN) {
    hit = { className: 'Porn', probability: porn }
  }
  return hit
}

async function classifyNow(buffer: Buffer): Promise<NsfwVerdict> {
  const fast = await predict('MobileNetV2', buffer)
  const scores: NsfwVerdict['scores'] = { MobileNetV2: fast }
  const suspicious = prob(fast, 'Porn') >= SCREEN_MIN || prob(fast, 'Hentai') >= SCREEN_MIN || prob(fast, 'Sexy') >= 0.9
  if (!suspicious) return { nsfw: false, label: fast[0].className, probability: fast[0].probability, predictions: fast, scores }

  const slow = await predict('InceptionV3', buffer)
  scores.InceptionV3 = slow
  // Consenso: cada clase vale lo que diga el modelo menos convencido.
  const consensus = LABELS.map(l => ({ className: l, probability: Math.min(prob(fast, l), prob(slow, l)) })).sort(
    (a, b) => b.probability - a.probability
  )
  const hit = judge(consensus)
  const top = hit ?? consensus[0]
  return { nsfw: Boolean(hit), label: top.className, probability: top.probability, predictions: consensus, scores }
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
  Promise.all([loadModel('MobileNetV2'), loadModel('InceptionV3')])
    .then(() => logger.info('NSFW: modelos cargados'))
    .catch(error => logger.error('NSFW: error cargando modelo', { message: error instanceof Error ? error.message : String(error) }))
}
