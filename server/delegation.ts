import type { FastifyInstance } from 'fastify'
import type { PoolClient } from 'pg'
import type { Item, Value } from '../shared/changes.js'
import type { Identity } from './auth.js'
import { missing, Problem } from './db.js'
import { audit } from './invitations.js'
import { object } from './memories.js'
import { access, change, checkVersion, params, uuid, versioned } from './tree.js'

export async function scopeFor(client:PoolClient,identity:Identity) {
  const result=await client.query<{id:string}>(`SELECT id FROM person WHERE archive_id=$1
    AND id=ANY(reviewer_scope($1)) ORDER BY created_at,id`,[identity.archiveId])
  return new Set(result.rows.map(row=>row.id))
}

function allowed(value:Value,scope:Set<string>) {
  if ('name' in value) return true
  if ('fields' in value) return value.shared
  if ('private' in value) return !value.private && scope.has(value.source) && scope.has(value.target)
  if ('actors' in value) return value.shared && value.actors.every(actor=>!actor.restricted && scope.has(actor.personId))
  return false
}

export function covers(items:Item[],scope:Set<string>) {
  return items.length>0 && items.every(item=>{
    if (item.type==='person' || item.type==='profile') {
      if (!item.base || !scope.has(item.id)) return false
    }
    if (!allowed(item.value,scope)) return false
    if (item.before && !allowed(item.before,scope)) return false
    return !item.latest || allowed(item.latest,scope)
  })
}

export async function delegation(app:FastifyInstance) {
  app.get('/delegation',request=>access(request,async (client,identity)=>{
    if (identity.role!=='member') throw missing()
    return [...await scopeFor(client,identity)]
  }))
  app.post<{Params:{id:string};Body:{people:string[]}}>('/members/:id/delegation',{
    bodyLimit:65536,schema:{params,headers:versioned,body:object({
      people:{type:'array',items:uuid,maxItems:1000,uniqueItems:true}
    })}
  },request=>change(request,async (client,{archiveId,accountId})=>{
    const {id}=request.params
    const {people}=request.body
    const args=[archiveId,id]
    const member=await client.query(`SELECT review_version FROM membership WHERE archive_id=$1 AND account_id=$2
      AND role='member' AND active FOR UPDATE`,args)
    if (!member.rowCount) throw missing()
    const version=member.rows[0].review_version
    checkVersion(request,version)
    const permitted=await client.query(`SELECT FROM person_read WHERE archive_id=$1 AND account_id=$2 AND person_id=ANY($3)`,
      [...args,people])
    if (permitted.rowCount!==people.length) throw new Problem(422,'只能在该成员已有的可见人物中委派审核。')
    await client.query(`UPDATE membership SET review_scope=$3,review_version=review_version+1,
      delegated_by=$4,delegated_at=now() WHERE archive_id=$1 AND account_id=$2`,[...args,people,accountId])
    await audit(client,archiveId,accountId,id,people.length?'delegate':'end_delegation',version+1,JSON.stringify(people))
    return id
  }))
}
