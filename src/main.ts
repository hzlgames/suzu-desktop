import { createApp,watch } from 'vue'
import { petMode, fail, state } from './store'
import { applyVars } from './theme'
import './base.css'
import './floating.css'
watch(()=>state.value.theme.vars,applyVars,{immediate:true,flush:'sync'})
const component=petMode?await import('./Pet.vue'):await import('./Panel.vue')
const app=createApp(component.default)
app.config.errorHandler=(error)=>{
  console.error(error)
  fail(error)
}
app.mount('#app')
