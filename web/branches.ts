import { cardHeight, cardWidth, type Tree } from '../shared/model.js'

export function branchView(tree:Tree, folded:readonly string[]) {
  const {points,wires} = tree.drawing
  const parents = new Map<string,string[]>()
  for (const edge of tree.edges) {
    if (edge.kind !== 'parent') continue
    if (!parents.has(edge.target)) parents.set(edge.target,[])
    parents.get(edge.target)!.push(edge.source)
  }
  const groups = new Map<string,number[]>()
  const adjacency = new Map<string,{id:string;key:string}[]>()
  const keys = tree.edges.map((edge,index) => {
    const key = edge.kind === 'parent' ? parents.get(edge.target)!.toSorted().join(',') : edge.id
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(index)
    if (!adjacency.has(edge.source)) adjacency.set(edge.source,[])
    if (!adjacency.has(edge.target)) adjacency.set(edge.target,[])
    adjacency.get(edge.source)!.push({id:edge.target,key})
    adjacency.get(edge.target)!.push({id:edge.source,key})
    return key
  })
  const closed = new Set(folded)
  function reachable(skip?:string) {
    const reached = new Set([tree.center!])
    for (const id of reached) {
      for (const next of adjacency.get(id) ?? []) {
        if (next.key !== skip && !closed.has(next.key)) reached.add(next.id)
      }
    }
    return reached
  }
  const shown = reachable()
  const controls = []
  for (const [key,indices] of groups) {
    const collapsed = closed.has(key)
    const remaining = collapsed ? shown : reachable(key)
    if (!collapsed && remaining.size === shown.size) continue
    const anchors = new Set<string>()
    for (const index of indices) {
      const {source,target,kind} = tree.edges[index]
      if (remaining.has(source) === remaining.has(target)) continue
      const fromParent = remaining.has(source)
      const anchor = fromParent ? source : target
      if (anchors.has(anchor)) continue
      anchors.add(anchor)
      const start = points[anchor]
      const end = points[fromParent ? target : source]
      const wire = wires[index]
      const horizontal = kind === 'partner' && start.top === wire.top && end.top === start.top
      const joint = fromParent ? wire.joint ?? start.left : start.left
      const offset = Math.abs(joint-start.left) < cardWidth/2 ? joint-start.left : 0
      const left = horizontal ? Math.sign(end.left-start.left)*cardWidth/2 : offset
      const top = horizontal ? 0 : (wire.label === '跨代婚配' || wire.top > start.top ? 1 : -1)*cardHeight/2
      const direction = horizontal ? '伴侣' : top < 0 ? '上方' : '下方'
      controls.push({key,left,top,collapsed,direction,anchor,diameter:56})
    }
  }
  for (const control of controls) {
    for (const other of controls) {
      if (control === other || control.anchor !== other.anchor) continue
      const distance = Math.hypot(control.left-other.left,control.top-other.top)
      if (distance > 0) control.diameter = Math.min(control.diameter,distance)
    }
  }
  const keep = (index:number) => !closed.has(keys[index]) && shown.has(tree.edges[index].source) && shown.has(tree.edges[index].target)
  const branches = [...groups.values()].map(indices => indices.filter(keep).map(index => wires[index])).filter(group => group.length)
  const visible = !closed.size ? tree : {
    ...tree,people:tree.people.filter(person => shown.has(person.id)),edges:tree.edges.filter((_,index) => keep(index)),
    drawing:{...tree.drawing,wires:wires.filter((_,index) => keep(index)),
      points:Object.fromEntries(Object.entries(points).filter(([id]) => shown.has(id)))}
  }
  return {visible,branches,controls}
}
