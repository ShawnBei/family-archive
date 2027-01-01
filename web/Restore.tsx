import { translateUI as ui, locale } from './i18n.js'
import { useState, type FormEvent } from 'react'
import { Landscape } from './Landscape.js'
import { api } from './api.js'

type Summary={people:number;events:number;photos:number;history:number;created:string}
export function Restore({cancel}:{cancel:()=>void}) {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [result,setResult]=useState<Summary>()
  async function restore(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data=new FormData(event.currentTarget)
    const file=data.get('file') as File
    setBusy(true)
    setError('')
    try {
      if (file.size>96*1024*1024) throw new Error(ui('文件上限为 96 MiB。'))
      const encoded=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(String(reader.result).split(',')[1])
        reader.onerror=()=>reject(new Error(ui('无法读取文件。')))
        reader.readAsDataURL(file)
      })
      setResult(await api<Summary>('/restore',{...Object.fromEntries(data),file:encoded}))
    } catch (reason) {setError((reason as Error).message)}
    finally {setBusy(false)}
  }
  return <main className="welcome"><section className="entry">
    <div className="art"><Landscape/><div className="caption">{ui('让家族记忆')}<br/>{ui('继续流传')}</div></div>
    {result?<form onSubmit={event=>{event.preventDefault();location.reload()}}>
      <h1>{ui('恢复完成')}</h1><p>{ui('备份时间')} {new Date(result.created).toLocaleString(locale)}</p>
      <p>{result.people} {ui('人 ·')} {result.events} {ui('个事件 ·')} {result.photos} {ui('张照片 ·')} {result.history} {ui('条历史')}</p>
      <p>{ui('只有本次验证的管理员可以登录。请先核对资料，再到「管理交接」逐个复核原授权。')}</p>
      <button className="primary wide">{ui('返回登录')}</button>
    </form>:<form onSubmit={restore}>
      <h1>{ui('恢复传承包')}</h1>
      <p>{ui('仅在空环境恢复可信备份。请核实这是最近的一份备份，并确认管理员仍获授权。')}</p>
      <label>{ui('传承包')}<input type="file" accept=".ftpack" required name="file"/></label>
      <label>{ui('恢复口令')}<input type="password" name="phrase" autoComplete="off" required minLength={16} maxLength={200}/></label>
      <label>{ui('包内管理员账号')}<input required name="login" autoComplete="username" maxLength={48}/></label>
      <label>{ui('备份时的管理员密码')}<input name="password" type="password" autoComplete="current-password" required minLength={10} maxLength={128}/></label>
      {error && <p role="alert">{ui(error)}</p>}
      <button disabled={busy} className="primary wide">{busy?ui('校验及恢复中…'):ui('确认校验并恢复')}</button>
      <button className="plain wide" type="button" disabled={busy} onClick={cancel}>{ui('返回')}</button>
    </form>}
  </section></main>
}
