import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  type PageInventoryRequest,
  usePageInventory,
} from '../../composables/useMarketingReads'
import type { MarketingPagesSort } from '../../composables/useMarketingApi'
import { matchingPages } from '../../utils/heatmap'

const SEARCH_DEBOUNCE_MS = 300

/**
 * The pages list of a website, with its search and its order. The browser
 * searches and sorts a list that holds every page of its scope; the server
 * is asked to only when it cut the list. A search made while the first list
 * loads waits to know which of the two it is.
 *
 * `inventory` is the list as the server answered it, `pages` what the search
 * leaves of it, and `total` the pages that match, listed or not.
 */
export function usePagesList(
  scope: Pick<PageInventoryRequest, 'websiteId' | 'period' | 'workspace'>,
) {
  const search = ref('')
  const searchedTerm = ref('')
  const sort = ref<MarketingPagesSort>('views')
  const askedTerm = ref('')
  const askedSort = ref<MarketingPagesSort>('views')

  const inventoryRead = usePageInventory({
    ...scope,
    search: askedTerm,
    sort: askedSort,
  })
  const inventory = computed(() =>
    inventoryRead.error.value ? null : inventoryRead.data.value,
  )

  const complete = ref(false)
  watch(
    inventoryRead.data,
    (list) => {
      if (list && !inventoryRead.placeholder.value) {
        complete.value = !list.truncated && !askedTerm.value
      }
    },
    { immediate: true, flush: 'sync' },
  )

  function askServer(): void {
    askedTerm.value = searchedTerm.value
    askedSort.value = sort.value
  }

  const serverSearches = computed(() =>
    inventory.value
      ? !complete.value
      : inventoryRead.status.value !== 'pending',
  )
  watch([searchedTerm, sort], () => {
    if (serverSearches.value) {
      askServer()
    }
  })
  watch(inventoryRead.data, (list) => {
    if (list && !complete.value) {
      askServer()
    }
  })

  let searchTimer: ReturnType<typeof setTimeout> | null = null
  watch(search, (value) => {
    if (searchTimer) {
      clearTimeout(searchTimer)
    }
    searchTimer = setTimeout(
      () => (searchedTerm.value = value.trim()),
      SEARCH_DEBOUNCE_MS,
    )
  })
  onBeforeUnmount(() => searchTimer && clearTimeout(searchTimer))

  const pages = computed(() => {
    const listed = inventory.value?.pages ?? []
    return complete.value
      ? matchingPages(listed, searchedTerm.value, sort.value)
      : listed
  })
  const total = computed(() =>
    complete.value
      ? pages.value.length
      : (inventory.value?.total ?? pages.value.length),
  )

  return { search, sort, inventoryRead, inventory, pages, total }
}
