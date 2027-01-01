import { translateUI as ui, locale } from './i18n.js'
import { useState, type FormEvent } from 'react'
import { api } from './api.js'
import { Landscape } from './Landscape.js'

type Preview = {role:string;preview:{id:string;name:string;claim:boolean}[];expiresAt:string;existing:boolean}
export function Join({cancel,login,busy,error}:{cancel:()=>void;login:(data:FormData)=>void;busy:boolean;error:string}) {
  const [info,setInfo] = useState<Preview>()
  const [waiting,setWaiting] = useState(false)
  const [message,setMessage] = useState('')
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const confirm = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')!=='wrong'
    setWaiting(true)
    setMessage('')
    try {
      if (!info) setInfo(await api<Preview>('/invitations/preview',Object.fromEntries(data)))
      else {
        await api('/invitations/accept',{...Object.fromEntries(data),confirm})
        data.delete('code')
        login(data)
      }
    } catch (reason) {setMessage((reason as Error).message)}
    finally {setWaiting(false)}
  }
  const target = info?.preview.find(person=>person.claim)
  return <main className="welcome"><section className="entry">
    <div className="art"><Landscape/><div className="caption">{ui('和家人一起')}<br/>{ui('补全记忆')}</div></div>
    <form onSubmit={submit}>
      <h1>{ui('加入家族档案')}</h1>
      <label>{ui('受邀账号')}<input name="login" required readOnly={!!info} maxLength={48}/></label>
      <label hidden={!!info}>{ui('邀请码')}<input name="code" required readOnly={!!info} autoComplete="off"/></label>
      {info && <>
        <p>{info.role==='member'?ui('家庭成员 · 可提交建议'):ui('访客 · 仅可查看')}<br/>
          {ui('可见人物 ·')} {info.preview.map(person=>person.name).join(ui('、'))}<br/>
          {ui('有效至')} {new Date(info.expiresAt).toLocaleString(locale)}</p>
        <h2>{target?ui('认领本人 · ')+target.name+ui('（')+target.id.slice(0,8)+ui('）'):ui('无需认领人物')}</h2>
        <label>{info.existing?ui('原账号密码'):ui('设置密码，至少 10 个字符')}<input name="password" type="password"
          autoComplete={info.existing?'current-password':'new-password'} required minLength={10} maxLength={128}/></label>
      </>}
      {(message || error) && <p role="alert">{ui(message || error)}</p>}
      <button className="primary wide" disabled={busy||waiting}>{info?ui('确认加入并登录'):ui('查看邀请')}</button>
      {target && <button className="plain wide" value="wrong" disabled={busy||waiting}>{ui('这不是我，请管理员核对')}</button>}
      <button type="button" className="plain wide" onClick={cancel}>{ui('返回登录')}</button>
    </form>
  </section></main>
}
