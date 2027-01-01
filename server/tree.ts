import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { PoolClient } from 'pg'
import { relationNames, scopes, type Edge, type Person, type Relation, type Tree, type View } from '../shared/model.js'
import { explore, type Label } from './kinship.js'
import { layout } from './layout.js'
import { digest, identify, type Identity } from './auth.js'
import { transaction, missing, Problem } from './db.js'

type Change = (client: PoolClient, identity: Identity) => Promise<string | {id:string;status:number}>

export async function access<Result>(request: FastifyRequest, work: (client: PoolClient, identity: Identity) => Promise<Result>, allowMember=false) {
  return transaction(async client => {
    const identity = await identify(client, request)
    if (!identity) throw new Problem(401, '请重新登录。')
    const { archiveId, accountId } = identity
    const writing = !['GET','HEAD'].includes(request.method)
    await client.query('SELECT FROM archive WHERE id=$1 FOR ' + (writing ? 'UPDATE' : 'SHARE'), [archiveId])
    const member = await identify(client,request)
    if (!member || member.accountId!==accountId) throw new Problem(401,'请重新登录。')
    await client.query("SELECT set_config('family.archive_id',$1,true), set_config('family.account_id',$2,true)", [archiveId,accountId])
    if (writing && !member.canEdit && !(allowMember && member.role==='member')) throw new Problem(403,'此账号无权执行此操作。')
    return work(client, member)
  })
}

export async function change(request: FastifyRequest, write: Change, allowMember=false) {
  const result = await access(request, async (client, identity) => {
    const key = request.headers['idempotency-key']
    const body = Buffer.isBuffer(request.body) ? digest(request.body) : request.body
    const hash = digest(JSON.stringify([request.method,request.url,request.headers['if-match'],body]))
    const params = [identity.archiveId, identity.accountId, key]
    const prior = await client.query(`
      SELECT digest, result_id, status FROM write_request WHERE archive_id=$1 AND account_id=$2 AND request_key=$3`, params)
    if (prior.rowCount) {
      if (prior.rows[0].digest !== hash) throw new Problem(409, '请求已更改，请重新提交。')
      return {id:prior.rows[0].result_id,status:prior.rows[0].status}
    }
    const outcome = await write(client, identity)
    const {id,status} = typeof outcome==='string' ? {id:outcome,status:200} : outcome
    await client.query('INSERT INTO write_request VALUES ($1,$2,$3,$4,$5,$6)', [...params,hash,id,status])
    return {id,status}
  },allowMember)
  if (result.status===409) throw new Problem(409,'记录已更新，整组未发布。请核对最新版本后重提。')
  return {id:result.id}
}

async function createPerson(client: PoolClient, archiveId: string, name: string, gender: Person['gender'] = null): Promise<string> {
  const result = await client.query('INSERT INTO person(archive_id,name,gender) VALUES ($1,$2,$3) RETURNING id',
    [archiveId,name.trim(),gender])
  return result.rows[0].id
}

type Period = Pick<Edge,'startYear'|'endYear'|'private'|'endReason'|'evidence'>

export function details(body: Partial<Period>) {
  if (body.startYear && body.endYear && body.endYear <= body.startYear)
    throw new Problem(422,'结束年应晚于开始年。')
  return [body.startYear,body.endYear,body.endReason?.trim() ?? '',body.evidence?.trim() ?? '',body.private ?? true]
}

export async function link(client: PoolClient, archiveId: string, relative: string, body: Relative) {
  const {anchor,relation} = body
  if (anchor === relative) throw new Problem(422, '不能将同一个人关联到自己。')
  const kind = relation === 'partner' ? 'partner' : body.kind ?? 'parent'
  const [source,target] = kind === 'partner' ? [anchor,relative].sort()
    : relation === 'child' ? [anchor,relative] : [relative,anchor]

  if (kind === 'parent') {
    const descendants = await client.query(`
      WITH RECURSIVE descendants(id) AS (
        SELECT $2::uuid
        UNION
        SELECT edge.target FROM relationship edge JOIN descendants ON edge.source=descendants.id
        WHERE edge.archive_id=$1 AND edge.kind='parent'
      )
      SELECT FROM descendants WHERE id=$3 LIMIT 1`, [archiveId,target,source])
    if (descendants.rowCount) throw new Problem(422, '这会让一个人成为自己的祖先，请核对亲子方向。')
  }
  const inserted = await client.query(`
    INSERT INTO relationship(archive_id,kind,source,target,start_year,end_year,end_reason,evidence,private)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT DO NOTHING`, [archiveId,kind,source,target,...details(body)])
  if (!inserted.rowCount) throw new Problem(409, '这条关系已经记下了。')
}

const uuid = { type: 'string', format: 'uuid', pattern: '^[0-9a-f-]{36}$' }
const nameField = { type: 'string', minLength: 1, maxLength: 64, pattern: '\\S' }
const gender = { enum: ['male','female',null] }
const named = { type: 'object', required: ['name'], additionalProperties: false, properties: { name: nameField, gender } }
const headers = { type: 'object', required: ['idempotency-key'], properties: { 'idempotency-key': uuid } }
const versioned = { ...headers, required: [...headers.required, 'if-match'],
  properties: { ...headers.properties, 'if-match': { type: 'string', pattern: '^"[0-9]{1,9}"$' } } }
const yearField = { anyOf:[{type:'integer',minimum:1,maximum:9999},{type:'null'}] }
const period = {
  startYear:yearField,endYear:yearField,private:{type:'boolean'},
  evidence:{type:'string',maxLength:240},endReason:{type:'string',maxLength:80}
}
const params = { type: 'object', properties: { id: uuid }, required: ['id'] }
const viewFields = {
  scope:{type:'string',enum:Object.keys(scopes)},year:{type:'string',pattern:'^[1-9][0-9]{0,3}$'},
  up:{type:'string',pattern:'^[0-6]$'},down:{type:'string',pattern:'^[0-6]$'}
}
const edgeFields = `id,kind,source,target,version,start_year AS "startYear",end_year AS "endYear",
  end_reason AS "endReason",evidence,private`

export { uuid, params, headers, versioned, yearField, named, period }

export function checkVersion(request: FastifyRequest, version: number) {
  if (request.headers['if-match'] !== '"' + version + '"') throw new Problem(412,'记录已更新，请刷新后核对。')
}

type Query = View & { folded?: string }
const activeTrees=new Map<string,Promise<{tree:Tree;duration:number}>>()

async function drawTree(client:PoolClient,identity:Identity,view:Query) {
  const key=JSON.stringify([identity.archiveId,identity.accountId,identity.permissionVersion,identity.role,identity.selfId,view])
  const current=activeTrees.get(key)
  if (current) return current
  const work=graph(client,identity,view).then(({tree,byId,edges})=>{
    const started=performance.now()
    const drawing=layout([...byId.values()],edges,tree)
    return {tree:{...tree,drawing},duration:performance.now()-started}
  })
  activeTrees.set(key,work)
  try { return await work }
  finally { activeTrees.delete(key) }
}
async function graph(client: PoolClient, identity: Identity, view: Query, target?: string) {
  const {archiveId,canEdit} = identity
  const people = (await client.query<Person>(`SELECT person.id,name,gender,person.version,photo.id AS "avatarId"
    FROM person LEFT JOIN photograph photo ON photo.archive_id=person.archive_id
      AND photo.person_id=person.id AND photo.is_avatar
    WHERE person.archive_id=$1 ORDER BY person.created_at,person.id`,[archiveId])).rows
  const byId = new Map(people.map(person => [person.id,person]))
  const selfId = identity.selfId && byId.has(identity.selfId) ? identity.selfId : null
  const center = view.center ?? selfId ?? people[0]?.id ?? null
  if ((center && !byId.has(center)) || (target && !byId.has(target))) throw missing()
  const year = Number(view.year ?? new Date().getFullYear())
  const edges = (await client.query<Edge>(`SELECT ${edgeFields},
    kind='partner' AND EXISTS (
      SELECT FROM relationship previous WHERE previous.archive_id=record.archive_id
        AND previous.kind='partner' AND previous.end_year <= record.start_year
        AND (previous.source IN (record.source,record.target) OR previous.target IN (record.source,record.target))
    ) AS remarried FROM relationship record
    WHERE archive_id=$1 AND (start_year IS NULL OR start_year <= $2) AND (end_year IS NULL OR end_year > $2)
    ORDER BY created_at,id`,[archiveId,year])).rows
  const labels = (await client.query<Label>('SELECT edges,label,version FROM kin_label WHERE archive_id=$1 AND speaker=$2',[archiveId,center])).rows
  const result = center ? explore(people,edges,labels,center,view.scope ?? 'all',
    Number(view.up ?? 2),Number(view.down ?? 2),new Set(view.folded?.split(',')),target ? Infinity : Number(view.limit ?? 80))
    : {people:[],edges:[],more:false,truncated:false}
  return {tree:{selfId,canEdit,role:identity.role,center,...result},byId,edges}
}

type Relative = { anchor: string; relation: Relation; kind?: Edge['kind']; gender?: Person['gender'] }
  & Partial<Period> & ({ name: string } | { existingId: string })

export async function treeRoutes(app: FastifyInstance) {
  app.get<{ Querystring: Query }>('/tree', { schema: { querystring: { type: 'object', additionalProperties: false,
    properties: { ...viewFields,center:uuid,folded:{type:'string',maxLength:4096},limit:{type:'string',pattern:'^[1-9][0-9]{0,2}$'} } } } },
    (request,reply) => access<Tree>(request, async (client,identity) => {
      const result=await drawTree(client,identity,request.query)
      if (process.env.FAMILY_METRICS==='1') reply.header('Server-Timing','layout;dur='+result.duration.toFixed(3))
      return result.tree
    }))

  app.get<{ Querystring: {q?:string} }>('/people',{schema:{querystring:{
    type:'object',additionalProperties:false,properties:{q:{type:'string',maxLength:64}}
  }}}, request => access(request,async (client,{archiveId}) => {
    const query = request.query.q?.trim().normalize('NFKC').toLowerCase() ?? ''
    const {rows} = await client.query<Person & {aliases:string}>(`
      SELECT person.id,name,gender,person.version,
        concat_ws(' ',fields->>'aliases',fields->>'nickname') AS aliases
      FROM person LEFT JOIN biography USING (archive_id,id)
      WHERE person.archive_id=$1 ORDER BY person.created_at,person.id`,[archiveId])
    return rows.filter(person => [person.name,person.aliases].some(value =>
      value.normalize('NFKC').toLowerCase().includes(query))).map(({aliases,...person}) => person)
  }))

  app.get<{ Querystring: View & {from:string;to:string} }>('/paths',{schema:{querystring:{
    type:'object',additionalProperties:false,required:['from','to'],properties:{...viewFields,from:uuid,to:uuid}
  }}}, request => access(request,async (client,identity) => {
    const {from,to,...view} = request.query
    const {tree,byId,edges} = await graph(client,identity,{up:'6',down:'6',...view,center:from},to)
    const paths = tree.people.find(person => person.id === to)?.paths ?? []
    const relations = edges.filter(edge => (edge.source === to || edge.target === to) &&
      (!view.scope || view.scope === 'all' || tree.edges.some(item => item.id === edge.id)))
      .map(edge => ({edge,person:byId.get(edge.source === to ? edge.target : edge.source)!}))
    return {from,to,person:byId.get(to),paths,truncated:tree.truncated,relations}
  }))

  app.post<{ Body: Pick<Person,'name'|'gender'> }>('/people', { schema: { headers, body: named } }, request =>
    change(request, async (client, { archiveId, accountId, selfId }) => {
      if (selfId) throw new Problem(409, '已建立本人档案，请刷新页面。')
      const id = await createPerson(client, archiveId, request.body.name,request.body.gender)
      await client.query('UPDATE membership SET self_id=$1 WHERE archive_id=$2 AND account_id=$3', [id,archiveId,accountId])
      return id
    }))

  app.post<{ Body: Relative }>('/relatives', {
    schema: { headers, body: {
      type: 'object', required: ['anchor','relation'], additionalProperties: false,
      properties: { anchor: uuid, relation: { type: 'string', enum: Object.keys(relationNames) }, name: nameField, existingId: uuid,
        gender,kind:{enum:['parent','adoptive','step']},...period },
      oneOf: [{ required: ['name'] }, { required: ['existingId'] }]
    } }
  }, request => change(request, async (client, { archiveId }) => {
    const body = request.body
    const required = new Set([body.anchor])
    if ('existingId' in body) required.add(body.existingId)
    const found = await client.query('SELECT FROM person WHERE archive_id=$1 AND id=ANY($2::uuid[])', [archiveId,[...required]])
    if (found.rowCount !== required.size) throw missing()
    if ('existingId' in body && (body.relation === 'father' || body.relation === 'mother')) {
      throw new Problem(400, '关联已有成员时请选择家长。')
    }
    const sex = body.relation === 'father' ? 'male' : body.relation === 'mother' ? 'female' : body.gender
    const id = 'existingId' in body ? body.existingId : await createPerson(client,archiveId,body.name,sex)
    await link(client,archiveId,id,body)
    return id
  }))

  app.patch<{ Body: Pick<Person,'name'|'gender'>; Params: {id: string} }>('/people/:id', {
    schema: {
      params,headers:versioned,
      body: named
    }
  }, request => change(request, async (client, { archiveId }) => {
    const id = request.params.id
    const current = await client.query('SELECT version,name,gender FROM person WHERE archive_id=$1 AND id=$2', [archiveId,id])
    if (!current.rowCount) throw missing()
    checkVersion(request,current.rows[0].version)
    const name = request.body.name.trim()
    const sex = request.body.gender === undefined ? current.rows[0].gender : request.body.gender
    if (name !== current.rows[0].name || sex !== current.rows[0].gender) {
      await client.query('UPDATE person SET name=$1, gender=$4, version=version+1, updated_at=now() WHERE archive_id=$2 AND id=$3',
        [name,archiveId,id,sex])
    }
    return id
  }))

  app.patch<{Body: Period; Params:{id:string}}>('/relationships/:id',{schema:{
    params,headers:versioned,body:{type:'object',required:Object.keys(period),additionalProperties:false,properties:period}
  }},request => change(request,async (client,{archiveId}) => {
    const {id} = request.params
    const current = await client.query('SELECT version FROM relationship WHERE archive_id=$1 AND id=$2',[archiveId,id])
    if (!current.rowCount) throw missing()
    checkVersion(request,current.rows[0].version)
    try {
      await client.query(`UPDATE relationship SET start_year=$3,end_year=$4,end_reason=$5,evidence=$6,private=$7,
        updated_at=now(),version=version+1 WHERE archive_id=$1 AND id=$2`,[archiveId,id,...details(request.body)])
    } catch (error) {
      if ((error as {code:string}).code === '23505') throw new Problem(409,'请核对已有关系的起止年份。')
      throw error
    }
    return id
  }))

  app.patch<{Body:{from:string;to:string;edges:string[];label:string;year?:string}}>('/labels',{schema:{
    headers:versioned,body:{type:'object',required:['from','to','edges','label'],additionalProperties:false,
      properties:{from:uuid,to:uuid,edges:{type:'array',items:uuid,minItems:1,maxItems:12},label:{type:'string',maxLength:32},year:viewFields.year}}
  }}, request => change(request,async (client,identity) => {
    const {from,to,edges,label,year} = request.body
    const {tree} = await graph(client,identity,{center:from,year,up:'6',down:'6'},to)
    const path = tree.people.find(person => person.id === to)?.paths.find(item => item.edges.join() === edges.join())
    if (!path) throw missing()
    checkVersion(request,path.labelVersion ?? 0)
    const result = await client.query(`INSERT INTO kin_label(archive_id,speaker,subject,edges,label) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (archive_id,speaker,subject,edges) DO UPDATE SET label=excluded.label,version=kin_label.version+1,
      updated_at=now() RETURNING id`,[identity.archiveId,from,to,edges,label.trim()])
    return result.rows[0].id
  }))
}
