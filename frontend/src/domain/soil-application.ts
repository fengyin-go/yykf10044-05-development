import type { EntryRow } from '@/data/types'

// 苗床施肥的土层适用性校核：15 厘米申请只认同一点位当前的 10 厘米与 20 厘米两层样本。
export const PH_MIN = 5.5
export const PH_MAX = 7.5
export const REQUEST_DEPTH = 15
export const UPPER_DEPTH = 10
export const LOWER_DEPTH = 20
export const PILOT_MAX_GRAMS = 10

export type CriterionMode = 'full' | 'pilot' | 'waiting' | 'blocked' | 'done'

export type SampleInfo = {
  id: number
  code: string
  date: string
  depth: number
  ph: number | null
  phText: string
  version: string
  pass: boolean
  hasPh: boolean
  status: string
}

export type Application = {
  key: string
  point: string
  requestedDepth: number
  requestedGrams: number
  representativeId: number
  registration: string
  fertilizerKind: string
  date: string
  rowIds: number[]
  explicit: boolean
}

export type Criterion = {
  key: string
  displayPoint: string
  point: string
  requestedDepth: number
  requestedGrams: number
  appliedGrams: number
  remainingGrams: number
  pilotApplied: boolean
  upper: SampleInfo | null
  lower: SampleInfo | null
  mode: CriterionMode
  allowedGrams: number
  allowedDepth: number
  allowedMode: 'full' | 'pilot' | null
  basis: string
  reasons: string[]
  nextAction: string
  actionKind: 'full' | 'pilot' | null
  actionLabel: string
  failingDepths: number[]
  declined: boolean
  declineNote: string
  trips: EntryRow[]
  upperResampleId: number | null
  lowerResampleId: number | null
}

export function parseNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (!text) return null
  const match = text.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const parsed = Number(match[0])
  return Number.isFinite(parsed) ? parsed : null
}

export function parseDepth(value: unknown): number | null {
  return parseNumber(value)
}

export function parsePh(value: unknown): number | null {
  const parsed = parseNumber(value)
  if (parsed === null || parsed < 0 || parsed > 14) return null
  return parsed
}

export function inRange(ph: number | null): boolean {
  return ph !== null && ph >= PH_MIN && ph <= PH_MAX
}

export function normalizePoint(value: unknown): string {
  return String(value ?? '').trim().toLowerCase()
}

// 空点位视为未指定，可作为同一点位使用；两侧都写了点位时必须完全一致，邻床样本不能顶替。
export function samePoint(samplePoint: unknown, applicationPoint: unknown): boolean {
  const sample = normalizePoint(samplePoint)
  const application = normalizePoint(applicationPoint)
  if (application === '' || sample === '') return true
  return sample === application
}

function compareNewer(a: EntryRow, b: EntryRow): number {
  const dateA = String(a['采样日期'] ?? '').trim()
  const dateB = String(b['采样日期'] ?? '').trim()
  if (dateA !== dateB) return dateA > dateB ? 1 : -1
  return Number(a.id) - Number(b.id)
}

export function latestSample(
  rows: EntryRow[],
  point: string,
  depth: number,
): EntryRow | null {
  let best: EntryRow | null = null
  for (const row of rows) {
    if (row.status === '已撤回') continue
    // 复采待办本身不是判读，不能让旧样本的现有 pH 凭空消失。
    if (row.status === '复采待办') continue
    // 没有可解析 pH 的记录不构成当前判读，继续退回到上一份有判读的样本。
    if (parsePh(row['酸碱度pH']) === null) continue
    if (parseDepth(row['采样深度']) !== depth) continue
    if (!samePoint(row['样点编号'], point)) continue
    if (!best || compareNewer(row, best) > 0) best = row
  }
  return best
}

export function sampleInfo(row: EntryRow | null): SampleInfo | null {
  if (!row) return null
  const ph = parsePh(row['酸碱度pH'])
  const phText = ph === null ? String(row['酸碱度pH'] ?? '').trim() : String(ph)
  const code = String(row['登记编号'] ?? '').trim() || `SOIL-${row.id}`
  return {
    id: Number(row.id),
    code,
    date: String(row['采样日期'] ?? '').trim(),
    depth: parseDepth(row['采样深度']) ?? 0,
    ph,
    phText,
    version: `${code} #${row.id} pH ${phText || '—'}`,
    pass: inRange(ph),
    hasPh: ph !== null,
    status: String(row.status ?? ''),
  }
}

export function applicationKey(point: string, grams: number): string {
  const normalized = normalizePoint(point)
  return `${normalized || '未填点位'}|${REQUEST_DEPTH}|${grams}`
}

export function displayKey(application: Application): string {
  return `${application.point.trim() || '未填点位'} · ${application.requestedDepth}厘米 · ${application.requestedGrams}克`
}

function inferPoint(row: EntryRow, soilRows: EntryRow[]): string {
  const explicit = String(row['样点编号'] ?? '').trim()
  if (explicit) return explicit
  // 旧施肥表可能没有独立点位栏，允许在附注/施用方式/登记编号里带出既有样点点位。
  const points = [...new Set(soilRows.map((sample) => String(sample['样点编号'] ?? '').trim()).filter(Boolean))]
  const text = [row['附注'], row['施用方式'], row['登记编号']]
    .map((item) => String(item ?? ''))
    .join(' ')
  const hits = points.filter((point) => text.includes(point))
  return hits.length === 1 ? hits[0] : ''
}

export function extractApplications(fertilizerRows: EntryRow[], soilRows: EntryRow[] = []): Application[] {
  const groups = new Map<string, Application & { _explicit: boolean; _id: number; _todo: boolean }>()
  for (const row of fertilizerRows) {
    if (row.status === '已撤回') continue
    // 已确认的施用趟次带有实际深度和接续申请，不再当作申请本身。
    if (String(row['实际深度'] ?? '').trim() !== '') continue
    if (String(row['接续申请'] ?? '').trim() !== '') continue
    const grams = parseNumber(row['申请克数']) ?? parseNumber(row['施用量克'])
    if (grams === null || grams <= 0) continue
    let depth = parseDepth(row['申请深度'])
    if (depth === null) {
      const hint = [row['施用方式'], row['附注']].map((item) => String(item ?? '')).join(' ')
      depth = parseDepth(hint)
    }
    // 旧施肥表没有单独深度栏时，40 克这类全量记录按 15 厘米申请看待。
    if (depth === null && grams >= 30) depth = REQUEST_DEPTH
    if (depth !== REQUEST_DEPTH) continue
    const point = inferPoint(row, soilRows)
    const key = applicationKey(point, grams)
    const explicit = String(row['申请深度'] ?? '').trim() !== ''
    const existing = groups.get(key)
    if (!existing) {
      groups.set(key, {
        key,
        point,
        requestedDepth: REQUEST_DEPTH,
        requestedGrams: grams,
        representativeId: Number(row.id),
        registration: String(row['登记编号'] ?? '').trim(),
        fertilizerKind: String(row['肥料种类'] ?? '').trim(),
        date: String(row['施肥日期'] ?? '').trim(),
        rowIds: [Number(row.id)],
        explicit,
        _explicit: explicit,
        _id: Number(row.id),
        _todo: /草稿|待确认/.test(String(row.status ?? '')),
      })
      continue
    }
    existing.rowIds.push(Number(row.id))
    const rowIsTodo = /草稿|待确认/.test(String(row.status ?? ''))
    // 同一申请的多条记录里优先选已确认的正式登记，草稿/待确认仅在没有正式记录时兜底。
    const isBetter = (explicit && !existing._explicit) || (existing._todo && !rowIsTodo)
    const isNewer = !existing._todo && !rowIsTodo && Number(row.id) > existing._id
    if (isBetter || isNewer) {
      if (explicit) existing.explicit = true
      existing.representativeId = Number(row.id)
      existing.registration = String(row['登记编号'] ?? '').trim()
      existing.fertilizerKind = String(row['肥料种类'] ?? '').trim()
      existing.date = String(row['施肥日期'] ?? '').trim()
      existing._explicit = explicit
      existing._id = Number(row.id)
      existing._todo = rowIsTodo
      existing.explicit = explicit
    }
  }
  // 无点位的旧表若与唯一同克数的有点位申请重合，并入该申请，避免同一点被拆成两套判据。
  const list = [...groups.values()]
  for (const empty of list) {
    if (empty.point) continue
    const candidates = list.filter((group) => group.point && group.requestedGrams === empty.requestedGrams)
    if (candidates.length !== 1) continue
    const target = candidates[0]
    target.rowIds.push(...empty.rowIds)
    if (empty._id > target._id && !target._explicit) {
      target.representativeId = empty.representativeId
      target.registration = empty.registration
      target.fertilizerKind = empty.fertilizerKind
      target.date = empty.date
      target._id = empty._id
    }
    groups.delete(empty.key)
  }
  return [...groups.values()]
    .map(({ _explicit, _id, _todo, ...application }) => application)
    .sort((a, b) => b.representativeId - a.representativeId)
}

export function tripsFor(
  fertilizerRows: EntryRow[],
  key: string,
  point: string,
): EntryRow[] {
  return fertilizerRows
    .filter((row) => {
      if (String(row['接续申请'] ?? '').trim() !== key) return false
      if (row.status === '已撤回') return false
      // 拒用只是结论回写，没有实际施用克数，不算一趟。
      if (String(row['拒用原因'] ?? '').trim() !== '') return false
      if (String(row['施用方式'] ?? '').includes('拒用')) return false
      return samePoint(row['样点编号'], point)
    })
    .sort((a, b) => Number(a.id) - Number(b.id))
}

export function evaluateApplication(
  application: Application,
  soilRows: EntryRow[],
  fertilizerRows: EntryRow[],
): Criterion {
  const point = application.point
  const requestedGrams = application.requestedGrams
  const trips = tripsFor(fertilizerRows, application.key, point)
  const appliedGrams = trips.reduce((sum, trip) => sum + (parseNumber(trip['施用量克']) ?? 0), 0)
  const remainingGrams = Math.max(0, requestedGrams - appliedGrams)
  const pilotApplied = trips.some(
    (trip) => String(trip['判据结论'] ?? '').includes('先导') || parseDepth(trip['实际深度']) === UPPER_DEPTH,
  )

  const upper = sampleInfo(latestSample(soilRows, point, UPPER_DEPTH))
  const lower = sampleInfo(latestSample(soilRows, point, LOWER_DEPTH))
  const upperResampleId = openResampleId(soilRows, point, UPPER_DEPTH)
  const lowerResampleId = openResampleId(soilRows, point, LOWER_DEPTH)
  const upperPass = upper?.pass === true
  const lowerPass = lower?.pass === true

  // 拒用只针对当时看到的两层样本版本；复采出新版本后重新校核即可。
  const decline = latestDecline(fertilizerRows, application.key)
  const signature = `${upper?.version ?? '-'}|${lower?.version ?? '-'}`
  const declined = Boolean(decline && String(decline['拒用依据样本'] ?? '') === signature)

  let mode: CriterionMode
  if (remainingGrams <= 0) mode = 'done'
  else if (declined) mode = 'waiting'
  else if (upperPass && lowerPass) mode = 'full'
  else if (upperPass) mode = pilotApplied ? 'waiting' : 'pilot'
  else mode = 'blocked'

  const failingDepths: number[] = []
  if (!upperPass) failingDepths.push(UPPER_DEPTH)
  if (!lowerPass) failingDepths.push(LOWER_DEPTH)

  let allowedGrams = 0
  let allowedDepth = 0
  let allowedMode: 'full' | 'pilot' | null = null
  let basis = ''
  let actionKind: 'full' | 'pilot' | null = null
  let actionLabel = ''
  if (mode === 'full') {
    allowedGrams = remainingGrams
    allowedDepth = application.requestedDepth
    basis = `${UPPER_DEPTH}厘米 ${upper?.version} + ${LOWER_DEPTH}厘米 ${lower?.version}`
    actionKind = 'full'
    allowedMode = 'full'
    actionLabel = `按判据施用 ${remainingGrams} 克（15厘米全量）`
  } else if (mode === 'pilot') {
    allowedGrams = Math.min(PILOT_MAX_GRAMS, remainingGrams)
    allowedDepth = UPPER_DEPTH
    basis = `${UPPER_DEPTH}厘米 ${upper?.version}（先导，仅上层依据）`
    actionKind = 'pilot'
    allowedMode = 'pilot'
    actionLabel = `在10厘米先导施用 ${allowedGrams} 克`
  }

  const displayPoint = point.trim() || '未填点位'
  const nextAction =
    declined
      ? `已拒用（${String(decline?.['拒用原因'] ?? '')}）；须待对应土层复采出新版本后重新校核，不能直接施用。`
      : mode === 'full'
      ? `两层当前均合格，可沿本申请施用剩余 ${remainingGrams} 克。`
      : mode === 'pilot'
        ? `下层20厘米不合格或缺证，本轮可在10厘米层先导施用最多 ${allowedGrams} 克（尽快作业，但多一次进田施肥）；也可等20厘米复采后集中办理，只办一趟但需先补采。`
        : mode === 'waiting'
          ? `本轮先导已施 ${appliedGrams} 克，15厘米申请剩余 ${remainingGrams} 克须等20厘米复采合格后沿本申请接续办理。`
          : mode === 'blocked'
            ? `上层10厘米不合格或缺证，暂不能先导；须待${failingDepths.join('、')}厘米复采后按判据办理。`
            : `本申请已累计施用 ${appliedGrams} 克，剩余为 0。`

  const reasons = [
    `${UPPER_DEPTH}厘米：${describeSample(upper, upperPass)}`,
    `${LOWER_DEPTH}厘米：${describeSample(lower, lowerPass)}`,
    `合格范围 pH ${PH_MIN}–${PH_MAX}（含边界）；15厘米全量要求两层均有当前合格判读。`,
  ]
  if (mode === 'pilot' || mode === 'waiting') {
    reasons.push('先导施用不计入15厘米全量通过，先导克数只从申请剩余中扣一次。')
  }
  if (mode === 'pilot') {
    reasons.push('先导更快的作业与集中办理的额外人工取舍由现场决定，判据不变。')
  }
  if (trips.length > 0) {
    reasons.push(`已确认 ${trips.length} 趟，合计 ${appliedGrams} 克，申请剩余 ${remainingGrams} 克。`)
  }

  return {
    declined,
    declineNote: declined ? String(decline?.['拒用原因'] ?? '') : '',
    key: application.key,
    displayPoint,
    point,
    requestedDepth: application.requestedDepth,
    requestedGrams,
    appliedGrams,
    remainingGrams,
    pilotApplied,
    upper,
    lower,
    mode,
    allowedGrams,
    allowedDepth,
    allowedMode,
    basis,
    reasons,
    nextAction,
    actionKind,
    actionLabel,
    failingDepths,
    trips,
    upperResampleId,
    lowerResampleId,
  }
}

export function latestDecline(fertilizerRows: EntryRow[], key: string): EntryRow | null {
  return fertilizerRows
    .filter(
      (row) =>
        String(row['接续申请'] ?? '').trim() === key &&
        String(row['拒用原因'] ?? '').trim() !== '' &&
        row.status !== '已撤回',
    )
    .sort((a, b) => Number(b.id) - Number(a.id))[0] ?? null
}

export function sampleSignature(upper: SampleInfo | null, lower: SampleInfo | null): string {
  return `${upper?.version ?? '-'}|${lower?.version ?? '-'}`
}

// 复采待办按同一点位、同一层匹配；邻床的待办不能算作已派。
export function openResampleId(soilRows: EntryRow[], point: string, depth: number): number | null {
  const match = soilRows
    .filter(
      (row) =>
        row.status === '复采待办' &&
        parseDepth(row['采样深度']) === depth &&
        samePoint(row['样点编号'], point),
    )
    .sort((a, b) => Number(b.id) - Number(a.id))[0]
  return match ? Number(match.id) : null
}

function describeSample(sample: SampleInfo | null, pass: boolean): string {
  if (!sample) return '缺证（同点位无样本）'
  if (!sample.hasPh) return `${sample.version}，缺 pH 判读`
  return `${sample.version}，${pass ? '合格' : '不合格'}`
}

export function tripKind(trip: EntryRow): 'pilot' | 'full' | 'other' {
  const conclusion = String(trip['判据结论'] ?? '')
  if (conclusion.includes('先导')) return 'pilot'
  if (conclusion.includes('全量')) return 'full'
  return 'other'
}
