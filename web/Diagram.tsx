import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Maximize, Minus, Plus, Scan } from 'lucide-react'
import { cardWidth, cardHeight, type Person, type Tree } from '../shared/model.js'
import { descriptor, displayName } from './layout.js'

export function Avatar({ person }: { person: Person }) {
  return <span aria-hidden="true" className={'avatar ' + (person.gender ?? '')}>{Array.from(person.name)[0]}</span>
}

type Viewport = {left:number; top:number; scale:number}
type DiagramProps = {
  tree: Tree; selected:string; select:(id:string)=>void; list:boolean
  locate?: {id:string}
}
const minScale = .2
const maxScale = 2.5

function zoomAt(previous:Viewport, scale:number, left:number, top:number) {
  const next = Math.max(minScale,Math.min(maxScale,scale))
  const ratio = next/previous.scale
  return {left:left-(left-previous.left)*ratio,top:top-(top-previous.top)*ratio,scale:next}
}

export function Diagram({tree,selected,select,list,locate}: DiagramProps) {
  const {width,height,points,wires} = tree.drawing
  const branches = useMemo(() => {
    const parents = new Map<string,string[]>()
    const groups = new Map<string,typeof wires>()
    for (const edge of tree.edges) {
      if (edge.kind !== 'parent') continue
      if (!parents.has(edge.target)) parents.set(edge.target,[])
      parents.get(edge.target)!.push(edge.source)
    }
    tree.edges.forEach((edge,index) => {
      const key = edge.kind === 'parent' ? parents.get(edge.target)!.toSorted().join(',') : edge.id
      if (!groups.has(key)) groups.set(key,[])
      groups.get(key)!.push(wires[index])
    })
    return [...groups.values()]
  },[tree])
  const canvas = useRef<HTMLElement>(null)
  const drag = useRef<{id:number;left:number;top:number;view:Viewport} | null>(null)
  const moved = useRef(false)
  const [view,setView] = useState<Viewport>({left:0,top:0,scale:1})
  function fit(initial=false) {
    const area = canvas.current!
    const positions = Object.values(points)
    const columns = positions.map(point => point.left)
    const rows = positions.map(point => point.top)
    const left = Math.min(...columns)
    const right = Math.max(...columns)
    const top = Math.min(...rows)
    const bottom = Math.max(...rows)
    const scale = Math.max(initial ? .55 : minScale,Math.min(1,
      (area.clientWidth-40)/(right-left+cardWidth),(area.clientHeight-120)/(bottom-top+cardHeight)))
    const center = points[tree.center!]
    const wide = (right-left+cardWidth)*scale > area.clientWidth
    const tall = (bottom-top+cardHeight)*scale > area.clientHeight
    setView({scale,left:area.clientWidth/2-(wide ? center.left : (left+right)/2)*scale,
      top:area.clientHeight/2-(tall ? center.top : (top+bottom)/2)*scale})
  }
  function focusPerson(id:string) {
    const area = canvas.current!
    const point = points[id]
    if (point) setView(previous => ({...previous,
      left:area.clientWidth/2-point.left*previous.scale,top:area.clientHeight/2-point.top*previous.scale}))
  }
  function zoom(scale:number) {
    const area = canvas.current!
    setView(previous => zoomAt(previous,scale,area.clientWidth/2,area.clientHeight/2))
  }
  useLayoutEffect(() => { fit(true) },[])
  useLayoutEffect(() => {
    if (locate && !list) focusPerson(locate.id)
  },[locate])
  useLayoutEffect(() => {
    const area = canvas.current!
    area.scrollTop = 0
    if (list) return
    function wheel(event:WheelEvent) {
      event.preventDefault()
      const bounds = area.getBoundingClientRect()
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.clientHeight : 1)
      const multiplier = Math.exp(-Math.max(-200,Math.min(200,delta))*.0016)
      setView(previous => zoomAt(previous,previous.scale*multiplier,event.clientX-bounds.left,event.clientY-bounds.top))
    }
    area.addEventListener('wheel',wheel,{passive:false})
    return () => area.removeEventListener('wheel',wheel)
  },[list])
  const people = list ? tree.people.toSorted((left,right) => left.level-right.level) : tree.people
  return <>
    <section className={'canvas'+(list ? ' text-list' : '')} aria-label="家族树" ref={canvas}
      onPointerDown={event => {
        moved.current = false
        if (list || !event.isPrimary || event.button !== 0) return
        drag.current = {id:event.pointerId,left:event.clientX,top:event.clientY,view}
      }}
      onPointerMove={event => {
        const start = drag.current
        if (!start || start.id !== event.pointerId || !(event.buttons & 1)) return
        const deltaLeft = event.clientX-start.left
        const deltaTop = event.clientY-start.top
        if (!moved.current && Math.hypot(deltaLeft,deltaTop)<4) return
        if (!moved.current) event.currentTarget.setPointerCapture(event.pointerId)
        moved.current = true
        setView({...start.view,left:start.view.left+deltaLeft,top:start.view.top+deltaTop})
      }}
      onPointerUp={() => {drag.current=null}}
      onPointerCancel={() => {drag.current=null}}
      onClickCapture={event => { if (moved.current && event.detail>0) event.stopPropagation() }}>
      <div className={list ? '' : 'diagram'} style={list ? {} : {width,height,
        transform:`translate(${view.left}px,${view.top}px) scale(${view.scale})`}}>
        {!list && <svg width={width} height={height} aria-hidden="true">
          {branches.map(branch => <g key={branch[0].id}>
            <path className="clearance" d={branch.map(wire => wire.path).join(' ')}/>
            {branch.map(wire => <path key={wire.id} d={wire.path} className={wire.kind}/>)}
          </g>)}
          {wires.map(wire => wire.label && <text key={wire.id} x={wire.left} y={wire.top}>{wire.label}</text>)}
        </svg>}
        {people.map(person => {
          const center = tree.center === person.id
          const label = center ? (tree.selfId === person.id ? '本人' : '当前视角') : descriptor(person.paths) || '路径成员'
          return <button key={person.id} className={list ? 'row' : 'card'} aria-pressed={person.id === selected}
            title={displayName(tree,person)+' · '+label} onClick={() => select(person.id)}
            onFocus={event => {
              if (list || !event.currentTarget.matches(':focus-visible')) return
              const card = event.currentTarget.getBoundingClientRect()
              const area = canvas.current!.getBoundingClientRect()
              if (card.left<area.left || card.right>area.right || card.top<area.top || card.bottom>area.bottom) focusPerson(person.id)
            }}
            style={list ? {} : {...points[person.id],width:cardWidth,height:cardHeight}}>
            {center && <span className="center">中心</span>}
            <Avatar person={person}/>
            <span className="identity"><b>{displayName(tree,person)}</b><small>{label}</small></span>
          </button>
        })}
      </div>
    </section>
    {!list && <div className="zoom">
      <button title="定位中心人物" aria-label="定位中心人物" onClick={() => focusPerson(tree.center!)}><Scan size={17}/></button>
      <button title="显示全图" aria-label="显示全图" onClick={() => fit()}><Maximize size={17}/></button>
      <button aria-label="缩小" disabled={view.scale<=minScale} onClick={() => zoom(view.scale-.1)}><Minus size={16}/></button>
      <button aria-label="还原缩放" onClick={() => zoom(1)}>{Math.round(view.scale*100)}%</button>
      <button aria-label="放大" disabled={view.scale>=maxScale} onClick={() => zoom(view.scale+.1)}><Plus size={16}/></button>
    </div>}
  </>
}
