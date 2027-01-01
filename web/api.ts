import { locale } from './i18n.js'
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function uploadPhoto(file:File,contribution=false): Promise<string> {
  if (file.size>20*1024*1024) throw new ApiError(413,'请选择 20 MB 以内的图片。')
  const response = await fetch(contribution?'/api/v1/contributions':'/api/v1/uploads',{method:'POST',body:file,headers:{
    'Content-Type':'application/octet-stream','Idempotency-Key':crypto.randomUUID(),'X-Family-Request':'1'
  }})
  const result = await response.json()
  if (!response.ok) throw new ApiError(response.status,result.message)
  return result.id
}

export async function api<Result>(path: string, body?: object, version?: number, key?: string, post=false): Promise<Result> {
  const response = await fetch('/api/v1' + path, {
    method: !post && version !== undefined ? 'PATCH' : body ? 'POST' : 'GET',
    headers: body ? {
      'Content-Type': 'application/json',
      'X-Family-Request': '1',
      'X-Family-Language': locale,
      'Idempotency-Key': key ?? crypto.randomUUID(),
      ...(version !== undefined && { 'If-Match': '"' + version + '"' })
    } : {},
    body: JSON.stringify(body)
  })
  const result = await response.json()
  if (!response.ok) throw new ApiError(response.status, result.message)
  return result
}
