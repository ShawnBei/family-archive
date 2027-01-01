import type { FastifyInstance } from 'fastify'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { eventNames, eventDate, type Entry } from '../shared/memories.js'
import { edgeNames, type Person, type Edge } from '../shared/model.js'
import { digest } from './auth.js'
import { Problem } from './db.js'
import { audience, object, requirePeople } from './memories.js'
import { audit } from './invitations.js'
import { media } from './photos.js'
import { config, passwordField, recheck } from './succession.js'
import { access, headers, uuid } from './tree.js'

type EventRecord = {id:string;details:Entry}
function gedcom(people:Person[],edges:Edge[],events:EventRecord[]) {
  const refs=new Map(people.map((person,index)=>[person.id,'@I'+(index+1)+'@']))
  const families=edges.filter(edge=>edge.kind==='parent'||edge.kind==='partner')
  const lines=['0 HEAD','1 GEDC','2 VERS 7.0','1 NOTE 仅含所选人物及接收者获准的生育、婚配和公历生卒年。每条关系单独成家。',
    '2 CONT 未映射收养、继亲、关系时期、自定义称谓、约年、区间、农历、其他事件、来源、媒体、权限和审核历史。']
  const escape=(value:string)=>value.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').replace(/^@/,'@@')
  for (const person of people) {
    lines.push('0 '+refs.get(person.id)+' INDI','1 NAME '+escape(person.name),'1 SEX '+(person.gender==='female'?'F':person.gender==='male'?'M':'U'))
    families.forEach((edge,index)=>{
      if (edge.source===person.id || edge.target===person.id)
        lines.push('1 '+(edge.kind==='parent' && edge.target===person.id?'FAMC':'FAMS')+' @F'+(index+1)+'@')
    })
    for (const {details} of events) {
      if (!['birth','death'].includes(details.kind)||details.lunar||!['day','year'].includes(details.precision)||
        details.actors.length!==1||details.actors[0].personId!==person.id) continue
      lines.push(details.kind==='birth'?'1 BIRT':'1 DEAT','2 DATE '+details.startYear)
    }
  }
  families.forEach((edge,index)=>{
    const first=people.find(person=>person.id===edge.source)
    const second=people.find(person=>person.id===edge.target)
    const wife=first?.gender==='female' || (edge.kind==='partner' && second?.gender==='male' && first?.gender!=='male')
    lines.push('0 @F'+(index+1)+'@ FAM','1 '+(wife?'WIFE':'HUSB')+' '+refs.get(edge.source),
      '1 '+(edge.kind==='parent'?'CHIL':wife?'HUSB':'WIFE')+' '+refs.get(edge.target))
    if (edge.kind==='partner') lines.push('1 MARR Y')
  })
  return [...lines,'0 TRLR',''].join('\n')
}
function escapeHtml(value:string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
}
function booklets(people:Person[],edges:Edge[],name:(id:string)=>string) {
  const remaining=new Set(people.map(person=>person.id))
  const volumes:string[][]=[]
  while (remaining.size) {
    const queue=[remaining.values().next().value!]
    const branch:string[]=[]
    for (const id of queue) {
      if (!remaining.delete(id)) continue
      branch.push(id)
      for (const edge of edges) {
        if (edge.source===id) queue.push(edge.target)
        if (edge.target===id) queue.push(edge.source)
      }
    }
    while (branch.length) volumes.push(branch.splice(0,12))
  }
  const index=new Map(volumes.flatMap((volume,number)=>volume.map(id=>[id,number+1] as const)))
  return volumes.map((volume,number)=>{
    const cards=volume.map(id=>{
      const links=edges.filter(edge=>edge.source===id || edge.target===id).map(edge=>{
        const other=edge.source===id?edge.target:edge.source
        const title=edge.kind==='partner'?'伴侣':edgeNames[edge.kind]+(edge.source===id?'子女':'家长')
        const ref=index.get(other)
        return '<li>'+title+' · '+name(other)+(ref===number+1?'':'（见第 '+ref+' 册）')+'</li>'
      })
      return '<article><b>'+name(id)+'</b><ul>'+links.join('')+'</ul></article>'
    })
    return '<section><h2>第 '+(number+1)+' 册　共 '+volumes.length+' 册</h2><div class="cards">'+cards.join('')+'</div></section>'
  })
}

export async function sharing(app:FastifyInstance) {
  app.post<{Body:{kind:'gedcom'|'share'|'book';viewer:string;people:string[];password:string;photos:boolean;preview?:boolean;proof?:string}}>('/exports/selected',
    {config,bodyLimit:65536,schema:{headers,body:{...object({kind:{enum:['gedcom','share','book']},viewer:uuid,password:passwordField,
      people:{type:'array',items:uuid,minItems:1,maxItems:1000,uniqueItems:true},photos:{type:'boolean'},
      preview:{type:'boolean'},proof:{type:'string',pattern:'^[a-f0-9]{64}$'}}),required:['kind','viewer','people','password','photos']}}},async (request,reply)=>{
      const {kind,viewer,people:ids,password,photos}=request.body
      const content=await access(request,async (client,identity)=>{
        await recheck(client,identity,password)
        const {archiveId,accountId}=identity
        await audience(client,identity,viewer)
        await requirePeople(client,archiveId,ids)
        const args=[archiveId,ids]
        const people=(await client.query<Person>('SELECT id,name,gender FROM person WHERE archive_id=$1 AND id=ANY($2) ORDER BY id',args)).rows
        const edges=(await client.query<Edge>(`SELECT source,target,kind FROM relationship WHERE archive_id=$1 AND NOT private
          AND source=ANY($2) AND target=ANY($2) ORDER BY id`,args)).rows
        const events=(await client.query<EventRecord>(`SELECT id,details FROM life_event WHERE archive_id=$1 ORDER BY start_year,id`,[archiveId]))
          .rows.filter(event=>event.details.actors.every(actor=>ids.includes(actor.personId)))
        await audit(client,archiveId,accountId,randomUUID(),(request.body.preview?'preview_':'export_')+kind,1,viewer)
        if (kind==='gedcom') return gedcom(people,edges,events)
        const names=new Map(people.map((person,index)=>[person.id,escapeHtml(person.name)+
          (people.some(other=>other.id!==person.id && other.name===person.name)?' #'+(index+1):'')]))
        const name=(id:string)=>names.get(id)!
        const html=['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">',
          '<title>家族记忆</title><style>body{font:16px/1.7 system-ui;color:#182a44;margin:auto;padding:1em;max-width:800px;overflow-wrap:anywhere}figure,article{break-inside:avoid}img{max-width:100%;max-height:65vh}h2{color:#195d55}section+section{break-before:page}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}article{border:1px solid #ccd8df;border-radius:8px;padding:10px}ul{margin:0;padding-left:20px} @media print{body{font-size:10pt;padding:0} @page{size:A4;margin:14mm}}</style>']
        if (kind==='book') return [...html,'<h1>家族关系分册</h1>',...booklets(people,edges,name),'</html>'].join('\n')
        html.push('<h1>家族记忆</h1><p>'+people.map(person=>name(person.id)).join('、')+'</p>')
        for (const edge of edges) html.push('<p>'+name(edge.source)+' · '+edgeNames[edge.kind]+' · '+name(edge.target)+'</p>')
        for (const {details} of events) html.push('<h2>'+escapeHtml(eventDate(details))+' · '+eventNames[details.kind]+'</h2><p>'+
          details.actors.map(actor=>name(actor.personId)).join('、')+'</p><p>'+escapeHtml([details.origin,details.city,details.story].filter(Boolean).join(' · '))+'</p>')
        if (photos) {
          const allowed=await client.query(`SELECT id,copy_hash,caption FROM photograph WHERE archive_id=$1
            AND (person_id IS NULL OR person_id=ANY($2)) AND (event_id IS NULL OR event_id=ANY($3)) ORDER BY id`,
            [...args,events.map(event=>event.id)])
          let total=0
          for (const photo of allowed.rows) {
            const copy=await readFile(join(media,archiveId,photo.id,'copy.jpg'))
            total+=copy.length
            if (total>64*1024*1024) throw new Problem(413,'照片过多，请缩小分享范围。')
            if (digest(copy)!==photo.copy_hash) throw new Problem(422,'照片校验失败。')
            html.push('<figure><img alt="家庭照片" src="data:image/jpeg;base64,'+copy.toString('base64')+'"><figcaption>'+escapeHtml(photo.caption)+'</figcaption></figure>')
          }
        }
        return [...html,'</html>'].join('\n')
      })
      const proof=digest(JSON.stringify([viewer,ids,kind,photos,digest(content)]))
      if (request.body.preview) return {content,proof}
      if (kind!=='gedcom' && request.body.proof!==proof) throw new Problem(412,'请重新预览并确认当前内容。')
      return reply.type('application/octet-stream').header('Content-Disposition','attachment; filename="family.'+(kind==='gedcom'?'ged':'html')+'"').send(Buffer.from(content))
    })
}
