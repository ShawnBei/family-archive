import type { Entry, Photo, Profile } from './memories.js'
import type { Person, Edge } from './model.js'

export const states = {draft:'草稿',submitted:'待审核',needs_info:'待补充',conflict:'有冲突',published:'已发布',withdrawn:'已撤回',rejected:'已拒绝',discarded:'已放弃'}
export const kinds = {person:'人物',relationship:'关系',event:'事件',photo:'照片',profile:'基本资料',label:'称谓'}
type Values = {
  person:Pick<Person,'name'|'gender'>
  relationship:Omit<Edge,'id'|'version'|'remarried'>
  event:Entry
  photo:Photo
  profile:Profile
  label:{label:string;speaker:string;subject:string;edges:string[]}
}
export type Kind = keyof Values
export type Value = Values[Kind]
export type Item = { [Key in Kind]:{type:Key;value:Values[Key]} }[Kind] & {
  id:string;base:number;before?:Value|null;latest?:Value|null;current?:number;currentId?:string
}
export type Group = {
  id:string;version:number;state:keyof typeof states;evidence:string;items:Item[];note:string
  unavailable?:boolean;author:string;mine:boolean;reviewer:string|null;updated:string;restored:boolean
}
export type History = {id:string;entityId:string;version:number;type:Kind;value:Value;before:Value|null;login:string;created:string;latest:number;author?:string;evidence?:string}
export type MemberInfo = {id:string;login:string;role:'viewer'|'member';people:string[];target:string|null;version:number}
export type Invitation = MemberInfo & {state:'pending'|'expired'|'conflict'|'accepted'|'revoked';expiresAt:string}
export type Directory = {members:(MemberInfo & {reviewVersion:number;reviewScope:string[]})[];invites:Invitation[]}
