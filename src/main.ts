import { createApp } from 'vue'
import { petMode, fail } from './store'
import './base.css'
const component=petMode?await import('./Pet.vue'):await import('./Panel.vue')
const app=createApp(component.default)
app.config.errorHandler=(error)=>{
  console.error(error)
  fail(error)
}
app.mount('#app')
