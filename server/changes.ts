import type { FastifyInstance } from 'fastify'
import type { PoolClient } from 'pg'
import type { Group, Item, Kind } from '../shared/changes.js'
import { access, change, checkVersion, headers, params, versioned } from './tree.js'
import { object, textField } from './memories.js'
import { missing, Problem } from './db.js'
import { covers, scopeFor } from './delegation.js'
import { audit } from './invitations.js'
import { conflictingBirth, draft, inspect, publish, snapshot, tables } from './changeItems.js'

type Body = {items:Item[];evidence:string}
type Id = {Params:{id:string}}
type Review = {action:'approve'|'return'|'reject';note:string}
const editable = ['draft','needs_info','conflict']
const illegal = () => new Problem(409,'当前状态不允许此操作，请刷新后核对。')
const groupFields = `SELECT changes.id,changes.version,changes.state,changes.evidence,changes.items,changes.note,
  changes.updated_at AS updated, changes.author=$2 AS mine, submitter.login AS author, reviewer.login AS reviewer,
  changes.restored_from IS NOT NULL AS restored, changes.author AS owner,changes.permission_version AS permission
  FROM change_set changes JOIN account submitter ON submitter.id=changes.author
  LEFT JOIN account reviewer ON reviewer.id=changes.reviewer WHERE changes.archive_id=$1`

async function checkAsAuthor(client:PoolClient,archive:string,account:string,group:Group & {owner:string;permission:number}) {
  const valid = await client.query(`SELECT FROM membership JOIN account ON account.id=account_id WHERE archive_id=$1
    AND account_id=$2 AND permission_version=$3 AND role IN ('member','admin') AND membership.active AND account.active`,
    [archive,group.owner,group.permission])
  if (!valid.rowCount) throw new Problem(403,'提交人授权已失效。')
  await client.query("SELECT set_config('family.account_id',$1,true)",[group.owner])
  try {
    return await inspect(client,archive,group.items,group.owner,group.permission)
  } finally {
    await client.query("SELECT set_config('family.account_id',$1,true)",[account])
  }
}

export async function changes(app:FastifyInstance) {
  app.get('/changes',request => access(request,async (client,identity) => {
    const {archiveId,accountId,role}=identity
    const scope=await scopeFor(client,identity)
    if (role==='viewer') throw missing()
    const groups = (await client.query(groupFields+` AND changes.state!='discarded' ORDER BY updated_at DESC`,[archiveId,accountId])).rows
    const result = []
    for (const group of groups) {
      const delegated=!group.mine && role!=='admin'
      if (delegated && (group.state!=='submitted' || !covers(group.items,scope))) continue
      if (group.state!=='published') {
        try {
          group.items = await checkAsAuthor(client,archiveId,accountId,group)
        } catch (error) {
          if (error instanceof Problem && (delegated || group.mine)) continue
          if (!(error instanceof Problem)) throw error
          group.unavailable=true
        }
      } else if (role!=='admin') {
        group.items=[]
        group.evidence=''
      }
      if (delegated && !covers(group.items,scope)) continue
      const {permission,owner,...visible} = group
      result.push(visible)
    }
    return result
  }))

  for (const method of ['POST','PATCH'] as const) {
    const update = method==='PATCH'
    app.route<Id & {Body:Body}>({method,url:update?'/changes/:id':'/changes',bodyLimit:524288,
      schema:{body:draft,...(update?{params,headers:versioned}:{headers})},
      handler:request => change(request,async (client,{archiveId,accountId,permissionVersion}) => {
        const {items,evidence} = request.body
        const checked = await inspect(client,archiveId,items,accountId,permissionVersion,true)
        const args = [archiveId,accountId,evidence.trim(),JSON.stringify(checked)]
        const result = update ? await client.query(`UPDATE change_set SET evidence=$3,items=$4,state='draft',
          version=version+1,updated_at=now() WHERE archive_id=$1 AND author=$2 AND id=$5
          AND state=ANY($6) AND restored_from IS NULL RETURNING id,version`,[...args,request.params.id,editable])
          : await client.query(`INSERT INTO change_set(archive_id,author,evidence,items,permission_version)
            VALUES ($1,$2,$3,$4,$5) RETURNING id,version`,[...args,permissionVersion])
        if (!result.rowCount) throw missing()
        const {id,version} = result.rows[0]
        if (update) checkVersion(request,version-1)
        await audit(client,archiveId,accountId,id,'draft',version)
        return id
      },true)
    })
  }

  for (const operation of ['submit','review','withdraw','discard']) {
    const review = operation==='review'
    const body = review ? object({action:{enum:['approve','return','reject']},note:textField(500)})
      : operation==='withdraw'?object({note:textField(500)}):object({})
    app.post<Id & {Body:Review}>('/changes/:id/'+operation,{schema:{params,headers:versioned,body}},
    request => change(request,async (client,identity) => {
      const {archiveId,accountId,canEdit}=identity
      const {id} = request.params
      const delegated=review && !canEdit
      const scope=delegated?await scopeFor(client,identity):new Set<string>()
      if (delegated && !scope.size) throw new Problem(403,'未获审核委派。')
      const group = (await client.query(groupFields+' AND changes.id=$3 FOR UPDATE OF changes',[archiveId,accountId,id])).rows[0]
      if (!group || (!review && !group.mine)) throw missing()
      if (delegated) {
        if (group.mine || group.state!=='submitted' || !covers(group.items,scope)) throw missing()
        const checked=await checkAsAuthor(client,archiveId,accountId,group)
        if (!covers(checked,scope)) throw missing()
        await client.query("SELECT set_config('family.review_id',$1,true)",[id])
      }
      checkVersion(request,group.version)
      let note = request.body.note?.trim() ?? ''
      const action = review?request.body.action:operation
      let state:Group['state']
      if (review && group.state!=='submitted') throw illegal()
      if (action==='approve' && group.mine && (await client.query(`SELECT FROM membership JOIN account ON account.id=account_id
        WHERE archive_id=$1 AND account_id<>$2 AND membership.active AND account.active AND role='admin'`,[archiveId,accountId])).rowCount)
        throw new Problem(403,'请另一位管理员审核你的提交。')
      if (['reject','return','withdraw'].includes(action) && !note) throw new Problem(422,'请填写原因。')
      if (action==='discard') {
        if (group.state!=='draft') throw illegal()
        state='discarded'
      } else if (action==='withdraw') {
        if (!['submitted','conflict','needs_info'].includes(group.state)) throw illegal()
        state='withdrawn'
      } else if (action==='return') state='needs_info'
      else if (action==='reject') state='rejected'
      else {
        if (!review && !editable.includes(group.state)) throw illegal()
        if (!group.evidence) throw new Problem(422,'请先补充修改依据。')
        const items = await checkAsAuthor(client,archiveId,accountId,group)
        state=review?'published':'submitted'
        if (items.some(item=>item.current!==item.base)) {
          state='conflict'
          note='基础版本已变化，请核对最新记录。'
        } else if (review && await conflictingBirth(client,archiveId,items)) {
          state='conflict'
          note='请与管理员核对生年，整组未发布。'
        } else if (review) {
          await client.query("SELECT set_config('family.change_id',$1,true)",[id])
          try {
            await publish(client,archiveId,items)
          } catch (error) {
            if ((error as {code:string}).code==='23505') throw new Problem(409,'记录重复，整组未发布。')
            throw error
          }
        }
      }
      const version = group.version+1
      await client.query(`UPDATE change_set SET state=$3,note=$4,version=$5,reviewer=$6,updated_at=now()
        WHERE archive_id=$1 AND id=$2`,[archiveId,id,state,note,version,review?accountId:null])
      await audit(client,archiveId,accountId,id,state,version,note)
      return {id,status:state==='conflict'?409:200}
    },true))
  }

  const history = `SELECT revision.id,revision.entity_id AS "entityId",revision.entity,revision.version,revision.created_at AS created,
    revision.before_value,revision.after_value,account.login,submitter.login AS author,changes.evidence,
    max(revision.version) OVER (PARTITION BY revision.entity,revision.entity_id) AS latest
    FROM revision JOIN account ON account.id=revision.account_id
    LEFT JOIN change_set changes ON changes.archive_id=revision.archive_id AND changes.id=revision.change_id
    LEFT JOIN account submitter ON submitter.id=changes.author WHERE revision.archive_id=$1`
  function typeFor(entity:string) {
    const type = (Object.keys(tables) as Kind[]).find(key=>tables[key]===entity)
    if (!type) throw missing()
    return type
  }
  app.get('/history',request=>access(request,async (client,{archiveId,canEdit})=>{
    if (!canEdit) throw missing()
    const rows = (await client.query(history+' ORDER BY revision.created_at DESC,revision.version DESC',[archiveId])).rows
    return rows.map(({entity,before_value,after_value,...record})=>{
      const type = typeFor(entity)
      return {...record,type,value:snapshot(type,after_value),before:before_value?snapshot(type,before_value):null}
    })
  }))
  app.post<Id & {Body:{evidence:string}}>('/history/:id/restore',{schema:{params,headers:versioned,body:object({evidence:textField(1000)})}},
  request=>change(request,async (client,{archiveId,accountId,permissionVersion})=>{
    const evidence = request.body.evidence.trim()
    if (!evidence) throw new Problem(422,'请填写恢复依据。')
    const record = (await client.query('SELECT * FROM ('+history+') versions WHERE id=$2',[archiveId,request.params.id])).rows[0]
    if (!record) throw missing()
    checkVersion(request,record.latest)
    if (record.latest===record.version) throw illegal()
    const type = typeFor(record.entity)
    const item = {type,id:record.entityId,base:record.latest,value:snapshot(type,record.after_value)} as Item
    if (item.type==='photo' && !item.value.eventId && !item.value.personId) throw new Problem(422,'未关联的上传草稿不能恢复。')
    const checked = await inspect(client,archiveId,[item],accountId,permissionVersion,true)
    const result = await client.query(`INSERT INTO change_set(archive_id,author,permission_version,items,evidence,restored_from,state)
      VALUES ($1,$2,$3,$4,$5,$6,'submitted') RETURNING id`,
      [archiveId,accountId,permissionVersion,JSON.stringify(checked),'恢复第 '+record.version+' 版 · '+evidence,record.id])
    const id = result.rows[0].id
    await audit(client,archiveId,accountId,id,'restore',1)
    return id
  }))
}
