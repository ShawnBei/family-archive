import { useEffect, useRef, useState } from 'react'
import { UsersRound, X } from 'lucide-react'
import { edgeNames, type Person } from '../shared/model.js'
import { eventDate, eventNames, publicFields, sources, type Album } from '../shared/memories.js'
import { states, kinds, type Directory, type Group, type History, type Value } from '../shared/changes.js'
import { api, ApiError } from './api.js'
import { Members } from './Members.js'
import { Links } from './Links.js'
import { Proposal } from './Proposal.js'
import './collaboration.css'

export type Send = (path:string,body:object,version?:number,done?:()=>void)=>void
const tabs = {mine:'我的提交',review:'待我审核',members:'成员授权',history:'历史版本',links:'档案关联'}
type Tab = keyof typeof tabs
type Data = {scope:string[];people:Person[];album:Album;groups:Group[];members?:Directory;history?:History[]}

export function describe(value:Value|null|undefined,name:(id:string)=>string) {
  if (!value) return '无'
  if ('name' in value) return value.name+' · '+(value.gender==='male'?'男':value.gender==='female'?'女':'性别未知')
  if ('label' in value) return name(value.speaker)+' 称 '+name(value.subject)+' 为 '+value.label
  if ('private' in value) return [name(value.source),edgeNames[value.kind],name(value.target),
    (value.startYear??'起年未知')+' 至 '+(value.endYear??'今'),value.endReason,value.evidence,value.private?'私密':'双方获准可见'].filter(Boolean).join(' · ')
  const scope = value.shared?'相关人物获准可见':'仅维护者'
  if ('actors' in value) return [eventNames[value.kind],eventDate(value),value.dateText,
    ...value.actors.map(actor=>[name(actor.personId),actor.role,actor.restricted?'私密':''].filter(Boolean).join(' ')),
    value.origin,value.city,value.unlocated?'地点待核':'',value.story,sources[value.sourceType],value.source,value.alternative,scope].filter(Boolean).join(' · ')
  if ('fields' in value) return Object.entries(publicFields).map(([key,label])=>label+' '+(value.fields[key as keyof typeof publicFields]||'—')).join(' · ')+' · '+scope
  return [value.personId && name(value.personId),value.eventId && '事件 '+value.eventId.slice(0,8),value.caption,value.source,scope].filter(Boolean).join(' · ')
}

export function Collaboration({admin,selected,close}:{admin:boolean;selected:string;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [tab,setTab] = useState<Tab>('mine')
  const [editing,edit] = useState<Group|null>()
  const [data,setData] = useState<Data>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [filter,setFilter] = useState('')
  const pending = useRef<{input:string;key:string}|undefined>(undefined)
  const top = ()=>dialog.current?.scrollTo(0,0)
  async function reload() {
    const [people,album,groups,members,history,scope] = await Promise.all([
      api<Person[]>('/people'),api<Album>('/memories'),api<Group[]>('/changes'),
      admin?api<Directory>('/members'):undefined,admin?api<History[]>('/history'):undefined,
      admin?[]:api<string[]>('/delegation')
    ])
    setData({people,album,groups,members,history,scope})
    if (!admin && !scope.length) setTab('mine')
  }
  function fail(reason:unknown) {
    if (reason instanceof ApiError && reason.status===401) location.reload()
    setError((reason as Error).message)
    top()
  }
  useEffect(()=>{
    dialog.current?.showModal()
    reload().catch(fail)
  },[])
  const send:Send = async (path,body,version,done)=>{
    if (busy) return
    setBusy(true)
    setError('')
    const input = JSON.stringify([path,body,version])
    if (pending.current?.input!==input) pending.current={input,key:crypto.randomUUID()}
    try {
      await api(path,body,version,pending.current.key,!/^\/changes\/[0-9a-f-]+$/.test(path))
      pending.current=undefined
      done?.()
      await reload()
      top()
    } catch (reason) {
      fail(reason)
      if (reason instanceof ApiError && [409,412].includes(reason.status)) await reload().catch(fail)
    } finally {setBusy(false)}
  }
  const groups = data?.groups.filter(item=>tab==='review'?item.state==='submitted' && (admin || !item.mine):item.mine)??[]
  const name = (id:string)=>data?.people.find(item=>item.id===id)?.name??id.slice(0,8)
  function card(group:Group) {
    const path = '/changes/'+group.id+'/'
    const progress = (action:string,note='')=>send(path+action,note?{note}:{},group.version)
    function review(action:string) {
      const note = action==='approve'?'':prompt('请填写'+(action==='reject'?'拒绝':'退回')+'原因')
      if (note===null || (action==='approve' && !confirm('确认整组发布？发布后可从历史版本发起更正。'))) return
      send(path+'review',{action,note},group.version)
    }
    const localName = (id:string)=>{
      const person = group.items.find(item=>item.type==='person' && item.id===id && !item.base)
      return person?.type==='person'?person.value.name:name(id)
    }
    const affected = new Set<string>()
    for (const item of group.items) {
      if (item.type==='person'||item.type==='profile') affected.add(item.id)
      for (const value of [item.before,item.value]) {
        if (!value) continue
        if ('actors' in value) value.actors.forEach(actor=>affected.add(actor.personId))
        if ('private' in value) { affected.add(value.source); affected.add(value.target) }
        if ('speaker' in value) { affected.add(value.speaker); affected.add(value.subject) }
        if ('personId' in value) {
          if (value.personId) affected.add(value.personId)
          data?.album.events.find(event=>event.id===value.eventId)?.actors.forEach(actor=>affected.add(actor.personId))
        }
      }
    }
    return <article key={group.id}>
      <div className="between"><strong>{states[group.state]} · {group.author}</strong><small>{new Date(group.updated).toLocaleString()}</small></div>
      {group.reviewer && <p>审核人 · {group.reviewer}</p>}
      {!!affected.size && <p>影响范围 · {[...affected].map(id=>localName(id)+'（'+id.slice(0,6)+'）').join('、')}</p>}
      {group.evidence && <p>依据 · {group.evidence}</p>}
      {group.note && <p className="notice">{group.note}</p>}
      {group.unavailable && <p role="alert">提交人授权或附件已失效，不能发布。</p>}
      {group.items.map(item=><section key={item.type+item.id}>
        <strong>{kinds[item.type]} · {['profile','person'].includes(item.type)?localName(item.id)+' · ':''}{item.base?'第 '+item.base+' 版':'新增'}</strong>
        <p>原值　{describe(item.before,localName)}</p>
        <p className="proposed">新值　{describe(item.value,localName)}</p>
        {item.current!==undefined && item.current!==item.base && <p className="notice">最新　{describe(item.latest,localName)}</p>}
        {item.type==='photo' && !item.base && !group.unavailable && (group.mine || group.state==='submitted') &&
          <img className="preview" src={'/api/v1/'+(group.state==='published'?'media/'+item.id+'/copy.jpg':'contributions/'+item.id)} alt="待核对照片"/>}
      </section>)}
      <div className="row">
        {tab==='review'?<>
          <button onClick={()=>review('return')}>退回补充</button>
          <button onClick={()=>review('reject')}>拒绝</button>
          <button className="primary" disabled={group.unavailable} onClick={()=>review('approve')}>整组发布</button>
        </>:<>
          {['draft','needs_info','conflict'].includes(group.state) && !group.restored && <button onClick={()=>{edit(group);top()}}>编辑草稿</button>}
          {group.state==='draft' && <button onClick={()=>confirm('放弃这份草稿？') && progress('discard')}>放弃</button>}
          {['draft','needs_info'].includes(group.state) && <button className="primary" onClick={()=>progress('submit')}>整组提交</button>}
          {['submitted','needs_info','conflict'].includes(group.state) && <button onClick={()=>{
            const note = prompt('请填写撤回原因')
            if (note) progress('withdraw',note)
          }}>撤回</button>}
          {['withdrawn','rejected'].includes(group.state) && !group.restored && <button onClick={()=>{edit({...group,id:''});top()}}>复制成新草稿</button>}
        </>}
      </div>
    </article>
  }
  return <dialog className="memories collaboration" ref={dialog} onCancel={close}>
    <div className="between memory-heading"><h2><UsersRound size={20}/>家人协作</h2>
      <button className="plain" disabled={busy} aria-label="关闭协作" onClick={close}><X/></button></div>
    {error && <p role="alert">{error}</p>}
    <fieldset disabled={busy}>
      {!data ? <p>正在读取…</p> : editing!==undefined ? <Proposal group={editing??undefined} album={data.album} selected={selected}
        people={data.people} send={send} cancel={()=>{edit(undefined);setError('');top()}}/>:<>
        {!!data.scope.length && <p className="notice">受托审核 · {data.scope.map(name).join('、')}</p>}
        {(admin || !!data.scope.length) && <div className="memory-tabs">{(Object.keys(tabs) as Tab[]).filter(key=>admin || key==='mine'||key==='review').map(key=>
          <button key={key} aria-pressed={tab===key} onClick={()=>{setTab(key);setError('')}}>{tabs[key]}
            {key==='review'?' '+data.groups.filter(item=>item.state==='submitted' && (admin || !item.mine)).length:''}</button>)}</div>}
        <div className="row">
          <button className="plain" onClick={()=>{setError('');reload().catch(fail)}}>刷新</button>
          {tab==='mine' && <button className="primary" onClick={()=>edit(null)}>新建草稿</button>}
        </div>
        {tab==='members' && data.members && <Members directory={data.members} people={data.people} send={send}/>}
        {tab==='links' && <Links/>}
        {tab==='history' && <>
          <p>恢复会生成待审变更。基本资料只恢复公开字段，照片只恢复关联、说明和分享设置。</p>
          <input type="search" value={filter} onChange={event=>setFilter(event.target.value)} placeholder="搜索人物、事件或内容"/>
          {data.history?.filter(item=>(name(item.entityId)+kinds[item.type]+describe(item.value,name)).includes(filter)).map(item=>
            <article key={item.id}><strong>{kinds[item.type]} · {name(item.entityId)} · 第 {item.version} 版</strong>
              <p>{new Date(item.created).toLocaleString()} · {item.author && item.author+' 提交 · '}{item.login} 发布</p>
              {item.evidence && <p>依据 · {item.evidence}</p>}
              <p>{describe(item.value,name)}</p>
              {item.version<item.latest && <button onClick={()=>{
                const evidence=prompt('请写明恢复依据，提交后需到「待我审核」确认。')
                if (evidence) send('/history/'+item.id+'/restore',{evidence},item.latest,()=>setTab('review'))
              }}>申请恢复此版</button>}
            </article>)}
        </>}
        {['mine','review'].includes(tab) && (groups.length?groups.map(card):<p>{tab==='mine'?'暂无提交。新建草稿，记录家人提供的线索。':'目前没有待审核的修改。'}</p>)}
      </>}
    </fieldset>
  </dialog>
}
