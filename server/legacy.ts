import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PoolClient } from 'pg'
import type { FastifyInstance } from 'fastify'
import { checkPassword, digest, type Identity } from './auth.js'
import { Problem, transaction } from './db.js'
import { audit } from './invitations.js'
import { object, textField } from './memories.js'
import { media } from './photos.js'
import { config, passwordField, recheck } from './succession.js'
import { access, headers } from './tree.js'

const magic = Buffer.from('FAMILY01')
const limit = 96*1024*1024
const phrase = {type:'string',minLength:16,maxLength:200,pattern:'\\S'}
const tables = ['account','archive','membership','person','relationship','person_read','relationship_read',
  'kin_label','biography','life_event','event_actor','photograph','change_set','revision','alias_history'] as const
type Row = Record<string,any>
type Table = typeof tables[number]
type Records = Record<Table,Row[]>
type Bundle = {
  manifest:{version:number;created:string;scope:string;excluded:string[];checks:Record<string,string>;guide:string}
  records:Records
  files:Record<string,{original:string;copy:string}>
}
function derive(phrase:string,salt:Buffer) {
  return new Promise<Buffer>((resolve,reject)=>scrypt(phrase,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024},
    (error,key)=>error?reject(error):resolve(key)))
}
async function encrypt(bundle:Bundle,passphrase:string) {
  const salt=randomBytes(16)
  const nonce=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',await derive(passphrase,salt),nonce)
  const output=Buffer.concat([magic,salt,nonce,cipher.update(JSON.stringify(bundle),'utf8'),cipher.final(),cipher.getAuthTag()])
  if (output.length>limit) throw new Problem(413,'传承包超过 96 MiB，请使用本机一致性备份。')
  return output
}
async function decrypt(input:Buffer,passphrase:string):Promise<Bundle> {
  try {
    if (!input.subarray(0,8).equals(magic) || input.length>limit) throw new Error()
    const decipher=createDecipheriv('aes-256-gcm',await derive(passphrase,input.subarray(8,24)),input.subarray(24,36))
    decipher.setAuthTag(input.subarray(-16))
    const bundle=JSON.parse(Buffer.concat([decipher.update(input.subarray(36,-16)),decipher.final()]).toString())
    if (bundle.manifest.version!==1) throw new Error()
    if (!bundle.records.alias_history && !bundle.manifest.checks.alias_history) {
      bundle.records.alias_history=[]
      bundle.manifest.checks.alias_history=digest('[]')
    }
    for (const table of tables) {
      if (!Array.isArray(bundle.records[table]) || bundle.manifest.checks[table]!==digest(JSON.stringify(bundle.records[table]))) throw new Error()
    }
    return bundle
  } catch { throw new Problem(422,'恢复口令、包版本或完整性校验未通过。') }
}
const exclusions=['个人私密字段及其历史','未关联照片和投稿草稿','未发布的变更','会话、邀请、分支审核委派、跨档案关联及下载链接']
async function capture(client:PoolClient,identity:Identity) {
  await client.query("SELECT set_config('family.export_all','yes',true)")
  const records={} as Records
  const queries:Partial<Record<Table,string>>={
    account:'SELECT * FROM account WHERE id IN (SELECT account_id FROM membership WHERE archive_id=$1)',
    archive:'SELECT * FROM archive WHERE id=$1',
    biography:"SELECT archive_id,id,fields,'{}'::jsonb AS sensitive,shared,version,updated_at,sensitive_owner FROM biography WHERE archive_id=$1",
    photograph:'SELECT * FROM photograph WHERE archive_id=$1 AND (person_id IS NOT NULL OR event_id IS NOT NULL)',
    change_set:"SELECT * FROM change_set WHERE archive_id=$1 AND state='published'",
    revision:`SELECT * FROM revision WHERE archive_id=$1 AND (entity<>'photograph' OR entity_id IN
      (SELECT id FROM photograph WHERE archive_id=$1 AND (person_id IS NOT NULL OR event_id IS NOT NULL)))`
  }
  const checks:Record<string,string>={}
  for (const table of tables) {
    const query=queries[table]??'SELECT * FROM '+table+' WHERE archive_id=$1'
    records[table]=(await client.query(query,[identity.archiveId])).rows
    if (table==='revision') for (const row of records.revision) {
      if (row.entity==='biography') for (const value of [row.before_value,row.after_value]) if (value) value.sensitive={}
    }
    checks[table]=digest(JSON.stringify(records[table]))
  }
  const files:Bundle['files']={}
  let size=Buffer.byteLength(JSON.stringify(records))
  for (const photo of records.photograph) {
    const folder=join(media,identity.archiveId,photo.id)
    const original=await readFile(join(folder,'original'))
    const copy=await readFile(join(folder,'copy.jpg'))
    size+=Math.ceil((original.length+copy.length)*4/3)
    if (size>limit) throw new Problem(413,'传承包超过 96 MiB，请使用本机一致性备份。')
    if (digest(original)!==photo.original_hash || digest(copy)!==photo.copy_hash) throw new Problem(422,'媒体校验失败。')
    files[photo.id]={original:original.toString('base64'),copy:copy.toString('base64')}
  }
  return {manifest:{version:1,created:new Date().toISOString(),checks,excluded:exclusions,
    scope:'本档案正式记录、原图及副本、来源、版本、已发布审核、账号密码散列、角色、人物和关系授权。媒体校验值见 photograph。激活状态以 membership 为准。',
    guide:'在空环境选择恢复传承包，输入独立口令与包内管理员账号密码。核对人物、事件、照片及历史，在管理交接中逐一复核授权。'},records,files}
}

const identifier=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
async function restore(client:PoolClient,bundle:Bundle,login:string,password:string,onCreate:(path:string)=>void) {
  const {records,files}=bundle
  const archive=records.archive[0]?.id
  const account=records.account.find(row=>row.login===login && row.active)
  if (!account || !records.membership.some(row=>row.account_id===account.id && row.active && row.role==='admin'))
    throw new Problem(403,'请使用备份时有效的管理员账号。')
  await checkPassword(password,account.password_hash)
  if (records.archive.length!==1 || !identifier.test(archive)) throw new Problem(422,'档案标识无效。')
  await client.query("SELECT pg_advisory_xact_lock(hashtext('family.setup'))")
  if ((await client.query('SELECT FROM account LIMIT 1')).rowCount) throw new Problem(409,'仅允许恢复到空环境。')
  await mkdir(media,{recursive:true})
  if ((await readdir(media)).length) throw new Problem(409,'需要空媒体目录。')
  const folder=join(media,archive)
  await mkdir(folder,{mode:0o700})
  onCreate(folder)
  const photos=new Map<string,string>()
  for (const photo of records.photograph) {
    const original=Buffer.from(files[photo.id].original,'base64')
    const copy=Buffer.from(files[photo.id].copy,'base64')
    if (digest(original)!==photo.original_hash || digest(copy)!==photo.copy_hash) throw new Problem(422,'照片校验失败。')
    const id=randomUUID()
    photos.set(photo.id,id)
    photo.id=id
    await mkdir(join(folder,id),{mode:0o700})
    await writeFile(join(folder,id,'original'),original,{flag:'wx',mode:0o600})
    await writeFile(join(folder,id,'copy.jpg'),copy,{flag:'wx',mode:0o600})
  }
  for (const row of records.revision) if (row.entity==='photograph') {
    row.entity_id=photos.get(row.entity_id)
    for (const value of [row.before_value,row.after_value]) if (value) value.id=row.entity_id
  }
  for (const group of records.change_set) for (const item of group.items)
    if (item.type==='photo') item.id=photos.get(item.id)??item.id

  for (const merge of records.alias_history) {
    merge.refs.photos=merge.refs.photos.map((id:string)=>photos.get(id)??id)
    merge.checkpoint=''
  }
  const claims=records.membership.map(row=>[row.account_id,row.self_id])
  for (const row of records.membership) {
    row.review_scope=[]
    row.review_version=(row.review_version??0)+1
    row.delegated_by=null
    row.delegated_at=null
    row.self_id=null
    row.awaiting_review=(row.active || row.awaiting_review) && row.account_id!==account.id
    row.active=row.account_id===account.id
    row.permission_version++
  }
  const restores=records.change_set.filter(row=>row.restored_from).map(row=>[row.id,row.restored_from])
  for (const row of records.change_set) row.restored_from=null
  await client.query("SELECT set_config('family.archive_id',$1,true),set_config('family.account_id',$2,true)",[archive,account.id])
  for (const table of tables) {
    if (table==='revision') await client.query('DELETE FROM revision WHERE archive_id=$1',[archive])
    if (!records[table].length) continue
    const result=await client.query('INSERT INTO '+table+' SELECT * FROM jsonb_populate_recordset(NULL::'+table+',$1::jsonb)',
      [JSON.stringify(records[table])])
    if (result.rowCount!==records[table].length) throw new Problem(422,'记录数量核对失败。')
  }
  for (const [owner,person] of claims) if (person)
    await client.query('UPDATE membership SET self_id=$3 WHERE archive_id=$1 AND account_id=$2',[archive,owner,person])
  for (const [group,revision] of restores)
    await client.query('UPDATE change_set SET restored_from=$3 WHERE archive_id=$1 AND id=$2',[archive,group,revision])
  await audit(client,archive,account.id,archive,'restore_archive',1)
  return {created:bundle.manifest.created,people:records.person.length,events:records.life_event.length,
    photos:records.photograph.length,history:records.revision.length}
}

export async function legacyRoutes(app:FastifyInstance) {
  app.post<{Body:{password:string;phrase:string}}>('/exports/legacy',{config,schema:{headers,body:object({password:passwordField,phrase})}},
    async (request,reply)=>{
      const output=await access(request,async (client,identity)=>{
        const {password,phrase}=request.body
        await recheck(client,identity,password)
        if (password===phrase) throw new Problem(422,'请另设独立的恢复口令。')
        const output=await encrypt(await capture(client,identity),phrase)
        await audit(client,identity.archiveId,identity.accountId,randomUUID(),'export_archive',1)
        return output
      })
      return reply.header('Content-Disposition','attachment; filename="family.ftpack"').type('application/octet-stream').send(output)
    })

  app.post<{Body:{login:string;password:string;phrase:string;file:string}}>('/restore',{config,bodyLimit:130*1024*1024,
    schema:{body:object({login:textField(48),password:passwordField,phrase,file:textField(128*1024*1024)})}},
    async request=>{
      let created:string|undefined
      try {
        return await transaction(async client=>{
          if ((await client.query('SELECT FROM account LIMIT 1')).rowCount) throw new Problem(409,'仅允许恢复到空环境。')
          const {file,login,password,phrase}=request.body
          const bundle=await decrypt(Buffer.from(file,'base64'),phrase)
          return restore(client,bundle,login.trim(),password,path=>{created=path})
        })
      } catch (error) {
        if (created) await rm(created,{recursive:true,force:true})
        throw error
      }
    })
}
