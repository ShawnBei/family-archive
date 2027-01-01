import { translateUI as ui, countLabel, locale, kinship } from './i18n.js'
import { useEffect, useLayoutEffect, useMemo, type ReactNode, useRef, useState } from 'react'
import { ChevronRight, Crosshair, Home, List, PanelLeftClose, PanelLeftOpen, PanelRightOpen, Network, Pencil, Search, UserRoundPlus, UsersRound, X } from 'lucide-react'
import { edgeNames, pathNames, scopes, type Detail, type Person, type Scope, type Tree, type View } from '../shared/model.js'
import { Avatar, Diagram } from './Diagram.js'
import { branchView } from './branches.js'
import { AvatarEditor } from './AvatarEditor.js'
import { descriptor, displayName } from './layout.js'
import { Editor, type Mode, type Props } from './Editor.js'
import { api } from './api.js'
import { Collaboration } from './Collaboration.js'
import { Stewardship } from './Stewardship.js'
import { Archive } from 'lucide-react'
import { Memories, type Tab } from './Memories.js'
import { BookOpen, Images, MapPin } from 'lucide-react'

function SearchPeople({select}: {select:(id:string)=>void}) {
  const [query,setQuery] = useState('')
  const [results,setResults] = useState<Person[]>()
  const [failed,setFailed] = useState(false)
  useEffect(() => {
    if (!query.trim()) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const people = await api<Person[]>('/people?q='+encodeURIComponent(query.trim()))
        if (active) setResults(people)
      } catch { if (active) setFailed(true) }
    },180)
    return () => { active = false; clearTimeout(timer) }
  },[query])
  function change(value:string) {
    setQuery(value)
    setResults(undefined)
    setFailed(false)
  }
  return <div className="search" onKeyDown={event => { if (event.key === 'Escape') change('') }}>
    <Search size={17}/>
    <input type="search" aria-label={ui('搜索人物')} placeholder={ui('搜索姓名或称呼')} maxLength={64} value={query} onChange={event => change(event.target.value)}/>
    {query.trim() && <div className="matches">
      {!results ? failed ? ui('查询失败，请重试') : ui('查找中…') : results.length ? results.map(person =>
        <button key={person.id} onClick={() => { change(''); select(person.id) }}>{displayName({people:results},person)}</button>) : ui('未找到匹配人物')}
    </div>}
  </div>
}

export function FamilyTree(props: Props & {masthead: ReactNode; navigate:(query:string)=>Promise<void>}) {
  const {tree,busy,clear,error,navigate,run} = props
  const [selected,setSelected] = useState(tree.center!)
  const [editor,setEditor] = useState<Mode | null>(null)
  const [memory,setMemory] = useState<Tab>()
  const [collaborate,setCollaborate] = useState(false)
  const [managing,setManaging] = useState(false)
  const [avatar,setAvatar] = useState(false)
  const [view,setView] = useState<View>({})
  const [folds,setFolds] = useState<Record<string,string[]>>({})
  const [locate,setLocate] = useState<{id:string}>()
  const [navigation,showNavigation] = useState(() => !matchMedia('(max-width:820px)').matches)
  const [list,setList] = useState(false)
  const [open,setOpen] = useState(() => !matchMedia('(max-width:820px)').matches)
  const [loaded,setDetail] = useState<Detail>()
  const detail = loaded?.person.id === selected ? loaded : undefined
  const [failed,setFailed] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const center = tree.people.find(item => item.id === tree.center)!
  const {visible,branches,controls} = useMemo(() => branchView(tree,folds[tree.center!] ?? []),[tree,folds])
  const person = detail?.person
  useLayoutEffect(() => {
    let active = true
    setDetail(undefined)
    setFailed(false)
    const query = new URLSearchParams({from:tree.center!,to:selected,scope:view.scope ?? 'all',up:view.up ?? '2',down:view.down ?? '2'})
    if (view.year) query.set('year',view.year)
    api<Detail>('/paths?'+query).then(result => {
      if (active) setDetail(result)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  },[tree,selected])
  function edit(mode: Mode | null) {
    clear()
    setEditor(mode)
  }
  function select(id:string) {
    setSelected(id)
    setOpen(true)
    if (panel.current) panel.current.scrollTop = 0
    if (matchMedia('(max-width:820px)').matches) requestAnimationFrame(() => panel.current?.focus())
  }
  function update(changes:View) {
    const next = {...view,...changes}
    const query = new URLSearchParams()
    for (const [key,value] of Object.entries(next)) if (value) query.set(key,value)
    run(async () => {
      await navigate('?'+query)
      setView(next)
      if (changes.center) {
        setSelected(changes.center)
        if (matchMedia('(max-width:820px)').matches) setOpen(false)
        if (!tree.drawing.points[changes.center]) setLocate({id:changes.center})
      }
    })
  }
  function fold(key?:string) {
    const folded = folds[center.id] ?? []
    const next = !key ? [] : folded.includes(key) ? folded.filter(id => id !== key) : [...folded,key]
    setFolds({...folds,[center.id]:next})
    if (key && !folded.includes(key) && !branchView(tree,next).visible.drawing.points[selected]) {
      setSelected(controls.find(control => control.key===key)?.anchor ?? center.id)
    }
  }
  function toggleList() {
    setList(!list)
    if (matchMedia('(max-width:820px)').matches) showNavigation(false)
  }
  return <main className="workspace">
    {navigation && <button className="nav-shade" aria-label={ui('关闭菜单')} onClick={() => showNavigation(false)}/>}
    <nav aria-label={ui('家族树导航')} className={navigation ? 'sidebar' : 'sidebar hidden'}>
      {props.masthead}
      <div className="between nav-title">
        <h1>{ui('家族树')}</h1>
        <button className="plain" aria-label={ui('收起导航')} onClick={() => showNavigation(false)}><PanelLeftClose size={18}/></button>
      </div>
      <SearchPeople select={id => {
        if (tree.drawing.points[id] && !visible.drawing.points[id]) fold()
        select(id)
        setLocate({id})
        if (matchMedia('(max-width:820px)').matches) showNavigation(false)
      }}/>
      <div className="viewpoint"><Crosshair size={17}/>{ui('中心')} <b>{displayName(tree,center)}</b></div>
      {tree.selfId && <button className="home" disabled={busy} onClick={() => {
        update({center:tree.selfId!})
        if (matchMedia('(max-width:820px)').matches) showNavigation(false)
      }}><Home size={16}/>{ui('回到我')}</button>}
      <div className="tools">
        <div className="switch">
          <button aria-pressed={!list} onClick={() => list && toggleList()}><Network size={16}/>{ui('树图')}</button>
          <button aria-pressed={list} onClick={() => !list && toggleList()}><List size={16}/>{ui('列表')}</button>
        </div>
        <span>{ui('关系范围')}</span>
          <select aria-label={ui('关系范围')} value={view.scope ?? 'all'} disabled={busy} onChange={event => update({scope:event.target.value as Scope})}>
            {Object.entries(scopes).map(([key,label]) => <option key={key} value={key}>{ui(label)}</option>)}
          </select>
        <div className="years">
          {(['up','down'] as const).map(key => <select key={key} aria-label={key === 'up' ? ui('向上代数') : ui('向下代数')}
            disabled={busy} value={view[key] ?? '2'} onChange={event => update({[key]:event.target.value})}>
            {[0,1,2,3,4,5,6].map(value => <option key={value} value={value}>{key === 'up' ? ui('上') : ui('下')} {value} {ui('代')}</option>)}
          </select>)}
        </div>
        <span>{ui('查看年份')}</span>
          <form onSubmit={event => {
            event.preventDefault()
            update({year:String(new FormData(event.currentTarget).get('year') || '') || undefined})
          }}>
            <input aria-label={ui('查看年份')} type="number" name="year" placeholder={ui('当前')} min="1" max="9999" defaultValue={view.year}/>
            <button disabled={busy}>{ui('查看')}</button>
          </form>
      </div>
      {!!folds[center.id]?.length && <button className="plain" disabled={busy} onClick={() => fold()}>{ui('展开已折叠的分支')}</button>}
      {tree.more && Number(view.limit ?? 80)<999 && <button disabled={busy} onClick={() => update({limit:String(Math.min(Number(view.limit ?? 80)+80,999))})}>{ui('显示更多人物')}</button>}
      <div className="memory-links">
        {tree.role!=='viewer' && <button onClick={()=>setCollaborate(true)}><UsersRound size={17}/>{ui('家人协作')}</button>}
        {tree.role!=='viewer' && <button onClick={()=>setManaging(true)}><Archive size={17}/>{tree.canEdit?ui('管理交接与导出'):ui('管理邀请')}</button>}
        <button onClick={() => setMemory('events')}><BookOpen size={17}/>{ui('大事记')}</button>
        <button onClick={() => setMemory('places')}><MapPin size={17}/>{ui('城市足迹')}</button>
        <button onClick={() => setMemory('photos')}><Images size={17}/>{ui('家庭照片')}</button>
      </div>
      <div className="nav-info">
        <span className="count"><UsersRound size={16}/>{countLabel(visible.people.length,'人','person')} · {countLabel(visible.edges.length,'条关系','link')}</span>
        {view.year && <p>{view.year} {ui('年')}</p>}
        {!list && <small>{ui('拖动画布平移 · 滚轮缩放')}</small>}
      </div>
    </nav>
    <div className="board">
      {!navigation && <button className="open-nav" title={ui('展开导航')} aria-label={ui('展开导航')} onClick={() => showNavigation(true)}><PanelLeftOpen size={19}/></button>}
      {!open && <button className="open-detail" title={ui('人物档案')} aria-label={ui('打开人物档案')} onClick={() => setOpen(true)}><PanelRightOpen size={19}/></button>}
    {error && !editor && !avatar && <p role="alert">{ui(error)}</p>}
      {(tree.truncated || (tree.more && view.limit === '999')) && <p role="status">{ui('部分路径未展开，请缩小范围。')}</p>}
      <Diagram tree={visible} branches={branches} controls={controls} toggle={fold} busy={busy}
        selected={selected} select={select} list={list} locate={locate}/>
    </div>
      <aside className={open ? 'opened' : ''} ref={panel} tabIndex={-1} aria-label={ui('人物档案')} onKeyDown={event => {
        if (event.key === 'Escape') setOpen(false)
      }}>
        <div className="between"><h2>{ui('人物档案')}</h2>
          {tree.canEdit && <button className="plain" disabled={busy || !person} onClick={() => edit('edit')}><Pencil size={16}/>{ui('修改人物')}</button>}
          <button className="close plain" aria-label={ui('返回家族树')} onClick={() => setOpen(false)}><X size={20}/></button>
        </div>
        {person && detail ? <>
          <div className="profile"><Avatar person={person}/><div>
            <h2>{displayName(tree,person)}</h2>
            <p>{selected === tree.selfId && ui('本人 · ')}{selected === tree.center ? ui('当前中心') : descriptor(detail.paths) || ui('当前范围内没有可显示的路径')}</p>
            {tree.canEdit && <button className="plain portrait-action" disabled={busy} onClick={() => {clear();setAvatar(true)}}>
              {person.avatarId ? ui('更换头像') : ui('上传头像')}
            </button>}
          </div></div>
          {selected !== tree.center && <button className="wide" disabled={busy} onClick={() => update({center:selected})}><Crosshair size={17}/>{ui('设为中心')}</button>}
          <button className="wide" onClick={() => setMemory('profile')}><BookOpen size={17}/>{ui('人物资料与经历')}</button>
          {tree.canEdit && <button className="wide primary" onClick={() => edit('add')} disabled={busy}><UserRoundPlus size={18}/>{ui('添加亲属')}</button>}
          {!!detail.paths.length && <h3>{ui('从')}{center.name}{ui('出发')}</h3>}
          {detail.paths.map(path => <div key={path.edges.join()} className="path">
            <div className="between"><b>{ui(pathNames[path.kind])} · {kinship(path.label)}</b>
              {tree.canEdit && <button className="plain" onClick={() => edit({path})}>{ui('习惯称呼')}</button>}
            </div>
            <p>{center.name} → {path.chain.map((term,index) => {
              const item = tree.people.find(entry => entry.id === path.steps[index])
              return kinship(term) + (item ? ui('（')+displayName(tree,item)+ui('）') : '')
            }).join(' → ')}</p>
          </div>)}
          {detail.truncated && <p>{ui('部分路径未展开，请缩小范围。')}</p>}
          <h3>{ui('直接关系')}{view.year && ' · '+view.year+ui(' 年')}</h3>
          {!detail.relations.length && <p>{ui('暂无可显示的直接关系。')}</p>}
          {detail.relations.map(({edge,person:other}) => <div className="direct" key={edge.id}>
            <button className="relative" onClick={() => select(other.id)}>
              <small>{edge.kind === 'partner' ? edge.remarried ? ui('再婚伴侣') : ui('伴侣') : (edge.kind === 'parent' ? '' : ui(edgeNames[edge.kind])+(locale==='en'?' ':'')) + (edge.source === selected ? ui('子女') : ui('家长'))}</small>
              <b>{displayName(tree,other)}</b><ChevronRight size={17}/>
            </button>
            <div className="between"><small>{edge.startYear ?? ui('起年未知')} {ui('至')} {edge.endYear ?? ui('今')}</small>
              {tree.canEdit && <button className="plain" onClick={() => edit({edge})}>{ui('修改关系')}</button>}
            </div>
            {edge.evidence && <p>{ui('依据 ·')} {edge.evidence}</p>}{edge.endReason && <p>{ui('结束原因 ·')} {edge.endReason}</p>}
          </div>)}
        </> : <p>{failed ? ui('无法读取档案，请刷新后重试。') : ui('正在读取…')}</p>}
      </aside>
    {editor && person && <Editor {...props} person={person} cancel={() => edit(null)} mode={editor} year={view.year}/>}
    {avatar && person && <AvatarEditor {...props} person={person} close={() => {clear();setAvatar(false)}}/>}
    {managing && <Stewardship admin={tree.canEdit} close={()=>setManaging(false)}/>}
    {collaborate && <Collaboration admin={tree.canEdit} selected={selected} close={()=>{
      setCollaborate(false)
      run(async ()=>navigate('?'+new URLSearchParams(view)))
    }}/>}
    {memory && <Memories branch={visible.people.map(item=>item.id)} initial={memory} person={memory==='profile'?selected:''} canEdit={tree.canEdit} close={() => setMemory(undefined)}/>}
  </main>
}
