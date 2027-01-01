import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { PoolClient } from 'pg'
import { pool, transaction, Problem } from './db.js'

export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const sessionHash = (request: FastifyRequest) => digest(request.cookies.family || '')
const randomToken = () => randomBytes(32).toString('base64url')
const lifetime = 12 * 60 * 60
const settings = { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, settings, (error, key) => error ? reject(error) : resolve(key))
  })
}

type Credentials = { login: string; password: string }
export type Identity = { archiveId: string; accountId: string; login: string; selfId: string | null; canEdit: boolean; role:'admin'|'member'|'viewer'; permissionVersion:number }

export async function encodePassword(password:string) {
  const salt = randomToken()
  return salt + ':' + (await derive(password,salt)).toString('hex')
}

export async function checkPassword(password:string, encoded:string) {
  const [salt,hash] = encoded.split(':')
  if (!timingSafeEqual(await derive(password,salt),Buffer.from(hash,'hex'))) throw new Problem(401,'账号或密码不正确。')
}

export async function identify(client: PoolClient, request: FastifyRequest): Promise<Identity | undefined> {
  const { rows } = await client.query<Identity>(`
    SELECT m.archive_id AS "archiveId", m.account_id AS "accountId", m.self_id AS "selfId", a.login, m.role='admin' AS "canEdit",m.role,m.permission_version AS "permissionVersion"
    FROM login_session s JOIN membership m USING (archive_id, account_id)
    JOIN account a ON a.id = m.account_id
    WHERE s.token_hash = $1 AND s.expires_at > now() AND a.active AND m.active`, [sessionHash(request)])
  return rows[0]
}

async function initialize(client: PoolClient, login: string, password: string, independent=false) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('family.setup'))")
  if (!independent && (await client.query('SELECT FROM account LIMIT 1')).rowCount) {
    throw new Problem(409, '管理员已创建，请刷新后登录。')
  }
  if (independent && (await client.query("SELECT FROM account WHERE login=$1 UNION ALL SELECT FROM invitation WHERE login=$1 AND state='pending' AND expires_at>now()",[login])).rowCount)
    throw new Problem(409,'请使用新的独立账号。')
  const encoded = await encodePassword(password)
  const account = await client.query('INSERT INTO account(login,password_hash) VALUES ($1,$2) RETURNING id', [login, encoded])
  const accountId = account.rows[0].id
  const archive = await client.query('INSERT INTO archive(creator_id) VALUES ($1) RETURNING id', [accountId])
  const archiveId = archive.rows[0].id
  await client.query("INSERT INTO membership(archive_id,account_id,role) VALUES ($1,$2,'admin')", [archiveId, accountId])
  return { archiveId, accountId }
}

async function authenticate(client: PoolClient, login: string, password: string) {
  const { rows } = await client.query(`
    SELECT a.id AS "accountId", m.archive_id AS "archiveId", a.password_hash
    FROM account a JOIN membership m ON a.id=m.account_id
    WHERE a.login=$1 AND a.active AND m.active`, [login])
  const [salt, hash] = rows[0]?.password_hash.split(':') ?? [randomToken(), '']
  const actual = await derive(password, salt)
  if (!rows.length || !timingSafeEqual(actual, Buffer.from(hash, 'hex'))) {
    throw new Problem(401, '账号或密码不正确。')
  }
  return rows[0] as Identity
}

export async function authRoutes(app: FastifyInstance) {
  app.get('/session', async request => transaction(async client => {
    const identity = await identify(client, request)
    const initialized = Boolean(identity || (await client.query('SELECT FROM account LIMIT 1')).rowCount)
    return { initialized, login: identity?.login ?? null }
  }))

  for (const path of ['/setup','/login','/archives']) {
    app.post<{ Body: Credentials }>(path, {
      config: { rateLimit: { max: 8, timeWindow: '1 minute' } },
      schema: { body: {
        type: 'object', required: ['login','password'], additionalProperties: false,
        properties: {
          login: { type: 'string', minLength: 1, maxLength: 48, pattern: '\\S' },
          password: { type: 'string', minLength: 10, maxLength: 128, pattern: '\\S' }
        }
      } }
    }, async (request, reply) => {
      const login = request.body.login.trim()
      const token = randomToken()
      await transaction(async client => {
        const { accountId, archiveId } = path==='/login'?await authenticate(client,login,request.body.password)
          : await initialize(client,login,request.body.password,path==='/archives')
        await client.query('SELECT FROM archive WHERE id=$1 FOR SHARE',[archiveId])
        const active = await client.query('SELECT FROM membership WHERE archive_id=$1 AND account_id=$2 AND active',[archiveId,accountId])
        if (!active.rowCount) throw new Problem(401,'账号或密码不正确。')
        await client.query('DELETE FROM login_session WHERE expires_at <= now() OR token_hash=$1', [sessionHash(request)])
        await client.query(`INSERT INTO login_session(token_hash,account_id,archive_id,expires_at)
          VALUES ($1,$2,$3,now()+ $4 * interval '1 second')`, [digest(token),accountId,archiveId,lifetime])
      })
      reply.setCookie('family', token, { path: '/', httpOnly: true, sameSite: 'strict', maxAge: lifetime })
      return { initialized: true, login }
    })
  }

  app.post('/logout', async (request, reply) => {
    await pool.query('DELETE FROM login_session WHERE token_hash=$1', [sessionHash(request)])
    reply.clearCookie('family', { path: '/' })
    return { initialized: true, login: null }
  })
}
