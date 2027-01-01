import { readFile, readdir } from 'node:fs/promises'
import { Pool, type PoolClient } from 'pg'

const passwordFile = process.env.PGPASSWORD_FILE
export const pool = new Pool({
  max:24,
  password: passwordFile ? (await readFile(passwordFile, 'utf8')).trim() : process.env.PGPASSWORD,
  connectionTimeoutMillis: 5000
})

export async function transaction<Result>(work: (client: PoolClient) => Promise<Result>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function migrate() {
  await transaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('family.migrations'))")
    await client.query('CREATE TABLE IF NOT EXISTS schema_migration (file text PRIMARY KEY, applied_at timestamptz DEFAULT now())')
    for (const file of (await readdir('migrations')).sort()) {
      if (!file.endsWith('.sql')) continue
      const applied = await client.query('SELECT FROM schema_migration WHERE file=$1', [file])
      if (applied.rowCount) continue
      await client.query(await readFile('migrations/' + file, 'utf8'))
      await client.query('INSERT INTO schema_migration(file) VALUES ($1)', [file])
    }
  })
}

export class Problem extends Error {
  constructor(public statusCode: number, message: string) { super(message) }
}

export function missing() {
  return new Problem(404, '找不到这条档案记录。')
}
