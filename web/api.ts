export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function api<Result>(path: string, body?: object, version?: number, key?: string): Promise<Result> {
  const response = await fetch('/api/v1' + path, {
    method: version !== undefined ? 'PATCH' : body ? 'POST' : 'GET',
    headers: body ? {
      'Content-Type': 'application/json',
      'X-Family-Request': '1',
      'Idempotency-Key': key ?? crypto.randomUUID(),
      ...(version !== undefined && { 'If-Match': '"' + version + '"' })
    } : {},
    body: JSON.stringify(body)
  })
  const result = await response.json()
  if (!response.ok) throw new ApiError(response.status, result.message)
  return result
}
