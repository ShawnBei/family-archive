import { translateUI as ui } from './i18n.js'
import { useEffect, useState } from 'react'
import { api } from './api.js'
import type { Person } from '../shared/model.js'

type Refs={edges:string[];events:string[];photos:string[]}
type Preview={refs:Refs;issues:string[];linked:boolean;proof:string}
type Record={id:string;duplicate:string;retained:string;reason:string;refs:Refs;undone:string|null}
export function Merge() {
  const [people,setPeople]=useState<Person[]>([])
  const [records,setRecords]=useState<Record[]>([])
  const [pair,setPair]=useState({retained:'',duplicate:''})
  const [result,setResult]=useState<Preview>()
  const [reason,setReason]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  async function run(work:()=>Promise<void>) {
    setError('')
    setBusy(true)
    try {await work()} catch (failure) {setError((failure as Error).message)}
    finally {setBusy(false)}
  }
  useEffect(()=>{run(async()=>{
    setPeople(await api<Person[]>('/people'))
    setRecords(await api<Record[]>('/merges'))
  })},[])
  return <details>
    <summary>{ui('同档重档合并与撤销')}</summary>
    <fieldset disabled={busy}>
      <p>{ui('仅用于本档内同一个人的两份记录。关系、事件和照片转到保留人物，原编号留作追溯。后续编辑或授权变化后需要人工拆分。')}</p>
      <div className="form-grid">{(['retained','duplicate'] as const).map(key=><label key={key}>{key==='retained'?ui('保留人物'):ui('待合并重档')}
        <select value={pair[key]} onChange={event=>{setResult(undefined);setPair({...pair,[key]:event.target.value})}}>
          <option value="">{ui('请选择')}</option>
          {people.map(person=><option key={person.id} value={person.id}>{person.name} · {person.id.slice(0,8)}</option>)}
        </select></label>)}</div>
      <button disabled={!pair.retained||!pair.duplicate||pair.retained===pair.duplicate}
        onClick={()=>run(async()=>setResult(await api<Preview>('/merges/preview',pair)))}>{ui('预演合并')}</button>
      {result && <>
        <p className="notice">{ui('将移动')} {result.refs.edges.length} {ui('条关系、')} {result.refs.events.length} {ui('个事件和')} {result.refs.photos.length} {ui('张照片。')}
          {result.linked?ui('涉及的跨档案关联将解除，需重新核对。'):''}</p>
        {result.issues.map(issue=><p key={issue} role="alert">{issue}</p>)}
        {!result.issues.length && <>
          <label>{ui('核实依据')}<input value={reason} maxLength={500} onChange={event=>setReason(event.target.value)}/></label>
          <button className="primary" disabled={!reason.trim()} onClick={()=>confirm(ui('已核实为同一人，确认合并并更新全部引用？')) && run(async()=>{
            await api('/merges',{...pair,reason,proof:result.proof})
            location.reload()
          })}>{ui('确认合并')}</button>
        </>}
      </>}
      {error && <p role="alert">{ui(error)}</p>}
      {records.map(record=><article key={record.id}>
        <strong>{record.undone?ui('已撤销'):ui('已合并')} · {record.reason}</strong>
        <p>{ui('原编号')} {record.duplicate}<br/>{ui('保留编号')} {record.retained}</p>
        <details><summary>{ui('原引用清单')}</summary><p>{ui('关系')} {record.refs.edges.join(ui('、'))}<br/>{ui('事件')} {record.refs.events.join(ui('、'))}<br/>{ui('照片')} {record.refs.photos.join(ui('、'))}</p></details>
        {!record.undone && <button onClick={()=>confirm(ui('确认按原清单还原两份人物记录？')) && run(async()=>{
          await api('/merges/'+record.id+'/undo',{})
          location.reload()
        })}>{ui('撤销合并')}</button>}
      </article>)}
    </fieldset>
  </details>
}
