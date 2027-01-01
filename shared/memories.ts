export const eventNames = {
  birth:'出生', death:'去世', relocation:'迁居', work:'工作', residence:'现居',
  study:'求学', visit:'探亲', marriage:'婚姻', gathering:'聚会', story:'口述', other:'其他'
}
export const precisions = {year:'年份',approx:'约年',range:'区间',day:'完整日期',unknown:'年代待考'}
export const sources = {oral:'家人口述',book:'老谱',document:'文书',photo:'照片',other:'其他'}
export const publicFields = {aliases:'别名',nickname:'乳名',generation:'字辈',rank:'排行',ancestry:'祖籍',bio:'简传'}
export const privateFields = {address:'详细地址',health:'健康情况',cause:'死因',notes:'私密备注'}
export type Profile = {
  fields:Record<keyof typeof publicFields,string>
  sensitive?:Record<keyof typeof privateFields,string>
  shared:boolean
}
export type Actor = {personId:string;role:string;restricted:boolean}
export type Entry = {
  kind:keyof typeof eventNames; precision:keyof typeof precisions; lunar:boolean
  startYear:number|null;endYear:number|null;dateText:string
  origin:string;city:string;unlocated:boolean
  story:string;sourceType:keyof typeof sources;source:string;alternative:string
  actors:Actor[];shared:boolean
}
export type Photo = {personId:string|null;eventId:string|null;caption:string;source:string;shared:boolean}
type Saved = {id:string;version:number}
export type Album = {
  people:{id:string;name:string}[]
  profiles:(Profile & Saved)[]
  events:(Entry & Saved)[]
  photos:(Photo & Saved)[]
}
export type Recipient = {id:string;login:string}
export function eventDate(entry:Entry, locale = 'zh-CN') {
  if (entry.precision === 'unknown') return locale === 'en' ? 'Unknown date' : '年代待考'
  if (locale === 'en') {
    const date = entry.precision === 'range' ? entry.startYear+'–'+entry.endYear
      : entry.precision === 'approx' ? 'Around '+entry.startYear
      : entry.precision === 'day' ? entry.dateText : String(entry.startYear)
    return (entry.lunar ? 'Lunar calendar · ' : '') + date
  }
  const year = entry.startYear+' 年'
  const date = entry.precision === 'range' ? entry.startYear+'–'+entry.endYear+' 年'
    : entry.precision === 'approx' ? '约 '+year : entry.precision === 'day' ? entry.dateText : year
  return (entry.lunar ? '农历 ' : '') + date
}
