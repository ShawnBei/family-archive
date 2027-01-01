import { translateUI as ui, countLabel, eventDate } from './i18n.js'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, BookOpen, Camera, X } from 'lucide-react'
import {  eventNames, sources, privateFields, publicFields, type Album, type Recipient } from '../shared/memories.js'
import { MemoryForm, type Edit } from './MemoryForms.js'
import { api, uploadPhoto } from './api.js'
import './memories.css'

const tabs = {profile:'人物资料',events:'大事记',places:'城市足迹',photos:'照片'}
export type Tab = keyof typeof tabs
type Props = {initial:Tab; person:string; branch:string[]; canEdit:boolean; close:()=>void}
const places = ['relocation','work','residence','study','visit']

export function Memories({initial,person,branch,canEdit,close}:Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [tab,setTab] = useState(initial)
  const [selected,select] = useState(person)
  const [viewer,setViewer] = useState('')
  const [recipients,setRecipients] = useState<Recipient[]>([])
  const [album,setAlbum] = useState<Album>()
  const [edit,setEdit] = useState<Edit>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [city,setCity] = useState('')
  const [period,setPeriod] = useState({from:'',to:''})
  const [pending,setPending] = useState(false)
  const [inBranch,setInBranch] = useState(false)
  const [filter,setFilter] = useState('')
  const query = viewer ? '?viewer='+viewer : ''
  const writable = canEdit && !viewer
  const selectedId = tab === 'profile' ? selected || album?.people[0]?.id || '' : selected

  useEffect(() => {
    dialog.current?.showModal()
    if (canEdit) api<Recipient[]>('/recipients').then(setRecipients).catch(() => setError(ui('暂时无法加载预览账号。')))
  },[])
  useEffect(() => {
    let active = true
    api<Album>('/memories'+query).then(result => {
      if (active) setAlbum(result)
    }).catch(reason => { if (active) setError(reason.message) })
    return () => {active=false}
  },[viewer])
  function changeEdit(next?:Edit) {
    setError('')
    setEdit(next)
    dialog.current?.scrollTo(0,0)
  }
  useEffect(() => { if (error) dialog.current?.scrollTo(0,0) },[error])
  async function write(action:()=>Promise<Edit|undefined>) {
    setBusy(true)
    setError('')
    try {
      const next = await action()
      setAlbum(await api<Album>('/memories'))
      changeEdit(next)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : ui('保存失败，请重试。'))
    } finally {setBusy(false)}
  }
  function upload(file:File) {
    write(async () => ({kind:'photo',id:await uploadPhoto(file)}))
  }
  const name = (id:string) => album?.people.find(item => item.id===id)?.name
  const profile = album?.profiles.find(item => item.id===selectedId)
  const events = album?.events.filter(item => !selectedId || item.actors.some(actor => actor.personId===selectedId)) ?? []
  const invalid = !!period.from && !!period.to && Number(period.from)>Number(period.to)
  const shown = tab === 'places' ? events.filter(item => {
    if (invalid || !(places.includes(item.kind)||item.city||item.origin||item.unlocated)) return false
    if (filter && item.kind!==filter) return false
    if (inBranch && !item.actors.some(actor=>branch.includes(actor.personId) && (!selected || selected===actor.personId))) return false
    if (pending && !item.unlocated && item.city && (item.kind!=='relocation'||item.origin)) return false
    if (city && ![item.city,item.origin].some(value=>value.includes(city.trim()))) return false
    if (!period.from && !period.to) return true
    return item.startYear!==null && (item.endYear??item.startYear)>=Number(period.from) &&
      (!period.to || item.startYear<=Number(period.to))
  }) : events
  const photos = album?.photos.filter(photo => !selectedId || photo.personId===selectedId || (photo.eventId && events.some(item=>item.id===photo.eventId))) ?? []
  function describe(labels:Record<string,string>,values?:Record<string,string>) {
    return Object.entries(labels).map(([key,label]) => values?.[key] && <div key={key}><dt>{ui(label)}</dt><dd>{values[key]}</dd></div>)
  }
  function picture(id:string,caption:string) {
    const url = '/api/v1/media/'+id+'/copy.jpg'+query
    return <a key={id} href={url} target="_blank" rel="noreferrer"><img loading="lazy" src={url} alt={caption || ui('查看照片')}/></a>
  }
  return <dialog ref={dialog} className="memories" aria-label={ui('家庭记忆')} onCancel={event => {
    event.preventDefault()
    if (!busy) edit ? changeEdit() : close()
  }}>
    <div className="between memory-heading">
      <h2><BookOpen size={21}/>{ui('家庭记忆')}</h2>
      <button className="plain" aria-label={ui('返回家族树')} disabled={busy} onClick={close}><X size={20}/></button>
    </div>
    {error && <p role="alert">{ui(error)}</p>}
    {!album ? !error && <p>{ui('正在读取档案…')}</p> : edit && writable ?
      <MemoryForm {...{album,edit,busy}} selected={selectedId} cancel={() => changeEdit()}
        save={(path,body,version) => write(async () => {await api(path,body,version); return undefined})}/> :
      <>
        <div className="memory-tabs">
          {Object.entries(tabs).map(([key,label]) => <button disabled={busy} aria-pressed={tab===key} key={key}
            onClick={() => setTab(key as Tab)}>{ui(label)}</button>)}
        </div>
        <div className="memory-tools">
          <select aria-label={ui('查看人物')} value={selectedId} disabled={busy} onChange={event => select(event.target.value)}>
            {tab !== 'profile' && <option value="">{ui('全部人物')}</option>}
            {album.people.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {canEdit && <select aria-label={ui('接收者预览')} value={viewer} disabled={busy} onChange={event => {
            setAlbum(undefined)
            setError('')
            setViewer(event.target.value)
            setInBranch(false)
            setCity('')
            select('')
          }}>
            <option value="">{ui('维护者视角')}</option>
            {!recipients.length && <option disabled>{ui('暂无只读账号')}</option>}
            {recipients.map(item => <option key={item.id} value={item.id}>{ui('预览 ·')} {item.login}</option>)}
          </select>}
          {writable && tab==='photos' && <label className="file"><Camera size={17}/>{busy ? ui('处理中…') : ui('上传照片')}
            <input type="file" disabled={busy} accept="image/jpeg,image/png,image/webp" onChange={event => {
              const file = event.target.files?.[0]
              if (file) upload(file)
              event.target.value=''
            }}/></label>}
          {writable && tab!=='photos' && <button className="primary" onClick={() => changeEdit({kind:tab==='profile'?'profile':'event'})}>
            {tab==='profile'?ui('补充资料'):ui('记录事件')}</button>}
        </div>
        {viewer && <p className="notice">{ui('正在预览接收者可见的家庭记忆，不能在此编辑。')}</p>}
        {tab==='profile' && selectedId && <article className="bio">
          <h2>{name(selectedId)}</h2>
          <dl>{describe(publicFields,profile?.fields)}{describe(privateFields,profile?.sensitive)}</dl>
          {!profile && <p>{ui('暂无人物简介。')}</p>}
          <h3>{ui('人物大事记')}</h3>
        </article>}
        {tab==='places' && <div className="place-filters"><div className="between">
          <p>{ui('离线城市示意 · 仅迁居显示路线')}</p>
          <select aria-label={ui('足迹类型')} value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="">{ui('全部足迹')}</option>
            {Object.entries(eventNames).map(([key,label]) => <option key={key} value={key}>{ui(label)}</option>)}
          </select>
        </div>
          <div className="form-grid">
            <label>{ui('城市或旧地名')}<input type="search" value={city} placeholder={ui('含迁出地和迁入地')} onChange={event=>setCity(event.target.value)}/></label>
            <div className="period">{(['from','to'] as const).map(key=><label key={key}>{key==='from'?ui('起年'):ui('止年')}
              <input type="number" min={1} max={9999} value={period[key]} onChange={event=>setPeriod({...period,[key]:event.target.value})}/></label>)}</div>
          </div>
          {invalid && <p role="alert">{ui('起年应早于或等于止年。')}</p>}
          <div className="row">
            {!viewer && <label className="check"><input type="checkbox" checked={inBranch} onChange={event=>setInBranch(event.target.checked)}/>{ui('仅当前树图展开的人物')}</label>}
            <label className="check"><input type="checkbox" checked={pending} onChange={event=>setPending(event.target.checked)}/>{ui('仅地点待核')}</label>
            <button className="plain" onClick={()=>{setCity('');setPeriod({from:'',to:''});setPending(false);setInBranch(false);setFilter('');select('')}}>{ui('清空筛选')}</button>
            <small role="status">{countLabel(shown.length,'条足迹','record')}</small>
          </div>
        </div>}
        {tab!=='photos' && <section className="timeline">
          {!shown.length && <p>{ui('暂无记录。')}</p>}
          {shown.map(item => {
            const moving = item.kind==='relocation'
            const unknown = item.unlocated || !item.city || (moving && !item.origin)
            return <article key={item.id}>
              <div className="between">
                <h3>{eventDate(item)} · {ui(eventNames[item.kind])}</h3>
                {writable && <button className="plain" onClick={() => changeEdit({kind:'event',id:item.id})}>{ui('编辑事件')}</button>}
              </div>
              {item.dateText && item.precision!=='day' && <p>{item.dateText}</p>}
              {(tab==='places'||item.city||item.origin||item.unlocated) && <div className="places">
                {unknown ? <span>{ui('地点待核')}　{[item.origin,item.city].filter(Boolean).join(ui('、'))}</span> :
                  <>{moving && <><b>{item.origin}</b><ArrowRight size={18}/></>}<b>{item.city}</b></>}
              </div>}
              <p>{item.actors.map(actor => name(actor.personId)+(actor.role?ui('（')+actor.role+ui('）'):'')).join(ui('、'))}</p>
              <div className="story">{item.story}</div>
              <p>{ui('来源 ·')} {ui(sources[item.sourceType])} {item.source}</p>
              {item.alternative && <p className="notice">{ui('不同说法 ·')} {item.alternative}</p>}
              {writable && <small>{!item.shared || item.actors.some(actor=>actor.restricted) ? ui('仅维护者') : ui('获准成员可见')}</small>}
              <div className="thumbnails">{album.photos.filter(photo => photo.eventId===item.id).map(photo => picture(photo.id,photo.caption))}</div>
            </article>
          })}
        </section>}
        {(tab==='photos'||tab==='profile') && <>
          <h3>{ui('家庭照片')}</h3>
          {tab==='photos' && writable && <p>{ui('上传后先保存为私密草稿。切到全部人物可查看未关联的草稿。')}</p>}
          {!photos.length && <p>{ui('暂无照片。')}</p>}
          <div className="gallery">{photos.map(photo => {
            const event = album.events.find(item => item.id===photo.eventId)
            return <article key={photo.id}>
              {picture(photo.id,photo.caption)}
              <b>{photo.caption || (!photo.personId && !event ? ui('私密草稿') : ui('家庭照片'))}</b>
              <p>{photo.personId && name(photo.personId)} {event && eventDate(event)+' · '+ui(eventNames[event.kind])}</p>
              {photo.source && <p>{ui('来源 ·')} {photo.source}</p>}
              {writable && <div className="between"><a href={'/api/v1/media/'+photo.id+'/original'} target="_blank" rel="noreferrer">{ui('查看原图')}</a>
                <button className="plain" onClick={() => changeEdit({kind:'photo',id:photo.id})}>{ui('编辑照片')}</button></div>}
            </article>
          })}</div>
        </>}
      </>}
  </dialog>
}
