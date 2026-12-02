<template>
  <section class="page field-page" data-testid="field-entry">
    <header class="page-head">
      <div>
        <h2>苗床边施用入口</h2>
        <p class="page-desc">
          技术员在苗床边用手机查本点位的土层施用判据：系统给出当前能提交的作业与理由，
          不用再另选一套判定口径。
        </p>
      </div>
    </header>

    <form class="field-lookup" @submit.prevent="lookup">
      <label>
        <span>本点位</span>
        <input v-model="point" data-testid="field-point" placeholder="如 M-01" />
      </label>
      <button class="btn primary" data-testid="field-lookup" type="submit">查判据</button>
      <span class="criteria-note">只列同一点位的申请，邻床样本与待办不会顶替。</span>
    </form>

    <p v-if="message" class="panel-message" :class="{ 'error-text': isError }" data-testid="field-message">{{ message }}</p>
    <p v-if="loaded && !cards.length" class="empty-state" data-testid="field-empty">
      该点位暂无 15 厘米施肥申请。请先在登记台登记申请，或核对点位是否一致。
    </p>

    <article
      v-for="card in cards"
      :key="card.application.key"
      class="criterion-card field-card"
      :data-testid="`field-card-${card.application.representativeId}`"
      :data-mode="card.criterion.mode"
    >
      <div class="criterion-title">
        <strong>{{ card.application.point || '未填点位' }}</strong>
        <span class="mode-badge" :data-testid="`field-mode-${card.application.representativeId}`">
          {{ modeLabel(card.criterion.mode) }}
        </span>
      </div>
      <p class="criterion-basis" data-testid="field-allowed">
        {{ allowedText(card) }}
      </p>
      <p class="criterion-next" data-testid="field-reason">{{ card.criterion.nextAction }}</p>
      <p
        v-if="card.criterion.lowerResampleId"
        class="resample-flag"
        :data-testid="`field-resample-open-${card.application.representativeId}`"
      >20 厘米复采待办 #{{ card.criterion.lowerResampleId }} 已派</p>
      <ul class="criteria-reasons">
        <li>{{ layerText(card.criterion.upper, '10') }}</li>
        <li>{{ layerText(card.criterion.lower, '20') }}</li>
        <li v-if="card.criterion.trips.length">
          已确认 {{ card.criterion.trips.length }} 趟，合计 {{ card.criterion.appliedGrams }} 克；
          申请剩余 {{ card.criterion.remainingGrams }} 克，先导克数只扣一次。
        </li>
      </ul>

      <div class="criterion-actions">
        <button
          v-if="card.criterion.actionKind"
          class="btn primary"
          type="button"
          :data-testid="`field-apply-${card.application.representativeId}`"
          @click="openExecute(card)"
        >{{ card.criterion.actionLabel }}</button>
        <span v-else class="muted" data-testid="field-wait">
          {{ card.criterion.mode === 'waiting' ? '先导已施，等 20 厘米复采后沿本申请接续' : '当前无可以直接提交的施用' }}
        </span>
        <button
          v-if="card.criterion.mode === 'pilot' && !card.criterion.lowerResampleId"
          class="btn"
          type="button"
          :data-testid="`field-resample-${card.application.representativeId}`"
          @click="resample(card)"
        >转 20 厘米复采</button>
      </div>

      <div v-if="card.criterion.trips.length" class="trip-list" data-testid="field-trips">
        <p v-for="trip in card.criterion.trips" :key="String(trip.id)" :data-testid="`field-trip-${trip.id}`">
          {{ tripSummary(trip) }}
        </p>
      </div>
    </article>

    <form v-if="executing" class="modal-backdrop" data-testid="field-execute-modal" @submit.prevent="submitExecute">
      <div class="modal">
        <h3>{{ executing.label }}</h3>
        <p class="criteria-note">依据：{{ executing.basis }}</p>
        <p class="criteria-note">
          <span v-if="executing.kind === 'pilot'">
            这是 10 厘米先导施用，不计作 15 厘米全量通过；剩余克数仍沿本申请接续。
          </span>
          <span v-else>本次全量按实际克数从申请剩余中扣除。</span>
        </p>
        <label class="create-field">
          <span>实际施用克数（最多 {{ executing.grams }} 克）</span>
          <input v-model="grams" data-testid="field-grams" type="number" min="0.1" max="executing.grams" step="0.1" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="executing = null">取消</button>
          <button class="btn primary" type="submit" data-testid="field-confirm">确认施用</button>
        </div>
      </div>
    </form>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

import {
  execute,
  loadCriteria,
  loadMobileCriteria,
  requestResample,
  tripSummary,
  type CriterionCard,
} from '@/api/application-service'
import { listRows } from '@/data/local-store'
import type { CriterionMode, SampleInfo } from '@/domain/soil-application'

const point = ref('')
const cards = ref<CriterionCard[]>([])
const loaded = ref(false)
const message = ref('')
const isError = ref(false)
const executing = ref<{ card: CriterionCard; kind: 'full' | 'pilot'; grams: number; label: string; basis: string } | null>(null)
const grams = ref('')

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

function layerText(sample: SampleInfo | null, depth: string): string {
  if (!sample) return `${depth} 厘米：缺证（同点位无样本）`
  return `${depth} 厘米：${sample.version} · ${sample.hasPh ? (sample.pass ? '合格' : '不合格') : '无 pH'}`
}

function allowedText(card: CriterionCard): string {
  const criterion = card.criterion
  if (criterion.declined) return `已拒用（${criterion.declineNote}）· 须等对应土层复采后重新校核`
  if (criterion.mode === 'full') return `可施 ${criterion.remainingGrams} 克 · 15 厘米全量 · 依据两层`
  if (criterion.mode === 'pilot') return `可施 ${criterion.allowedGrams} 克 · 仅 10 厘米先导 · 依据上层`
  if (criterion.mode === 'waiting') return `已先导 ${criterion.appliedGrams} 克 · 剩余 ${criterion.remainingGrams} 克等待 20 厘米复采`
  if (criterion.mode === 'blocked') return `不可施 · 上层 10 厘米不合格或缺证`
  return `申请已办结 · 累计 ${criterion.appliedGrams} 克`
}

function lookup() {
  const meta = loadCriteria()
  cards.value = loadMobileCriteria(point.value, meta.map((card) => card.application), listRows('soil'))
  loaded.value = true
  message.value = ''
  if (!point.value.trim() && meta.length) {
    message.value = '未填点位时只显示未指定点位的申请；填写点位后才能匹配同一点位样本。'
  }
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
  grams.value = String(executing.value.grams)
}

function submitExecute() {
  if (!executing.value) return
  const result = execute(executing.value.card, executing.value.kind, Number(grams.value))
  message.value = result.message
  isError.value = !result.ok
  if (result.ok) {
    executing.value = null
    lookup()
  }
}

function resample(card: CriterionCard) {
  const result = requestResample(20, card.application.point, card.application.key)
  message.value = result.message
  isError.value = !result.ok
  if (result.ok) lookup()
}

// 手机入口默认只展示未指定点位的已登记申请；填写点位后再匹配同一点位。
cards.value = loadCriteria().filter((card) => card.application.point.trim() === '')
onMounted(() => {
  cards.value = loadCriteria().filter((card) => card.application.point.trim() === '')
})
</script>
