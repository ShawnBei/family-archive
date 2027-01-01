import { translateUI as ui, kinship, locale } from './i18n.js'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, X } from 'lucide-react'
import { edgeNames, relationNames, type Edge, type KinPath, type Person, type Relation, type Tree } from '../shared/model.js'
import { api } from './api.js'
import { displayName } from './layout.js'
import type { Save } from './main.js'

export type Mode = 'add' | 'edit' | { edge: Edge } | { path: KinPath }
export type Props = {
  tree: Tree; busy: boolean; error: string; save: Save; clear: () => void
  run: (action: () => Promise<void>) => void
}

function Period({ edge }: { edge?: Edge }) {
  return <>
    <div className="years">
      <label>{ui('开始年')}<input type="number" name="startYear" min="1" max="9999" defaultValue={edge?.startYear ?? ''} placeholder={ui('未知')}/></label>
      <label>{ui('结束年')}<input type="number" name="endYear" min="1" max="9999" defaultValue={edge?.endYear ?? ''} placeholder={ui('未结束')}/></label>
    </div>
    <p>{ui('从结束年起不再显示这段关系。可切换年份查看过往记录。')}</p>
    <label>{ui('结束原因')}<input name="endReason" maxLength={80} defaultValue={edge?.endReason} placeholder={ui('可选')}/></label>
    <label>{ui('依据')}<input name="evidence" maxLength={240} defaultValue={edge?.evidence} placeholder={ui('例如，家人口述')}/></label>
    <label>{ui('关系及依据可见范围')}<select name="private" defaultValue={String(edge?.private ?? true)}>
      <option value="true">{ui('仅维护者及单独获授权的人')}</option>
      <option value="false">{ui('可查看双方档案的成员')}</option>
    </select></label>
  </>
}

export function Editor({ person, tree, save, busy, error, run, cancel, mode, year }: Props & {
  person: Person; mode: Mode; cancel: () => void; year?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const adding = mode === 'add'
  const edge = typeof mode === 'object' && 'edge' in mode ? mode.edge : undefined
  const path = typeof mode === 'object' && 'path' in mode ? mode.path : undefined
  const [existing,setExisting] = useState(false)
  const [people,setPeople] = useState<Person[]>([])
  const [relation,choose] = useState<Relation>('father')
  const [name,setName] = useState(adding ? '' : person.name)
  const choices: Relation[] = existing ? ['parent','child','partner'] : ['father','mother','parent','child','partner']
  useEffect(() => {
    dialog.current?.showModal()
    if (adding) run(async () => setPeople(await api('/people')))
  },[])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const period = {
      startYear:Number(data.get('startYear')) || null,endYear:Number(data.get('endYear')) || null,
      private:data.get('private') === 'true',evidence:data.get('evidence'),endReason:data.get('endReason')
    }
    const gender = data.get('gender') || null
    run(async () => {
      if (path) await save('/labels',{from:tree.center,to:person.id,edges:path.edges,label:data.get('label'),year},path.labelVersion ?? 0)
      else if (edge) await save('/relationships/'+edge.id,period,edge.version)
      else if (adding) {
        const relative = existing ? {existingId: data.get('existingId')} : {name,gender}
        await save('/relatives', { anchor:person.id, relation, kind:data.get('kind') ?? undefined, ...relative, ...period })
      } else await save('/people/' + person.id,{name,gender},person.version)
      cancel()
    })
  }

  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) cancel() }} aria-labelledby="editor-title">
    <form onSubmit={submit}>
      <div className="between"><h2 id="editor-title">{adding ? ui('添加亲属') : path ? ui('习惯称呼') : edge ? ui('修改')+ui(edgeNames[edge.kind])+(locale==='en'?' ':'')+ui('关系') : ui('修改人物')}</h2>
        <button type="button" className="plain" disabled={busy} onClick={cancel} aria-label={ui('关闭')}><X size={20}/></button>
      </div>
      {adding && <>
        <label>{displayName(tree,person)}{ui('的')}
          <select aria-label={ui('亲属关系')} value={relation} onChange={event => choose(event.target.value as Relation)}>
            {choices.map(value => <option key={value} value={value}>{ui(relationNames[value])}</option>)}
          </select>
        </label>
        {relation !== 'partner' && <label>{ui('亲子类型')}<select name="kind">
          <option value="parent">{ui('生育')}</option><option value="adoptive">{ui('收养')}</option><option value="step">{ui('继亲')}</option>
        </select></label>}
        <div className="switch">
          {[false,true].map(option => <button key={String(option)} type="button" disabled={option && people.length < 2}
            aria-pressed={existing === option} onClick={() => {
              setExisting(option)
              if (option && ['father','mother'].includes(relation)) choose('parent')
            }}>{option ? ui('选择已有成员') : ui('新增人物')}</button>)}
        </div>
      </>}
      {path ? <>
        <p>{tree.people.find(item => item.id === tree.center)?.name} → {path.chain.map(kinship).join(' → ')}</p>
        <label>{ui('怎么称呼')}{person.name}{ui('？')}<input name="label" maxLength={32} defaultValue={path.custom} placeholder={kinship(path.label)} autoFocus/></label>
        <p>{ui('仅用于这条路径，留空恢复默认称谓。')}</p>
      </> : edge ? <Period edge={edge}/> : <>
        {existing ? <label>{ui('已有成员')}<select name="existingId" required defaultValue="">
          <option disabled value="">{ui('请选择')}</option>
          {people.filter(item => item.id !== person.id).map(item =>
            <option key={item.id} value={item.id}>{displayName({people},item)}</option>)}
        </select></label> : <>
          <label>{ui('姓名或称呼')}<input value={name} onChange={event => setName(event.target.value)} autoFocus required maxLength={64} placeholder={ui('可以先写小名或暂称')}/></label>
          {(!adding || !['father','mother'].includes(relation)) && <label>{ui('性别')}<select name="gender" defaultValue={adding ? '' : person.gender ?? ''}>
            <option value="">{ui('未知')}</option><option value="male">{ui('男')}</option><option value="female">{ui('女')}</option>
          </select></label>}
        </>}
        {!existing && adding && people.some(item => item.name === name.trim()) && <p>{ui('已有同名成员，继续会新建一个人。')}</p>}
        {adding && relation === 'partner' && <p>{ui('只记录伴侣关系，不会自动关联子女。再婚请另填开始年。')}</p>}
        {adding && <details><summary>{ui('时期、依据和可见范围 · 默认私密')}</summary><Period/></details>}
      </>}
      {error && <p role="alert">{ui(error)}</p>}
      <div className="actions">
        <button type="button" disabled={busy} onClick={cancel}>{ui('取消')}</button>
        <button className="primary" disabled={busy || (!existing && !name.trim())}><Check size={17}/>{adding ? ui('确认添加') : ui('保存修改')}</button>
      </div>
    </form>
  </dialog>
}
