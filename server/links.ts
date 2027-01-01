import type { FastifyInstance } from 'fastify'
import type { PoolClient } from 'pg'
import { missing, Problem } from './db.js'
import { audit } from './invitations.js'
import { access, change, checkVersion, headers, params, uuid, versioned } from './tree.js'
import { object, textField } from './memories.js'
import { eventDate, type Entry } from '../shared/memories.js'
import type { Clue } from '../shared/links.js'

async function options(client:PoolClient,archive:string) {
  const data=await client.query<{id:string;name:string;ancestry:string;birth:Entry|null}>(`SELECT person.id,name,
    coalesce(fields->>'ancestry','') AS ancestry,
    (SELECT details FROM life_event WHERE archive_id=$1 AND kind='birth' AND details->'actors' @>
      jsonb_build_array(jsonb_build_object('personId',person.id)) ORDER BY updated_at DESC,id LIMIT 1) AS birth
    FROM person LEFT JOIN biography USING(archive_id,id) WHERE person.archive_id=$1 AND EXISTS
      (SELECT FROM life_event WHERE archive_id=$1 AND kind='death' AND details->'actors' @>
        jsonb_build_array(jsonb_build_object('personId',person.id))) ORDER BY person.created_at`,[archive])
  return data.rows.map(({birth,...person})=>({...person,year:birth?.startYear?
    eventDate({...birth,precision:birth.precision==='day'?'year':birth.precision}):''}))
}
async function edges(client:PoolClient,archive:string) {
  return (await client.query(`SELECT edge.id,source,target,parent.name AS parent,child.name AS child
    FROM relationship edge JOIN person parent ON parent.id=source AND parent.archive_id=$1
    JOIN person child ON child.id=target AND child.archive_id=$1
    WHERE edge.archive_id=$1 AND kind='parent' AND NOT private AND end_year IS NULL`,[archive])).rows
}
type Snapshot={person:string;clue:Clue}
const snapshot={person:uuid,clue:object({name:textField(64),year:textField(60),ancestry:textField(100),evidence:textField(300)})}
async function validate(client:PoolClient,archive:string,{person,clue}:Snapshot) {
  const current=(await options(client,archive)).find(item=>item.id===person)
  if (!current || current.name!==clue.name || (clue.year && clue.year!==current.year) ||
    (clue.ancestry && clue.ancestry!==current.ancestry)) throw new Problem(412,'请核对已故记录及最新线索。')
}
const active=`state NOT IN ('declined','revoked') AND (state='linked' OR expires>clock_timestamp())`
export async function links(app:FastifyInstance) {
  app.get('/links',request=>access(request,async (client,{archiveId,accountId,canEdit})=>{
    if (!canEdit) throw missing()
    const rows=(await client.query(`SELECT transfer.*,account.login AS partner FROM link_case transfer
      JOIN account ON account.id=CASE WHEN sender=$2 THEN recipient ELSE sender END
      WHERE ((source_archive=$1 AND sender=$2) OR (target_archive=$1 AND recipient=$2)) AND ${active}`,[archiveId,accountId])).rows
    return {options:await options(client,archiveId),edges:await edges(client,archiveId),cases:rows.map(row=>{
      const outgoing=row.sender===accountId
      const grant=row.grant_data
      const mine=grant?.owner===accountId
      return {id:row.id,state:row.state,version:row.version,partner:row.partner,outgoing,expires:row.expires,
        person:outgoing?row.source_person:row.target_person,confirmed:outgoing?row.source_ok:row.target_ok,
        local:outgoing?row.source_data:row.target_data,other:outgoing?row.target_data:row.source_data,
        grant:grant && row.state==='linked' && Date.parse(grant.until)>Date.now()?{
          mine,approved:grant.approved,until:grant.until,purpose:grant.purpose,
          description:mine||grant.approved?grant.description:undefined
        }:null}
    })}
  }))
  app.post<{Body:Snapshot & {login:string}}>('/links',{schema:{headers,body:object({...snapshot,login:textField(48)})}},
    request=>change(request,async (client,{archiveId,accountId})=>{
      await validate(client,archiveId,request.body)
      const target=(await client.query(`SELECT archive_id,account_id FROM membership JOIN account ON account.id=account_id
        WHERE login=$1 AND role='admin' AND archive_id<>$2 AND membership.active AND account.active FOR SHARE OF membership`,
        [request.body.login.trim(),archiveId])).rows[0]
      if (!target) throw new Problem(422,'请核对另一份独立档案的管理员账号。')
      const result=await client.query(`INSERT INTO link_case(source_archive,sender,source_person,source_data,target_archive,recipient)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,[archiveId,accountId,request.body.person,request.body.clue,target.archive_id,target.account_id])
      const id=result.rows[0].id
      await audit(client,archiveId,accountId,id,'link_invite',1)
      return id
    }))
  const forms={
    compare:object(snapshot),confirm:object({}),decline:object({}),revoke:object({}),
    offer:object({edge:uuid,purpose:{...textField(100),pattern:'\\S'},days:{type:'integer',minimum:1,maximum:30}}),
    approve:object({}),cancel:object({})
  }
  for (const [operation,body] of Object.entries(forms)) {
    app.post<{Params:{id:string};Body:Snapshot & {edge:string;days:number;purpose:string}}>('/links/:id/'+operation,
      {schema:{headers,params,body}},request=>change(request,async(client,{archiveId,accountId})=>{
        const {id}=request.params
        const record=(await client.query(`SELECT * FROM link_case WHERE id=$1 AND
          ((source_archive=$2 AND sender=$3) OR (target_archive=$2 AND recipient=$3)) AND ${active} FOR UPDATE`,
          [id,archiveId,accountId])).rows[0]
        if (!record) throw missing()
        checkVersion(request,record.version)
        const outgoing=record.sender===accountId
        const invalid=()=>new Problem(409,'关联状态已变化，请刷新并重新核对。')
        if (operation==='compare') {
          const {person,clue}=request.body
          await validate(client,archiveId,request.body)
          const current=outgoing?record.source_person:record.target_person
          if (current && person!==current) throw invalid()
          if (outgoing) record.source_data=clue
          else {record.target_data=clue;record.target_person=person}
          record.source_ok=record.target_ok=false
          record.grant_data=null
          record.state=record.target_person?'comparing':'invited'
        } else if (operation==='confirm') {
          if (!record.source_data || !record.target_data || (outgoing?record.source_ok:record.target_ok)) throw invalid()
          if (outgoing) record.source_ok=true
          else record.target_ok=true
          record.state=record.source_ok&&record.target_ok?'linked':'one_confirmed'
        } else if (operation==='decline'||operation==='revoke') {
          record.state=operation==='decline'?'declined':'revoked'
          record.source_data=record.target_data=record.grant_data=null
          record.source_ok=record.target_ok=false
        } else {
          if (record.state!=='linked') throw invalid()
          const grant=record.grant_data
          if (operation==='offer') {
            if (grant && Date.parse(grant.until)>Date.now()) throw invalid()
            const person=outgoing?record.source_person:record.target_person
            const edge=(await edges(client,archiveId)).find(item=>item.id===request.body.edge && [item.source,item.target].includes(person))
            if (!edge) throw missing()
            record.grant_data={edge:edge.id,other:edge.source===person?edge.target:edge.source,owner:accountId,
              approved:false,purpose:request.body.purpose,description:edge.parent+' 的子女 · '+edge.child,
              until:new Date(Date.now()+request.body.days*86400000).toISOString()}
          } else if (operation==='approve') {
            if (!grant || grant.approved || grant.owner===accountId || Date.parse(grant.until)<=Date.now()) throw invalid()
            grant.approved=true
          } else record.grant_data=null
        }
        try {
          await client.query(`UPDATE link_case SET target_person=$2,source_data=$3,target_data=$4,source_ok=$5,target_ok=$6,
            state=$7,grant_data=$8,version=version+1,expires=CASE WHEN $9 THEN now()+interval '7 days' ELSE expires END WHERE id=$1`,
            [id,record.target_person,record.source_data,record.target_data,record.source_ok,record.target_ok,record.state,record.grant_data,operation==='compare'])
        } catch (error) {
          if ((error as {code:string}).code==='23505') throw new Problem(409,'这两份人物档案已有核对记录。')
          throw error
        }
        await audit(client,archiveId,accountId,id,'link_'+operation,record.version+1)
        return id
      }))
  }
}
