import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, Eye, EyeOff, LockKeyhole, LogOut, Network, ShieldCheck } from 'lucide-react'
import type { Tree, Session } from '../shared/model.js'
import { api, ApiError } from './api.js'
import { Landscape } from './Landscape.js'
import { FamilyTree } from './FamilyTree.js'
import './style.css'
import { Join } from './Join.js'
import { Restore } from './Restore.js'

type Run = (action: () => Promise<void>) => void
export type Save = (path: string, body: object, version?: number) => Promise<void>

function Welcome({ session, busy, error, enter }: {
  session: Session; busy: boolean; error: string; enter: (data: FormData) => void
}) {
  const [visible, show] = useState(false)
  const setup = !session.initialized
  const self = !!session.login
  const [join,setJoin] = useState(false)
  const [independent,setIndependent] = useState(false)
  const [restore,setRestore] = useState(false)
  if (restore && setup) return <Restore cancel={()=>setRestore(false)}/>
  if (join && !self) return <Join cancel={()=>setJoin(false)} login={enter} busy={busy} error={error}/>
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    enter(new FormData(event.currentTarget))
  }
  return <main className="welcome">
    <section className="entry">
      <div className="art">
        <Landscape/>
        <div className="caption">一家人的故事<br/>从这里开始</div>
      </div>
      <form onSubmit={submit}>
        <h1>{self ? '家里人怎么称呼你？' : independent?'创建独立档案':setup ? '创建管理员账号' : '欢迎回来'}</h1>
        {independent && <><input type="hidden" name="independent" value="yes"/><p>新账号将管理另一份空档案。加入现有家庭请返回并使用邀请码。</p></>}
        <p>{self ? '写下姓名或小名，以后随时可以修改。' : setup||independent ? '请设置本机登录账号和密码。' : '登录本机账号，继续整理家族档案。'}</p>
        {self ? <label>姓名或称呼<input name="name" maxLength={64} placeholder="例如，小禾" autoFocus required pattern=".*\S.*"/></label> :
          <>
            <label>账号<input name="login" autoComplete="username" placeholder="请输入账号" maxLength={48} required/></label>
            <label>密码
              <div className="password">
                <input name="password" type={visible ? 'text' : 'password'} placeholder={setup ? '至少 10 个字符' : '请输入密码'}
                  autoComplete={setup||independent ? 'new-password' : 'current-password'} minLength={10} maxLength={128} required/>
                <button type="button" aria-label={visible ? '隐藏密码' : '显示密码'} onClick={() => show(!visible)}>
                  {visible ? <EyeOff size={19}/> : <Eye size={19}/>}
                </button>
              </div>
            </label>
          </>}
        {error && <p role="alert">{error}</p>}
        <button className="primary wide" disabled={busy}>{self ? '建立我的家族树' : setup||independent ? '创建并登录' : '登录'} <ArrowRight size={18}/></button>
        {!setup && !self && <button type="button" className="plain wide" onClick={()=>setIndependent(!independent)}>{independent?'返回登录':'创建独立档案'}</button>}
        {!setup && !self && <button className="plain wide" type="button" onClick={()=>setJoin(true)}>我有邀请码</button>}
        {setup && <button type="button" className="plain wide" onClick={()=>setRestore(true)}>从传承包恢复</button>}
        <small className="privacy"><ShieldCheck size={16}/>档案保存在这台电脑上</small>
      </form>
    </section>
  </main>
}

function App() {
  const [session,setSession] = useState<Session>()
  const [tree,setTree] = useState<Tree>()
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const pending = useRef<{ input: string; key: string } | null>(null)
  const run: Run = async action => {
    setBusy(true)
    setError('')
    try { await action() }
    catch (reason) {
      if (reason instanceof ApiError && reason.status === 401 && session?.login) {
        setSession({ initialized:true, login:null })
        setTree(undefined)
        setQuery('')
        pending.current = null
      }
      setError(reason instanceof ApiError ? reason.message : '连接失败，请检查服务后重试。')
    } finally { setBusy(false) }
  }

  async function open(next: Session) {
    setSession(next)
    setTree(next.login ? await api<Tree>('/tree') : undefined)
  }

  useEffect(() => { run(async () => open(await api('/session'))) }, [])
  const [query,setQuery] = useState('')
  async function navigate(next: string) {
    setTree(await api<Tree>('/tree' + next))
    setQuery(next)
  }
  const save: Save = async (path,body,version) => {
    const input = JSON.stringify({path,body,version})
    if (pending.current?.input !== input) pending.current = { input, key: crypto.randomUUID() }
    await api(path,body,version,pending.current.key)
    await navigate(query)
    pending.current = null
  }

  function enter(data: FormData) {
    run(async () => {
      if (session?.login) await save('/people',{ name: data.get('name') })
      else {
        const independent=data.has('independent')
        data.delete('independent')
        await open(await api(independent?'/archives':session?.initialized ? '/login' : '/setup',Object.fromEntries(data)))
      }
    })
  }
  function logout() {
    run(async () => {
      await open(await api('/logout',{}))
      setQuery('')
      pending.current = null
    })
  }
  const masthead = <div className="bar">
      <div className="brand"><span><Network size={23}/></span>家族档案</div>
      {session?.login ? <div className="account">
        <span>{session.login}</span><button disabled={busy} onClick={logout}><LogOut size={16}/>退出</button>
      </div> : <span className="private"><LockKeyhole size={15}/>仅本机访问</span>}
    </div>
  return <>
    {!tree?.center && <header>{masthead}</header>}
    {!session || (session.login && !tree) ? <main className="welcome">{error ? <div><p role="alert">{error}</p>
      <button onClick={() => location.reload()}>重新连接</button></div> : '正在打开档案…'}</main>
      : !tree || (!tree.center && tree.canEdit) ? <Welcome key={session.login} {...{session,busy,error,enter}}/>
      : !tree.center ? <main className="welcome">暂无可查看的档案。</main>
      : <FamilyTree {...{tree,busy,error,save,run,navigate,masthead}} clear={() => setError('')}/>}
  </>
}

createRoot(document.getElementById('root')!).render(<App/>)
