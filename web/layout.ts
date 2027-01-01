import { kinship } from './i18n.js'
import type { Person, KinPath } from '../shared/model.js'

export function descriptor(paths: KinPath[]) {
  return [...new Set(paths.flatMap(path => path.custom ? [path.custom,kinship(path.label)] : [kinship(path.label)]))].join(' · ')
}

export function displayName(tree: {people: Person[]}, person: Person) {
  const same = tree.people.filter(item => item.name === person.name)
  const index = same.findIndex(item => item.id === person.id)
  return same.length > 1 && index >= 0 ? person.name + ' #' + (index+1) : person.name
}
