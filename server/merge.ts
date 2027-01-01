import type { FastifyInstance } from 'fastify'
import type { PoolClient } from 'pg'
import { digest } from './auth.js'
import { missing,Problem } from './db.js'
import { audit } from './invitations.js'
import { object, requirePeople, saveEvent, textField } from './memories.js'
import { access, change, headers, params, uuid } from './tree.js'
import type { Entry } from '../shared/memories.js'

type Pair={retained:string;duplicate:string}
type Refs={edges:string[];photos:string[];events:string[]}
const pair={retained:uuid,duplicate:uuid}
async function checkpoint(client:PoolClient,archive:string) {
  const result=await client.query(`SELECT (SELECT count(*) FROM revision WHERE archive_id=$1) AS revisions,
    (SELECT count(*) FROM collaboration_log WHERE archive_id=$1 AND action NOT LIKE 'preview_%' AND action NOT LIKE 'export_%') AS permissions,
    (SELECT count(*) FROM link_case WHERE $1 IN (source_archive,target_archive)) AS comparisons`,[archive])
  return digest(JSON.stringify(result.rows[0]))
}

async function preview(client:PoolClient,archive:string,{retained,duplicate}:Pair) {
  await requirePeople(client,archive,[retained,duplicate])
  const args=[archive,retained,duplicate]
  const result=(await client.query(`SELECT
    ARRAY(SELECT id FROM relationship WHERE archive_id=$1 AND $3 IN (source,target) ORDER BY id) AS edges,
    ARRAY(SELECT id FROM photograph WHERE archive_id=$1 AND person_id=$3 ORDER BY id) AS photos,
    ARRAY(SELECT event_id FROM event_actor WHERE archive_id=$1 AND person_id=$3 ORDER BY event_id) AS events,
    EXISTS(SELECT FROM membership WHERE archive_id=$1 AND (self_id=$3 OR $3=ANY(review_scope))) OR
    EXISTS(SELECT FROM person_read WHERE archive_id=$1 AND person_id IN ($2,$3)) OR
    EXISTS(SELECT FROM invitation WHERE archive_id=$1 AND state='pending' AND expires_at>now() AND ($2=ANY(people) OR $3=ANY(people))) AS granted,
    EXISTS(SELECT FROM biography WHERE archive_id=$1 AND id=$3) AS profile,
    EXISTS(SELECT FROM alias_history WHERE archive_id=$1 AND retained=$3 AND undone_at IS NULL) AS nested,
    EXISTS(SELECT FROM kin_label WHERE archive_id=$1 AND ($3 IN (speaker,subject) OR edges &&
      ARRAY(SELECT id FROM relationship WHERE archive_id=$1 AND $3 IN (source,target)))) AS label,
    EXISTS(SELECT FROM event_actor WHERE archive_id=$1 AND person_id IN ($2,$3) GROUP BY event_id HAVING count(*)>1) AS repeated,
    EXISTS(SELECT FROM photograph WHERE archive_id=$1 AND person_id IN ($2,$3) AND is_avatar HAVING count(*)>1) AS avatars,
    EXISTS(SELECT FROM link_case WHERE state NOT IN ('declined','revoked') AND
      ((source_archive=$1 AND source_person IN ($2,$3)) OR (target_archive=$1 AND target_person IN ($2,$3)))) AS linked,
    EXISTS(SELECT FROM change_set WHERE archive_id=$1 AND state IN ('submitted','conflict','needs_info','draft') AND
      (items::text LIKE '%'||$3::uuid::text||'%' OR items::text LIKE '%'||$2::uuid::text||'%')) AS pending`,args)).rows[0]
  const issues:string[]=[]
  if (result.granted) issues.push('涉及认领、邀请或成员授权，请先核对并处理。')
  if (result.profile||result.label||result.nested) issues.push('重档存在独立资料、自定称谓或合并记录，请人工整理。')
  if (result.repeated||result.avatars) issues.push('存在共同参与的事件或两个头像，请先核对。')
  if (result.pending) issues.push('仍有未决修改，请先处理。')
  const graph=(await client.query(`WITH RECURSIVE rewritten AS (
      SELECT kind,CASE WHEN source=$3 THEN $2 ELSE source END AS parent,
        CASE WHEN target=$3 THEN $2 ELSE target END AS child FROM relationship WHERE archive_id=$1
    ), descendants(id) AS (
      SELECT child FROM rewritten WHERE parent=$2 AND kind='parent'
      UNION SELECT child FROM rewritten JOIN descendants ON parent=id WHERE kind='parent'
    ) SELECT EXISTS(SELECT FROM descendants WHERE id=$2) OR EXISTS(SELECT FROM rewritten WHERE parent=child) AS cycle,
      EXISTS(SELECT FROM rewritten WHERE $2 IN (parent,child)
        GROUP BY kind,CASE WHEN kind='partner' THEN least(parent,child) ELSE parent END,
        CASE WHEN kind='partner' THEN greatest(parent,child) ELSE child END HAVING count(*)>1) AS repeated`,args)).rows[0]
  if (graph.cycle) issues.push('合并将造成自身关系或祖先环路。')
  if (graph.repeated) issues.push('会出现重复关系，请核对方向和婚配时期。')
  const {edges,photos,events,linked}=result
  const refs:Refs={edges,photos,events}
  const proof=digest(JSON.stringify([args,refs,linked,await checkpoint(client,archive)]))
  return {refs,issues,linked,proof}
}

async function move(client:PoolClient,archive:string,from:string,to:string,refs:Refs) {
  await client.query(`WITH moved AS (
    SELECT id,kind,CASE WHEN source=$2 THEN $3 ELSE source END AS left_id,
      CASE WHEN target=$2 THEN $3 ELSE target END AS right_id FROM relationship WHERE archive_id=$1 AND id=ANY($4)
  ) UPDATE relationship edge SET
    source=CASE WHEN moved.kind='partner' THEN least(left_id,right_id) ELSE left_id END,
    target=CASE WHEN moved.kind='partner' THEN greatest(left_id,right_id) ELSE right_id END,
    version=version+1,updated_at=now() FROM moved WHERE edge.archive_id=$1 AND edge.id=moved.id`,[archive,from,to,refs.edges])
  await client.query(`UPDATE photograph SET person_id=$2,version=version+1,updated_at=now()
    WHERE archive_id=$1 AND id=ANY($3)`,[archive,to,refs.photos])
  const events=await client.query<{id:string;details:Entry}>('SELECT id,details FROM life_event WHERE archive_id=$1 AND id=ANY($2)',[archive,refs.events])
  for (const {id,details} of events.rows) {
    for (const actor of details.actors) if (actor.personId===from) actor.personId=to
    await saveEvent(client,archive,details,id)
  }
  await client.query('UPDATE person SET version=version+1,updated_at=now() WHERE archive_id=$1 AND id=ANY($2)',[archive,[from,to]])
  await client.query(`UPDATE link_case SET state='revoked',source_ok=false,target_ok=false,version=version+1,
    source_data=NULL,target_data=NULL,grant_data=NULL WHERE state NOT IN ('declined','revoked') AND
    ((source_archive=$1 AND source_person IN ($2,$3)) OR (target_archive=$1 AND target_person IN ($2,$3)))`,[archive,from,to])
}

export async function merge(app:FastifyInstance) {
  app.get('/merges',request=>access(request,async (client,{archiveId,canEdit})=>{
    if (!canEdit) throw missing()
    return (await client.query(`SELECT id,reason,refs,created_at AS created,undone_at AS undone,retained,duplicate
      FROM alias_history WHERE archive_id=$1 ORDER BY created_at DESC`,[archiveId])).rows
  }))
  app.post<{Body:Pair}>('/merges/preview',{schema:{body:object(pair)}},request=>access(request,
    (client,{archiveId})=>preview(client,archiveId,request.body)))
  app.post<{Body:Pair & {reason:string;proof:string}}>('/merges',{schema:{headers,
    body:object({...pair,proof:textField(64),reason:{...textField(500),pattern:'\\S'}})}},
    request=>change(request,async(client,{archiveId,accountId})=>{
      const {retained,duplicate,reason,proof}=request.body
      const current=await preview(client,archiveId,request.body)
      if (current.proof!==proof) throw new Problem(412,'档案已有更新，请重新预演。')
      if (current.issues.length) throw new Problem(409,current.issues.join(' '))
      await move(client,archiveId,duplicate,retained,current.refs)
      const id=(await client.query(`INSERT INTO alias_history(archive_id,actor,retained,duplicate,refs,reason,checkpoint)
        VALUES ($1,$2,$3,$4,$5,$6,'') RETURNING id`,[archiveId,accountId,retained,duplicate,current.refs,reason])).rows[0].id
      await audit(client,archiveId,accountId,id,'merge',1)
      await client.query('UPDATE alias_history SET checkpoint=$2 WHERE id=$1',[id,await checkpoint(client,archiveId)])
      return id
    }))
  app.post<{Params:{id:string}}>('/merges/:id/undo',{schema:{headers,params,body:object({})}},request=>
    change(request,async(client,{archiveId,accountId})=>{
      const {id}=request.params
      const row=(await client.query(`SELECT * FROM alias_history WHERE archive_id=$1 AND id=$2 AND undone_at IS NULL FOR UPDATE`,
        [archiveId,id])).rows[0]
      if (!row) throw missing()
      if (row.checkpoint!==await checkpoint(client,archiveId)) throw new Problem(409,'已有后续编辑或授权变化，请参考原编号和引用清单人工拆分。')
      await client.query('UPDATE alias_history SET undone_at=now() WHERE id=$1',[id])
      await move(client,archiveId,row.retained,row.duplicate,row.refs)
      await audit(client,archiveId,accountId,id,'undo_merge',2)
      return id
    }))
}
