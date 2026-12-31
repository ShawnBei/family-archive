import { useState, type FormEvent } from 'react'
import type { Directory, MemberInfo } from '../shared/changes.js'
import type { Person } from '../shared/model.js'
import { displayName } from './layout.js'
import type { Send } from './Collaboration.js'

const labels = {accepted:'已加入',expired:'已到期',revoked:'已撤销',pending:'待接收',conflict:'认领待核对'}
export function Members({directory,people,send}:{directory:Directory;people:Person[];send:Send}) {
  const [role,setRole] = useState('member')
  const [scope,setScope] = useState<string[]>([])
  const [target,setTarget] = useState('')
  const [created,setCreated] = useState<{code:string;login:string}>()
  const name = (id:string) => {
    const person = people.find(item=>item.id===id)
    return person?displayName({people},person):'未知'
  }
  const description = (item:MemberInfo) => <div>
    <strong>{item.login}</strong> · {item.role==='member'?'家庭成员':'只读访客'} · {item.target?'认领 '+name(item.target):'不认领'}
    <p>可见 {item.people.map(name).join('、')}</p>
  </div>
  function invite(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const login = String(data.get('login')).trim()
    const code = crypto.randomUUID()
    send('/invitations',{login,code,role,target:target||null,people:scope,hours:Number(data.get('hours'))},undefined,()=>{
      setCreated({code,login})
      setTarget('')
      setScope([])
      form.reset()
    })
  }
  return <>
    {created && <div className="notice" role="status">请私下交给 {created.login}，离开后无法再次查看邀请码。
      <input readOnly value={created.code} aria-label="邀请码" onFocus={event=>event.target.select()}/>
      <button className="plain" onClick={()=>setCreated(undefined)}>已记下</button></div>}
    <form onSubmit={invite}>
      <h3>邀请家人</h3>
      <div className="form-grid">
        <label>接收账号<input name="login" maxLength={48} required placeholder="新账号或已撤权的原账号"/></label>
        <label>角色<select value={role} onChange={event=>setRole(event.target.value)}>
          <option value="member">家庭成员 · 可提交建议</option><option value="viewer">访客 · 仅查看</option></select></label>
        <label>认领对象<select required={role==='member'} value={target} onChange={event=>{
          const id = event.target.value
          setTarget(id)
          if (id && !scope.includes(id)) setScope([...scope,id])
        }}><option value="">{role==='member'?'请指定本人':'无需认领'}</option>
          {people.map(person=><option key={person.id} value={person.id}>{name(person.id)} · {person.id.slice(0,8)}</option>)}
        </select></label>
        <label>邀请有效期<select name="hours"><option value="24">24 小时</option><option value="1">1 小时</option><option value="168">7 天</option></select></label>
      </div>
      <strong>可见人物 · 已选 {scope.length} 人</strong>
      <p>仅开放所选人物、彼此间公开的关系及允许分享的资料。新亲属需另行授权。</p>
      <div className="scope-list">{people.map(person=><label className="check" key={person.id}>
        <input type="checkbox" checked={scope.includes(person.id)} disabled={target===person.id}
          onChange={event=>setScope(event.target.checked?[...scope,person.id]:scope.filter(id=>id!==person.id))}/>
        {name(person.id)}</label>)}</div>
      <button className="primary" disabled={!scope.length}>生成邀请码</button>
    </form>
    <h3>已加入成员</h3>
    {!directory.members.length && <p>暂时没有其他成员。</p>}
    {directory.members.map(item=><article key={item.id}>{description(item)}
      <button onClick={()=>confirm('立即注销该成员的所有会话并撤销访问？人物档案会保留。') &&
        send('/members/'+item.id+'/revoke',{},item.version)}>撤销访问</button></article>)}
    <h3>邀请记录</h3>
    {directory.invites.map(item=><article key={item.id}>{description(item)}
      <p>{labels[item.state]} · 有效至 {new Date(item.expiresAt).toLocaleString()}</p>
      {item.state==='conflict' && <p>请与家人核对本人，撤销后重新选择人物并邀请。</p>}
      {['pending','conflict'].includes(item.state) && <button onClick={()=>send('/invitations/'+item.id+'/revoke',{},item.version,()=>setCreated(undefined))}>撤销邀请</button>}
    </article>)}
  </>
}
