import { translateUI as ui, locale } from './i18n.js'
import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api.js'
import { Merge } from './Merge.js'
import type { Clue, LinkData, LinkRecord } from '../shared/links.js'

const labels={name:'姓名',year:'生年',ancestry:'籍贯',evidence:'依据'}
const states={invited:'邀请核对',comparing:'待核对',one_confirmed:'等待另一方',linked:'已核实关联'}
type Send=(operation:string,body:object,item?:LinkRecord)=>void

function Compare({data,send,item}:{data:LinkData;send:Send;item?:LinkRecord}) {
  const [person,setPerson]=useState(item?.person??'')
  const [showYear,toggleYear]=useState(false)
  const [showOrigin,toggleOrigin]=useState(false)
  const [evidence,setEvidence]=useState('')
  const selected=data.options.find(option=>option.id===person)
  const clue={name:selected?.name??'',year:showYear?selected?.year??'':'',ancestry:showOrigin?selected?.ancestry??'':'',evidence}
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    send(item?'compare':'',item?{person,clue}:{person,clue,login:form.get('login')},item)
  }
  return <form onSubmit={submit}>
    {!item && <label>{ui('对方管理员账号')}<input name="login" required maxLength={48}/></label>}
    <label>{ui('本档已故人物')}<select required disabled={!!item?.person} value={person} onChange={event=>setPerson(event.target.value)}>
      <option value="">{ui('选择有去世事件的人物')}</option>
      {data.options.map(option=><option key={option.id} value={option.id}>{option.name} · {option.year} · {option.id.slice(0,6)}</option>)}</select></label>
    {selected && <>
      {selected.year && <label className="check"><input type="checkbox" checked={showYear} onChange={event=>toggleYear(event.target.checked)}/>{ui('附生年 ·')} {selected.year}</label>}
      {selected.ancestry && selected.ancestry.length<=100 && <label className="check"><input type="checkbox" checked={showOrigin} onChange={event=>toggleOrigin(event.target.checked)}/>{ui('附籍贯 ·')} {selected.ancestry}</label>}
      <label>{ui('依据（选填）')}<input placeholder={ui('例如老谱卷页，请勿包含他人隐私')} value={evidence} maxLength={300} onChange={event=>setEvidence(event.target.value)}/></label>
      <p className="notice">{ui('对方将看到 ·')} {Object.values(clue).filter(Boolean).join(' · ')}</p>
      <label className="check"><input type="checkbox" required/>{ui('已核对以上线索，确认有权出示。')}</label>
      <button className="primary">{item?ui('提交线索并重新核对'):ui('发送核对邀请')}</button>
    </>}
  </form>
}

function Case({item,data,send}:{item:LinkRecord;data:LinkData;send:Send}) {
  const grant=item.grant
  const edges=data.edges.filter(edge=>[edge.source,edge.target].includes(item.person!))
  function offer(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    send('offer',{edge:fields.get('edge'),purpose:fields.get('purpose'),days:Number(fields.get('days'))},item)
  }
  return <article>
    <strong>{item.partner} · {ui(states[item.state])} {ui('· 第')} {item.version} {ui('版')}</strong>
    {item.state!=='linked' && <p>{ui('核对期限至')} {new Date(item.expires).toLocaleString(locale)}</p>}
    <table><thead><tr><th>{ui('线索')}</th><th>{ui('本档')}</th><th>{ui('对方')}</th><th>{ui('核对')}</th></tr></thead>
      <tbody>{(Object.keys(labels) as (keyof Clue)[]).map(key=>{
        const local=item.local?.[key],other=item.other?.[key]
        return <tr key={key}><th>{ui(labels[key])}</th><td>{local||'—'}</td><td>{other||'—'}</td><td>{!local||!other?ui('未知'):local===other?ui('一致'):ui('不同')}</td></tr>
      })}</tbody></table>
    {!item.local?<Compare {...{data,send,item}}/>:<details><summary>{ui('重新出示线索并清除双方确认')}</summary><Compare {...{data,send,item}}/></details>}
    {item.state==='linked' && <>
      {grant?<section>
        <strong>{grant.approved?ui('已批准的亲子关系'):ui('待核对的关系授权')}</strong><p>{grant.description?.replace(' 的子女 · ',ui(' 的子女 · '))}</p>
        <p>{grant.purpose} {ui('· 至')} {new Date(grant.until).toLocaleDateString(locale)}</p>
        <div className="row">
          {!grant.mine && !grant.approved && <button onClick={()=>send('approve',{},item)}>{ui('同意接收这条关系')}</button>}
          <button onClick={()=>send('cancel',{},item)}>{ui('取消关系授权')}</button>
        </div>
      </section>:!!edges.length && <details><summary>{ui('额外分享一条亲子关系')}</summary>
        <form onSubmit={offer}>
          <label>{ui('对方批准后可见')}<select name="edge">{edges.map(edge=><option key={edge.id} value={edge.id}>{edge.parent} {ui('的子女 ·')} {edge.child}</option>)}</select></label>
          <label>{ui('用途')}<input required name="purpose" maxLength={100}/></label>
          <label>{ui('有效天数')}<input required type="number" name="days" min={1} max={30} defaultValue={7}/></label>
          <button>{ui('请求对方确认')}</button>
        </form></details>}
    </>}
    <div className="row">
      {item.local && item.other && !item.confirmed && <button className="primary" onClick={()=>send('confirm',{},item)}>{ui('确认本版为同一人')}</button>}
      {item.confirmed && item.state!=='linked' && <span>{ui('已确认，等待对方')}</span>}
      {item.state!=='linked' && <button onClick={()=>send('decline',{},item)}>{ui('不是同一人')}</button>}
      <button onClick={()=>confirm(ui('停止双方的关联和额外共享？原档案均会保留。')) && send('revoke',{},item)}>{item.state==='linked'?ui('解除关联'):ui('取消核对')}</button>
    </div>
  </article>
}
export function Links() {
  const [data,setData]=useState<LinkData>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [generation,setGeneration]=useState(0)
  async function reload() {
    setData(await api<LinkData>('/links'))
    setGeneration(previous=>previous+1)
  }
  useEffect(()=>{reload().catch(reason=>setError(reason.message))},[])
  const send:Send=async (operation,body,item)=>{
    setBusy(true)
    setError('')
    try {
      await api(item?'/links/'+item.id+'/'+operation:'/links',body,item?.version,undefined,true)
      await reload()
    } catch (reason) {setError((reason as Error).message)}
    finally {setBusy(false)}
  }
  return <fieldset disabled={busy}>
    <p className="notice">{ui('两份档案各自保存原文。双方确认同一版后才建立关联，亲子关系需单独批准。请先在大事记记录去世事件。')}</p>
    <Merge/>
    <button className="plain" onClick={()=>{setError('');reload().catch(reason=>setError(reason.message))}}>{ui('刷新关联')}</button>
    {error && <p role="alert">{ui(error)}</p>}
    {data && <>
      <details key={generation}><summary>{ui('发起定向核对')}</summary><Compare {...{data,send}}/></details>
      {!data.cases.length && <p>{ui('暂无待核对或已关联档案。')}</p>}
      {data.cases.map(item=><Case key={item.id+item.version} {...{data,item,send}}/>)}
    </>}
  </fieldset>
}
