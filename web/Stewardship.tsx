import { translateUI as ui, countLabel, locale } from './i18n.js'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Archive, X } from 'lucide-react'
import { api } from './api.js'
import type { Album } from '../shared/memories.js'
import './collaboration.css'

type RecordId={id:string;version:number;mine:boolean}
type Member=RecordId & {role:'admin'|'member'|'viewer';login:string;held:boolean;scope:string[]}
type Directory={members:Member[];pending:(RecordId & {issuer:string;candidate:string;expires:string})[]}
const actions={nominate:'邀请共同管理',accept:'确认接任',cancel:'撤销邀请',decline:'谢绝邀请',resign:'卸任管理员',resume:'恢复原授权',remove:'不再授权'}
const roles={admin:'管理员',member:'家庭成员',viewer:'访客'}
const output={share:'亲友分享',book:'家族关系分册',gedcom:'GEDCOM 7',legacy:'加密传承包'}
const scope='共同管理员可维护整份档案，包括未分享的关系、经历和已关联的原图，可审核、授权及导出。个人私密字段和未关联的照片草稿仍归原记录人。'
const passwordInput=()=><label>{ui('当前账号密码')}<input name="password" type="password" required minLength={10} maxLength={128} autoComplete="current-password"/></label>
type Task=(work:()=>Promise<void>)=>void

function ExportPanel({members,run}:{members:Member[];run:Task}) {
  const [kind,setKind]=useState<keyof typeof output>('share')
  const [viewer,setViewer]=useState('')
  const [people,setPeople]=useState<Album['people']>([])
  const [ids,setIds]=useState<string[]>([])
  const [notice,setNotice]=useState('')
  const [preview,setPreview]=useState<{content:string;proof:string}>()
  const printable=kind==='share'||kind==='book'
  function choose(id:string) {
    setViewer(id)
    setPeople([])
    setIds([])
    if (id) run(async()=>setPeople((await api<Album>('/memories?viewer='+id)).people))
  }
  function download(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget
    const input=new FormData(form)
    const password=input.get('password')
    const phrase=input.get('phrase')
    setNotice('')
    run(async()=>{
      const legacy=kind==='legacy'
      if (legacy && phrase!==input.get('repeat')) throw new Error(ui('两次恢复口令不一致。'))
      const selected={kind,password,viewer,people:ids,photos:input.has('photos')}
      if (printable && !preview) {
        setPreview(await api<{content:string;proof:string}>('/exports/selected',{...selected,preview:true}))
        return
      }
      const response=await fetch('/api/v1/exports/'+(legacy?'legacy':'selected'),{
        method:'POST',headers:{'Content-Type':'application/json','X-Family-Request':'1','X-Family-Language':locale,'Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify(legacy?{password,phrase}:{...selected,proof:preview?.proof})
      })
      if (!response.ok) {setPreview(undefined);throw new Error((await response.json()).message)}
      const link=document.createElement('a')
      link.href=URL.createObjectURL(await response.blob())
      link.download=(kind==='book'?'book-':'family-')+new Date().toISOString().slice(0,10)+'.'+(legacy?'ftpack':printable?'html':'ged')
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
      form.querySelectorAll<HTMLInputElement>('input[type=password]').forEach(field=>field.value='')
      setPreview(undefined)
      setNotice(ui('已生成 ')+link.download+(printable?ui('，打开下载文件后可打印。'):ui('，请检查浏览器下载记录。')))
    })
  }
  return <form onSubmit={download} onChange={event=>{if (event.target.getAttribute('name')!=='confirm') setPreview(undefined)}}>
    <label>{ui('导出用途')}<select value={kind} onChange={event=>{setKind(event.target.value as keyof typeof output);setNotice('')}}>
      {Object.entries(output).map(([key,name])=><option value={key} key={key}>{ui(name)}</option>)}
    </select></label>
    {kind==='legacy'?<>
      <p className="notice">{ui('含正式人物、关系、事件、来源、已关联的原图与副本、历史、已发布审核、账号密码散列和授权清单。请离线保管，切勿发送给亲友。')}</p>
      <p>{ui('排除个人私密字段及其历史、草稿、未决提交、邀请、分支审核委派、跨档案关联、会话和旧下载链接。包上限 96 MiB。恢复时还需要包内有效的管理员账号密码。')}</p>
      <div className="form-grid">{['phrase','repeat'].map((field,index)=><label key={field}>{index?ui('再次输入恢复口令'):ui('独立恢复口令')}
        <input type="password" name={field} autoComplete="new-password" required minLength={16} maxLength={200} placeholder={ui('至少 16 个字符')}/></label>)}</div>
      <label className="check"><input type="checkbox" required/>{ui('我已将恢复口令另行保存，丢失将无法解密。')}</label>
    </>:<>
      <p>{kind==='book'?ui('按开放关系分册，每册最多 12 人，跨册关系标明册号。下载后可按 A4 打印。'):kind==='share'?ui('生成可离线打印的网页，仅含所选人物、开放关系和共同可见的事件。请核对口述和画面中的个人信息。'):
        ui('交换文件含姓名、性别、开放的生育和婚配关系及单人公历生卒年。未映射字段列在文件头。')}</p>
      <label>{ui('按接收者权限筛选')}<select required value={viewer} onChange={event=>choose(event.target.value)}>
        <option value="">{ui('选择已加入的成员或访客')}</option>
        {members.filter(item=>!item.held && item.role!=='admin').map(item=><option key={item.id} value={item.id}>{item.login}</option>)}
      </select></label>
      {viewer && <><div className="between"><strong>{ui('选择人物 · 已选')} {countLabel(ids.length,'人','person')}</strong>
        <button type="button" className="plain" disabled={people.length>1000} onClick={()=>{setPreview(undefined);setIds(ids.length===people.length?[]:people.map(item=>item.id))}}>
          {ids.length===people.length?ui('清除选择'):ui('全选可见人物')}</button></div><div className="scope-list">{people.map(person=>
        <label className="check" key={person.id}><input type="checkbox" checked={ids.includes(person.id)}
          onChange={event=>setIds(event.target.checked?[...ids,person.id]:ids.filter(id=>id!==person.id))}/>{person.name} · {person.id.slice(0,6)}</label>)}</div></>}
      {kind==='share' && <label className="check"><input name="photos" type="checkbox"/>{ui('附带已去除元数据的照片副本')}</label>}
      <p>{ui('文件保存后无法远程收回，请在分享前打开核对。')}</p>
    </>}
    {passwordInput()}
    {preview && <><h3>{ui('核对接收内容')}</h3>
      <iframe sandbox="" title={ui('导出内容预览')} srcDoc={preview.content}/>
      <label className="check"><input name="confirm" required type="checkbox"/>{ui('已核对人物、关系和分享内容')}</label></>}
    <button className="primary" disabled={kind!=='legacy' && !ids.length}>{printable&&!preview?ui('预览'):ui('下载')} {ui(output[kind])}</button>
    {notice && <p role="status" className="notice">{notice}</p>}
  </form>
}

export function Stewardship({admin,close}:{admin:boolean;close:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [directory,setDirectory]=useState<Directory>()
  const [exporting,setExporting]=useState(false)
  const [choice,setChoice]=useState<{record:RecordId;action:keyof typeof actions;login:string}>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const run:Task=async work=>{
    setBusy(true)
    setError('')
    try {await work()}
    catch (reason) {setError((reason as Error).message);dialog.current?.scrollTo(0,0)}
    finally {setBusy(false)}
  }
  const refresh=async()=>setDirectory(await api<Directory>('/succession'))
  useEffect(()=>{dialog.current?.showModal();run(refresh)},[])
  function action(record:RecordId,login:string,key:keyof typeof actions) {
    return <button onClick={()=>{setChoice({record,action:key,login});setError('');dialog.current?.scrollTo(0,0)}}>{ui(actions[key])}</button>
  }
  function confirm(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!choice) return
    const {record,action}=choice
    const password=new FormData(event.currentTarget).get('password')
    run(async()=>{
      await api('/succession/'+record.id,{action,password},record.version,undefined,true)
      if (action==='resign'||action==='accept') return location.reload()
      setChoice(undefined)
      await refresh()
    })
  }
  const admins=directory?.members.filter(member=>!member.held && member.role==='admin')??[]
  return <dialog className="memories collaboration" ref={dialog} onCancel={event=>{event.preventDefault();if(!busy) close()}}>
    <div className="between memory-heading"><h2><Archive size={20}/>{ui('管理交接与导出')}</h2>
      <button disabled={busy} className="plain" onClick={close} aria-label={ui('关闭管理')}><X/></button></div>
    {error && <p role="alert">{ui(error)}</p>}
    <fieldset disabled={busy}>
    {!directory?<p>{ui('正在读取…')}</p>:choice?<form onSubmit={confirm}>
      <h2>{ui(actions[choice.action])} · {choice.login}</h2>
      <p className="notice">{choice.action==='resign'?ui('卸任后仅保留原成员范围和本人档案。未接收的邀请会撤销。'):
        choice.action==='resume'?ui('请先与最新授权记录核对。确认后此账号可用原密码登录。'):
        choice.action==='remove'?ui('取消该账号原有的认领和授权。'):ui(scope)}</p>
      {passwordInput()}<div className="actions"><button type="button" onClick={()=>setChoice(undefined)}>{ui('返回')}</button>
        <button className="primary">{ui(actions[choice.action])}</button></div>
    </form>:<>
      {admin && <div className="memory-tabs"><button aria-pressed={!exporting} onClick={()=>setExporting(false)}>{ui('管理交接')}</button>
        <button aria-pressed={exporting} onClick={()=>setExporting(true)}>{ui('资料导出')}</button></div>}
      {exporting?<ExportPanel members={directory.members} run={run}/>:<>
        <p className="notice">{ui(scope)}</p>
        {directory.pending.map(item=><article key={item.id}><strong>{item.issuer} {ui('邀请')} {item.candidate} {ui('共同管理')}</strong>
          <p>{ui('有效至')} {new Date(item.expires).toLocaleString(locale)}</p>
          <div className="row">{item.mine?<>{action(item,item.issuer,'accept')}{action(item,item.issuer,'decline')}</>:action(item,item.candidate,'cancel')}</div>
        </article>)}
        {!admin && !directory.pending.length && <p>{ui('暂无共同管理邀请。')}</p>}
        {admin && <>
          <h3>{ui('当前管理员')}</h3>
          {admins.map(item=><article key={item.id}><div className="between"><strong>{item.login}{item.mine?ui(' · 我'):''}</strong>
            {item.mine && admins.length>1 && action(item,item.login,'resign')}</div></article>)}
          <p>{ui('至少保留一位管理员。对方确认接任后，你可以继续管理或主动卸任。')}</p>
          <h3>{ui('邀请共同管理员')}</h3><p>{ui('在「家人协作 → 成员授权」中邀请家人加入后，再从这里发出 48 小时内有效的邀请。')}</p>
          {directory.members.filter(item=>item.role==='member' && !item.held).map(item=>
            <article key={item.id}><div className="between"><strong>{item.login}</strong>
              {!directory.pending.some(offer=>offer.candidate===item.login) && action(item,item.login,'nominate')}</div></article>)}
          {directory.members.some(item=>item.held) && <><h3>{ui('恢复后待核对')}</h3>
            <p>{ui('账号暂时无法登录，请与最新撤权清单核对后逐一处理。')}</p></>}
          {directory.members.filter(item=>item.held).map(item=><article key={item.id}>
            <strong>{item.login} · {ui(roles[item.role])}</strong><p>{item.role==='admin'?ui(scope):item.scope.join(ui('、'))}</p>
            <div className="row">{action(item,item.login,'resume')}{action(item,item.login,'remove')}</div></article>)}
        </>}
      </>}
    </>}
    </fieldset>
  </dialog>
}
