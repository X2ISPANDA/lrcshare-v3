<template>
  <div>
    <div class="relative">
      <input
        :value="modelValue"
        :type="visible ? 'text' : 'password'"
        :required="required"
        :minlength="minlength ?? undefined"
        :maxlength="maxlength"
        :autocomplete="autocomplete"
        :placeholder="placeholder"
        :disabled="disabled"
        class="w-full px-3 py-2 pr-10 border rounded-lg"
        @input="onInput"
      />
      <button
        type="button"
        tabindex="-1"
        class="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600"
        :aria-label="visible ? '隐藏密码' : '显示密码'"
        :aria-pressed="visible"
        @click="visible = !visible"
      >
        <svg v-if="visible" class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
        </svg>
        <svg v-else class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      </button>
    </div>
    <div v-if="showStrength && modelValue" class="mt-1.5 flex items-center gap-2">
      <div class="flex flex-1 gap-1">
        <span class="h-1 flex-1 rounded" :class="segmentClass(1)"></span>
        <span class="h-1 flex-1 rounded" :class="segmentClass(2)"></span>
        <span class="h-1 flex-1 rounded" :class="segmentClass(3)"></span>
      </div>
      <span class="text-xs shrink-0" :class="labelClass">强度：{{ strength.label }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { passwordStrength } from '@/lib/passwordPolicy'

const props = withDefaults(defineProps<{
  modelValue: string
  placeholder?: string
  autocomplete?: string
  required?: boolean
  minlength?: number | null
  maxlength?: number
  showStrength?: boolean
  disabled?: boolean
}>(), {
  placeholder: '',
  autocomplete: 'new-password',
  required: true,
  minlength: null,
  maxlength: 128,
  showStrength: false,
  disabled: false,
})

const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()

const visible = ref(false)
const strength = computed(() => passwordStrength(props.modelValue))

function onInput(event: Event) {
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}

const ACTIVE_SEGMENTS = { weak: 1, medium: 2, strong: 3 } as const
const SEGMENT_COLOR = { weak: 'bg-red-400', medium: 'bg-amber-400', strong: 'bg-green-500' } as const

function segmentClass(index: number) {
  return index <= ACTIVE_SEGMENTS[strength.value.level] ? SEGMENT_COLOR[strength.value.level] : 'bg-gray-200'
}

const labelClass = computed(() => ({
  weak: 'text-red-500',
  medium: 'text-amber-500',
  strong: 'text-green-600',
}[strength.value.level]))
</script>
