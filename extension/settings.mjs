export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'ajisaiSettings',
  ACTIVITY_LOG: 'ajisaiActivityLog',
  PENDING_QUEUE: 'ajisaiPendingSyncQueue',
  CAPTURES: 'ajisaiPageCaptures',
  SESSION_WORKFLOWS: 'ajisaiWorkflowsByTab'
})

export const PACE_RANGES = Object.freeze({
  fast: Object.freeze({ stepMin: 180, stepMax: 420, typeMin: 35, typeMax: 85 }),
  normal: Object.freeze({ stepMin: 400, stepMax: 900, typeMin: 70, typeMax: 150 }),
  slow: Object.freeze({ stepMin: 800, stepMax: 1500, typeMin: 110, typeMax: 220 })
})

export const DEFAULT_SETTINGS = Object.freeze({
  assistEnabled: true,
  reserveAssistEnabled: true,
  cancelAssistEnabled: true,
  instantSyncEnabled: true,
  autoSubmitReserve: false,
  autoSubmitCancel: false,
  autoSameCondition: false,
  showUniqueKeys: true,
  defaultPeopleCount: '10',
  humanPace: 'normal',
  debugAutoCapture: false,
  debugMaskPii: true,
  calendarId: '',
  calendarName: ''
})

const BOOLEAN_KEYS = [
  'assistEnabled',
  'reserveAssistEnabled',
  'cancelAssistEnabled',
  'instantSyncEnabled',
  'autoSubmitReserve',
  'autoSubmitCancel',
  'autoSameCondition',
  'showUniqueKeys',
  'debugAutoCapture',
  'debugMaskPii'
]

export function normalizeSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const next = { ...DEFAULT_SETTINGS }

  for (const key of BOOLEAN_KEYS) {
    if (typeof input[key] === 'boolean') next[key] = input[key]
  }

  const peopleRaw = String(input.defaultPeopleCount ?? '').normalize('NFKC').trim()
  if (/^\d+$/.test(peopleRaw)) {
    const parsed = Number.parseInt(peopleRaw, 10)
    if (parsed >= 1 && parsed <= 999) next.defaultPeopleCount = String(parsed)
  }

  const pace = typeof input.humanPace === 'string' ? input.humanPace.trim() : ''
  if (Object.hasOwn(PACE_RANGES, pace)) next.humanPace = pace

  if (typeof input.calendarId === 'string') next.calendarId = input.calendarId.trim()
  if (typeof input.calendarName === 'string') next.calendarName = input.calendarName.trim()

  return next
}

export function computeHumanDelay(pace = 'normal', kind = 'step', rng = Math.random) {
  const range = Object.hasOwn(PACE_RANGES, pace) ? PACE_RANGES[pace] : PACE_RANGES.normal
  const min = kind === 'type' ? range.typeMin : range.stepMin
  const max = kind === 'type' ? range.typeMax : range.stepMax
  const sample = (rng() + rng()) / 2
  const clamped = Math.min(1, Math.max(0, Number.isFinite(sample) ? sample : 0.5))
  return Math.round(min + (max - min) * clamped)
}
