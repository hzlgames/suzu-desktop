<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Eye, Layers, RotateCcw } from '@lucide/vue'
import { rig } from './preview'
import type { DyeRegion, Dyes } from './stage'
import DyePicker from './DyePicker.vue'
import { regions } from '../resources/dye.json'

const dyes = defineModel<Dyes>()
const props = defineProps<{ source: Dyes; custom:boolean; aliases: Record<string,string> }>()
const comparing = defineModel<boolean>('comparing')
const available = computed(() => (Object.keys(regions) as DyeRegion[]).filter(k => props.source[k]))
const shortcuts = computed(() => Object.keys(props.aliases).filter(id=>rig.value?.parts.some(p=>p.id===id)))
const selected = ref<DyeRegion>('main')
const changed = computed(() => Object.keys(dyes.value || {}).length > 0)
const emit = defineEmits<{ parts: []; open:[id:string] }>()
watch(available, keys => {
  if (keys.length && !keys.includes(selected.value)) selected.value = keys[0]
}, { immediate: true })
function choose(color: string) {
  comparing.value = false
  dyes.value = { ...dyes.value, [selected.value]:color }
}
function reset(all = false) {
  comparing.value = false
  const next = { ...dyes.value }
  delete next[selected.value]
  dyes.value = all ? {} : next
}
</script>

<template>
  <section class="dye stack">
    <header class="row spread">
      <h2 class="section-title">快捷色区</h2>
      <div class="row">
        <button class="btn sm" data-action="open-parts" @click="emit('parts')"><Layers/>部件显隐</button>
        <button class="btn sm" :class="{soft:comparing}" :disabled="!changed&&!props.custom" :aria-pressed="comparing" @click="comparing=!comparing" data-action="compare">
          <Eye/>{{comparing?'返回试色':'查看原色'}}
        </button>
        <button class="btn sm plain" :disabled="!changed" @click="reset(true)" data-action="reset-dyes"><RotateCcw/>还原色区</button>
      </div>
    </header>
    <div class="areas" :class="{four:available.length===4}">
      <button v-for="k in available" :key="k" class="area" :aria-pressed="selected===k" :data-region="k"
        @click="selected=k;comparing=false">
        <i class="dot" :style="{backgroundColor:dyes?.[k] || source[k]}"></i>
        <span>{{regions[k]}}</span>
        <Check v-if="dyes?.[k]" :size="13" aria-label="已染色"/>
      </button>
    </div>
    <div class="row shortcuts" v-if="shortcuts.length">
      <span class="field-note">我的部件</span>
      <button v-for="id in shortcuts" :key="id" class="btn sm ellipsis" :title="aliases[id]" @click="emit('open',id)">{{aliases[id]}}</button>
    </div>
    <DyePicker :key="selected" :source="source[selected]!" :color="dyes?.[selected]" @change="choose" @reset="reset()" />
    <p class="field-note" v-if="comparing" role="status">正在查看原色。返回试色可继续调整，保存会保留选好的颜色。</p>
    <p class="field-note" v-else>也可以点左侧角色，单独调整一个部件。部件颜色优先于快捷色区。</p>
  </section>
</template>

<style scoped>
.dye{gap:14px}
.shortcuts{gap:6px;overflow-x:auto;white-space:nowrap}
.shortcuts .btn{max-width:146px;display:block}
.dye .section-title{font-size:15px}
.dye header .row{gap:4px}
.areas{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.areas.four{grid-template-columns:repeat(2,minmax(0,1fr))}
.area{display:flex;align-items:center;gap:8px;padding:11px;border-radius:13px;background:var(--card);border:1px solid var(--border);font-size:13px;font-weight:550}
.area svg{margin-left:auto;color:var(--accent);stroke-width:2.5}
.area:hover,.area[aria-pressed=true]{border-color:var(--focus)}
.area[aria-pressed=true]{box-shadow:inset 0 0 0 1px var(--focus);color:var(--deep);background:var(--light)}
.dot{width:20px;height:20px;flex:none;border-radius:50%;box-shadow:inset 0 0 0 1px #27393b22}
@media(max-width:1000px){.area{font-size:12px;padding:10px 7px;gap:5px}.dye header .btn{padding-inline:6px}}
@media(max-height:720px){.dye{gap:10px}.area{padding-block:8px}}
</style>
