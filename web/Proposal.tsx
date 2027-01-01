import { translateUI as ui, eventDate } from './i18n.js'
import { useState, type FormEvent } from 'react'
import { edgeNames, type Person, type Edge } from '../shared/model.js'
import {  eventNames, type Album } from '../shared/memories.js'
import { kinds, type Group, type Item } from '../shared/changes.js'
import { MemoryForm } from './MemoryForms.js'
import { uploadPhoto } from './api.js'
import { describe, type Send } from './Collaboration.js'

type Props = {group?:Group;album:Album;people:Person[];selected:string;send:Send;cancel:()=>void}
export function Proposal({group,album,people,selected,send,cancel}:Props) {
  const [items,setItems] = useState<Item[]>(group?.items??[])
  const [evidence,setEvidence] = useState(group?.evidence??'')
  const [person,setPerson] = useState(selected)
  const [editing,edit] = useState<Item>()
  const [adding,add] = useState(false)
  const [uploading,setUploading] = useState(false)
  const [error,setError] = useState('')
  const [event,setEvent] = useState('')
  const persons = [...people]
  const data = {...album,people:persons,events:[...album.events],photos:[...album.photos],profiles:[...album.profiles]}
  for (const change of editing?[...items,editing]:items) {
    const saved = {id:change.id,version:change.base}
    if (change.type==='person') {
      const index = persons.findIndex(item=>item.id===change.id)
      persons[index<0?persons.length:index]={...saved,...change.value}
    }
    if (change.type==='event' && change.value) data.events=[...data.events.filter(item=>item.id!==change.id),{...saved,...change.value}]
    if (change.type==='photo') data.photos=[...data.photos.filter(item=>item.id!==change.id),{...saved,...change.value}]
    if (change.type==='profile') data.profiles=[...data.profiles.filter(item=>item.id!==change.id),{...saved,...change.value}]
  }
  const current = persons.find(item=>item.id===person)
  const options = persons.map(item=><option value={item.id} key={item.id}>{item.name} · {item.id.slice(0,6)}</option>)
  const existing = data.events.filter(item=>item.actors.some(actor=>actor.personId===person))
  const name = (id:string)=>persons.find(item=>item.id===id)?.name??ui('待核对')
  function close() {edit(undefined);add(false)}
  function put(item:Item) {
    setItems([...items.filter(old=>old.type!==item.type || old.id!==item.id),item])
    close()
  }
  async function upload(file:File) {
    setUploading(true)
    setError('')
    try {
      const id = await uploadPhoto(file,true)
      edit({type:'photo',id,base:0,value:{caption:'',source:'',personId:person,eventId:null,shared:false}})
    } catch (reason) {setError((reason as Error).message)}
    finally {setUploading(false)}
  }
  function save() {
    const changes = items.map(({id,type,base,value})=>({id,type,base,value}))
    send(group?.id?'/changes/'+group.id:'/changes',{items:changes,evidence},group?.id?group.version:undefined,cancel)
  }
  function simple(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing) return
    const input = new FormData(event.currentTarget)
    const text = (key:string)=>String(input.get(key)??'').trim()
    if (editing.type==='person') put({...editing,value:{name:text('name'),gender:(text('gender')||null) as Person['gender']}})
    if (editing.type==='relationship') put({...editing,value:{
      source:text('source'),target:text('target'),kind:text('kind') as Edge['kind'],evidence:text('evidence'),
      private:!input.has('open'),startYear:Number(text('start'))||null,endYear:Number(text('end'))||null,endReason:text('reason')
    }})
  }
  if (editing?.type==='person' || editing?.type==='relationship') return <form onSubmit={simple} className="memory-form">
    <h2>{editing.base?ui('修改'):ui('新增')} {ui(kinds[editing.type])}</h2>
    {editing.type==='person'?<>
      <label>{ui('姓名或称呼')}<input name="name" required maxLength={64} defaultValue={editing.value.name}/></label>
      <label>{ui('性别')}<select name="gender" defaultValue={editing.value.gender??''}><option value="">{ui('未知')}</option>
        <option value="female">{ui('女')}</option><option value="male">{ui('男')}</option></select></label>
    </>:<>
      <label>{ui('家长或伴侣')}<select name="source" required defaultValue={editing.value.source}>{options}</select></label>
      <label>{ui('关系')}<select name="kind" defaultValue={editing.value.kind}>{Object.entries(edgeNames).map(([key,label])=>
        <option key={key} value={key}>{ui(label)}</option>)}</select></label>
      <label>{ui('子女或另一位伴侣')}<select name="target" required defaultValue={editing.value.target}><option value="">{ui('请选择')}</option>{options}</select></label>
      <div className="form-grid"><label>{ui('起年')}<input type="number" name="start" min="1" max="9999" defaultValue={editing.value.startYear??''}/></label>
        <label>{ui('结束年')}<input type="number" name="end" min="1" max="9999" defaultValue={editing.value.endYear??''}/></label></div>
      <label>{ui('结束原因')}<input name="reason" maxLength={80} defaultValue={editing.value.endReason}/></label>
      <label>{ui('依据')}<input name="evidence" maxLength={240} defaultValue={editing.value.evidence}/></label>
      <label className="check"><input name="open" type="checkbox" defaultChecked={!editing.value.private}/>{ui('向获准查看两人的家人开放')}</label>
    </>}
    <div className="actions"><button type="button" onClick={close}>{ui('取消')}</button><button className="primary">{ui('加入草稿')}</button></div>
  </form>
  if (adding || editing) return <MemoryForm proposal busy={false} album={data} selected={editing?.type==='profile'?editing.id:person}
    edit={{kind:editing?.type==='photo'?'photo':editing?.type==='profile'?'profile':'event',id:editing?.id}}
    cancel={close} save={(_,value)=>put({type:editing?.type??'event',id:editing?.id??crypto.randomUUID(),base:editing?.base??0,value} as Item)}/>
  return <div className="memory-form">
    <h3>{ui('编辑草稿')}</h3>
    <p>{ui('先加入一项或多项修改，再保存整组草稿。提交后由管理员统一审核。')}</p>
    <label>{ui('相关人物')}<select value={person} onChange={event=>{setPerson(event.target.value);setEvent('')}}>{options}</select></label>
    <div className="row">
      <button onClick={()=>edit({type:'person',id:crypto.randomUUID(),base:0,value:{name:'',gender:null}})}>{ui('新增人物')}</button>
      {current && <button onClick={()=>edit({type:'person',id:person,base:current.version,value:{name:current.name,gender:current.gender}})}>{ui('修改人物')}</button>}
      {data.profiles.filter(profile=>profile.id===person).map(({id,version,fields,shared})=>
        <button key={id} onClick={()=>edit({type:'profile',id,base:version,value:{fields,shared}})}>{ui('修改基本资料')}</button>)}
      <button onClick={()=>edit({type:'relationship',id:crypto.randomUUID(),base:0,value:{source:person,target:'',kind:'parent',
        private:true,startYear:null,endYear:null,evidence:'',endReason:''}})}>{ui('新增关系')}</button>
      <button onClick={()=>add(true)}>{ui('新增事件')}</button>
      <label className="file">{uploading?ui('上传中…'):ui('添加照片')}<input disabled={uploading} type="file" accept="image/png,image/webp,image/jpeg"
        onChange={event=>{const file=event.target.files?.[0];if(file)void upload(file)}}/></label>
    </div>
    {!!existing.length && <div className="memory-tools">
      <select aria-label={ui('已有事件')} value={event} onChange={input=>setEvent(input.target.value)}>
        <option value="">{ui('选择已有事件')}</option>{existing.map(item=><option key={item.id} value={item.id}>
          {ui(eventNames[item.kind])} · {eventDate(item)} · {item.story.slice(0,24)}</option>)}</select>
      <button disabled={!event} onClick={()=>{
        const {id,version,...value}=existing.find(item=>item.id===event)!
        edit({type:'event',id,base:version,value})
      }}>{ui('修改事件')}</button></div>}
    {error && <p role="alert">{ui(error)}</p>}
    {items.map(item=><article key={item.type+item.id}>
      <strong>{ui(kinds[item.type])} · {name(item.id)===ui('待核对')?'':name(item.id)}</strong>
      {item.current!==undefined && item.current!==item.base && <p className="notice">{ui('请核对最新版 ·')} {describe(item.latest,name)}</p>}
      <p>{describe(item.value,name)}</p>
      <div className="row"><button onClick={()=>edit(item)}>{ui('编辑')}</button>
        <button onClick={()=>{setItems(items.filter(other=>other!==item));setPerson(selected);setEvent('')}}>{ui('移除')}</button>
        {item.current!==undefined && item.current!==item.base && <button onClick={()=> {
          const updated = {...item,id:item.currentId??item.id,base:item.current!}
          if (item.currentId && item.id!==item.currentId) {
            setItems(items.map(other=>{
              if (other===item) return updated
              if (other.type==='photo' && other.value.eventId===item.id) return {...other,value:{...other.value,eventId:item.currentId!}}
              return other
            }))
          }
          edit(updated)
        }}>{ui('基于最新版核对修改')}</button>}</div>
    </article>)}
    <label>{ui('整组修改依据')}<textarea maxLength={1000} value={evidence} placeholder={ui('例如，许宁口述，已核对旧户口簿')} onChange={event=>setEvidence(event.target.value)}/></label>
    <div className="actions"><button onClick={cancel}>{ui('取消')}</button><button className="primary" disabled={!items.length||uploading} onClick={save}>{ui('保存草稿')}</button></div>
  </div>
}
