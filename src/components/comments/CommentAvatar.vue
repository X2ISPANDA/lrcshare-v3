<template>
  <img
    v-if="image && !failed"
    :src="image"
    :alt="`${name}的头像`"
    class="w-9 h-9 rounded-full object-cover bg-gray-100 shrink-0"
    loading="lazy"
    referrerpolicy="no-referrer"
    @error="failed = true"
  />
  <span
    v-else
    class="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center bg-pink-100 text-pink-700 text-sm font-semibold select-none"
    aria-hidden="true"
  >{{ initial }}</span>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  name?: string | null
  image?: string | null
}>()

const failed = ref(false)
watch(() => props.image, () => { failed.value = false })
const initial = computed(() => (props.name || '用').trim().slice(0, 1).toUpperCase())
</script>
