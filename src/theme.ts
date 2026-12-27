import colors from '../resources/palettes.json'
import copy from '../resources/theme.json'

export const fields=['primary','secondary','highlight','surface','bubble'] as const
export type ColorField=typeof fields[number]
export type Palette=Record<ColorField,string>&{opacity:number}
export type Preset=keyof typeof colors
export type ThemeValue=Preset|'auto'|Palette
export type ThemeScope='role'|'model'|'fixed'
export type SavedPalette={id:string;name:string;colors:Palette}
export type ThemeState={
  owner:string;modelId:string;follow:boolean;source:ThemeScope;value:ThemeValue;base:ThemeValue
  override:ThemeValue|null;saved:SavedPalette[];auto:Palette;sampled:boolean;vars:Record<string,string>
}
export const presets=Object.keys(colors) as Preset[]
export const label=(value:ThemeValue,theme:ThemeState)=>{
  if(typeof value==='string')return value==='auto'?copy.sample:colors[value].name
  return theme.saved.find(s=>same(s.colors,value))?.name || copy.custom
}
export function same(a:ThemeValue,b:ThemeValue){
  if(typeof a==='string'||typeof b==='string')return a===b
  return a.opacity===b.opacity && fields.every(k=>a[k]===b[k])
}
export function resolvePalette(value:ThemeValue,auto:Palette):Palette{
  const p=typeof value==='string'?(value==='auto'?auto:colors[value]):value
  return {primary:p.primary,secondary:p.secondary,highlight:p.highlight,surface:p.surface,bubble:p.bubble,opacity:p.opacity}
}
export function sampleLine(greeting?:{text:string;ja?:string}){
  return {text:greeting?.text||copy.fallbackZh,ja:greeting?.text?greeting.ja||'':copy.fallbackJa}
}
export function applyVars(vars:Record<string,string>){
  const root=document.documentElement
  for(const [key,value] of Object.entries(vars)){
    if(root.style.getPropertyValue(key)!==value)root.style.setProperty(key,value)
  }
  root.dataset.tone=vars['--panel-tone']
  root.style.colorScheme=vars['--panel-tone']
}
