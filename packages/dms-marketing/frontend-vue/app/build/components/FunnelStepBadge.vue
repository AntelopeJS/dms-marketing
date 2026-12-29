<script setup lang="ts">
/** Numbered step badge, showing a flag on the goal step. */
interface Props {
  number: number
  goal: boolean
}

defineProps<Props>()
</script>

<template>
  <span
    class="grid size-7 place-items-center rounded-md font-label text-xs"
    :class="goal ? 'bg-primary text-inverted' : 'bg-elevated text-toned'"
  >
    <UIcon v-if="goal" name="i-ph-flag-checkered" class="size-3.5" />
    <template v-else>{{ number }}</template>
  </span>
</template>
