import { englishKinship, translate } from '../shared/english.js'
import { eventDate as formatDate, type Entry } from '../shared/memories.js'

const storageKey = 'family-tree.language'
export let locale: 'en' | 'zh-CN' = 'zh-CN'
try {
  if (localStorage.getItem(storageKey) === 'en') locale = 'en'
} catch {}

export function translateUI(text: string) {
  return locale === 'en' ? translate(text) : text
}

export function countLabel(count: number, chinese: string, singular: string) {
  return count+' '+(locale === 'en' && count === 1 ? singular : translateUI(chinese))
}

export function kinship(term: string) {
  return locale === 'en' ? englishKinship(term) : term
}

export function eventDate(entry: Entry) {
  return formatDate(entry, locale)
}

function updateDocument() {
  document.documentElement.lang = locale
  document.title = translateUI('家族档案')
}
updateDocument()

export function toggleLanguage() {
  locale = locale === 'en' ? 'zh-CN' : 'en'
  try { localStorage.setItem(storageKey, locale) } catch {}
  updateDocument()
  return locale
}
