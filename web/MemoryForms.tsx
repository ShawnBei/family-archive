import { useState, type FormEvent } from 'react'
import { eventNames, precisions, sources, publicFields, privateFields, eventDate,
  type Actor, type Album, type Entry } from '../shared/memories.js'

export type Edit = {kind:'profile'|'event'|'photo'; id?:string}
type FormProps = {
  proposal?:boolean; album:Album; selected:string; edit:Edit; busy:boolean
  cancel:()=>void; save:(path:string,data:object,version?:number)=>void
}

function options(labels:Record<string,string>) {
  return Object.entries(labels).map(([value,label]) => <option key={value} value={value}>{label}</option>)
}

export function MemoryForm({album,selected,edit,busy,cancel,save,proposal}:FormProps) {
  const profile = album.profiles.find(item => item.id === selected)
  const entry = album.events.find(item => item.id === edit.id)
  const photo = album.photos.find(item => item.id === edit.id)
  const [kind,setKind] = useState<Entry['kind']>(entry?.kind ?? 'story')
  const [precision,setPrecision] = useState<Entry['precision']>(entry?.precision ?? 'unknown')
  const [lunar,setLunar] = useState(entry?.lunar ?? false)
  const [actors,setActors] = useState<Actor[]>(entry?.actors ?? [{personId:selected,role:'',restricted:false}])
  const [eventId,setEventId] = useState(photo?.eventId ?? '')
  const [personId,setPersonId] = useState(photo?.personId ?? (photo?.eventId ? '' : selected))
  const people = album.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)
  const fullBirth = edit.kind === 'event' && kind === 'birth' && precision === 'day'
  const shared = edit.kind === 'profile' ? profile?.shared : entry?.shared ?? photo?.shared
  function updateActor(index:number,changes:Partial<Actor>) {
    setActors(actors.map((actor,position) => position === index ? {...actor,...changes} : actor))
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const value = (key:string) => String(data.get(key) ?? '').trim()
    const shared = data.has('shared')
    if (edit.kind === 'profile') {
      const read = (fields:object) => Object.fromEntries(Object.keys(fields).map(key => [key,value(key)]))
      save('/profiles/'+selected,{fields:read(publicFields),...(!proposal && {sensitive:read(privateFields)}),shared},profile?.version ?? 0)
    } else if (edit.kind === 'event') {
      const dateText = value('dateText')
      const startYear = precision === 'day' && !lunar ? Number(dateText.slice(0,4)) : Number(value('startYear')) || null
      save(entry ? '/events/'+entry.id : '/events',{
        kind,precision,lunar,startYear,endYear:Number(value('endYear')) || null,dateText,actors,shared,
        city:value('city'),origin:value('origin'),unlocated:data.has('unlocated'),story:value('story'),
        sourceType:value('sourceType'),source:value('source'),alternative:value('alternative')
      },entry?.version)
    } else if (photo) save('/photos/'+photo.id,{personId:personId || null,eventId:eventId || null,
      caption:value('caption'),source:value('source'),shared},photo.version)
  }
  const yearProps = {type:'number',min:1,max:9999,required:true}
  const profileInputs = (fields:Record<string,string>, values?:Record<string,string>) =>
    Object.entries(fields).map(([key,label]) => <label key={key}>{label}
      {['bio','notes'].includes(key) ? <textarea name={key} defaultValue={values?.[key]} maxLength={1500}/> :
        <input name={key} defaultValue={values?.[key]} maxLength={1500}/>}</label>)
  return <form className="memory-form" onSubmit={submit}>
    <h2>{edit.kind === 'profile' ? '补充资料 · '+album.people.find(person => person.id===selected)?.name : edit.kind === 'event' ? entry ? '编辑事件' : '记录事件' : '关联照片'}</h2>
    {edit.kind === 'profile' && <>
      <p>生卒时间在大事记中通过出生和去世事件记录。</p>
      <div className="form-grid">{profileInputs(publicFields,profile?.fields)}</div>
      {!proposal && profile && !profile.sensitive && <p>私密资料由原记录人保管，不随交接转让。</p>}
      {!proposal && (!profile || profile.sensitive) && <><h3>私密资料 · 仅原记录人可见</h3>
      <div className="form-grid">{profileInputs(privateFields,profile?.sensitive)}</div></> }
    </>}
    {edit.kind === 'event' && <>
      <div className="form-grid">
        <label>事件类型<select value={kind} onChange={event => setKind(event.target.value as Entry['kind'])}>{options(eventNames)}</select></label>
        <label>时间精度<select value={precision} onChange={event => setPrecision(event.target.value as Entry['precision'])}>{options(precisions)}</select></label>
      </div>
      <label className="check"><input type="checkbox" checked={lunar} onChange={event => setLunar(event.target.checked)}/>农历记载，保留原文</label>
      {kind === 'birth' && <p>出生日期原文只供维护者查看。分享时请只填写年份。</p>}
      <div className="form-grid">
        {precision !== 'unknown' && (precision !== 'day' || lunar) && <label>年份<input {...yearProps} name="startYear" defaultValue={entry?.startYear ?? ''}/></label>}
        {precision === 'range' && <label>结束年份<input {...yearProps} name="endYear" defaultValue={entry?.endYear ?? ''}/></label>}
        <label>{precision === 'day' ? '完整日期' : '时间原话'}<input name="dateText" type={precision === 'day' && !lunar ? 'date' : 'text'}
          defaultValue={entry?.dateText} maxLength={80} required={precision === 'day'}/></label>
      </div>
      <h3>参与人物</h3>
      {actors.map((actor,index) => <div className="actor" key={index}>
        <select aria-label={'参与人 '+(index+1)} required value={actor.personId} onChange={event => updateActor(index,{personId:event.target.value})}>
          <option value="">请选择</option>{people}</select>
        <input aria-label={'角色 '+(index+1)} value={actor.role} maxLength={50} placeholder="角色，如同行者" onChange={event => updateActor(index,{role:event.target.value})}/>
        <label className="check"><input type="checkbox" checked={actor.restricted} onChange={event => updateActor(index,{restricted:event.target.checked})}/>私密</label>
        <button type="button" className="plain" disabled={actors.length===1} onClick={() => setActors(actors.filter((_,position) => position!==index))}>移除</button>
      </div>)}
      <button type="button" className="plain" disabled={actors.length>=album.people.length} onClick={() => setActors([...actors,{personId:'',role:'',restricted:false}])}>＋ 添加参与人</button>
      <p>存在私密参与人或接收者看不到某位参与人时，整件事及所附照片均不展示。</p>
      <div className="form-grid">
        {kind === 'relocation' && <label>迁出城市<input name="origin" maxLength={100} defaultValue={entry?.origin}/></label>}
        <label>{kind === 'relocation' ? '迁入城市' : '城市或地点'}<input name="city" maxLength={100} defaultValue={entry?.city}/></label>
      </div>
      <label className="check"><input type="checkbox" name="unlocated" defaultChecked={entry?.unlocated}/>地点待核</label>
      <label>经历或口述<textarea name="story" maxLength={3000} defaultValue={entry?.story}/></label>
      <div className="form-grid">
        <label>来源类型<select name="sourceType" defaultValue={entry?.sourceType}>{options(sources)}</select></label>
        <label>依据<input name="source" placeholder="口述人、记录时间或卷页" maxLength={500} defaultValue={entry?.source}/></label>
      </div>
      <label>不同说法及其来源<textarea name="alternative" maxLength={1500} defaultValue={entry?.alternative}/></label>
    </>}
    {edit.kind === 'photo' && photo && <>
      <img className="preview" src={proposal && !photo.version?'/api/v1/contributions/'+photo.id:'/api/v1/media/'+photo.id+'/copy.jpg'} alt="分享副本预览"/>
      <div className="form-grid">
        <label>关联人物<select value={personId} onChange={event => setPersonId(event.target.value)}>
          <option value="">仅关联事件</option>{people}</select></label>
        <label>关联事件<select value={eventId} onChange={event => setEventId(event.target.value)}>
          <option value="">仅关联人物</option>{album.events.map(item => <option key={item.id} value={item.id}>
            {eventDate(item)} · {eventNames[item.kind]} · {item.story.slice(0,24) || item.city}
          </option>)}</select></label>
      </div>
      <label>照片说明<input name="caption" maxLength={300} defaultValue={photo.caption}/></label>
      <label>来源<input name="source" maxLength={300} defaultValue={photo.source}/></label>
      <p>合影请关联包含所有出镜人的事件。仅分享去除元数据的副本，原图限维护者查看。</p>
    </>}
    <label className="check"><input name="shared" type="checkbox" disabled={fullBirth} defaultChecked={shared}/>
      {fullBirth ? '完整生日仅维护者可见' : edit.kind === 'profile' ? '向获准查看此人的成员开放基本资料' : '向获准查看相关档案的成员开放'}</label>
    <div className="actions"><button type="button" disabled={busy} onClick={cancel}>取消</button>
      <button className="primary" disabled={busy}>{proposal?'加入草稿':'保存'}</button></div>
  </form>
}
