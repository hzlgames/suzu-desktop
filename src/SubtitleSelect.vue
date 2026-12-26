<script setup lang="ts">
import {computed} from 'vue'
import {state,save} from './store'
const mode=computed(()=>state.value.desktop.japaneseOnly?'ja':state.value.desktop.bilingual?'pair':'zh')
function set(e:Event){
  const value=(e.target as HTMLSelectElement).value
  save('desktop',{bilingual:value==='pair',japaneseOnly:value==='ja'})
}
</script>
<template>
  <div class="switch-row">
    <div><h4>字幕语言</h4><p class="field-note">所有角色立即生效。缺少日文时显示中文。</p></div>
    <select class="control" aria-label="字幕语言" :value="mode" @change="set">
      <option value="zh">中文</option><option value="ja">日文</option><option value="pair">中日双语</option>
    </select>
  </div>
</template>
<style scoped>
select{width:112px;flex:none;font-size:13px}
</style>
