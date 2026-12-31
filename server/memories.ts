import type { FastifyInstance } from 'fastify'
import type { PoolClient } from 'pg'
import type { Identity } from './auth.js'
import { missing, Problem } from './db.js'
import { access, change, checkVersion, headers, params, uuid, versioned, yearField } from './tree.js'
import { eventNames, sources, precisions, publicFields, privateFields, type Entry, type Profile } from '../shared/memories.js'
import { photoRoutes } from './photos.js'

export const textField = (maxLength:number) => ({type:'string',maxLength})
export const flag = {type:'boolean'}
export const object = (properties:Record<string,unknown>) => ({
  type:'object',additionalProperties:false,required:Object.keys(properties),properties
})
const fields = (names:object) => object(Object.fromEntries(Object.keys(names).map(name => [name,textField(1500)])))
export const entry = object({
  kind:{enum:Object.keys(eventNames)},precision:{enum:Object.keys(precisions)},lunar:flag,
  startYear:yearField,endYear:yearField,dateText:textField(80),
  origin:textField(100),city:textField(100),unlocated:flag,
  story:textField(3000),sourceType:{enum:Object.keys(sources)},source:textField(500),alternative:textField(1500),
  actors:{type:'array',minItems:1,maxItems:80,items:object({personId:uuid,role:textField(50),restricted:flag})},
  shared:flag
})
export type Preview = {viewer?:string}
export const preview = {type:'object',additionalProperties:false,properties:{viewer:uuid}}

export async function audience(client:PoolClient, identity:Identity, viewer?:string) {
  if (!viewer) return identity.canEdit
  if (!identity.canEdit) throw missing()
  const found = await client.query(`SELECT FROM membership member JOIN account ON account.id=member.account_id
    WHERE archive_id=$1 AND account.id=$2 AND member.active AND account.active AND role IN ('viewer','member') FOR SHARE`,
    [identity.archiveId,viewer])
  if (!found.rowCount) throw missing()
  await client.query("SELECT set_config('family.account_id',$1,true)",[viewer])
  return false
}

export async function requirePeople(client:PoolClient, archiveId:string, ids:string[]) {
  if (new Set(ids).size !== ids.length) throw new Problem(422,'同一个人只需添加一次。')
  const found = await client.query('SELECT FROM person WHERE archive_id=$1 AND id=ANY($2::uuid[])',[archiveId,ids])
  if (found.rowCount !== ids.length) throw missing()
}

export function validate(entry:Entry) {
  const {startYear,endYear,precision,dateText,lunar} = entry
  if ((precision === 'unknown') !== (startYear === null) ||
      (precision === 'range' ? !endYear || endYear < startYear! : endYear !== null))
    throw new Problem(422,'请核对起止年份。')
  if (entry.kind === 'birth' && entry.shared && (precision === 'day' || dateText.trim())) {
    throw new Problem(422,'完整生日及出生日期原文仅限维护者查看。分享时请只填写年份。')
  }
  if (precision === 'day') {
    if (!dateText.trim() || (!lunar && (!/^\d{4}-\d{2}-\d{2}$/.test(dateText) ||
        Number(dateText.slice(0,4)) !== startYear || !Number.isFinite(Date.parse(dateText)) ||
        new Date(dateText).toISOString().slice(0,10) !== dateText)))
      throw new Problem(422,'请核对完整日期与年份。')
  }
  if (!entry.story.trim() && !entry.city.trim() && !['birth','death'].includes(entry.kind))
    throw new Problem(422,'至少记录一段经历或地点。')
}

export async function saveEvent(client:PoolClient,archiveId:string,body:Entry,existing?:string,check?:(version:number)=>void) {
  validate(body)
  await requirePeople(client,archiveId,body.actors.map(actor => actor.personId))
  const args = [archiveId,body.kind,body.startYear,body.endYear,body,body.shared]
  let id = existing
  if (id) {
    const prior = await client.query('SELECT version FROM life_event WHERE archive_id=$1 AND id=$2',[archiveId,id])
    if (!prior.rowCount) throw missing()
    check?.(prior.rows[0].version)
    await client.query(`UPDATE life_event SET kind=$2,start_year=$3,end_year=$4,details=$5,shared=$6,
      updated_at=now(),version=version+1 WHERE archive_id=$1 AND id=$7`,[...args,id])
    await client.query('DELETE FROM event_actor WHERE archive_id=$1 AND event_id=$2',[archiveId,id])
  } else {
    const result = await client.query(`INSERT INTO life_event(archive_id,kind,start_year,end_year,details,shared)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,args)
    id = result.rows[0].id
  }
  await client.query(`INSERT INTO event_actor(archive_id,event_id,person_id,role,restricted)
    SELECT $1,$2,"personId",role,restricted FROM jsonb_to_recordset($3::jsonb)
      AS actors("personId" uuid,role text,restricted boolean)`,[archiveId,id,JSON.stringify(body.actors)])
  return id!
}

export async function memoryRoutes(app:FastifyInstance) {
  app.get('/recipients',request => access(request,async (client,identity) => {
    if (!identity.canEdit) throw missing()
    return (await client.query(`SELECT account.id,login FROM membership member JOIN account ON member.account_id=account.id
      WHERE archive_id=$1 AND member.active AND account.active AND role IN ('viewer','member') ORDER BY login`,[identity.archiveId])).rows
  }))

  app.get<{Querystring:Preview}>('/memories',{schema:{querystring:preview}}, request =>
    access(request,async (client,identity) => {
      const admin = await audience(client,identity,request.query.viewer)
      const args = [identity.archiveId]
      const people = await client.query('SELECT id,name FROM person WHERE archive_id=$1 ORDER BY created_at,id',args)
      const profiles = await client.query(`SELECT id,fields,shared,version,
        CASE WHEN $2 AND coalesce(sensitive_owner,(SELECT creator_id FROM archive WHERE id=$1))=$3 THEN sensitive END AS sensitive
        FROM biography WHERE archive_id=$1`,[identity.archiveId,admin,identity.accountId])
      const events = await client.query(`SELECT id,version,details FROM life_event WHERE archive_id=$1
        ORDER BY start_year NULLS LAST,updated_at,id`,args)
      const photos = await client.query(`SELECT id,version,person_id AS "personId",event_id AS "eventId",caption,source,shared
        FROM photograph WHERE archive_id=$1 ORDER BY updated_at DESC,id`,args)
      return {people:people.rows,profiles:profiles.rows,photos:photos.rows,
        events:events.rows.map(({id,version,details}) => ({id,version,...details}))}
    }))

  app.patch<{Params:{id:string};Body:Profile}>('/profiles/:id',{bodyLimit:65536,schema:{
    params,headers:versioned,body:object({fields:fields(publicFields),sensitive:fields(privateFields),shared:flag})
  }}, request => change(request,async (client,{archiveId,accountId}) => {
    const {id} = request.params
    const {fields,sensitive,shared} = request.body
    await requirePeople(client,archiveId,[id])
    const prior = await client.query(`SELECT version,coalesce(sensitive_owner,(SELECT creator_id FROM archive WHERE id=$1)) AS owner
      FROM biography WHERE archive_id=$1 AND id=$2`,[archiveId,id])
    if (prior.rowCount && prior.rows[0].owner!==accountId && Object.values(sensitive!).some(Boolean))
      throw new Problem(403,'私密资料仅限原记录人修改。')
    checkVersion(request,prior.rows[0]?.version ?? 0)
    await client.query(`INSERT INTO biography(archive_id,id,fields,sensitive,shared,sensitive_owner) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (archive_id,id) DO UPDATE SET fields=$3,sensitive=CASE WHEN $7 THEN $4 ELSE biography.sensitive END,shared=$5,
      version=biography.version+1,updated_at=now()`,[archiveId,id,fields,sensitive,shared,accountId,!prior.rowCount || prior.rows[0].owner===accountId])
    return id
  }))

  for (const method of ['POST','PATCH'] as const) {
    const editing = method === 'PATCH'
    app.route<{Params:{id:string};Body:Entry}>({
      method,url:editing ? '/events/:id' : '/events',bodyLimit:65536,
      schema:{body:entry,...(editing ? {params,headers:versioned} : {headers})},
      handler:request => change(request,async (client,{archiveId}) => {
        return saveEvent(client,archiveId,request.body,editing ? request.params.id : undefined,
          version => checkVersion(request,version))
      })
    })
  }
  await app.register(photoRoutes)
}
