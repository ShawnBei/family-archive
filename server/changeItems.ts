import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PoolClient } from 'pg'
import type { Item, Kind, Value } from '../shared/changes.js'
import { edgeNames } from '../shared/model.js'
import { publicFields, type Entry } from '../shared/memories.js'
import { missing, Problem } from './db.js'
import { details, link, named, period, uuid } from './tree.js'
import { entry, flag, object, requirePeople, saveEvent, textField, validate } from './memories.js'
import { digest } from './auth.js'
import { media } from './photos.js'

const ref = {anyOf:[uuid,{type:'null'}]}
const forms = {
  person:object(named.properties),
  relationship:object({source:uuid,target:uuid,kind:{enum:Object.keys(edgeNames)},...period}),
  event:entry,
  photo:object({personId:ref,eventId:ref,source:textField(300),caption:textField(300),shared:flag}),
  profile:object({fields:object(Object.fromEntries(Object.keys(publicFields).map(key=>[key,textField(1500)]))),shared:flag})
}
export const draft = object({
  evidence:textField(1000),
  items:{type:'array',minItems:1,maxItems:30,items:{oneOf:Object.entries(forms).map(([type,value])=>
    object({type:{const:type},id:uuid,base:{type:'integer',minimum:0},value}))}}
})
export const tables = {person:'person',event:'life_event',photo:'photograph',profile:'biography',relationship:'relationship',label:'kin_label'}
export function snapshot(type:Kind,row:Record<string,any>):Value {
  switch(type) {
    case 'person': return {name:row.name,gender:row.gender}
    case 'profile': return {fields:row.fields,shared:row.shared}
    case 'event': return row.details
    case 'label': return {label:row.label,speaker:row.speaker,subject:row.subject,edges:row.edges}
    case 'photo': return {personId:row.person_id,eventId:row.event_id,source:row.source,caption:row.caption,shared:row.shared}
    case 'relationship': return {source:row.source,target:row.target,kind:row.kind,startYear:row.start_year??null,
      endYear:row.end_year??null,evidence:row.evidence??'',endReason:row.end_reason??'',private:row.private??true}
  }
}

async function visible(client:PoolClient,archive:string,type:Kind,id:string) {
  const result = await client.query('SELECT * FROM '+tables[type]+' WHERE archive_id=$1 AND id=$2',[archive,id])
  if (!result.rowCount) throw missing()
  return result.rows[0]
}

export async function conflictingBirth(client:PoolClient,archive:string,items:Item[]) {
  const people = new Set(items.filter(item=>item.type==='person' && !item.base).map(item=>item.id))
  const subjects = items.flatMap(item=>item.type==='event' && item.value.kind==='birth' && !item.base
    ? item.value.actors.map(actor=>actor.personId).filter(id=>!people.has(id)) : [])
  if (!subjects.length) return false
  const existing = await client.query(`SELECT FROM life_event event JOIN event_actor actor
    ON event.archive_id=actor.archive_id AND event.id=actor.event_id
    WHERE event.archive_id=$1 AND event.kind='birth' AND actor.person_id=ANY($2::uuid[]) LIMIT 1`,[archive,subjects])
  return !!existing.rowCount
}

export async function inspect(client:PoolClient,archive:string,items:Item[],author:string,permission:number,save=false) {
  const temp = (type:Kind) => new Set(items.filter(item=>item.type===type && !item.base).map(item=>item.id))
  const people = temp('person')
  const events = temp('event')
  const required = new Set<string>()
  const births = new Set<string>()
  const result:Item[] = []
  if (items.some(item=>item.base && (people.has(item.id)||events.has(item.id)))) throw new Problem(422,'请核对新增和已有记录。')
  if ([...people].some(id=>events.has(id))) throw new Problem(422,'新增记录标识重复。')
  if (new Set(items.map(item=>item.type+item.id)).size!==items.length) throw new Problem(422,'请合并同一条记录的修改。')
  for (const item of items) {
    const {id,base,type} = item
    let row = base ? await visible(client,archive,type,id) : undefined
    if (item.type==='relationship') {
      const {source,target,kind} = item.value
      required.add(source)
      required.add(target)
      details(item.value)
      if (source===target || (row && (row.source!==source || row.target!==target || row.kind!==kind)))
        throw new Problem(422,'请核对关系两端。')
    }
    if (item.type==='profile') {
      required.add(id)
      if (!base) throw new Problem(422,'请先由管理员建立并开放基本资料。')
    }
    if (item.type==='event') {
      validate(item.value)
      const ids = item.value.actors.map(actor=>actor.personId)
      if (new Set(ids).size!==ids.length) throw new Problem(422,'参与人不能重复。')
      for (const person of ids) {
        required.add(person)
        if (item.value.kind!=='birth') continue
        if (births.has(person)) throw new Problem(422,'同一人的生年请合并填写。')
        births.add(person)
        if (!base && !people.has(person)) {
          const birth = await client.query(`SELECT event.* FROM life_event event JOIN event_actor actor
            ON event.archive_id=actor.archive_id AND event.id=actor.event_id
            WHERE event.archive_id=$1 AND event.kind='birth' AND actor.person_id=$2 LIMIT 1`,[archive,person])
          row ??= birth.rows[0]
        }
      }
    }
    if (item.type==='photo') {
      const {personId,eventId} = item.value
      if (personId) required.add(personId)
      if (eventId && !events.has(eventId)) await visible(client,archive,'event',eventId)
      if (!personId && !eventId) throw new Problem(422,'请关联人物或事件。')
      if (!base) {
        const upload = await client.query(`SELECT FROM staged_upload WHERE archive_id=$1 AND id=$2
          AND owner_id=$3 AND permission_version=$4`,[archive,id,author,permission])
        if (!upload.rowCount) throw missing()
      }
    }
    const current = row?.version ?? 0
    const latest = row ? snapshot(type,row) : null
    if (save && base!==current) throw new Problem(412,'已有更新，请刷新并选择最新记录再编辑。')
    result.push(save ? {...item,before:latest} : {...item,current,currentId:row?.id,latest})
  }
  await requirePeople(client,archive,[...required].filter(id=>!people.has(id)))
  return result
}

async function verifyFile(archive:string,id:string,file:string,hash:string) {
  const data = await readFile(join(media,archive,id,file)).catch(()=>null)
  if (!data || digest(data)!==hash) throw new Problem(422,'附件尚未就绪，整组未发布。')
}

export async function publish(client:PoolClient,archive:string,items:Item[]) {
  const mapping = new Map<string,string>()
  const eventIds = new Map<string,string>()
  const resolve = (id:string) => mapping.get(id) ?? id
  for (const item of items) {
    if (item.type!=='person') continue
    const args = [archive,item.value.name.trim(),item.value.gender]
    if (item.base) await client.query(`UPDATE person SET name=$2,gender=$3,version=version+1,updated_at=now()
      WHERE archive_id=$1 AND id=$4`,[...args,item.id])
    else {
      const result = await client.query('INSERT INTO person(archive_id,name,gender) VALUES ($1,$2,$3) RETURNING id',args)
      mapping.set(item.id,result.rows[0].id)
    }
  }
  for (const item of items) {
    if (item.type==='relationship') {
      const {kind,source,target} = item.value
      if (!item.base) await link(client,archive,resolve(target),{...item.value,anchor:resolve(source),
        relation:kind==='partner'?'partner':'child',existingId:resolve(target)})
      else await client.query(`UPDATE relationship SET start_year=$3,end_year=$4,end_reason=$5,evidence=$6,private=$7,
        version=version+1,updated_at=now() WHERE archive_id=$1 AND id=$2`,[archive,item.id,...details(item.value)])
    }
    if (item.type==='event') {
      const entry:Entry = {...item.value,actors:item.value.actors.map(actor=>({...actor,personId:resolve(actor.personId)}))}
      const id = await saveEvent(client,archive,entry,item.base?item.id:undefined)
      eventIds.set(item.id,id)
    }
    if (item.type==='profile') await client.query(`UPDATE biography SET fields=$3,shared=$4,version=version+1,updated_at=now()
      WHERE archive_id=$1 AND id=$2`,[archive,item.id,item.value.fields,item.value.shared])
    if (item.type==='label') await client.query(`UPDATE kin_label SET label=$3,version=version+1,updated_at=now()
      WHERE archive_id=$1 AND id=$2`,[archive,item.id,item.value.label])
  }
  for (const item of items) {
    if (item.type!=='photo') continue
    const {personId,eventId,source,caption,shared} = item.value
    const args = [archive,item.id,personId && resolve(personId),eventId && (eventIds.get(eventId)??eventId),source,caption,shared]
    if (item.base) {
      await client.query(`UPDATE photograph SET person_id=$3,event_id=$4,source=$5,caption=$6,shared=$7,
        is_avatar=is_avatar AND person_id IS NOT DISTINCT FROM $3,version=version+1,updated_at=now()
        WHERE archive_id=$1 AND id=$2`,args)
    } else {
      const upload = (await client.query('DELETE FROM staged_upload WHERE archive_id=$1 AND id=$2 RETURNING *',args.slice(0,2))).rows[0]
      if (!upload) throw missing()
      await verifyFile(archive,item.id,'original',upload.original_hash)
      await verifyFile(archive,item.id,'copy.jpg',upload.copy_hash)
      await client.query(`INSERT INTO photograph(archive_id,id,person_id,event_id,source,caption,shared,mime,original_hash,copy_hash)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[...args,upload.mime,upload.original_hash,upload.copy_hash])
    }
  }
}
