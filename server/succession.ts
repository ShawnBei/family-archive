import type { FastifyInstance } from 'fastify'
import type { PoolClient } from 'pg'
import { checkPassword, digest, type Identity } from './auth.js'
import { missing, Problem } from './db.js'
import { audit } from './invitations.js'
import { object } from './memories.js'
import { access, change, checkVersion, params, versioned } from './tree.js'

export const config = {rateLimit:{max:10,timeWindow:'1 minute'}}
export const passwordField = {type:'string',minLength:10,maxLength:128}
export async function recheck(client:PoolClient,identity:Identity,password:string) {
  const account = await client.query('SELECT password_hash FROM account WHERE id=$1 AND active',[identity.accountId])
  if (!account.rowCount) throw missing()
  try { await checkPassword(password,account.rows[0].password_hash) }
  catch { throw new Problem(403,'当前账号密码不正确。') }
}

export async function succession(app:FastifyInstance) {
  app.get('/succession',request=>access(request,async (client,identity)=>{
    const {archiveId,accountId,canEdit} = identity
    if (identity.role==='viewer') throw missing()
    const pending = await client.query(`SELECT transfer.id,issuer.login AS issuer,candidate.login AS candidate,
      transfer.version,expires_at AS expires,transfer.candidate=$2 AS mine
      FROM succession transfer JOIN account issuer ON issuer.id=transfer.issuer
      JOIN account candidate ON candidate.id=transfer.candidate
      WHERE archive_id=$1 AND state='pending' AND expires_at>now() AND ($3 OR transfer.candidate=$2)`,
      [archiveId,accountId,canEdit])
    const members = canEdit ? (await client.query(`SELECT account_id AS id,login,role,account_id=$2 AS mine,
      permission_version AS version,awaiting_review AS held,
      ARRAY(SELECT name FROM person_read JOIN person ON person.archive_id=person_read.archive_id AND person.id=person_read.person_id
        WHERE person_read.archive_id=$1 AND person_read.account_id=account.id) AS scope
      FROM membership JOIN account ON account.id=membership.account_id
      WHERE archive_id=$1 AND account.active AND (membership.active OR awaiting_review) ORDER BY login`,[archiveId,accountId])).rows : []
    return {members,pending:pending.rows}
  }))

  const body = object({password:passwordField,action:{enum:['nominate','accept','decline','cancel','resign','resume','remove']}})
  app.post<{Params:{id:string};Body:{password:string;action:string}}>('/succession/:id',{config,schema:{params,headers:versioned,body}},
    request=>change(request,async (client,identity)=>{
      const {archiveId,accountId,canEdit} = identity
      const {id} = request.params
      const {password,action} = request.body
      const candidateAction = action==='accept'||action==='decline'
      if (!canEdit && !candidateAction) throw missing()
      await recheck(client,identity,password)
      const args = [archiveId,id]
      const record = (await client.query(`SELECT * FROM membership WHERE archive_id=$1 AND account_id=$2 FOR UPDATE`,args)).rows[0]
      let version:number
      let subject = id
      let changed:string|undefined
      if (candidateAction || action==='cancel') {
        const offer = (await client.query(`SELECT * FROM succession WHERE archive_id=$1 AND id=$2 AND state='pending'
          AND expires_at>clock_timestamp() FOR UPDATE`,args)).rows[0]
        if (!offer || (candidateAction && offer.candidate!==accountId)) throw missing()
        checkVersion(request,offer.version)
        version=offer.version+1
        if (action==='accept') {
          const promoted = await client.query(`UPDATE membership SET role='admin',permission_version=permission_version+1
            WHERE archive_id=$1 AND account_id=$2 AND active AND role='member' AND permission_version=$3
            AND EXISTS (SELECT FROM membership WHERE archive_id=$1 AND account_id=$4 AND role='admin' AND active)`,
            [archiveId,accountId,offer.candidate_version,offer.issuer])
          if (!promoted.rowCount) throw new Problem(409,'授权已变动，请重新邀请。')
          changed=accountId
          await client.query(`UPDATE change_set SET permission_version=permission_version+1
            WHERE archive_id=$1 AND author=$2 AND permission_version=$3 AND state NOT IN ('discarded','draft')`,
            [archiveId,accountId,offer.candidate_version])
        }
        await client.query('UPDATE succession SET state=$3,version=version+1 WHERE archive_id=$1 AND id=$2',
          [...args,action==='accept'?'accepted':action==='decline'?'declined':'cancelled'])
      } else {
        if (!record) throw missing()
        checkVersion(request,record.permission_version)
        version=record.permission_version+1
        if (action==='nominate') {
          if (!record.active || record.role!=='member') throw missing()
          await client.query(`UPDATE succession SET state='cancelled',version=version+1
            WHERE archive_id=$1 AND candidate=$2 AND state='pending' AND expires_at<=now()`,args)
          const result = await client.query(`INSERT INTO succession(archive_id,candidate,issuer,candidate_version) VALUES($1,$2,$3,$4)
            ON CONFLICT DO NOTHING RETURNING id`,[...args,accountId,record.permission_version])
          if (!result.rowCount) throw new Problem(409,'已邀请这位家人。')
          subject=result.rows[0].id
          version=1
        } else if (action==='resign') {
          if (id!==accountId) throw missing()
          const available = await client.query(`SELECT FROM membership JOIN account ON account.id=account_id
            WHERE archive_id=$1 AND account_id<>$2 AND role='admin' AND membership.active AND account.active`,args)
          if (!available.rowCount) throw new Problem(409,'请先等另一位管理员确认接任。')
          await client.query(`UPDATE membership SET role='member',permission_version=permission_version+1
            WHERE archive_id=$1 AND account_id=$2`,args)
          await client.query(`INSERT INTO person_read SELECT archive_id,account_id,self_id FROM membership
            WHERE archive_id=$1 AND account_id=$2 AND self_id IS NOT NULL ON CONFLICT DO NOTHING`,args)
          await client.query(`UPDATE succession SET state='cancelled',version=version+1 WHERE archive_id=$1 AND issuer=$2 AND state='pending'`,args)
          await client.query(`UPDATE invitation SET state='revoked',version=version+1 WHERE archive_id=$1 AND issuer=$2 AND state IN ('pending','conflict')`,args)
          changed=id
        } else {
          if (!record.awaiting_review || record.active) throw missing()
          await client.query(`UPDATE membership SET awaiting_review=false,active=$3,permission_version=permission_version+1,
            self_id=CASE WHEN $3 THEN self_id END WHERE archive_id=$1 AND account_id=$2`,[...args,action==='resume'])
          if (action==='remove') {
            for (const table of ['person_read','relationship_read'])
              await client.query('DELETE FROM '+table+' WHERE archive_id=$1 AND account_id=$2',args)
          }
        }
      }
      if (changed) await client.query('DELETE FROM login_session WHERE archive_id=$1 AND account_id=$2 AND token_hash<>$3',
        [archiveId,changed,digest(request.cookies.family!)])
      await audit(client,archiveId,accountId,subject,action,version)
      return subject
    },true))
}
