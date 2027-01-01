import { translateUI as ui } from './i18n.js'
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Album } from '../shared/memories.js'
import type { Person } from '../shared/model.js'
import { api, uploadPhoto } from './api.js'
import type { Props } from './Editor.js'

export function AvatarEditor({person,close,busy,error,clear,save,run}:Props & {person:Person;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [photos,setPhotos] = useState<Album['photos']>([])
  const previousId = person.avatarId ?? null
  const [choice,setChoice] = useState(previousId)
  const [uploaded,setUploaded] = useState<string>()
  useEffect(() => {
    dialog.current?.showModal()
    run(async () => {
      const album = await api<Album>('/memories')
      setPhotos(album.photos.filter(photo => photo.personId === person.id || (!photo.personId && !photo.eventId)))
    })
  },[])
  function apply(photoId:string|null) {
    run(async () => {
      await save('/people/'+person.id+'/avatar',{photoId,previousId},person.version)
      close()
    })
  }
  const preview = (id:string) => '/api/v1/media/'+id+'/copy.jpg'
  return <dialog ref={dialog} aria-labelledby="portrait-title" className="portrait-dialog"
    onCancel={event => {event.preventDefault();if (!busy) close()}}>
    <div className="between">
      <h2 id="portrait-title">{person.name}{ui('的头像')}</h2>
      <button className="plain" disabled={busy} onClick={close} aria-label={ui('关闭')}><X size={20}/></button>
    </div>
    <span className="avatar">{choice ? <img src={preview(choice)} alt={ui('头像预览')}/> : Array.from(person.name)[0]}</span>
    <label>{ui('上传头像')}
      <input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" onChange={event => {
        const file = event.target.files?.[0]
        event.target.value=''
        if (!file) return
        run(async () => {
          const id = await uploadPhoto(file)
          setUploaded(id)
          setChoice(id)
        })
      }}/>
    </label>
    <p>{ui('图片将居中裁剪。新上传的照片默认私密，取消后仍保留为相册草稿。')}</p>
    {!!photos.length && <>
      <h3>{ui('此人的照片和相册草稿')}</h3>
      <div className="gallery">
        {photos.map(photo => <button key={photo.id} disabled={busy} aria-pressed={choice===photo.id}
          onClick={() => {clear();setChoice(photo.id)}}>
          <img src={preview(photo.id)} alt={photo.caption || (photo.personId ? ui('人物照片') : ui('照片草稿'))}/>
        </button>)}
        {uploaded && <button disabled={busy} aria-pressed={uploaded===choice} onClick={() => setChoice(uploaded)}>
          <img src={preview(uploaded)} alt={ui('刚上传的照片')}/>
        </button>}
      </div>
    </>}
    <p>{ui('头像沿用照片的查看权限。更换或移除头像不会删除照片。')}</p>
    {error && <p role="alert">{ui(error)}</p>}
    <div className="actions">
      {previousId && <button className="plain" disabled={busy} onClick={() => apply(null)}>{ui('移除头像')}</button>}
      <button disabled={busy} onClick={close}>{ui('取消')}</button>
      <button className="primary" disabled={busy || !choice || choice===previousId} onClick={() => apply(choice)}>{ui('保存头像')}</button>
    </div>
  </dialog>
}
