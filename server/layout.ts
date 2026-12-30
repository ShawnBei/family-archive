import type { Edge, Person, Drawing } from '../shared/model.js'
import { cardWidth } from '../shared/model.js'

type Node = {id:string; level:number}
const spacing = cardWidth + 38
const rowHeight = 178

type Point = {left:number; top:number}

function placeRow(row: Node[], targets: Map<string,number>, top: number, points: Map<string,Point>) {
  const blocks: {start:number; count:number; offset:number}[] = []
  row.forEach((person,index) => {
    const block = {start:index,count:1,offset:targets.get(person.id)! - index*spacing}
    while (blocks.length && blocks.at(-1)!.offset > block.offset) {
      const previous = blocks.pop()!
      block.start = previous.start
      block.offset = (previous.offset*previous.count + block.offset*block.count)/(previous.count+block.count)
      block.count += previous.count
    }
    blocks.push(block)
  })
  for (const {start,count,offset} of blocks) {
    for (let index = start; index < start+count; index++) {
      points.set(row[index].id,{left:Math.round(offset) + index*spacing,top})
    }
  }
}

function midpoint(values: number[]) {
  return (Math.min(...values) + Math.max(...values))/2
}

function positionRows(rows: Map<number,Node[]>, links: Edge[], partners: Edge[], first: number) {
  const parents = new Map<string,string[]>()
  const children = new Map<string,string[]>()
  for (const {source,target} of links) {
    if (!parents.has(target)) parents.set(target,[])
    if (!children.has(source)) children.set(source,[])
    parents.get(target)!.push(source)
    children.get(source)!.push(target)
  }
  const points = new Map<string,Point>()
  const levels = [...rows.keys()].sort((left,right) => left-right)
  const groups = new Map<string,Set<string>>()
  const join = (left:string,right:string) => {
    const firstGroup = groups.get(left) ?? new Set([left])
    const secondGroup = groups.get(right) ?? new Set([right])
    if (firstGroup === secondGroup) return
    const [large,small] = firstGroup.size >= secondGroup.size ? [firstGroup,secondGroup] : [secondGroup,firstGroup]
    for (const id of small) {
      large.add(id)
      groups.set(id,large)
    }
    groups.set(left,large)
    groups.set(right,large)
  }
  for (const family of parents.values()) for (const id of family.slice(1)) join(family[0],id)
  for (const {source,target} of partners) join(source,target)

  for (const level of levels) {
    const row = rows.get(level)!
    const targets = new Map<string,number>()
    const rowGroups = new Map<Set<string>,Node[]>()
    for (const person of row) {
      const group = groups.get(person.id) ?? new Set([person.id])
      if (!rowGroups.has(group)) rowGroups.set(group,[])
      rowGroups.get(group)!.push(person)
    }
    const blocks: {members:Node[]; anchor:number}[] = []
    for (const members of rowGroups.values()) {
      const anchors = new Map<string,number>()
      for (const member of members) {
        const family = parents.get(member.id)
        if (family) anchors.set(member.id,midpoint(family.map(id => points.get(id)!.left)))
      }
      const anchor = anchors.size ? midpoint([...anchors.values()]) : Infinity
      members.sort((left,right) => (anchors.get(left.id) ?? anchor) - (anchors.get(right.id) ?? anchor))
      blocks.push({members,anchor})
    }
    row.length = 0
    for (const block of blocks.sort((left,right) => left.anchor-right.anchor)) row.push(...block.members)
    row.forEach(({id},index) => targets.set(id,index*spacing))
    placeRow(row,targets,(level-first+.5)*rowHeight,points)
  }
  for (const level of levels.toReversed()) {
    const row = rows.get(level)!
    const targets = new Map<string,number>()
    for (const {id} of row) {
      const family = children.get(id)
      targets.set(id,family ? midpoint(family.map(child => points.get(child)!.left)) : points.get(id)!.left)
    }
    placeRow(row,targets,(level-first+.5)*rowHeight,points)
  }
  for (const level of levels.slice(1)) {
    const row = rows.get(level)!
    const targets = new Map<string,number>()
    for (const {id} of row) {
      const family = parents.get(id)
      const anchor = family && !children.has(id) && !groups.has(id)
        ? midpoint(family.map(parent => points.get(parent)!.left)) : points.get(id)!.left
      targets.set(id,anchor)
    }
    placeRow(row,targets,(level-first+.5)*rowHeight,points)
  }
  return {points,parents}
}

function familyRoutes(links: Edge[], parents: Map<string,string[]>, points: Map<string,Point>) {
  const families = new Map<string,Edge[]>()
  for (const edge of links) {
    const key = parents.get(edge.target)!.toSorted().join(',')
    if (!families.has(key)) families.set(key,[])
    families.get(key)!.push(edge)
  }
  const routes = new Map<string,{bend:number; port:number}>()
  const ports = new Map<string,Edge[][]>()
  for (const family of families.values()) {
    for (const source of parents.get(family[0].target)!) {
      if (!ports.has(source)) ports.set(source,[])
      ports.get(source)!.push(family)
    }
  }
  const childCenter = (family: Edge[]) => midpoint(family.map(edge => points.get(edge.target)!.left))
  for (const groups of ports.values()) groups.sort((left,right) => childCenter(left)-childCenter(right))
  const bands = new Map<number,{left:number; right:number; links:Edge[]}[]>()
  for (const family of families.values()) {
    const top = points.get(family[0].source)!.top
    const columns = family.flatMap(edge => [points.get(edge.source)!.left,points.get(edge.target)!.left])
    if (!bands.has(top)) bands.set(top,[])
    bands.get(top)!.push({left:Math.min(...columns),right:Math.max(...columns),links:family})
  }
  for (const [top,band] of bands) {
    const ends: number[] = []
    const lanes = band.sort((left,right) => left.left-right.left).map(family => {
      let lane = ends.findIndex(end => end+12 < family.left)
      if (lane === -1) lane = ends.length
      ends[lane] = family.right
      return lane
    })
    const gap = Math.min(18,54/Math.max(1,ends.length-1))
    band.forEach((family,index) => {
      const bend = top + rowHeight/2 + (lanes[index] - (ends.length-1)/2)*gap
      for (const edge of family.links) {
        const groups = ports.get(edge.source)!
        const port = (groups.indexOf(family.links) - (groups.length-1)/2)*Math.min(24,120/groups.length)
        routes.set(edge.id,{bend,port})
      }
    })
  }
  return routes
}

function generations(people:Person[], edges:Edge[]) {
  const adjacency = new Map(people.map(person => [person.id,[] as {id:string; delta:number; birth:boolean}[]]))
  for (const edge of edges) {
    const delta = edge.kind === 'partner' ? 0 : 1
    const birth = edge.kind === 'parent'
    adjacency.get(edge.source)!.push({id:edge.target,delta,birth})
    adjacency.get(edge.target)!.push({id:edge.source,delta:-delta,birth})
  }
  const levels = new Map<string,number>()
  for (const person of people) {
    if (levels.has(person.id)) continue
    const seeds = [{id:person.id,level:0}]
    for (const seed of seeds) {
      if (levels.has(seed.id)) continue
      levels.set(seed.id,seed.level)
      const queue = [seed.id]
      for (const id of queue) {
        for (const link of adjacency.get(id)!) {
          if (levels.has(link.id)) continue
          const level = levels.get(id)!+link.delta
          if (!link.birth) seeds.push({id:link.id,level})
          else {
            levels.set(link.id,level)
            queue.push(link.id)
          }
        }
      }
    }
  }
  return people.map(person => ({id:person.id,level:levels.get(person.id)!}))
}

export function layout(people:Person[], edges:Edge[], visible: {people:Person[];edges:Edge[]}): Drawing {
  if (!visible.people.length) return {width:0,height:0,points:{},wires:[]}
  const tree = {people:generations(people,edges),edges}
  const rows = new Map<number,Node[]>()
  for (const person of tree.people) {
    if (!rows.has(person.level)) rows.set(person.level,[])
    rows.get(person.level)!.push(person)
  }
  const first = Math.min(...rows.keys())
  const levels = new Map(tree.people.map(person => [person.id,person.level]))
  const cross = tree.edges.filter(edge => edge.kind === 'partner' && levels.get(edge.source) !== levels.get(edge.target))
  const links = tree.edges.filter(edge => edge.kind === 'parent' && levels.get(edge.target) === levels.get(edge.source)!+1)
  const partners = tree.edges.filter(edge => edge.kind === 'partner' && levels.get(edge.source) === levels.get(edge.target))
  const {points,parents} = positionRows(rows,links,partners,first)
  const columns = [...points.values()].map(point => point.left)
  const minimum = Math.min(...columns)
  const width = Math.max(...columns) - minimum + spacing + cross.length*72
  for (const point of points.values()) point.left += spacing/2 - minimum
  const routes = familyRoutes(links,parents,points)
  const height = (Math.max(...rows.keys()) - first + 1) * rowHeight
  const wires = visible.edges.map(edge => {
    const start = points.get(edge.source)!
    const end = points.get(edge.target)!
    let path: string
    let joint: number | undefined
    let label = ''
    let left = (start.left+end.left)/2
    const route = routes.get(edge.id)
    let top = route?.bend ?? (start.top+end.top)/2
    if (edge.kind === 'partner') {
      if (start.top !== end.top) {
        label = '跨代婚配'
        const lane = cross.indexOf(edge)
        left = width - 36 - lane*72
        const offset = 52 + lane%4*7
        const from = start.top + offset
        const to = end.top + offset
        top = (from+to)/2
        path = `M${start.left} ${start.top}V${from-8}q0 8 8 8H${left-12}Q${left} ${from} ${left} ${from+Math.sign(to-from)*12}V${to}H${end.left}V${end.top}`
      } else if (Math.abs(start.left-end.left) === spacing) {
        path = `M${start.left} ${top}H${end.left}`
      } else {
        top -= 68
        path = `M${start.left} ${start.top}V${top}H${end.left}V${end.top}`
      }
    } else {
      label = edge.kind === 'step' ? '继亲' : edge.kind === 'adoptive' ? '收养' : ''
      if (start.top === end.top) top -= 66
      else if (label) top += edge.kind === 'step' ? 16 : -14
      const partner = visible.edges.find(item => item.kind === 'partner' &&
        (item.source === edge.source || item.target === edge.source) &&
        visible.edges.some(link => link.kind === 'parent' && link.target === edge.target &&
          link.source === (item.source === edge.source ? item.target : item.source)))
      const other = partner && points.get(partner.source === edge.source ? partner.target : partner.source)
      joint = edge.kind === 'parent' && other?.top === start.top && Math.abs(other.left-start.left) === spacing
        ? (start.left+other.left)/2 : start.left + (route?.port ?? 0)
      if (Math.abs(start.top-end.top)>rowHeight) {
        const side = start.left + spacing/2
        path = `M${joint} ${start.top}V${start.top+80}H${side}V${end.top-80}H${end.left}V${end.top}`
      } else path = `M${joint} ${start.top}V${top}H${end.left}V${end.top}`
    }
    return { id:edge.id,kind:edge.kind,path,label,left,top,joint }
  })
  return { width,height,points:Object.fromEntries(visible.people.map(person => [person.id,points.get(person.id)!])),wires }
}
