import type { FastifyInstance } from 'fastify'
import type { PoolClient } from 'pg'
import { checkPassword, digest, encodePassword } from './auth.js'
import { missing, Problem, transaction } from './db.js'
import { access, change, checkVersion, headers, params, uuid, versioned } from './tree.js'
import { object } from './memories.js'

export async function audit(client:PoolClient, archive:string, actor:string, subject:string, action:string, version:number, note='') {
  await client.query(`WITH logged AS (
    INSERT INTO collaboration_log(archive_id,actor,subject,action,version,note)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING id)
    INSERT INTO outbox SELECT id FROM logged`,[archive,actor,subject,action,version,note])
}

type Credentials = {login:string;code:string}
type Invite = Credentials & {role:'member'|'viewer'; people:string[];target:string|null; hours:number}
const credentials = {login:{type:'string',pattern:'\\S',maxLength:48},code:uuid}
const config = {rateLimit:{max:16,timeWindow:'1 minute'}}
const invalid = () => new Problem(404,'请核对账号和邀请码，邀请可能已到期或撤销。')

export async function invitations(app:FastifyInstance) {
  app.get('/members',request => access(request,async (client,identity) => {
    if (!identity.canEdit) throw missing()
    const args = [identity.archiveId]
    const invites = await client.query(`SELECT id,login,role,target,people,version,expires_at AS "expiresAt",
      CASE WHEN state='pending' AND expires_at<=now() THEN 'expired' ELSE state END AS state
      FROM invitation WHERE archive_id=$1 ORDER BY expires_at DESC`,args)
    const members = await client.query(`SELECT account_id AS id,login,role,self_id AS target,permission_version AS version,review_scope AS "reviewScope",review_version AS "reviewVersion",
      ARRAY(SELECT person_id FROM person_read WHERE archive_id=$1 AND account_id=account.id) AS people
      FROM membership JOIN account ON account_id=account.id
      WHERE archive_id=$1 AND membership.active AND role!='admin' ORDER BY login`,args)
    return {invites:invites.rows,members:members.rows}
  }))

  app.post<{Body:Invite}>('/invitations',{bodyLimit:65536,schema:{headers,body:object({...credentials,
    role:{enum:['member','viewer']},people:{type:'array',items:uuid,minItems:1,maxItems:1000,uniqueItems:true},
    target:{anyOf:[uuid,{type:'null'}]},hours:{type:'integer',minimum:1,maximum:168}
  })}},request => change(request,async (client,{archiveId,accountId}) => {
    const {code,people,role,target,hours} = request.body
    const login = request.body.login.trim()
    if ((role==='member' && !target) || (target && !people.includes(target))) throw new Problem(422,'请在可见人物中选择认领对象。')
    const found = await client.query('SELECT id,name FROM person WHERE archive_id=$1 AND id=ANY($2::uuid[])',[archiveId,people])
    if (found.rowCount!==people.length) throw missing()
    const account = (await client.query(`SELECT account.id,member.active,member.awaiting_review FROM account LEFT JOIN membership member
      ON member.account_id=account.id AND member.archive_id=$1 WHERE login=$2`,[archiveId,login])).rows[0]
    if (account && (account.active!==false || account.awaiting_review)) throw new Problem(409,'该账号不能接受本次邀请。')
    const preview = found.rows.map(person => ({...person,claim:person.id===target}))
    const result = await client.query(`INSERT INTO invitation
      (archive_id,issuer,login,role,target,people,preview,token_hash,expires_at,recipient)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()+$9 * interval '1 hour',$10)
      ON CONFLICT DO NOTHING RETURNING id`,[archiveId,accountId,login,role,target,people,JSON.stringify(preview),digest(code),hours,account?.id])
    if (!result.rowCount) throw new Problem(409,'请重新生成邀请码。')
    const id = result.rows[0].id
    await audit(client,archiveId,accountId,id,'invite',1)
    return id
  }))

  app.post<{Body:Credentials}>('/invitations/preview',{config,schema:{body:object(credentials)}},request =>
    transaction(async client => {
      const result = await client.query(`SELECT role,preview,expires_at AS "expiresAt", recipient IS NOT NULL AS existing
        FROM invitation WHERE login=$1 AND token_hash=$2 AND state='pending' AND expires_at>now()`,
        [request.body.login.trim(),digest(request.body.code)])
      if (!result.rowCount) throw invalid()
      return result.rows[0]
    }))

  app.post<{Body:Credentials & {password:string;confirm:boolean}}>('/invitations/accept',{config,schema:{
    body:object({...credentials,password:{type:'string',minLength:10,maxLength:128,pattern:'\\S'},confirm:{type:'boolean'}})
  }},async request => {
    const {code,password,confirm} = request.body
    const login = request.body.login.trim()
    const conflict = await transaction(async client => {
      const args = [login,digest(code)]
      const lock = await client.query(`SELECT FROM archive WHERE id=(SELECT archive_id FROM invitation
        WHERE login=$1 AND token_hash=$2) FOR UPDATE`,args)
      if (!lock.rowCount) throw invalid()
      const invite = (await client.query(`SELECT * FROM invitation WHERE login=$1 AND token_hash=$2
        AND expires_at>clock_timestamp() AND state IN ('pending','accepted') FOR UPDATE`,args)).rows[0]
      if (!invite) throw invalid()
      const {archive_id:archive,id,issuer,role,target,people} = invite
      const account = (await client.query('SELECT * FROM account WHERE login=$1 AND active',[login])).rows[0]
      if (account) await checkPassword(password,account.password_hash)
      if ((account?.id ?? null)!==invite.recipient) throw invalid()
      const active = await client.query(`SELECT account_id FROM membership WHERE archive_id=$1 AND (active OR awaiting_review)
        AND (account_id=$2 OR self_id=$3)`,[archive,account?.id,target])
      if (invite.state==='accepted') {
        if (!active.rows.some(row=>row.account_id===account?.id)) throw invalid()
        return false
      }
      if (!confirm || active.rowCount) {
        await client.query("UPDATE invitation SET state='conflict',version=version+1 WHERE id=$1 AND archive_id=$2",[id,archive])
        await audit(client,archive,issuer,id,'claim_conflict',2,confirm?'已有认领':'接收者要求核对')
        return true
      }
      const owner = account?.id ?? (await client.query('INSERT INTO account(login,password_hash) VALUES ($1,$2) RETURNING id',
        [login,await encodePassword(password)])).rows[0].id
      await client.query(`INSERT INTO membership(archive_id,account_id,role,self_id) VALUES ($1,$2,$3,$4)
        ON CONFLICT(archive_id,account_id) DO UPDATE SET active=true,role=$3,self_id=$4,permission_version=membership.permission_version+1`,
        [archive,owner,role,target])
      await client.query('INSERT INTO person_read SELECT $1,$2,unnest($3::uuid[])',[archive,owner,people])
      await client.query(`UPDATE invitation SET state='accepted',recipient=$1,consumed_at=now(),version=version+1
        WHERE archive_id=$2 AND id=$3`,[owner,archive,id])
      await audit(client,archive,owner,id,'accept',2)
      return false
    })
    if (conflict) throw new Problem(409,'已暂停认领，请管理员核对后重新邀请。')
    return {login}
  })

  for (const resource of ['members','invitations']) {
    app.post<{Params:{id:string}}>('/'+resource+'/:id/revoke',{schema:{params,headers:versioned,body:object({})}},
    request => change(request,async (client,{archiveId,accountId}) => {
      const {id} = request.params
      const args = [archiveId,id]
      const member = resource==='members'
      const result = await client.query(member
        ? `UPDATE membership SET active=false,self_id=NULL,permission_version=permission_version+1
          WHERE archive_id=$1 AND account_id=$2 AND role!='admin' AND active RETURNING permission_version AS version`
        : `UPDATE invitation SET state='revoked',version=version+1
          WHERE archive_id=$1 AND id=$2 AND state IN ('pending','conflict') RETURNING version`,args)
      if (!result.rowCount) throw missing()
      const {version} = result.rows[0]
      checkVersion(request,version-1)
      if (member) {
        await client.query("UPDATE succession SET state='cancelled',version=version+1 WHERE archive_id=$1 AND candidate=$2 AND state='pending'",args)
        for (const table of ['person_read','relationship_read','login_session'])
          await client.query('DELETE FROM '+table+' WHERE archive_id=$1 AND account_id=$2',args)
        await client.query(`UPDATE invitation SET state='revoked',version=version+1 WHERE archive_id=$1
          AND (recipient=$2 OR login=(SELECT login FROM account WHERE id=$2)) AND state!='revoked'`,args)
      }
      await audit(client,archiveId,accountId,id,member?'remove_member':'revoke',version)
      return id
    }))
  }
}
