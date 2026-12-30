import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { PoolClient } from 'pg'
import { relationNames, type Relation, type Tree } from '../shared/model.js'
import { digest, identify, type Identity } from './auth.js'
import { transaction, missing, Problem } from './db.js'

type Change = (client: PoolClient, identity: Identity) => Promise<string>

async function access<Result>(request: FastifyRequest, work: (client: PoolClient, identity: Identity) => Promise<Result>) {
  return transaction(async client => {
    const identity = await identify(client, request)
    if (!identity) throw new Problem(401, '请重新登录。')
    const { archiveId, accountId } = identity
    const writing = request.method !== 'GET'
    await client.query('SELECT FROM archive WHERE id=$1 FOR ' + (writing ? 'UPDATE' : 'SHARE'), [archiveId])
    const member = await client.query(`
      SELECT self_id FROM membership WHERE archive_id=$1 AND account_id=$2 AND active AND role='admin'
      FOR SHARE`, [archiveId, accountId])
    if (!member.rowCount) throw missing()
    await client.query("SELECT set_config('family.archive_id',$1,true), set_config('family.account_id',$2,true)", [archiveId,accountId])
    return work(client, { ...identity, selfId: member.rows[0].self_id })
  })
}

function change(request: FastifyRequest, write: Change) {
  return access(request, async (client, identity) => {
    const key = request.headers['idempotency-key']
    const hash = digest(JSON.stringify([request.method,request.url,request.headers['if-match'],request.body]))
    const params = [identity.archiveId, identity.accountId, key]
    const prior = await client.query(`
      SELECT digest, result_id FROM write_request WHERE archive_id=$1 AND account_id=$2 AND request_key=$3`, params)
    if (prior.rowCount) {
      if (prior.rows[0].digest !== hash) throw new Problem(409, '请求已更改，请重新提交。')
      return { id: prior.rows[0].result_id }
    }
    const id = await write(client, identity)
    await client.query('INSERT INTO write_request VALUES ($1,$2,$3,$4,$5)', [...params,hash,id])
    return { id }
  })
}

async function createPerson(client: PoolClient, archiveId: string, name: string, relation?: Relation): Promise<string> {
  const gender = relation === 'father' ? 'male' : relation === 'mother' ? 'female' : null
  const result = await client.query('INSERT INTO person(archive_id,name,gender) VALUES ($1,$2,$3) RETURNING id',
    [archiveId,name.trim(),gender])
  return result.rows[0].id
}

async function link(client: PoolClient, archiveId: string, anchor: string, relative: string, relation: Relation) {
  if (anchor === relative) throw new Problem(422, '不能将同一个人关联到自己。')
  const kind = relation === 'partner' ? 'partner' : 'parent'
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
    INSERT INTO relationship(archive_id,kind,source,target) VALUES ($1,$2,$3,$4)
    ON CONFLICT DO NOTHING`, [archiveId,kind,source,target])
  if (!inserted.rowCount) throw new Problem(409, '这条关系已经记下了。')
}

const uuid = { type: 'string', format: 'uuid', pattern: '^[0-9a-f-]{36}$' }
const nameField = { type: 'string', minLength: 1, maxLength: 64, pattern: '\\S' }
const named = { type: 'object', required: ['name'], additionalProperties: false, properties: { name: nameField } }
const headers = { type: 'object', required: ['idempotency-key'], properties: { 'idempotency-key': uuid } }

type Relative = { anchor: string; relation: Relation } & ({ name: string } | { existingId: string })

export async function treeRoutes(app: FastifyInstance) {
  app.get('/tree', { schema: { querystring: { type: 'object', additionalProperties: false, properties: {} } } },
    request => access<Tree>(request, async (client, { archiveId, selfId }) => {
      const people = await client.query('SELECT id,name,gender,version FROM person WHERE archive_id=$1 ORDER BY created_at,id', [archiveId])
      const edges = await client.query('SELECT id,kind,source,target FROM relationship WHERE archive_id=$1 ORDER BY created_at,id', [archiveId])
      return { selfId, people: people.rows, edges: edges.rows }
    }))

  app.post<{ Body: {name: string} }>('/people', { schema: { headers, body: named } }, request =>
    change(request, async (client, { archiveId, accountId, selfId }) => {
      if (selfId) throw new Problem(409, '已建立本人档案，请刷新页面。')
      const id = await createPerson(client, archiveId, request.body.name)
      await client.query('UPDATE membership SET self_id=$1 WHERE archive_id=$2 AND account_id=$3', [id,archiveId,accountId])
      return id
    }))

  app.post<{ Body: Relative }>('/relatives', {
    schema: { headers, body: {
      type: 'object', required: ['anchor','relation'], additionalProperties: false,
      properties: { anchor: uuid, relation: { type: 'string', enum: Object.keys(relationNames) }, name: nameField, existingId: uuid },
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
    const id = 'existingId' in body ? body.existingId : await createPerson(client,archiveId,body.name,body.relation)
    await link(client,archiveId,body.anchor,id,body.relation)
    return id
  }))

  app.patch<{ Body: {name: string}; Params: {id: string} }>('/people/:id', {
    schema: {
      params: { type: 'object', properties: { id: uuid }, required: ['id'] },
      headers: { ...headers, required: [...headers.required, 'if-match'],
        properties: { ...headers.properties, 'if-match': { type: 'string', pattern: '^"[1-9][0-9]{0,8}"$' } } },
      body: named
    }
  }, request => change(request, async (client, { archiveId }) => {
    const id = request.params.id
    const current = await client.query('SELECT version,name FROM person WHERE archive_id=$1 AND id=$2', [archiveId,id])
    if (!current.rowCount) throw missing()
    if (request.headers['if-match'] !== '"' + current.rows[0].version + '"') {
      throw new Problem(412, '姓名已更新，请刷新后核对。')
    }
    const name = request.body.name.trim()
    if (name !== current.rows[0].name) {
      await client.query('UPDATE person SET name=$1, version=version+1, updated_at=now() WHERE archive_id=$2 AND id=$3',
        [name,archiveId,id])
    }
    return id
  }))
}
