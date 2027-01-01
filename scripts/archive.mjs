import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [operation,project,directory] = process.argv.slice(2)
if (!['backup','restore'].includes(operation) || !project || !directory)
  throw new Error('用法：node scripts/archive.mjs backup|restore 项目名 备份目录')

function compose(args,file,mode) {
  const descriptor = file && openSync(join(directory,file),mode,0o600)
  try {
    const result = spawnSync('docker',['compose','-p',project,...args],{
      stdio:[mode==='r'?descriptor:'ignore',mode==='wx'?descriptor:'pipe','inherit'],encoding:'utf8',maxBuffer:64*1024*1024
    })
    if (result.status!==0) throw result.error ?? new Error('执行失败 '+args[0])
    return result.stdout?.trim()
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
}
const database = ['exec','-T','db']
const credentials = ['-U','postgres','-d','family']
const media = ['run','--rm','--no-deps','-T','app']
const query = sql => compose([...database,'psql',...credentials,'-At','-v','ON_ERROR_STOP=1','-c',sql])
async function hash(file) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(join(directory,file))) digest.update(chunk)
  return digest.digest('hex')
}
async function hashes() {
  return {database:await hash('family.dump'),photos:await hash('media.tar')}
}
function verify() {
  const uploads = query("SELECT to_regclass('public.staged_upload') IS NOT NULL")==='t'
    ? ' UNION ALL SELECT archive_id,id,original_hash,copy_hash FROM staged_upload' : ''
  const expected = query(`WITH photos AS (SELECT archive_id,id,original_hash,copy_hash FROM photograph${uploads})
    SELECT original_hash||'  ./'||archive_id||'/'||id||'/original' FROM photos
    UNION ALL SELECT copy_hash||'  ./'||archive_id||'/'||id||'/copy.jpg' FROM photos ORDER BY 1`)
  const found = compose([...media,'sh','-ec','cd /app/media && find . -type f -exec sha256sum {} + | sort'])
  if (expected!==found) throw new Error('媒体文件与数据库校验值不一致，已中止。')
  const counts = query(`SELECT (SELECT count(*) FROM person),(SELECT count(*) FROM relationship),
    (SELECT count(*) FROM biography),(SELECT count(*) FROM life_event),
    (SELECT count(*) FROM event_actor),(SELECT count(*) FROM photograph),(SELECT count(*) FROM revision)`)
  return {counts,files:expected}
}
function offline() {
  if (compose(['ps','--status','running','-q','app'])) throw new Error('请先停止此项目的应用。')
}
offline()
const manifest = join(directory,'manifest.json')
if (operation==='backup') {
  mkdirSync(directory,{mode:0o700})
  const snapshot = verify()
  compose([...database,'pg_dump',...credentials,'-Fc','--exclude-table-data=public.login_session'],'family.dump','wx')
  compose([...media,'tar','-C','/app/media','-cf','-','.'],'media.tar','wx')
  offline()
  if (JSON.stringify(verify())!==JSON.stringify(snapshot)) throw new Error('备份期间数据发生变化。')
  writeFileSync(manifest,JSON.stringify({version:1,created:new Date(),snapshot,hashes:await hashes()},null,2),{flag:'wx',mode:0o600})
  console.log('备份完成',snapshot.counts)
} else {
  const saved = JSON.parse(readFileSync(manifest,'utf8'))
  if (saved.version!==1 || JSON.stringify(saved.hashes)!==JSON.stringify(await hashes())) throw new Error('备份校验失败。')
  if (query("SELECT count(*) FROM pg_tables WHERE schemaname='public'")!=='0' ||
      compose([...media,'sh','-ec','ls -A /app/media'])) throw new Error('仅可恢复到空数据库和空媒体卷。')
  compose([...database,'pg_restore',...credentials,'--single-transaction'],'family.dump','r')
  compose([...media,'tar','-C','/app/media','-xf','-'],'media.tar','r')
  if (query("SELECT to_regclass('public.invitation') IS NOT NULL")==='t')
    query("UPDATE invitation SET state='revoked',version=version+1 WHERE state IN ('pending','conflict')")
  if (query("SELECT to_regclass('public.succession') IS NOT NULL")==='t')
    query("UPDATE succession SET state='cancelled',version=version+1 WHERE state='pending'")
  if (query("SELECT to_regclass('public.link_case') IS NOT NULL")==='t')
    query("UPDATE link_case SET state='revoked',source_data=NULL,target_data=NULL,grant_data=NULL,source_ok=false,target_ok=false,version=version+1 WHERE state NOT IN ('declined','revoked')")
  const restored = verify()
  if (JSON.stringify(restored)!==JSON.stringify(saved.snapshot) || query('SELECT count(*) FROM login_session')!=='0')
    throw new Error('恢复后记录数量、媒体或会话核对失败。')
  console.log('恢复验证通过',restored.counts)
}
