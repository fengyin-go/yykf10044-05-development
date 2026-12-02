<template>
  <section class="criteria-panel" data-testid="criteria-panel" :data-view="view">
    <header class="criteria-head">
      <div>
        <h3>{{ view === 'fertilizer' ? '土层施用判据（待办理施肥申请）' : '土层施用判据（样本与复采）' }}</h3>
        <p class="criteria-note">
          15 厘米申请只认同一点位本轮的 10 厘米与 20 厘米两层，不取邻床样本；pH 5.5–7.5 含边界。
          现场施全量 40 克须两层当前均合格；只有上层合格时，本轮最多在 10 厘米先导 10 克，且不计作全量通过。
        </p>
      </div>
      <button class="btn" type="button" data-testid="criteria-refresh" @click="reload">重新校核</button>
    </header>

    <p v-if="panelMessage" class="panel-message" :class="{ 'error-text': panelError }" data-testid="criteria-message">
      {{ panelMessage }}
    </p>
    <p v-if="!cards.length" class="empty-state" data-testid="criteria-empty">
      暂无 15 厘米施肥申请。先在施肥记录登记申请（申请深度 15、申请克数 40、样点编号），再到此校核土层。
    </p>

    <article
      v-for="card in cards"
      :key="card.application.key"
      class="criterion-card"
      :data-testid="`criterion-${card.application.representativeId}`"
      :data-mode="card.criterion.mode"
    >
      <div class="criterion-title">
        <strong>{{ card.application.point || '未填点位' }}</strong>
        <span class="mode-badge" :data-testid="`criterion-${card.application.representativeId}-mode`">
          {{ modeLabel(card.criterion.mode) }}
        </span>
        <span>
          申请 {{ card.application.requestedGrams }} 克 · 已施 {{ card.criterion.appliedGrams }} 克 ·
          剩余 {{ card.criterion.remainingGrams }} 克
          <span v-if="card.criterion.remainingGrams !== card.application.requestedGrams">
            （沿本申请接续）
          </span>
        </span>
      </div>
      <p class="criterion-basis" data-testid="criterion-basis">
        可施：<strong data-testid="criterion-allowed">{{ card.criterion.allowedGrams }}</strong> 克
        <span v-if="card.criterion.allowedDepth"> · 依据 {{ card.criterion.allowedDepth }} 厘米层</span>
        <span v-if="card.criterion.basis"> · {{ card.criterion.basis }}</span>
      </p>
      <ul class="criteria-reasons">
        <li v-for="reason in card.criterion.reasons" :key="reason">{{ reason }}</li>
      </ul>
      <p class="criterion-next" data-testid="criterion-next">{{ card.criterion.nextAction }}</p>

      <div class="layer-row">
        <span class="layer-label">10 厘米</span>
        <span data-testid="layer-upper">{{ layerText(card.criterion.upper) }}</span>
        <span class="layer-label">20 厘米</span>
        <span data-testid="layer-lower">{{ layerText(card.criterion.lower) }}</span>
      </div>
      <p
        v-if="card.criterion.declined"
        class="resample-flag"
        :data-testid="`criteria-declined-${card.application.representativeId}`"
      >已拒用：{{ card.criterion.declineNote }}；须等对应土层复采新版本后重新校核。</p>
      <p
        v-else-if="card.criterion.mode === 'pilot' && card.criterion.lowerResampleId"
        class="resample-flag"
        :data-testid="`criteria-resample-note-${card.application.representativeId}`"
      >
        20 厘米复采待办 #{{ card.criterion.lowerResampleId }} 已派；复采前可按判据在 10 厘米先导，先导不算 15 厘米全量。
      </p>

      <!-- 施肥页：办理当前可施部分，或说明等待原因，并把具体一层转回复采 -->
      <div v-if="view === 'fertilizer'" class="criterion-actions">
        <button
          v-if="card.criterion.actionKind"
          class="btn primary"
          type="button"
          :data-testid="`execute-${card.application.representativeId}`"
          @click="openExecute(card)"
        >
          {{ card.criterion.actionLabel }}
        </button>
        <span v-else class="muted" data-testid="wait-reason">{{ card.criterion.nextAction }}</span>
        <button
          v-if="!card.criterion.upper?.pass && !card.criterion.upperResampleId"
          class="btn"
          type="button"
          :data-testid="`resample-upper-${card.application.representativeId}`"
          @click="resample(card, 10)"
        >转 10 厘米复采</button>
        <button
          v-if="!card.criterion.lower?.pass && !card.criterion.lowerResampleId"
          class="btn"
          type="button"
          :data-testid="`resample-lower-${card.application.representativeId}`"
          @click="resample(card, 20)"
        >转 20 厘米复采</button>
        <span
          v-if="card.criterion.lowerResampleId"
          class="resample-flag"
          :data-testid="`resample-open-20-${card.application.representativeId}`"
        >已派 20 厘米复采（待办 #{{ card.criterion.lowerResampleId }}）</span>
        <span
          v-if="card.criterion.mode === 'waiting' && card.criterion.pilotApplied"
          class="muted"
          :data-testid="`waiting-note-${card.application.representativeId}`"
        >本轮先导已施，剩余 {{ card.criterion.remainingGrams }} 克等 20 厘米复采后沿本申请接续</span>
        <span
          v-if="card.criterion.upperResampleId"
          class="resample-flag"
          :data-testid="`resample-open-10-${card.application.representativeId}`"
        >已派 10 厘米复采（待办 #{{ card.criterion.upperResampleId }}）</span>
        <button
          class="btn ghost"
          type="button"
          :data-testid="`decline-${card.application.representativeId}`"
          @click="openDecline(card)"
        >拒用</button>
      </div>

      <!-- 土壤页：提交复采 pH 版本（与施肥页同步落盘） -->
      <div v-if="view === 'soil'" class="criterion-actions">
        <label v-if="card.criterion.upperResampleId" class="inline-field">
          10 厘米复采 pH
          <input
            v-model="resampleValues[card.application.representativeId + '-10']"
            :data-testid="`resample-ph-10-${card.application.representativeId}`"
            placeholder="如 6.2"
          />
          <button
            class="link"
            type="button"
            :data-testid="`submit-resample-10-${card.application.representativeId}`"
            @click="submitResample(card, 10, card.criterion.upperResampleId)"
          >提交</button>
        </label>
        <span v-else-if="!card.criterion.upper?.pass" class="muted">10 厘米尚无复采待办</span>
        <span v-else-if="card.criterion.upper?.pass" class="muted">10 厘米当前合格</span>
        <span v-else class="muted">10 厘米缺证</span>

        <label v-if="card.criterion.lowerResampleId" class="inline-field">
          20 厘米复采 pH
          <input
            v-model="resampleValues[card.application.representativeId + '-20']"
            :data-testid="`resample-ph-20-${card.application.representativeId}`"
            placeholder="如 6.8"
          />
          <button
            class="link"
            type="button"
            :data-testid="`submit-resample-20-${card.application.representativeId}`"
            @click="submitResample(card, 20, card.criterion.lowerResampleId)"
          >提交</button>
        </label>
        <span v-else-if="!card.criterion.lower?.pass" class="muted">20 厘米尚无复采待办</span>
        <span v-else-if="card.criterion.lower?.pass" class="muted">20 厘米当前合格</span>
        <span v-else class="muted">20 厘米缺证</span>

        <button
          v-if="!card.criterion.lower?.pass && !card.criterion.lowerResampleId"
          class="btn"
          type="button"
          :data-testid="`soil-resample-20-${card.application.representativeId}`"
          @click="resample(card, 20)"
        >派 20 厘米复采</button>
      </div>

      <!-- 已确认趟次：实际深度、样本版本、克数不可被后续更正改写 -->
      <div v-if="card.criterion.trips.length" class="trip-list" data-testid="criterion-trips">
        <strong>已确认 {{ card.criterion.trips.length }} 趟</strong>
        <p v-for="trip in card.criterion.trips" :key="String(trip.id)" :data-testid="`trip-${trip.id}`">
          {{ tripSummary(trip) }}
        </p>
      </div>
    </article>

    <form v-if="executing" class="modal-backdrop" data-testid="execute-modal" @submit.prevent="submitExecute">
      <div class="modal">
        <h3>{{ executing.label }}</h3>
        <p class="criteria-note">依据：{{ executing.basis }}</p>
        <p class="criteria-note">
          <span v-if="executing.kind === 'pilot'">
            先导施用不计作 15 厘米全量通过；剩余克数沿本申请接续，先导所施克数只在这里扣一次。
          </span>
          <span v-else>全量施用后将按本次实际克数从申请剩余中扣除。</span>
        </p>
        <label class="create-field">
          <span>本次实际施用克数（最多 {{ executing.grams }} 克）</span>
          <input
            v-model="executeGrams"
            data-testid="execute-grams"
            type="number"
            min="0.1"
            :max="executing.grams"
            step="0.1"
          />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="executing = null">取消</button>
          <button class="btn primary" type="submit" data-testid="execute-confirm">确认施用</button>
        </div>
      </div>
    </form>

    <form v-if="declining" class="modal-backdrop" data-testid="decline-modal" @submit.prevent="submitDecline">
      <div class="modal">
        <h3>拒用判据</h3>
        <p class="criteria-note">拒用结论会写回土壤样本的复采待办，不产生施用趟次。</p>
        <label class="create-field">
          <span>拒用原因</span>
          <textarea v-model="declineReason" data-testid="decline-reason" rows="3" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="declining = null">取消</button>
          <button class="btn primary" type="submit" data-testid="decline-confirm">确认拒用</button>
        </div>
      </div>
    </form>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'

import {
  decline,
  execute,
  findCriterion,
  loadCriteria,
  requestResample,
  submitSampleVersion,
  tripSummary,
  type CriterionCard,
} from '@/api/application-service'
import type { EntryRow } from '@/data/types'
import type { CriterionMode, SampleInfo } from '@/domain/soil-application'

const props = defineProps<{ view: 'fertilizer' | 'soil' }>()
const cards = ref<CriterionCard[]>(loadCriteria())
const panelMessage = ref('')
const panelError = ref(false)
const resampleValues = reactive<Record<string, string>>({})

const executing = ref<{ card: CriterionCard; kind: 'full' | 'pilot'; grams: number; label: string; basis: string } | null>(null)
const executeGrams = ref('')
const declining = ref<CriterionCard | null>(null)
const declineReason = ref('')

function modeLabel(mode: CriterionMode): string {
  const labels: Record<CriterionMode, string> = {
    full: '可全量',
    pilot: '可先导',
    waiting: '等待下层复采',
    blocked: '暂不可施',
    done: '已办结',
  }
  return labels[mode]
}

function layerText(sample: SampleInfo | null): string {
  if (!sample) return '缺证'
  return `${sample.version} · ${sample.hasPh ? (sample.pass ? '合格' : '不合格') : '无 pH'}`
}

function say(message: string, error = false) {
  panelMessage.value = message
  panelError.value = error
}

function reload() {
  cards.value = loadCriteria()
  for (const key of Object.keys(resampleValues)) delete resampleValues[key]
}

function openExecute(card: CriterionCard) {
  const kind = card.criterion.actionKind
  if (!kind) return
  executing.value = {
    card,
    kind,
    grams: kind === 'full' ? card.criterion.remainingGrams : card.criterion.allowedGrams,
    label: card.criterion.actionLabel,
    basis: card.criterion.basis,
  }
  executeGrams.value = String(executing.value.grams)
}

function submitExecute() {
  if (!executing.value) return
  const grams = Number(executeGrams.value)
  const result = execute(executing.value.card, executing.value.kind, grams)
  say(result.message, !result.ok)
  if (result.ok) {
    executing.value = null
    reload()
  }
}

function openDecline(card: CriterionCard) {
  declining.value = card
  declineReason.value = ''
}

function submitDecline() {
  if (!declining.value) return
  const card = declining.value
  const result = decline(card, declineReason.value)
  if (!result.ok) {
    say(result.message, true)
    return
  }
  declining.value = null
  say(result.message)
  reload()
}

function resample(card: CriterionCard, depth: number) {
  const result = requestResample(depth, card.application.point, card.application.key)
  say(result.message, !result.ok)
  if (result.ok) reload()
}

function submitResample(card: CriterionCard, _depth: number, rowId: number) {
  const result = submitSampleVersion(rowId, resampleValues[`${card.application.representativeId}-${_depth}`] ?? '')
  say(result.message, !result.ok)
  if (result.ok) reload()
}

// 挂载后再校核一次，覆盖从其他页面带回来的本地改动。
onMounted(reload)
</script>
