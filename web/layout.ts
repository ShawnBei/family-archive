import type { Tree, Person } from '../shared/model.js'

export const cardWidth = 148
export const cardHeight = 78

export function layout(tree: Tree) {
  const levels = new Map<string, number>([[tree.selfId!,0]])
  const queue = [tree.selfId!]
  for (const id of queue) {
    const ordered = tree.edges.filter(edge => edge.source === id || edge.target === id)
      .sort((first,second) => first.kind.localeCompare(second.kind))
    for (const edge of ordered) {
      const forward = edge.source === id
      const other = forward ? edge.target : edge.source
      if (levels.has(other)) continue
      levels.set(other, levels.get(id)! + (edge.kind === 'partner' ? 0 : forward ? 1 : -1))
      queue.push(other)
    }
  }
  const rows = new Map<number,Person[]>()
  for (const person of tree.people) {
    const level = levels.get(person.id) ?? 0
    if (!rows.has(level)) rows.set(level,[])
    rows.get(level)!.push(person)
  }
  const first = Math.min(...rows.keys())
  const spacing = cardWidth + 44
  const width = Math.max(...Array.from(rows.values(), row => row.length)) * spacing
  const height = rows.size * 164
  const points = new Map<string, { left: number; top: number }>()
  for (const [level, people] of rows) {
    people.forEach((person, index) => points.set(person.id, {
      left: width / 2 + (index - (people.length - 1) / 2) * spacing,
      top: (level - first) * 164 + 82
    }))
  }
  const wires = tree.edges.map(edge => {
    const start = points.get(edge.source)!
    const end = points.get(edge.target)!
    let path: string
    if (edge.kind === 'partner') {
      const direct = Math.abs(start.left-end.left) === spacing && start.top === end.top
      const bend = Math.min(start.top,end.top) - 82
      path = direct ? `M${start.left} ${start.top}H${end.left}`
        : `M${start.left} ${start.top-32}C${start.left} ${bend} ${end.left} ${bend} ${end.left} ${end.top-32}`
    } else {
      const delta = Math.sign(end.left-start.left)*12
      const middle = (start.top+end.top)/2
      path = start.left === end.left ? `M${start.left} ${start.top}V${end.top}`
        : `M${start.left} ${start.top}V${middle-12}q0 12 ${delta} 12H${end.left-delta}q${delta} 0 ${delta} 12V${end.top}`
    }
    return { ...edge, path }
  })
  return { width, height, points, wires }
}

export function relatives(tree: Tree, id: string) {
  return tree.edges.flatMap(edge => {
    if (edge.source !== id && edge.target !== id) return []
    const forward = edge.source === id
    const person = tree.people.find(item => item.id === (forward ? edge.target : edge.source))!
    const label = edge.kind === 'partner' ? '伴侣' : forward ? '子女'
      : person.gender === 'male' ? '父亲' : person.gender === 'female' ? '母亲' : '家长'
    return [{ id: edge.id, person, label }]
  })
}

export function descriptor(tree: Tree, person: Person) {
  if (person.id === tree.selfId) return '我'
  const labels = relatives(tree,tree.selfId!).filter(item => item.person.id === person.id)
  return labels.map(item => item.label).join(' · ') || '家人'
}

export function displayName(tree: Tree, person: Person) {
  const same = tree.people.filter(item => item.name === person.name)
  return same.length > 1 ? person.name + ' #' + (same.indexOf(person)+1) : person.name
}
