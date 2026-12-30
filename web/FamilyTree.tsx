import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, ChevronRight, Pencil, UserRoundPlus, UsersRound, X } from 'lucide-react'
import { relationNames, type Person, type Relation, type Tree } from '../shared/model.js'
import { cardWidth, cardHeight, descriptor, displayName, layout, relatives } from './layout.js'
import type { Save } from './main.js'

function Avatar({ person }: { person: Person }) {
  return <span aria-hidden="true" className={'avatar ' + (person.gender ?? '')}>{Array.from(person.name)[0]}</span>
}

function Diagram({ tree, selected, select }: { tree: Tree; selected: Person; select: (id:string) => void }) {
  const { width, height, points, wires } = layout(tree)
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const card = current.current
    const canvas = card?.closest('.canvas')
    if (!card || !canvas) return
    const bounds = canvas.getBoundingClientRect()
    const position = card.getBoundingClientRect()
    if (position.left < bounds.left || position.right > bounds.right) {
      canvas.scrollLeft += position.left - bounds.left - (bounds.width - position.width) / 2
    }
    if (position.top < bounds.top || position.bottom > bounds.bottom - 44) {
      canvas.scrollTop += position.top - bounds.top - (bounds.height - position.height) / 2
    }
  },[selected.id,tree.people.length])
  return <section className="canvas" aria-label="家族树">
    <div className="diagram" style={{ width,height }}>
      <svg width={width} height={height} aria-hidden="true">
        {wires.map(wire => <path key={wire.id} d={wire.path} className={wire.kind}/>)}
      </svg>
      {tree.people.map(person => <button key={person.id} className="card" aria-pressed={person.id === selected.id}
        title={displayName(tree,person)} ref={person.id === selected.id ? current : undefined}
        onClick={() => select(person.id)} style={{...points.get(person.id), width:cardWidth,height:cardHeight}}>
        {tree.selfId === person.id && <span className="center">中心</span>}
        <Avatar person={person}/>
        <span className="identity"><b>{displayName(tree,person)}</b><small>{descriptor(tree,person)}</small></span>
      </button>)}
    </div>
    <div className="legend"><span/>亲子<span/>伴侣</div>
  </section>
}

type Props = {
  tree: Tree; busy: boolean; error: string; save: Save; clear: () => void
  run: (action: () => Promise<void>) => void
}
function Editor({ person, tree, save, busy, error, run, cancel, adding }: Props & {
  person: Person; adding: boolean; cancel: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [existing,setExisting] = useState(false)
  const [relation,choose] = useState<Relation>('father')
  const [name,setName] = useState(adding ? '' : person.name)
  const choices: Relation[] = existing ? ['parent','child','partner'] : ['father','mother','parent','child','partner']
  useEffect(() => { dialog.current?.showModal() },[])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    run(async () => {
      if (adding) {
        const relative = existing ? {existingId: data.get('existingId')} : {name}
        await save('/relatives', { anchor:person.id, relation, ...relative })
      } else await save('/people/' + person.id,{name},person.version)
      cancel()
    })
  }

  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) cancel() }} aria-labelledby="editor-title">
    <form onSubmit={submit}>
      <div className="between"><h2 id="editor-title">{adding ? '添加亲属' : '修改姓名'}</h2>
        <button type="button" className="plain" disabled={busy} onClick={cancel} aria-label="关闭"><X size={20}/></button>
      </div>
      {adding && <>
        <label>{displayName(tree,person)} 的
          <select aria-label="亲属关系" value={relation} onChange={event => choose(event.target.value as Relation)}>
            {choices.map(value => <option key={value} value={value}>{value === 'parent' && !existing ? '家长（性别未知）' : relationNames[value]}</option>)}
          </select>
        </label>
        <div className="switch">
          {[false,true].map(option => <button key={String(option)} type="button" disabled={option && tree.people.length < 2}
            aria-pressed={existing === option} onClick={() => {
              setExisting(option)
              if (option && ['father','mother'].includes(relation)) choose('parent')
            }}>{option ? '选择已有成员' : '新增人物'}</button>)}
        </div>
      </>}
      {existing ? <label>已有成员<select name="existingId" required defaultValue="">
        <option disabled value="">请选择</option>
        {tree.people.filter(item => item.id !== person.id).map(item =>
          <option key={item.id} value={item.id}>{displayName(tree,item)}（{descriptor(tree,item)}）</option>)}
      </select></label> : <label>姓名或称呼
        <input value={name} onChange={event => setName(event.target.value)} autoFocus required maxLength={64} placeholder="可以先写小名或暂称"/>
      </label>}
      {!existing && adding && tree.people.some(item => item.name === name.trim()) && <p>已有同名成员，继续会新建一个人。</p>}
      {adding && relation === 'partner' && <p>只记录伴侣关系，不会自动关联子女。</p>}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="button" disabled={busy} onClick={cancel}>取消</button>
        <button className="primary" disabled={busy || (!existing && !name.trim())}><Check size={17}/>{adding ? '确认添加' : '保存修改'}</button>
      </div>
    </form>
  </dialog>
}

export function FamilyTree(props: Props) {
  const {tree, busy, clear, error} = props
  const [selected,setSelected] = useState(tree.selfId!)
  const [editor,setEditor] = useState<'add' | 'edit' | null>(null)
  const person = tree.people.find(item => item.id === selected)!
  const family = relatives(tree,selected)
  function edit(mode: typeof editor) {
    clear()
    setEditor(mode)
  }
  return <main className="workspace">
    <div className="between heading"><h1>家族树</h1><span className="count"><UsersRound size={17}/>{tree.people.length} 人 · {tree.edges.length} 条关系</span></div>
    {error && !editor && <p role="alert">{error}</p>}
    <div className="columns">
      <Diagram tree={tree} selected={person} select={setSelected}/>
      <aside>
        <div className="between"><h2>人物档案</h2><button className="plain" disabled={busy} onClick={() => edit('edit')}><Pencil size={16}/>修改姓名</button></div>
        <div className="profile"><Avatar person={person}/><div><h2>{displayName(tree,person)}</h2><p>{descriptor(tree,person)}</p></div></div>
        <button className="wide primary" onClick={() => edit('add')} disabled={busy}><UserRoundPlus size={18}/>添加亲属</button>
        <h3>直接亲属</h3>
        {!family.length && <p>还没有记录亲属。可以先添加一位家长。</p>}
        {family.map(item => <button key={item.id} className="relative" onClick={() => setSelected(item.person.id)}>
          <small>{item.label}</small><b>{displayName(tree,item.person)}</b><ChevronRight size={17}/>
        </button>)}
      </aside>
    </div>
    {editor && <Editor {...props} person={person} cancel={() => edit(null)} adding={editor === 'add'}/>}
  </main>
}
