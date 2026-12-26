import {ChevronDown,ChevronUp,Eye,Maximize2,MessageCircleMore,Minimize2,Shirt,Sparkles} from '@lucide/vue'
import copy from '../resources/float.json'
import web from '../resources/reader.json'

export function petTools(portrait:boolean,collapsed=false){
  const toggle={key:'toggle',title:collapsed?copy.expand:copy.collapse,icon:collapsed?ChevronUp:ChevronDown}
  return collapsed?[toggle]:[
    {key:'look',title:web.invite,icon:Eye},
    {key:'portrait',title:portrait?copy.fullBody:copy.halfBody,icon:portrait?Maximize2:Minimize2},
    {key:'play',title:copy.interaction,icon:Sparkles},
    {key:'open',title:copy.panel,icon:MessageCircleMore},
    {key:'wardrobe',title:copy.wardrobe,icon:Shirt},
    toggle
  ]
}
