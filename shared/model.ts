export const relationNames = {
  father: '父亲', mother: '母亲', parent: '家长', child: '子女', partner: '伴侣'
}
export type Relation = keyof typeof relationNames
export type Person = { id: string; name: string; gender: 'male' | 'female' | null; version: number; avatarId?: string | null }
export const edgeNames = { parent: '生育', partner: '婚配', adoptive: '收养', step: '继亲' }
export const scopes = { all: '全部可见', lineal: '直系', blood: '血亲', affinity: '姻亲' }
export type Scope = keyof typeof scopes
export type Edge = {
  id: string; kind: keyof typeof edgeNames; source: string; target: string; version: number
  startYear: number | null; endYear: number | null; endReason: string; evidence: string; private: boolean
  remarried?: boolean
}
export const pathNames = { blood: '血亲', partner: '婚配', adoptive: '收养', step: '继亲', affinity: '姻亲' }
export type KinPath = {
  kind: keyof typeof pathNames; label: string; steps: string[]; edges: string[]; chain: string[]
  custom?: string; labelVersion?: number
}
export type Member = Person & { level: number; paths: KinPath[] }
export const cardWidth = 176
export const cardHeight = 86
export type Drawing = {
  width:number; height:number; points:Record<string,{left:number;top:number}>
  wires:{id:string;kind:Edge['kind'];path:string;label:string;left:number;top:number;joint?:number}[]
}
export type Tree = {
  role:'admin'|'viewer'|'member'
  drawing: Drawing
  selfId: string | null; center: string | null; canEdit: boolean; people: Member[]; edges: Edge[]
  truncated: boolean; more: boolean
}
export type View = { center?: string; up?: string; down?: string; scope?: Scope; year?: string; limit?: string }
export type Detail = { person: Person; paths: KinPath[]; truncated: boolean; relations: {edge: Edge; person: Person}[] }
export type Session = { initialized: boolean; login: string | null }
