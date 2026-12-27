<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight } from '@lucide/vue'
import { colors } from '../resources/dye.json'

const props = defineProps<{ source: string; color?: string }>()
const emit = defineEmits<{ change: [color: string]; reset: [] }>()
const current = computed(() => props.color || props.source)
const text = ref('')
const valid = computed(() => /^#?[\da-f]{6}$/i.test(text.value.trim()))
const hue = ref(0), saturation = ref(0), lightness = ref(0)

watch(current, readColor, { immediate: true })

// Keep the chosen hue while dragging saturation through zero or lightness to an endpoint.
function readColor(color: string) {
  if (color === text.value && color === fromSliders()) return
  text.value = color
  const [r,g,b] = [1,3,5].map(i => parseInt(color.slice(i,i+2),16) / 255)
  const high = Math.max(r,g,b), low = Math.min(r,g,b), delta = high - low
  const l = (high + low) / 2
  if (delta) {
    const h = high === r ? (g-b)/delta : high === g ? 2+(b-r)/delta : 4+(r-g)/delta
    hue.value = Math.round(h*60+360) % 360
  }
  saturation.value = delta ? Math.round(100 * delta / (1 - Math.abs(2*l-1))) : 0
  lightness.value = Math.round(100*l)
}
function fromSliders() {
  const l = lightness.value/100, a = saturation.value/100 * Math.min(l,1-l)
  return '#' + [0,8,4].map(n => {
    const k = (n + hue.value/30) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0')
  }).join('').toUpperCase()
}
function choose(color: string) {
  text.value = color.toUpperCase()
  emit('change', text.value)
}
function editHex(event: Event) {
  text.value = (event.target as HTMLInputElement).value
  if (valid.value) choose('#' + text.value.trim().replace(/^#/,''))
}
</script>
<template>
    <div class="box tools stack">
      <div class="row spread">
        <div class="row picker">
          <button class="dot" :style="{backgroundColor:source}" title="恢复部件原色" aria-label="恢复部件原色" @click="emit('reset')"></button>
          <ArrowRight :size="15"/>
          <input type="color" aria-label="自定义颜色" :value="current" @input="choose(($event.target as HTMLInputElement).value)">
          <input class="control hex" aria-label="HEX 色值" spellcheck="false" :value="text" :aria-invalid="!valid" maxlength="7"
            @input="editHex" @blur="text=current" @keydown.esc="text=current" @keydown.enter="($event.target as HTMLInputElement).blur()">
        </div>
        <button class="btn plain sm" :disabled="!color" @click="emit('reset')" data-action="reset-region">还原此处</button>
      </div>
      <div class="swatches">
        <button v-for="color in colors" :key="color" :style="{backgroundColor:color}" :title="color" :aria-label="color"
          :aria-pressed="current===color" :data-dye="color" @click="choose(color)"></button>
      </div>
      <div class="sliders stack" :style="{'--hue':hue,'--sat':saturation+'%'}">
        <label>色相<input type="range" class="hue" aria-label="色相" max="360" v-model.number="hue" @input="choose(fromSliders())"><span class="num">{{hue}}°</span></label>
        <label>饱和度<input type="range" class="sat" aria-label="饱和度" max="100" v-model.number="saturation" @input="choose(fromSliders())"><span class="num">{{saturation}}%</span></label>
        <label>明度<input type="range" class="lit" aria-label="明度" max="100" v-model.number="lightness" @input="choose(fromSliders())"><span class="num">{{lightness}}%</span></label>
      </div>
    </div>
</template>
<style scoped>
.swatches{display:grid}
.dot,.swatches button,input[type=color]::-webkit-color-swatch{border-radius:50%;box-shadow:inset 0 0 0 1px #27393b22}

.tools{gap:19px;padding:18px 20px}
.picker{color:var(--muted);gap:8px}
.picker .dot,input[type=color]{width:31px;height:31px;cursor:pointer}
input[type=color]{border:none;padding:0;background:transparent;border-radius:50%;flex:none}
input[type=color]::-webkit-color-swatch-wrapper{padding:0}
input[type=color]::-webkit-color-swatch{border:0}
.hex{font:550 13px/1.4 ui-monospace,monospace;letter-spacing:.4px;padding:7px 9px;width:93px;color:var(--ink)}
.hex[aria-invalid=true]{border-color:var(--red)}
.swatches{grid-template-columns:repeat(8,1fr);justify-items:center;gap:11px 6px}
.swatches button{width:clamp(25px,2.7vw,33px);aspect-ratio:1;transition:transform .15s}
.swatches button:hover{transform:scale(1.09)}
.swatches button[aria-pressed=true]{outline:2px solid var(--focus);outline-offset:2px}
.sliders{border-top:1px solid var(--line);padding-top:15px;gap:13px}
.sliders label{display:grid;grid-template-columns:44px 1fr 38px;align-items:center;font-size:12px;gap:8px}
.sliders .num{color:var(--muted);text-align:right;font-weight:610}
.sliders input{appearance:none;width:100%;min-width:0;height:9px;box-shadow:inset 0 0 0 1px #243b3614}
.sliders input::-webkit-slider-thumb{appearance:none;width:16px;height:16px;border-radius:50%;background:var(--card);border:2px solid var(--deep);box-shadow:0 1px 3px #243b3633}
.hue{background:linear-gradient(to right,#ef5454,#efe754,#54ef54,#54efef,#5454ef,#ef54ef,#ef5454)}
.sat{background:linear-gradient(to right,#808080,hsl(var(--hue) 100% 50%))}
.lit{background:linear-gradient(to right,#000,hsl(var(--hue) var(--sat) 50%),#fff)}
@media(max-width:1000px){.tools{padding:15px}}
@media(max-height:720px){.tools{gap:13px;padding-block:13px}.sliders{gap:9px;padding-top:11px}}
</style>
