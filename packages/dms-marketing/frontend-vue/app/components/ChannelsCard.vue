<script setup lang="ts">
import { computed } from 'vue'
import { useDmsRoute, useDmsRouter, useI18n } from '#dms/frontend-module'
import { channelStyle } from '../utils/channels'
import { formatNumber } from '../utils/format'
import { fractionDigits } from '../constants'

/**
 * The channel split of the period: a stacked share bar, then one row per
 * channel with its sessions, share and change vs the comparison window,
 * read again on each event of `realtimeTopic`. A row opens the channel's
 * tab of the campaigns table.
 */
interface ChannelRow {
  id: string
  sessions: number
  share: number
  delta: number | null
}

interface ChannelsResponse {
  total: number
  items: ChannelRow[]
  /** The comparison days lost their channel split: no delta to show. */
  compareUnavailable?: boolean
  /** Compared with a window that has rows: else no change column. */
  compared?: boolean
}

const props = withDefaults(
  defineProps<{
    fetchUrl: string
    periodScope?: string
    realtimeTopic?: string
    componentId?: string
    pageId?: string
  }>(),
  {
    periodScope: undefined,
    realtimeTopic: undefined,
    componentId: undefined,
    pageId: undefined,
  },
)

/** The channels the route always lists, each in its row: the skeleton's. */
const SKELETON_ROWS = 6
/** The key the campaigns table is mounted under on the page: its tab reads `?campaigns.tab=`. */
const CAMPAIGNS_TAB_QUERY = 'campaigns.tab'

const { t, locale } = useI18n()
const route = useDmsRoute()
const router = useDmsRouter()

const { data, isLoading, error, refresh } = useChartFetch<ChannelsResponse>({
  fetchUrl: props.fetchUrl,
  periodScope: props.periodScope,
  realtimeTopic: props.realtimeTopic,
})

const rows = computed(() => data.value?.items ?? [])
/**
 * The change column, while the period is compared (kept through a re-read):
 * "No comparison" leaves it out rather than a column of dashes.
 */
const compared = computed(() => data.value?.compared !== false)
const NUMBER_CELL = 'text-right font-label tabular-nums text-highlighted'
const columns = computed(() => [
  {
    id: 'channel',
    header: t('page.marketing.acquisition.channels.channel'),
  },
  {
    id: 'sessions',
    header: t('page.marketing.acquisition.channels.sessions'),
    meta: { class: { th: 'text-right', td: NUMBER_CELL } },
  },
  {
    id: 'share',
    header: t('page.marketing.acquisition.channels.share'),
    meta: { class: { th: 'text-right', td: `${NUMBER_CELL} font-semibold` } },
  },
  ...(compared.value
    ? [
        {
          id: 'delta',
          meta: { class: { th: 'text-right', td: 'text-right' } },
        },
      ]
    : []),
])
const maxShare = computed(() =>
  Math.max(1, ...rows.value.map((row) => row.share)),
)
const splitLabel = computed(() =>
  t('page.marketing.acquisition.channels.split', {
    shares: rows.value
      .filter((row) => row.sessions > 0)
      .map(
        (row) =>
          `${t(`page.marketing.channels.${row.id}`)} ${formatPercentage(row.share / 100, locale.value, fractionDigits(1))}`,
      )
      .join(', '),
  }),
)

function deltaClass(delta: number | null): string {
  if (delta === null || Math.abs(delta) < 0.05) {
    return 'bg-elevated text-muted'
  }
  return delta > 0 ? 'bg-success/10 text-success' : 'bg-error/10 text-error'
}

function deltaLabel(delta: number | null): string {
  if (delta === null) {
    return '—'
  }
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±'
  return `${sign}${formatPercentage(Math.abs(delta) / 100, locale.value, fractionDigits(1))}`
}

/** The campaigns table, found by its heading: stock blocks carry no id. */
function scrollToCampaigns(): void {
  const title = t('page.marketing.acquisition.campaigns.title')
  const heading = [...document.querySelectorAll('h2')].find((element) =>
    element.textContent?.trim().startsWith(title),
  )
  heading?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/**
 * The campaigns table follows the tab the URL names: the page stays mounted
 * on the new URL, where the tab stays shareable.
 */
function showCampaigns(channel: string): void {
  void router.push(
    { query: { ...route.query, [CAMPAIGNS_TAB_QUERY]: channel } },
    { onSuccess: () => requestAnimationFrame(scrollToCampaigns) },
  )
}
</script>

<template>
  <section class="dms-card flex h-full flex-col overflow-hidden p-0">
    <header
      class="flex items-center gap-4 border-b-thin border-default px-4 py-3"
    >
      <DmsEyebrowLabel
        :label="
          t(
            'page.marketing.acquisition.channels.title',
            { count: formatNumber(data?.total ?? 0, locale) },
            data?.total ?? 0,
          )
        "
      />
      <div
        v-if="data && data.total > 0"
        class="ms-auto flex h-2 w-56 max-w-[40%] overflow-hidden rounded-pill bg-elevated"
        role="img"
        :aria-label="splitLabel"
      >
        <span
          v-for="row in rows"
          :key="row.id"
          class="h-full"
          :class="channelStyle(row.id).bar"
          :style="{ width: `${row.share}%` }"
          :title="`${t(`page.marketing.channels.${row.id}`)} · ${formatPercentage(row.share / 100, locale, fractionDigits(1))}`"
        />
      </div>
    </header>

    <DmsEmptyState
      v-if="error && !data"
      variant="error"
      size="sm"
      :title="t('page.marketing.common.load_error')"
    >
      <template #actions>
        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          icon="i-ph-arrow-clockwise"
          :label="t('page.marketing.common.retry')"
          @click="refresh"
        />
      </template>
    </DmsEmptyState>

    <DmsEmptyState
      v-else-if="data && data.total === 0 && !isLoading"
      size="sm"
      icon="i-ph-chart-bar-horizontal"
      :title="t('page.marketing.acquisition.channels.empty')"
    />

    <UTable
      v-else
      :data="rows"
      :columns="columns"
      :loading="isLoading"
      :on-select="
        (_event: Event, row: { original: ChannelRow }) =>
          showCampaigns(row.original.id)
      "
      :ui="{
        tbody: isLoading && data ? 'opacity-60' : '',
        loading: 'p-0',
        tr: 'data-[selectable=true]:cursor-pointer',
      }"
    >
      <template #channel-cell="{ row }">
        <div class="flex items-center gap-4">
          <DmsIconWell
            :icon="channelStyle(row.original.id).icon"
            size="sm"
            tone="muted"
          />
          <!-- The row's share bar keys the stacked bar from sm; a swatch
               does below it. -->
          <span
            class="-me-2 size-2 shrink-0 rounded-pill sm:hidden"
            :class="channelStyle(row.original.id).bar"
            aria-hidden="true"
          />
          <UButton
            color="neutral"
            variant="link"
            class="min-w-0 p-0 text-left text-sm font-medium text-highlighted hover:text-highlighted hover:underline focus-visible:underline sm:w-36 sm:shrink-0"
            :aria-label="
              t('page.marketing.acquisition.channels.show_campaigns', {
                channel: t(`page.marketing.channels.${row.original.id}`),
              })
            "
            @click="showCampaigns(row.original.id)"
          >
            {{ t(`page.marketing.channels.${row.original.id}`) }}
          </UButton>
          <span
            class="hidden h-1.5 flex-1 overflow-hidden rounded-pill bg-elevated sm:block"
          >
            <span
              class="block h-full rounded-pill"
              :class="channelStyle(row.original.id).bar"
              :style="{ width: `${(row.original.share / maxShare) * 100}%` }"
            />
          </span>
        </div>
      </template>
      <template #sessions-cell="{ row }">
        {{ formatNumber(row.original.sessions, locale) }}
      </template>
      <template #share-cell="{ row }">
        {{
          formatPercentage(row.original.share / 100, locale, fractionDigits(1))
        }}
      </template>
      <template #delta-header>
        <span
          :title="t('page.marketing.acquisition.channels.vs_previous_hint')"
        >
          {{ t('page.marketing.acquisition.channels.vs_previous') }}
        </span>
      </template>
      <template #delta-cell="{ row }">
        <span
          class="rounded px-1.5 py-0.5 font-label text-2xs whitespace-nowrap tabular-nums"
          :class="deltaClass(row.original.delta)"
        >
          {{ deltaLabel(row.original.delta) }}
        </span>
      </template>
      <template #loading>
        <div
          v-for="index in SKELETON_ROWS"
          :key="index"
          aria-hidden="true"
          class="flex items-center gap-4 border-t-thin border-default py-2.5 ps-4.5 pe-4 first:border-t-0"
        >
          <!-- A channel row's size: its icon well sets the height. -->
          <USkeleton class="size-8 shrink-0 rounded-md" />
          <USkeleton class="h-4 flex-1" />
          <USkeleton class="h-4 w-12" />
        </div>
      </template>
    </UTable>

    <p
      v-if="data?.compareUnavailable && data.total > 0"
      class="mt-auto border-t-thin border-default px-4 py-2 text-xs text-muted"
    >
      {{ t('page.marketing.acquisition.channels.compare_unavailable') }}
    </p>
  </section>
</template>
