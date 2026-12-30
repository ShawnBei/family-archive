export const relationNames = {
  father: '父亲', mother: '母亲', parent: '家长', child: '子女', partner: '伴侣'
}
export type Relation = keyof typeof relationNames
export type Person = { id: string; name: string; gender: 'male' | 'female' | null; version: number }
export type Edge = { id: string; kind: 'parent' | 'partner'; source: string; target: string }
export type Tree = { selfId: string | null; people: Person[]; edges: Edge[] }
export type Session = { initialized: boolean; login: string | null }
