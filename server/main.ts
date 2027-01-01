import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import serve from '@fastify/static'
import { resolve } from 'node:path'
import { migrate, pool, Problem } from './db.js'
import { delegation } from './delegation.js'
import { links } from './links.js'
import { merge } from './merge.js'
import { succession } from './succession.js'
import { sharing } from './sharing.js'
import { legacyRoutes } from './legacy.js'
import { invitations } from './invitations.js'
import { changes } from './changes.js'
import { authRoutes } from './auth.js'
import { treeRoutes } from './tree.js'
import { memoryRoutes } from './memories.js'

const port = Number(process.env.PORT ?? 3210)
const app = Fastify({
  bodyLimit: 4096,
  ajv: { customOptions: { removeAdditional: false, coerceTypes: false } }
})
await migrate()
await app.register(cookie)
await app.register(rateLimit, { global: false })
await app.register(swagger, { openapi: { info: { title: '家族档案', version: '0.6.0' } } })

app.addHook('onRequest', async (request, reply) => {
  reply.header('Cache-Control','private, no-store')
  reply.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  reply.header('X-Content-Type-Options', 'nosniff')
  reply.header('Referrer-Policy', 'no-referrer')
  const host = request.headers.host
  if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) throw new Problem(403, '请通过本机地址访问。')
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (request.headers.origin !== 'http://' + host || request.headers['x-family-request'] !== '1') {
      throw new Problem(403, '请从本机档案页面提交。')
    }
  }
})

app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
  const status = error.statusCode ?? 500
  if (status >= 500) console.error(request.method, request.routeOptions.url, error.code ?? error.name)
  const message = error instanceof Problem ? error.message
    : status === 429 ? '尝试次数过多，请稍后再试。'
    : status >= 500 ? '服务暂时不可用，请稍后再试。' : '请检查填写内容。'
  reply.code(status).send({ message })
})
await app.register(authRoutes, { prefix: '/api/v1' })
await app.register(delegation, {prefix:'/api/v1'})
await app.register(links, {prefix:'/api/v1'})
await app.register(merge, {prefix:'/api/v1'})
await app.register(succession, { prefix:'/api/v1' })
await app.register(sharing, { prefix:'/api/v1' })
await app.register(legacyRoutes, { prefix:'/api/v1' })
await app.register(invitations, { prefix:'/api/v1' })
await app.register(changes, { prefix:'/api/v1' })
await app.register(treeRoutes, { prefix: '/api/v1' })
await app.register(memoryRoutes, { prefix: '/api/v1' })
app.get('/api/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger())
await app.register(serve, { root: resolve('dist'), cacheControl: false })
await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' })
for (const signal of ['SIGINT','SIGTERM']) {
  process.once(signal, async () => {
    await app.close()
    await pool.end()
  })
}
