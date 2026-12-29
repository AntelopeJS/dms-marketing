<script setup lang="ts">
/**
 * Reads the Websites page again, at once, on each website change. The page's
 * live gate bounds what its table follows, the arrivals, so a change a person
 * made must not wait behind it: it reads as an action of the user does.
 */
const props = defineProps<{ websitesTopic?: string }>()

useRealtimeTopic(props.websitesTopic, (event) => {
  if ('type' in event) {
    void refreshPageBlocks()
  }
})
</script>

<template>
  <span class="hidden" />
</template>
