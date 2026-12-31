import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Photo } from '../shared/memories.js'
import { digest } from './auth.js'
import { missing, Problem } from './db.js'
import { access, change, checkVersion, headers, params, uuid, versioned } from './tree.js'
import { audience, flag, object, preview, requirePeople, textField, type Preview } from './memories.js'

export const media = process.env.FAMILY_MEDIA ?? 'data/media'
const limit = 20*1024*1024

async function convert(input:Buffer) {
  try {
    const image = sharp(input,{limitInputPixels:40000000,failOn:'warning'})
    const {format,pages} = await image.metadata()
    if (!['jpeg','png','webp'].includes(format) || (pages && pages>1)) throw new Error()
    const copy = await image.rotate().resize(2048,2048,{fit:'inside',withoutEnlargement:true})
      .jpeg({quality:88}).toBuffer()
    return {mime:'image/'+format,copy}
  } catch {
    throw new Problem(422,'请使用有效的静态 JPEG、PNG 或 WebP，最多 4000 万像素。')
  }
}

export async function photoRoutes(app:FastifyInstance) {
  app.addContentTypeParser('application/octet-stream',{parseAs:'buffer',bodyLimit:limit},async (_request:FastifyRequest,body:Buffer) => body)
  for (const route of ['/uploads','/contributions']) app.post<{Body:Buffer}>(route,{bodyLimit:limit,schema:{headers}},async request => {
    if (!Buffer.isBuffer(request.body)) throw new Problem(422,'请选择图片。')
    let created:string | undefined
    try {
      return await change(request,async (client,{archiveId,accountId,permissionVersion}) => {
        const {mime,copy} = await convert(request.body)
        const id = randomUUID()
        const folder = join(media,archiveId,id)
        await mkdir(folder,{recursive:true,mode:0o700})
        created = folder
        await writeFile(join(folder,'original'),request.body,{flag:'wx',mode:0o600})
        await writeFile(join(folder,'copy.jpg'),copy,{flag:'wx',mode:0o600})
        if (route==='/contributions') await client.query(`INSERT INTO staged_upload(archive_id,id,owner_id,permission_version,mime,original_hash,copy_hash)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`,[archiveId,id,accountId,permissionVersion,mime,digest(request.body),digest(copy)])
        else await client.query(`INSERT INTO photograph(archive_id,id,mime,original_hash,copy_hash)
          VALUES ($1,$2,$3,$4,$5)`,[archiveId,id,mime,digest(request.body),digest(copy)])
        return id
      },route==='/contributions')
    } catch (error) {
      if (created) await rm(created,{recursive:true,force:true})
      throw error
    }
  })

  app.get<{Params:{id:string}}>('/contributions/:id',{schema:{params}},async (request,reply) => {
    const file = await access(request,async (client,{archiveId,accountId,canEdit}) => {
      const {id} = request.params
      const found = await client.query(`SELECT copy_hash FROM staged_upload upload WHERE archive_id=$1 AND id=$2
        AND (owner_id=$3 OR ($4 AND EXISTS(SELECT FROM change_set changes WHERE changes.archive_id=$1
          AND changes.author=upload.owner_id AND changes.state='submitted'
          AND changes.items @> jsonb_build_array(jsonb_build_object('type','photo','id',$2::uuid)))))`,
        [archiveId,id,accountId,canEdit])
      if (!found.rowCount) throw missing()
      const file = await readFile(join(media,archiveId,id,'copy.jpg'))
      if (digest(file)!==found.rows[0].copy_hash) throw missing()
      return file
    })
    return reply.type('image/jpeg').send(file)
  })

  const reference = {anyOf:[uuid,{type:'null'}]}
  app.patch<{Params:{id:string};Body:Photo}>('/photos/:id',{schema:{params,headers:versioned,
    body:object({personId:reference,eventId:reference,source:textField(300),caption:textField(300),shared:flag})}},
  request => change(request,async (client,{archiveId}) => {
    const {personId,eventId,caption,source,shared} = request.body
    const {id} = request.params
    if (!personId && !eventId) throw new Problem(422,'请关联人物或事件。')
    const current = await client.query('SELECT version FROM photograph WHERE archive_id=$1 AND id=$2',[archiveId,id])
    if (!current.rowCount) throw missing()
    checkVersion(request,current.rows[0].version)
    if (personId) await requirePeople(client,archiveId,[personId])
    if (eventId) {
      const parent = await client.query('SELECT FROM life_event WHERE archive_id=$1 AND id=$2',[archiveId,eventId])
      if (!parent.rowCount) throw missing()
    }
    await client.query(`UPDATE photograph SET person_id=$3,event_id=$4,caption=$5,source=$6,shared=$7,
      is_avatar=is_avatar AND person_id IS NOT DISTINCT FROM $3,
      updated_at=now(),version=version+1 WHERE archive_id=$1 AND id=$2`,[archiveId,id,personId,eventId,caption,source,shared])
    return id
  }))

  app.patch<{Params:{id:string};Body:{photoId:string|null;previousId:string|null}}>('/people/:id/avatar',{
    schema:{params,headers:versioned,body:object({photoId:reference,previousId:reference})}
  },request => change(request,async (client,{archiveId}) => {
    const {id} = request.params
    const {photoId,previousId} = request.body
    const person = await client.query('SELECT version FROM person WHERE archive_id=$1 AND id=$2',[archiveId,id])
    if (!person.rowCount) throw missing()
    checkVersion(request,person.rows[0].version)
    const current = await client.query('SELECT id FROM photograph WHERE archive_id=$1 AND person_id=$2 AND is_avatar',[archiveId,id])
    if ((current.rows[0]?.id ?? null) !== previousId) throw new Problem(412,'头像已更新，请刷新后核对。')
    if (photoId === previousId) return id
    if (previousId) {
      await client.query(`UPDATE photograph SET is_avatar=false,version=version+1,updated_at=now()
        WHERE archive_id=$1 AND id=$2`,[archiveId,previousId])
    }
    if (photoId) {
      const updated = await client.query(`UPDATE photograph SET is_avatar=true,person_id=$2,version=version+1,updated_at=now()
        WHERE archive_id=$1 AND id=$3 AND (person_id=$2 OR (person_id IS NULL AND event_id IS NULL))`,
        [archiveId,id,photoId])
      if (!updated.rowCount) throw missing()
    }
    return id
  }))

  for (const variant of ['original','copy.jpg','avatar.jpg']) {
    app.get<{Params:{id:string};Querystring:Preview}>('/media/:id/'+variant,{schema:{params,querystring:preview}},
    async (request,reply) => {
      const result = await access(request,async (client,identity) => {
        const admin = await audience(client,identity,request.query.viewer)
        const original = variant === 'original'
        if (original && !admin) throw missing()
        const {id} = request.params
        const found = await client.query('SELECT mime,original_hash,copy_hash,is_avatar FROM photograph WHERE archive_id=$1 AND id=$2',
          [identity.archiveId,id])
        if (!found.rowCount) throw missing()
        const photo = found.rows[0]
        if (variant === 'avatar.jpg' && !photo.is_avatar) throw missing()
        const file = await readFile(join(media,identity.archiveId,id,original ? 'original' : 'copy.jpg'))
        if (digest(file) !== (original ? photo.original_hash : photo.copy_hash)) throw new Problem(500,'照片校验失败，请核对备份。')
        if (variant === 'avatar.jpg') {
          const thumbnail = await sharp(file).resize(192,192,{fit:'cover'}).jpeg({quality:88}).toBuffer()
          return {file:thumbnail,mime:'image/jpeg'}
        }
        return {file,mime:original ? photo.mime : 'image/jpeg'}
      })
      return reply.type(result.mime).send(result.file)
    })
  }
}
