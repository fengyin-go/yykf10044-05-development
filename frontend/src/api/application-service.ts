import { listRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow } from '@/data/types'
import {
  PH_MAX,
  PH_MIN,
  REQUEST_DEPTH,
  applicationKey,
  evaluateApplication,
  extractApplications,
  parseDepth,
  parseNumber,
  samePoint,
  sampleSignature,
  tripKind,
  type Application,
  type Criterion,
} from '@/domain/soil-application'

export type CriterionCard = {
  application: Application
  criterion: Criterion
}

export function loadCriteria(): CriterionCard[] {
  const fertilizerRows = listRows('fertilizer')
  const soilRows = listRows('soil')
  return extractApplications(fertilizerRows, soilRows).map((application) => ({
    application,
    criterion: evaluateApplication(application, soilRows, fertilizerRows),
  }))
}

export function findCriterion(key: string): CriterionCard | null {
  return loadCriteria().find((card) => card.application.key === key) ?? null
}

// 苗床边手机入口：未选点位时只列出未指定点位（邻床样本不得顶替）的申请。
export function loadMobileCriteria(point: string, applications: Application[], soilRows: EntryRow[]): CriterionCard[] {
  const fertilizerRows = listRows('fertilizer')
  return applications
    .filter((application) => {
      const applicationPoint = application.point.trim()
      if (!point.trim()) return applicationPoint === ''
      return applicationPoint !== '' && samePoint(applicationPoint, point)
    })
    .map((application) => ({
      application,
      criterion: evaluateApplication(application, soilRows, fertilizerRows),
    }))
}

export type ExecutionChoice = {
  kind: 'full' | 'pilot'
  grams: number
  depth: number
  label: string
  applicationKey: string
  basis: string
}

export function choicesFor(card: CriterionCard): ExecutionChoice[] {
  const { application, criterion } = card
  if (criterion.mode === 'full') {
    return [
      {
        kind: 'full',
        grams: criterion.remainingGrams,
        depth: application.requestedDepth,
        label: `全量施用 ${criterion.remainingGrams} 克（15厘米）`,
        applicationKey: application.key,
        basis: criterion.basis,
      },
    ]
  }
  if (criterion.mode === 'pilot') {
    return [
      {
        kind: 'pilot',
        grams: criterion.allowedGrams,
        depth: criterion.allowedDepth,
        label: `先导施用 ${criterion.allowedGrams} 克（10厘米）`,
        applicationKey: application.key,
        basis: criterion.basis,
      },
    ]
  }
  return []
}

export function execute(card: CriterionCard, kind: 'full' | 'pilot', requestedGrams?: number): ActionResult {
  const { application } = card
  const criterion = evaluateApplication(application, listRows('soil'), listRows('fertilizer'))
  if (criterion.allowedMode !== kind) {
    return {
      ok: false,
      message:
        kind === 'full'
          ? '两层未全部获得当前合格判读，不能按 15 厘米全量施用'
          : '当前判据不允许先导施用',
    }
  }
  const max = kind === 'full' ? criterion.remainingGrams : criterion.allowedGrams
  const grams = requestedGrams ?? max
  if (!Number.isFinite(grams) || grams <= 0) {
    return { ok: false, message: '施用量必须大于 0 克' }
  }
  if (grams > max) {
    return { ok: false, message: `本次最多可施 ${max} 克` }
  }
  const depth = kind === 'full' ? application.requestedDepth : criterion.allowedDepth
  const basis = criterion.basis
  const conclusion = kind === 'full'
    ? `15厘米全量通过：${basis}`
    : `10厘米先导（不计15厘米全量通过）：${basis}`

  const fertilizerRows = listRows('fertilizer')
  const id = Math.max(0, ...fertilizerRows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    status: '已确认',
    pending: false,
    abnormal: false,
    '施肥日期': new Date().toISOString().slice(0, 10),
    '肥料种类': application.fertilizerKind || '按土层判据',
    '施用量克': String(grams),
    '施用方式': `${depth}厘米${kind === 'pilot' ? '先导施用' : '全量施用'}`,
    '登记编号': application.registration || `FERT-${id}`,
    '负责人': '苗床边技术员',
    '附注': '由土层施用判据确认',
    '样点编号': application.point,
    '申请深度': String(REQUEST_DEPTH),
    '申请克数': String(application.requestedGrams),
    '实际深度': String(depth),
    '判据结论': conclusion,
    '接续申请': application.key,
    '依据样本版本': basis,
  }
  saveRows('fertilizer', [...fertilizerRows, entry])

  // 已确认的施用趟次保留原判据依据；申请本身不因后续更正被回写。
  return {
    ok: true,
    message:
      kind === 'full'
        ? `已按判据施用 ${grams} 克（15厘米全量），依据：${basis}`
        : `已在10厘米先导施用 ${grams} 克，本轮不计15厘米全量；剩余待20厘米复采后沿本申请接续`,
  }
}

export function decline(card: CriterionCard, reason: string): ActionResult {
  const { application } = card
  const note = reason.trim()
  if (!note) return { ok: false, message: '请填写拒用原因' }
  const criterion = evaluateApplication(application, listRows('soil'), listRows('fertilizer'))
  const failing = criterion.failingDepths.length ? criterion.failingDepths : [20]
  const refusedSignature = sampleSignature(criterion.upper, criterion.lower)
  // 拒用结论写回土壤样本的复采待办；没有待办时补一条，避免结论无处落地。
  for (const depth of failing) {
    const todoId =
      depth === 10 ? criterion.upperResampleId : depth === 20 ? criterion.lowerResampleId : null
    if (todoId === null) {
      const created = requestResample(depth, application.point, application.key)
      if (!created.ok) return created
    }
  }
  const soilRows = listRows('soil')
  saveRows(
    'soil',
    soilRows.map((row) => {
      const depth = parseDepth(row['采样深度'])
      if (row.status !== '复采待办' || depth === null) return row
      if (!failing.includes(depth)) return row
      if (!samePoint(row['样点编号'], application.point)) return row
      return { ...row, '拒用结论': note, '拒用来源': application.key }
    }),
  )
  const fertilizerRows = listRows('fertilizer')
  const id = Math.max(0, ...fertilizerRows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    status: '已确认',
    pending: false,
    abnormal: true,
    '施肥日期': new Date().toISOString().slice(0, 10),
    '肥料种类': '—',
    '施用量克': '0',
    '施用方式': '拒用',
    '登记编号': application.registration || `FERT-${id}`,
    '负责人': '苗床边技术员',
    '附注': '土层施用判据拒用',
    '样点编号': application.point,
    '申请深度': String(REQUEST_DEPTH),
    '申请克数': String(application.requestedGrams),
    '判据结论': `拒用：${note}`,
    '拒用原因': note,
    '拒用依据样本': refusedSignature,
    '接续申请': application.key,
  }
  saveRows('fertilizer', [...fertilizerRows, entry])
  return { ok: true, message: `已拒用并登记：${note}` }
}

// 把具体一层转回复采：在土壤样本上创建同一点位该层的复采待办。
export function requestResample(depth: number, point: string, sourceApplicationKey: string): ActionResult {
  if (depth !== 10 && depth !== 20) {
    return { ok: false, message: '只能转回复采 10 厘米或 20 厘米层' }
  }
  const soilRows = listRows('soil')
  const open = soilRows.find(
    (row) =>
      row.status === '复采待办' &&
      parseDepth(row['采样深度']) === depth &&
      samePoint(row['样点编号'], point),
  )
  if (open) {
    return { ok: true, message: `${depth}厘米已有复采待办，沿用原待办` }
  }
  const id = Math.max(0, ...soilRows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    status: '复采待办',
    pending: true,
    abnormal: false,
    '采样日期': new Date().toISOString().slice(0, 10),
    '采样深度': String(depth),
    '酸碱度pH': '',
    '有机质含量': '',
    '登记编号': `SOIL-${String(id).padStart(4, '0')}`,
    '负责人': '苗床边技术员',
    '附注': '由土层施用判据转回复采',
    '样点编号': point,
    '复采来源': sourceApplicationKey,
    '目标pH下限': String(PH_MIN),
    '目标pH上限': String(PH_MAX),
  }
  saveRows('soil', [...soilRows, entry])
  return { ok: true, message: `已派 ${depth} 厘米复采待办` }
}

export function submitSampleVersion(rowId: number, phText: string): ActionResult {
  const ph = parseNumber(phText)
  if (ph === null || ph < 0 || ph > 14) {
    return { ok: false, message: 'pH 需填写 0–14 之间的数值' }
  }
  const soilRows = listRows('soil')
  const index = soilRows.findIndex((row) => Number(row.id) === rowId)
  if (index < 0) return { ok: false, message: '没有找到该土壤样本' }
  const baseCode = String(soilRows[index]['登记编号'] ?? `SOIL-${rowId}`).replace(/-R\d+$/, '')
  const previous = soilRows[index]['版本号'] ? Number(soilRows[index]['版本号']) : 0
  const updated: EntryRow = {
    ...soilRows[index],
    '酸碱度pH': String(ph),
    '采样日期': new Date().toISOString().slice(0, 10),
    '登记编号': `${baseCode}-R${previous + 1}`,
    '版本号': String(previous + 1),
    '拒用结论': '',
    status: '待确认',
    pending: true,
    abnormal: false,
  }
  const next = [...soilRows]
  next[index] = updated
  saveRows('soil', next)
  return {
    ok: true,
    message: `已登记 ${parseDepth(updated['采样深度'])} 厘米复采 pH ${ph}，等待两层判读`,
  }
}

export function evidenceTrips(key: string): EntryRow[] {
  const fertilizerRows = listRows('fertilizer')
  return fertilizerRows
    .filter((row) => String(row['接续申请'] ?? '').trim() === key)
    .filter((row) => row.status !== '已撤回')
    .sort((a, b) => Number(a.id) - Number(b.id))
}

export function tripSummary(trip: EntryRow): string {
  const kind = tripKind(trip)
  const depth = String(trip['实际深度'] ?? '').trim()
  const grams = parseNumber(trip['施用量克']) ?? 0
  const basis = String(trip['依据样本版本'] ?? '').trim()
  return `${kind === 'pilot' ? '先导' : kind === 'full' ? '全量' : '施用'} · ${depth || '—'}厘米 · ${grams}克 · 依据 ${basis || '—'}`
}
