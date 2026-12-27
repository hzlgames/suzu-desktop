<script setup lang="ts">
import {computed,ref,watch,onBeforeUnmount} from 'vue'
import {Archive,Boxes,Check,ChevronRight,CircleAlert,Download,FileArchive,FolderOpen,FolderPlus,HardDrive,PackageOpen,Plus,RefreshCw,Search,Shirt,UserRound,X,CheckSquare,Users,Ellipsis,ArrowRight} from '@lucide/vue'
import {t,state,role,call,save,perform,scanBusy,pictures,equipped,navigate,ready,showNew,toast,pendingKey,help,type Model,type Scan} from './store'
import {reviewImport,review,sourceGroup,showAdd,importing} from './catalog'
import {previewModels,picId,avatarClass} from './preview'
import {openImport} from './Transfer'
const c=t.library
const term=ref('')
const selected=ref<string[]>([])
const batch=ref(false)
const detailId=ref('')
const rename=ref('')
const engine=ref(false)
const downloading=computed(()=>pendingKey.value==='library.download')
const manage=ref(false)
const wear=ref(true)
const grid=ref<HTMLElement>()
const currentGroup=ref(role.value.id)
const models=computed(()=>new Map(state.value.models.map(m=>[m.id,m])))
const details=computed(()=>models.value.get(detailId.value))
const owners=computed(()=>{
  const map=new Map<string,string[]>()
  for(const user of state.value.characters)for(const id of new Set(user.looks.map(o=>o.modelId))){
    if(!map.has(id))map.set(id,[])
    map.get(id)!.push(user.id)
  }
  return map
})
const free=computed(()=>state.value.models.filter(m=>!owners.value.has(m.id)))
const groups=computed(()=>state.value.characters.map(user=>{
  const ids=[...new Set(user.looks.map(o=>o.modelId))].filter(id=>models.value.has(id))
  const active=user.looks.find(o=>o.id===user.active)!
  const cover=models.value.get(active.modelId)||models.value.get(ids[0])
  return {...user,ids,cover,portraitId:picId(active)}
}))
const group=computed(()=>groups.value.find(g=>g.id===currentGroup.value))
const query=computed(()=>term.value.trim().toLowerCase())
function ownerOf(m:Model){
  const ids=owners.value.get(m.id)
  return groups.value.filter(g=>ids?.includes(g.id))
}
const picked=computed(()=>{
  if(query.value)return state.value.models.filter(m=>[m.name,m.label,m.aliases,m.version===2?'cubism 2':'cubism 3+',
    ...ownerOf(m).flatMap(g=>[g.name,g.roman])].join(' ').toLowerCase().includes(query.value))
  if(group.value)return group.value.ids.map(id=>models.value.get(id)!)
  return currentGroup.value==='all'?state.value.models:free.value
})
const activeGroup=computed(()=>query.value?undefined:group.value)
const heading=computed(()=>query.value?'搜索结果':group.value?.name||(currentGroup.value==='all'?'全部模型':'未分配'))
const missing=computed(()=>[...new Set(state.value.models.filter(m=>!ready(m)).map(m=>m.version))])
const firstUse=computed(()=>!state.value.models.length && role.value.welcome && groups.value.length===1)
function exitBatch(){selected.value=[];batch.value=false}
function filter(id:string){currentGroup.value=id;term.value='';exitBatch()}
watch(()=>role.value.id,id=>filter(id))
watch([currentGroup,query],()=>{exitBatch();grid.value?.scrollTo(0,0)})
watch([currentGroup,()=>role.value.id],()=>sourceGroup.value=currentGroup.value,{immediate:true})
watch([picked,review],([items,pending])=>{
  const covers=pending.map(item=>models.value.get(item.ids[0])).filter((m):m is Model=>!!m)
  previewModels([...covers,...items])
},{immediate:true})
watch(review,items=>{wear.value=items.length===1 && !items[0].from})
onBeforeUnmount(()=>{sourceGroup.value='';showAdd.value=false;previewModels([])})
function close(){
  manage.value=engine.value=showAdd.value=false
  detailId.value=''
  if(review.value.length){
    if(importing.value)filter('unassigned')
    review.value=[]
  }
}
function inspect(model:Model){
  if(batch.value){
    selected.value=selected.value.includes(model.id)?selected.value.filter(id=>id!==model.id):[...selected.value,model.id]
    return
  }
  detailId.value=model.id;rename.value=model.label
}
async function importAction(mode:'file'|'folder'|'scan'){
  const result=await perform('library.'+mode,()=>call<Scan|null>('library.'+mode))
  if(result)await reviewImport(result)
}
function action(mode:'core'|'download'|'sdk'|'proprietary'|'openLicense'|'open',id?:string){
  const key='library.'+mode
  return perform(key,()=>call(key,id?{id,groupId:activeGroup.value?.id}:undefined),
    mode==='download'||mode==='core'?help.CORE_OK:undefined)
}
function actionLabel(m:Model){
  if(!activeGroup.value && !owners.value.get(m.id)?.includes(role.value.id))return '添加到角色'
  if(!ready(m))return '安装运行库'
  if(activeGroup.value && activeGroup.value.id!==role.value.id)return '切换并换上'
  return equipped.value.modelId===m.id?'查看穿搭':'换上'
}
async function activate(m:Model){
  if(!activeGroup.value && !owners.value.get(m.id)?.includes(role.value.id)){assign([m.id]);return}
  if(!ready(m)){detailId.value='';engine.value=true;return}
  const target=activeGroup.value?.id||role.value.id
  if(role.value.id===target && equipped.value.modelId===m.id){close();navigate('wardrobe');return}
  const ok=await save('library.assign',{groups:[{target,ids:[m.id]}],wear:true})
  if(ok){close();navigate('wardrobe')}
}
function assign(ids:string[],move=false){
  importing.value=false
  const from=move?activeGroup.value?.id:undefined
  const other=groups.value.find(g=>g.id!==from && !ids.every(id=>g.ids.includes(id)))
  const target=!from && !ids.every(id=>owners.value.get(id)?.includes(role.value.id))?role.value.id:other?.id||'new'
  detailId.value=''
  review.value=[{ids,from,target,name:''}]
}
const valid=computed(()=>review.value.every(item=>item.target && (item.target!=='new'||!!item.name.trim())))
async function confirm(){
  const items=review.value
  const switching=wear.value && items.length===1 && items[0].target!=='unassigned'
  if(items.some(g=>g.target==='unassigned')&&!window.confirm('从这个角色的衣柜移除所选模型的所有造型、收藏和配色？原模型文件仍会保留。'))return
  if(!await save('library.assign',{groups:items,wear:switching}))return
  const target=items[0].target==='new'?groups.value.find(g=>g.name===items[0].name.trim())?.id:items[0].target
  review.value=[]
  exitBatch()
  filter(target||role.value.id)
  const id=items[0].ids[0]
  if(switching && ready(models.value.get(id)))navigate('wardrobe')
  else if(switching)engine.value=true
  else toast('已整理 '+items.reduce((sum,g)=>sum+g.ids.length,0)+' 个模型')
}
async function saveName(){
  if(await save('library.rename',{id:detailId.value,name:rename.value},t.common.saved))rename.value=details.value!.label
}
async function useRole(id:string){
  if(role.value.id===id||await save('role.select',{id}))navigate('wardrobe')
}
function version(v:number){return v===2?'Cubism 2.1':'Cubism 3 / 4 / 5'}
</script>
<template>
<section class="view library" data-view="library" @keydown.esc="close">
  <header class="view-header">
    <div><h1>{{c.title}}<span class="meta num">{{groups.length}} 个角色 · {{state.models.length}} 个模型</span></h1>
    <p>{{firstUse?'角色记住你们的对话，模型决定外观。一个角色可以有很多套造型。':'把模型文件夹或 ZIP 拖进来，再选择角色。原文件留在原处。'}}</p></div>
    <div class="row">
      <button class="btn" @click="openImport()"><PackageOpen/>导入角色包</button>
      <button class="btn primary" @click="showAdd=true" :disabled="scanBusy"><Plus/>添加模型</button>
    </div>
  </header>
  <section class="library-grid">
    <aside class="shelf">
      <div class="row spread side-title"><h2>按角色查看</h2><button class="icon sm" title="新建角色" aria-label="新建角色" @click="showNew=true"><Plus/></button></div>
      <div class="scroller">
        <button v-for="g in groups" :key="g.id" class="group row" :class="{picked:activeGroup?.id===g.id}" @click="filter(g.id)" :title="g.name">
          <span class="portrait" :class="avatarClass(g.cover)"><img v-if="pictures[g.portraitId]||pictures[g.ids[0]]" :src="pictures[g.portraitId]||pictures[g.ids[0]]"><UserRound v-else :size="18"/></span>
          <span class="grow ellipsis">{{g.name}}<small v-if="role.id===g.id">当前桌宠</small></span><span class="num">{{g.ids.length}}</span>
        </button>
        <div class="divider"/>
        <button v-if="free.length||currentGroup==='unassigned'" class="group row" :class="{picked:!query&&currentGroup==='unassigned'}" @click="filter('unassigned')"><Archive/><span class="grow">未分配</span><span class="num">{{free.length}}</span></button>
        <button class="group row" :class="{picked:!query&&currentGroup==='all'}" @click="filter('all')"><Boxes/><span class="grow">全部模型</span><span class="num">{{state.models.length}}</span></button>
      </div>
      <div class="side-foot">
        <button class="btn plain sm" @click="action('open')" :title="state.modelFolder"><FolderOpen/>{{c.open}}</button>
        <button class="icon sm" title="文件夹说明和刷新" aria-label="文件夹说明和刷新" @click="manage=true"><Ellipsis :size="18"/></button>
        <button class="btn plain sm engine" @click="engine=true"><HardDrive/>Live2D 运行库<span class="status-dot" v-if="state.models.length||state.cores[2]||state.cores[3]" :class="{missing:missing.length}"/></button>
      </div>
    </aside>
    <div class="catalog">
      <div class="row spread tools" v-if="state.models.length">
        <label class="search-field grow"><Search/><input v-model="term" :placeholder="c.search"><button v-if="term" @click="term=''" aria-label="清空搜索"><X/></button></label>
        <button class="btn sm" v-if="picked.length||batch" @click="batch?exitBatch():batch=true"><CheckSquare/>{{batch?'退出选择':'批量整理'}}</button>
      </div>
      <div class="row spread context" v-if="!firstUse">
        <div class="row grow"><h2 class="section-title ellipsis"><span class="ellipsis">{{heading}}</span><small class="num">{{picked.length}}</small></h2></div>
        <button v-if="activeGroup&&!batch" class="btn plain sm" @click="useRole(activeGroup.id)">{{activeGroup.id===role.id?'查看穿搭':'切换到这个角色'}}<ChevronRight/></button>
        <button v-if="batch" class="btn plain sm" @click="selected=selected.length===picked.length?[]:picked.map(m=>m.id)">{{selected.length===picked.length?'取消全选':'全选'}}</button>
      </div>
      <div class="scroller results" ref="grid">
        <p class="hint" v-if="scanBusy"><RefreshCw class="spin"/>正在整理模型，请稍候…</p>
        <details v-if="state.issues.length" class="issues"><summary>{{state.issues.length}} 条导入提示，点击查看</summary><p v-for="(issue,i) in state.issues" :key="i">{{issue}}</p></details>
        <button v-if="free.length && activeGroup" class="hint core-warning" @click="filter('unassigned')">{{free.length}} 个模型还没选角色，去整理<ChevronRight/></button>
        <button class="hint warn core-warning" v-if="missing.length" @click="engine=true"><CircleAlert/>{{missing.map(version).join('、')}} 缺少运行库，安装后就能显示模型。<ChevronRight/></button>
        <div v-if="!picked.length" class="empty drop-zone">
          <template v-if="query"><Search/><h3>没有找到匹配的角色或模型</h3><button class="btn" @click="term=''">清空搜索</button></template>
          <template v-else>
            <FolderPlus/><h3>{{state.models.length?'这里还没有模型':'添加第一个桌宠'}}</h3>
            <p>把 Live2D 模型文件夹或 ZIP 拖到这里。<br>角色包、语音包也可以直接拖入，无需解压。</p>
            <div class="row wrap"><button class="btn primary" @click="importAction('folder')"><FolderOpen/>{{c.folder}}</button>
            <button class="btn" @click="importAction('file')"><FileArchive/>{{c.file}}</button></div>
            <button v-if="state.models.length" class="btn plain" @click="filter('all')">从已有模型中选择<ArrowRight/></button>
            <button v-else class="btn plain" @click="openImport()">收到朋友的角色包？直接导入<ArrowRight/></button>
          </template>
        </div>
        <div class="entries" v-else>
          <article v-for="m in picked" :key="m.id" class="entry" :class="{checked:selected.includes(m.id),on:ready(m) && equipped.modelId===m.id && !batch}">
            <button class="info" @click="inspect(m)" :title="m.label+' · '+m.name">
              <span class="sample" :class="{classic:m.version===2}">
                <img v-if="pictures[m.id]" :src="pictures[m.id]"><Boxes v-else :size="25"/>
                <span v-if="batch" class="mark"><Check v-if="selected.includes(m.id)" :size="15"/></span>
                <span v-else-if="ready(m)&&equipped.modelId===m.id" class="pill badge">使用中</span>
                <span v-else-if="!ready(m)||m.warnings.length" class="pill warm badge">{{ready(m)?'有提示':'需运行库'}}</span>
              </span>
              <span class="caption"><b class="ellipsis">{{m.label}}</b><small class="ellipsis">{{activeGroup?(m.version===2?'Cubism 2.1':'Cubism 3+'):(ownerOf(m).map(g=>g.name).join(' · ')||'未分配')}}</small></span>
            </button>
            <button v-if="!batch" class="btn sm wear" @click="activate(m)" :title="actionLabel(m)+' · '+m.label"><Shirt/>{{actionLabel(m)}}</button>
          </article>
        </div>
      </div>
      <footer class="row spread batch" v-if="batch">
        <span>已选 {{selected.length}} 个</span>
        <div class="row">
          <button class="btn sm" v-if="activeGroup" :disabled="!selected.length" @click="assign(selected,true)">移出或转移</button>
          <button class="btn sm primary" :disabled="!selected.length" @click="assign(selected)">添加到角色</button>
        </div>
      </footer>
    </div>
  </section>
  <div class="shade" v-if="showAdd||details||engine||manage||review.length" @pointerdown.self="close">
    <section class="dialog" role="dialog" aria-modal="true">
      <header class="dialog-head">{{review.length?(importing?'选择模型所属角色':review[0].from?'转移模型':'添加到角色'):details?'模型详情':engine?'Live2D 运行库':manage?'我的模型文件夹':'添加模型'}}<button class="icon" aria-label="关闭" @click="close"><X/></button></header>
      <template v-if="review.length">
        <p class="muted" v-if="importing">已读取 {{review.reduce((n,g)=>n+g.ids.length,0)}} 个模型。选择已有角色，或给新角色起个名字。</p>
        <p class="muted" v-else>{{review[0].from?'把这个角色的造型、收藏和配色一起转到另一个角色。':'同一模型可供多个角色使用，各自的造型设置独立保存。'}}</p>
        <div class="scroller stack assignment">
          <div class="stack faint-box" v-for="(item,index) in review" :key="index">
            <div class="row"><span class="preview"><img v-if="pictures[item.ids[0]]" :src="pictures[item.ids[0]]"><Boxes v-else/></span>
            <div class="grow"><b class="ellipsis">{{models.get(item.ids[0])?.label}}</b><p class="field-note">{{item.ids.length}} 个模型</p></div></div>
            <details v-if="item.ids.length>1"><summary class="field-note">查看本组模型</summary><p class="field-note">{{item.ids.map(id=>models.get(id)?.label).join('、')}}</p></details>
            <select class="control" v-model="item.target" aria-label="目标角色">
              <option v-for="user in groups.filter(u=>u.id!==item.from)" :key="user.id" :value="user.id">{{user.name}}</option>
              <option value="new">＋ 新建角色</option>
              <option v-if="item.from" value="unassigned">从此角色移除</option>
            </select>
            <input class="control" v-if="item.target==='new'" maxlength="32" v-model="item.name" placeholder="给新角色起个名字" aria-label="角色名称">
          </div>
        </div>
        <p class="field-note" v-if="review.length>1">多个分组想放在同一个新角色下，填相同的名字即可。</p>
        <label class="row" v-if="review.length===1&&review[0].target!=='unassigned'"><input type="checkbox" v-model="wear">设为当前桌宠并换上</label>
        <footer class="dialog-foot"><button class="btn plain" @click="close">{{importing?'稍后整理':'取消'}}</button><button class="btn primary" :disabled="!valid||!!pendingKey" @click="confirm">确认</button></footer>
      </template>
      <template v-else-if="details">
        <div class="row"><span class="preview big"><img v-if="pictures[details.id]" :src="pictures[details.id]"><Boxes v-else/></span>
          <div class="stack grow">
            <label class="field">模型名称<input class="control" v-model="rename" maxlength="64" @keydown.enter="saveName"></label>
            <div class="row spread"><span class="field-note">{{version(details.version)}}</span><button class="btn sm" :disabled="!rename.trim()||rename.trim()===details.label" @click="saveName">保存名称</button></div>
          </div>
        </div>
        <div class="scroller stack">
          <p class="muted">所属角色　{{ownerOf(details).map(g=>g.name).join('、')||'未分配'}}</p>
          <p class="field-note">{{details.textures}} 张贴图 · {{details.motions}} 个动作 · {{details.expressions}} 个表情<br>{{details.name}}</p>
          <p v-if="details.generated" class="hint">{{c.repair}}</p>
          <p v-for="issue in details.warnings" :key="issue" class="hint warn">{{issue}}</p>
          <button class="btn" @click="action('open',details.id)"><FolderOpen/>打开这个模型的文件夹</button>
          <button v-if="activeGroup" class="btn" @click="assign([details.id],true)">从此角色移出或转移</button>
        </div>
        <footer class="dialog-foot">
          <button class="btn" :class="{primary:actionLabel(details)==='添加到角色'}" @click="assign([details.id])"><Users/>添加到角色</button>
          <button class="btn primary" v-if="actionLabel(details)!=='添加到角色'" @click="activate(details)">{{actionLabel(details)}}</button>
        </footer>
      </template>
      <template v-else-if="manage">
        <p class="muted">直接拖进 Suzu 最简单。想用文件管理器时，把完整模型放到对应角色的文件夹里。每个模型用一个子文件夹。</p>
        <div class="faint-box stack"><b>我的模型文件夹 / 角色名 / 模型名</b><span class="field-note">{{state.modelFolder}}</span></div>
        <p class="field-note">Suzu 会自动识别新文件。要改名或调整归属，请在模型库操作。要把角色交给朋友，请在「角色」中导出角色包。</p>
        <footer class="dialog-foot"><button class="btn" @click="importAction('scan')" :disabled="scanBusy"><RefreshCw/>{{c.scan}}</button><button class="btn primary" @click="action('open')"><FolderOpen/>打开文件夹</button></footer>
      </template>
      <template v-else-if="engine">
        <div class="scroller stack">
          <p class="muted" v-if="missing.length">模型已保存。要在桌面上显示，请安装 {{missing.map(version).join(' 和 ')}} 的运行库。每个版本只装一次。</p>
          <p class="muted" v-else>运行库负责显示模型，每个版本只装一次。请只安装可信来源的文件。</p>
          <div class="faint-box stack runtime" v-for="v in ([3,2] as const)" :key="v">
            <div class="row spread"><b>{{version(v)}}</b><span class="pill" :title="state.cores[v]" :class="state.cores[v]?'good':'warm'">{{state.cores[v]?c.ready:'尚未安装'}}</span></div>
            <p class="field-note">{{v===3?'对应 .model3.json，支持官方 Web SDK 的 ZIP 或 live2dcubismcore.min.js。':'对应 .model.json，需要自行准备可信的旧版 live2d.min.js。'}}</p>
            <template v-if="v===3 && !state.cores[3]">
              <div class="row wrap">
                <button class="btn primary" :disabled="!!pendingKey" @click="action('download')" aria-describedby="core-terms">
                  <RefreshCw v-if="downloading" class="spin"/><Download v-else/>{{downloading?c.downloading:c.download}}
                </button>
                <button class="btn sm plain" :disabled="!!pendingKey" @click="action('sdk')">{{c.sdk}}<ArrowRight/></button>
              </div>
              <p id="core-terms" class="field-note">{{c.agreement}}<button @click="action('proprietary')">{{c.proprietary}}</button>和<button @click="action('openLicense')">{{c.openLicense}}</button>。</p>
            </template>
          </div>
        </div>
        <footer class="dialog-foot"><button class="btn plain" @click="close">返回</button><button class="btn" :class="{primary:state.cores[3]}" :disabled="!!pendingKey" @click="action('core')"><FolderOpen/>{{c.localCore}}</button></footer>
      </template>
      <template v-else>
        <p class="muted">选整个文件夹，保留里面的贴图和动作。如果拿到的是 ZIP，直接选中它即可。</p>
        <button class="btn primary" :disabled="scanBusy" @click="importAction('folder')"><FolderPlus/>{{c.folder}}</button>
        <button class="btn" :disabled="scanBusy" @click="importAction('file')"><FileArchive/>{{c.file}}</button>
        <p class="field-note">{{scanBusy?'正在读取模型…':'支持 Cubism 2 至 5。也可以选择 .model3.json、.model.json 或配有贴图的 .moc3、.moc 文件。'}}</p>
      </template>
    </section>
  </div>
</section>
</template>
<style scoped>
.library{max-width:1300px;margin:auto;height:100%}
.library-grid{display:grid;grid-template-columns:clamp(180px,20vw,235px) minmax(0,1fr);gap:clamp(16px,2vw,28px);min-height:0;flex:1;padding:0 var(--pad) 22px}
.shelf,.catalog{display:flex;flex-direction:column;min-height:0;min-width:0}
.shelf{border-radius:18px;border:1px solid var(--line);padding:12px 6px 8px 10px;background:var(--card)}
.shelf .scroller{scrollbar-gutter:auto;padding-right:4px}
.side-title{font-size:13px;font-weight:650;color:var(--muted);margin:0 6px 8px 10px}
.group{padding:9px;border-radius:12px;text-align:left;width:100%;color:var(--ink-soft);font-weight:560;margin-bottom:3px;min-height:41px}
.group .num,.group small{font-size:12px;color:var(--muted);font-weight:490}
.group small{font-size:10.5px;display:block;margin-top:1px;color:var(--accent)}
.group svg{width:17px;margin-inline:9px}
.group .portrait{width:35px;height:35px}
.group.picked{color:var(--deep);background:var(--selection)}
.group:hover:not(.picked){background:var(--light)}
.divider,.side-foot{border-top:1px solid var(--line);margin:8px}
.side-foot{margin:6px 3px 0 0;display:flex;align-items:center;flex-wrap:wrap;padding-top:6px;justify-content:space-between}
.side-foot .engine{justify-content:flex-start}
.side-foot .status-dot{color:var(--accent);margin-left:4px}.side-foot .missing{color:var(--warning)}
.tools{padding-bottom:12px}.tools .btn{min-height:37px}
.context{margin-bottom:12px;min-height:31px}
.results{scrollbar-gutter:auto;padding:1px 7px 18px 1px;margin-right:-8px}
.results>.hint,.issues{margin-bottom:12px;width:100%;text-align:left}
.issues{background:var(--warn-bg);color:var(--warning);padding:12px;border-radius:12px;font-size:12px;line-height:1.8;overflow-wrap:anywhere}
.issues summary{cursor:pointer;font-weight:650}.issues p{max-width:100%;user-select:text}
.entries{display:grid;grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:14px}
.entry{min-width:0;position:relative;background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;transition:border-color .16s}
.entry:hover,.entry.on,.entry.checked{border-color:var(--accent)}
.info{display:block;width:100%;text-align:left}
.sample,.preview{display:grid;place-items:center;position:relative;overflow:hidden;background:linear-gradient(155deg,var(--light),var(--avatar));color:var(--muted)}
.sample{height:clamp(130px,20vh,200px)}
.entry:nth-child(3n+2) .sample{background:linear-gradient(135deg,var(--light),var(--mint))}
.sample img,.preview img{height:143%;width:auto;position:absolute;left:50%;top:3px;transform:translateX(-50%);transition:transform .2s}
.classic img{height:130%}
.info:hover img{transform:translateX(-50%) scale(1.035)}
.caption{display:block;padding:11px 10px}
.caption b,.caption small,.assignment b{display:block}
.caption b{font-size:13px;font-weight:630}.caption small{font-size:11px;color:var(--muted);margin-top:5px}
.wear{position:absolute;right:7px;bottom:66px;min-height:27px;padding:4px 7px;background:var(--card);box-shadow:0 2px 5px #102f2110}
.wear svg{width:14px;height:14px}
.badge,.mark{position:absolute;left:9px;top:9px}.badge:not(.warm),.checked .mark{background:var(--button);color:var(--on-button)}
.mark{width:21px;height:21px;border-radius:7px;background:var(--card);display:grid;place-items:center;border:1px solid var(--border)}
.batch{border-top:1px solid var(--line);padding-top:10px;font-size:13px}
.drop-zone{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;border:1.5px dashed var(--focus);border-radius:18px;background:var(--light);min-height:min(40vh,330px);padding:23px 12px}
.drop-zone .row{justify-content:center}
.drop-zone>svg{width:33px;height:33px;color:var(--accent);margin:0}.drop-zone h3{font-size:17px;color:var(--ink);font-weight:650}
.dialog .scroller{flex:0 1 auto;scrollbar-gutter:auto;overflow-wrap:anywhere}
.assignment>.stack{flex:none}.assignment .control{font-size:13px}
.preview{width:46px;height:54px;border-radius:9px}.preview.big{width:110px;height:135px;border-radius:15px}
.dialog .field-note{overflow-wrap:anywhere;user-select:text}
.dialog input[type=checkbox]{accent-color:var(--accent)}
.spin{animation:spin 1s linear infinite}
#core-terms button{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
@media(max-width:1000px){.entries{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.group{font-size:13px;gap:6px;padding:7px}.side-foot .btn{padding-inline:5px}}
</style>
