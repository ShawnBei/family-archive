import type { Edge, KinPath, Member, Person, Scope } from '../shared/model.js'

type Step = { edge: Edge; person: Person; direction: 'up' | 'down' | 'across' }
type Path = { id: string; route: Step[]; level: number }
export type Label = { edges: string[]; label: string; version: number }

function gender(person: Person, male: string, female: string, unknown: string) {
  return person.gender === 'male' ? male : person.gender === 'female' ? female : unknown
}

function term({edge,person,direction}: Step) {
  if (direction === 'across') return gender(person,'丈夫','妻子','伴侣')
  const prefix = edge.kind === 'adoptive' ? '养' : edge.kind === 'step' ? '继' : ''
  if (direction === 'down') return prefix + gender(person,'儿子','女儿','子女')
  return prefix ? prefix + gender(person,'父','母','家长') : gender(person,'爸爸','妈妈','家长')
}

function blood(route: Step[]): string {
  const pattern = route.map(step => step.direction === 'up' ? 'U' : 'D').join('')
  const first = route[0].person
  const last = route.at(-1)!.person
  switch (pattern) {
    case 'UU':
      return gender(first,gender(last,'爷爷','奶奶','祖辈'),gender(last,'外公','外婆','外祖辈'),term(route[0])+'的'+term(route[1]))
    case 'DD':
      if (first.gender) return gender(first,'','外','') + gender(last,'孙子','孙女','孙辈')
      break
    case 'UD': return gender(last,'兄弟','姐妹','兄弟姐妹')
    case 'UUD':
      if (first.gender === 'female') return gender(last,'舅舅','姨妈','妈妈的兄弟姐妹')
      if (first.gender === 'male') return gender(last,'伯父或叔叔','姑姑','爸爸的兄弟姐妹')
      return '家长的' + blood(route.slice(1))
    case 'UDD':
      if (route[1].person.gender === 'female') return gender(last,'外甥','外甥女','姐妹的子女')
      if (route[1].person.gender === 'male') return gender(last,'侄子','侄女','兄弟的子女')
      break
  }
  if (pattern.endsWith('UUD') && route.length > 3)
    return route.slice(0,-3).map(term).join('的') + '的' + blood(route.slice(-3))
  if (pattern.includes('UD') && pattern.endsWith('D'))
    return blood(route.slice(0,-1)) + '的' + term(route.at(-1)!)
  return route.map(term).join('的')
}

function describe(route: Step[], labels: Map<string,Label>): KinPath {
  const edges = route.map(step => step.edge.id)
  const steps = route.map(step => step.person.id)
  const chain = route.map(term)
  const custom = labels.get(edges.join())
  const partner = route.findIndex(step => step.direction === 'across')
  const care = route.find(step => step.edge.kind === 'adoptive' || step.edge.kind === 'step')
  const kind = partner >= 0 ? (route.length === 1 ? 'partner' : 'affinity')
    : care?.edge.kind === 'adoptive' ? 'adoptive' : care ? 'step' : 'blood'
  let label = kind === 'blood' ? blood(route) : chain.join('的')
  if (partner === 0 && route.length === 2 && route[1].direction === 'up' && !care) {
    const parent = route[1].person
    label = gender(route[0].person,gender(parent,'公公','婆婆',label),gender(parent,'岳父','岳母',label),label)
  }
  if (partner === 1 && route.length === 2 && route[0].direction === 'down' && !care)
    label = gender(route[1].person,'女婿','儿媳',label)
  return {kind,label,steps,edges,chain,custom:custom?.label || undefined,labelVersion:custom?.version}
}

export function explore(people: Person[], edges: Edge[], labels: Label[], center: string,
  scope: Scope, up: number, down: number, folded: Set<string>, limit: number) {
  const byId = new Map(people.map(person => [person.id,person]))
  const names = new Map(labels.map(label => [label.edges.join(),label]))
  const links = new Map<string,Step[]>(people.map(person => [person.id,[]]))
  for (const edge of edges) {
    const across = edge.kind === 'partner'
    links.get(edge.source)!.push({edge,person:byId.get(edge.target)!,direction:across ? 'across' : 'down'})
    links.get(edge.target)!.push({edge,person:byId.get(edge.source)!,direction:across ? 'across' : 'up'})
  }
  const levels = new Map<string,number>([[center,0]])
  const generations = [{id:center,descending:false,level:0}]
  const ancestors = new Set([center])
  const descendants = new Set([center])
  for (const {id,descending,level} of generations) {
    for (const {edge,person,direction} of links.get(id)!) {
      if (edge.kind !== 'parent' || (descending && direction === 'up')) continue
      const visited = direction === 'up' ? ancestors : descendants
      if (visited.has(person.id)) continue
      visited.add(person.id)
      const nextLevel = level + (direction === 'up' ? -1 : 1)
      if (!levels.has(person.id)) levels.set(person.id,nextLevel)
      generations.push({id:person.id,descending:direction === 'down',level:nextLevel})
    }
  }
  const members = new Map<string,Member>([[center,{...byId.get(center)!,level:0,paths:[]}]])
  let truncated = false
  let more = false

  function search(mode: 'blood' | 'care' | 'marriage') {
    const queue: Path[] = [{id:center,route:[],level:0}]
    let budget = 16000
    for (const {id,route,level} of queue) {
      if (folded.has(id)) continue
      const previous = route.at(-1)
      for (const step of links.get(id)!) {
        const next = step.person.id
        if (next === center || route.some(item => item.person.id === next)) continue
        const partner = step.direction === 'across'
        if (mode === 'blood' && step.edge.kind !== 'parent') continue
        if (mode === 'care' && partner) continue
        if (mode === 'marriage' && partner && route.some(item => item.direction === 'across')) continue
        if (previous?.direction === 'down' && step.direction === 'up') continue
        if (previous && (partner || previous.direction === 'across')) {
          const adjacent = partner ? previous : step
          const before = route.at(-2)?.person.id ?? center
          if (links.get(before)!.some(link => link.person.id === next &&
            link.direction === adjacent.direction && link.edge.kind === adjacent.edge.kind)) continue
        }
        if (scope === 'lineal' && previous && previous.direction !== step.direction) continue
        const generation = levels.get(next) ?? level + (partner ? 0 : step.direction === 'up' ? -1 : 1)
        if (generation < -up || generation > down) continue
        if (--budget < 0) { truncated = true; return }
        if (route.length >= 12) { truncated = true; continue }
        const path = [...route,step]
        queue.push({id:next,route:path,level:generation})
        if (mode === 'care' && path.every(item => item.edge.kind === 'parent')) continue
        if (mode === 'marriage' && !path.some(item => item.direction === 'across')) continue
        if (!levels.has(next)) levels.set(next,generation)
        if (scope === 'affinity' && mode !== 'marriage') continue
        if (mode === 'marriage' && scope === 'affinity' && !members.has(next) &&
          members.size + path.filter(item => !members.has(item.person.id)).length > limit) { more = true; continue }
        const description = describe(path,names)
        const member = members.get(next) ?? {...step.person,level:levels.get(next)!,paths:[]}
        if (member.paths.filter(item => item.kind === description.kind).length >= 16) {
          truncated = true
          continue
        }
        if (!members.has(next) && members.size >= limit) { more = true; continue }
        if (scope === 'affinity') for (const item of path.slice(0,-1)) {
          if (!members.has(item.person.id)) members.set(item.person.id,{...item.person,level:levels.get(item.person.id)!,paths:[]})
        }
        member.paths.push(description)
        members.set(next,member)
      }
    }
  }
  search('blood')
  if (scope === 'all' || scope === 'affinity') {
    if (edges.some(edge => ['adoptive','step'].includes(edge.kind))) search('care')
    if (edges.some(edge => edge.kind === 'partner')) search('marriage')
  }
  const visible = new Set<string>()
  for (const member of members.values()) {
    member.paths.sort((left,right) => Number(!!right.custom)-Number(!!left.custom))
    for (const path of member.paths) {
      path.edges.forEach(id => visible.add(id))
    }
  }
  const displayed = edges.filter(edge => members.has(edge.source) && members.has(edge.target) &&
    (scope === 'all' || visible.has(edge.id) || (scope === 'blood' && edge.kind === 'parent')))
  return {people:[...members.values()],edges:displayed,truncated,more}
}
