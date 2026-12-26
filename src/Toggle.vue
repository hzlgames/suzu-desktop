<script setup lang="ts">
defineProps<{ checked:boolean;label:string;disabled?:boolean }>()
defineEmits<{change:[checked:boolean]}>()
</script>
<template>
<button type="button" class="check" :aria-label="label" :disabled="disabled" role="switch" :aria-checked="checked" @click="$emit('change',!checked)"><i></i></button>
</template>
