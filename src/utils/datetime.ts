export const SPAIN_TIME_ZONE = 'Europe/Madrid'

export interface DateTimeParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SPAIN_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
})

const displayFormatter = new Intl.DateTimeFormat('es-ES', {
  timeZone: SPAIN_TIME_ZONE,
  hourCycle: 'h23',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short'
})

export function getSpainParts(date: Date): DateTimeParts {
  const parts = partsFormatter.formatToParts(date)
  const value = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find(item => item.type === type)?.value
    return part ? Number(part) : 0
  }

  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second')
  }
}

function getSpainOffsetMs(date: Date): number {
  const parts = getSpainParts(date)

  return (
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) -
    date.getTime()
  )
}

export function spainDateToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number
): Date {
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  let timestamp = wallClock

  for (let index = 0; index < 2; index += 1) {
    timestamp = wallClock - getSpainOffsetMs(new Date(timestamp))
  }

  return new Date(timestamp)
}

export function formatSpainDateTime(date: Date): string {
  return displayFormatter.format(date)
}

export function formatSpainDate(date: Date): string {
  const parts = getSpainParts(date)
  return `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}/${parts.year}`
}

/** Entrada breve para comandos; rechaza fechas inexistentes y saltos de hora de verano. */
export function parseSpainDateTime(date: string, time: string): Date {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date.trim())
  const clock = /^(\d{2}):(\d{2})$/.exec(time.trim())
  if (!match || !clock) throw new Error('Usa fecha DD/MM/AAAA y hora HH:mm (España).')
  const [, dayText, monthText, yearText] = match
  const [, hourText, minuteText] = clock
  const [day, month, year, hour, minute] = [dayText, monthText, yearText, hourText, minuteText].map(Number)
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) throw new Error('La fecha o la hora no es válida.')
  const result = spainDateToUtc(year, month, day, hour, minute)
  const parts = getSpainParts(result)
  if (parts.year !== year || parts.month !== month || parts.day !== day || parts.hour !== hour || parts.minute !== minute) throw new Error('Esa fecha u hora no existe en España.')
  return result
}
