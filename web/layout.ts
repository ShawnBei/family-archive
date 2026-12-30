import type { Person, KinPath } from '../shared/model.js'

export function descriptor(paths: KinPath[]) {
  return [...new Set(paths.flatMap(path => path.custom ? [path.custom,path.label] : [path.label]))].join(' · ')
}

export function displayName(tree: {people: Person[]}, person: Person) {
  const same = tree.people.filter(item => item.name === person.name)
  const index = same.findIndex(item => item.id === person.id)
  return same.length > 1 && index >= 0 ? person.name + ' #' + (index+1) : person.name
}
