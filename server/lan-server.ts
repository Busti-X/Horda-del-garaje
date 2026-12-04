import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineRoom, defineServer } from 'colyseus'
import { LanRoom } from './lan-room.ts'

type LanRequest = { method: string; path: string }
type LanResponse = {
  status(code: number): LanResponse
  json(body: unknown): LanResponse
  sendStatus(code: number): void
  sendFile(path: string, callback?: (error?: Error) => void): void
}
type LanNext = (error?: Error) => void
type LanExpressApp = {
  get(path: string, handler: (_req: LanRequest, res: LanResponse) => unknown): unknown
  use(handler: (req: LanRequest, res: LanResponse, next: LanNext) => void): unknown
}

const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '..')
const dist = resolve(root, 'dist')
const server = defineServer({
  rooms: { garage: defineRoom(LanRoom) },
  express: (app: LanExpressApp) => {
    app.get('/healthz', (_req, res) => res.status(200).json({ ok: true, service: 'horda-garaje-lan', port: Number(process.env.PORT ?? 2567) }))
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') { next(); return }
      let pathname: string
      try { pathname = decodeURIComponent(req.path) } catch { res.sendStatus(400); return }
      const candidate = resolve(dist, `.${pathname}`)
      if (candidate !== dist && !candidate.startsWith(`${dist}${sep}`)) { res.sendStatus(404); return }
      res.sendFile(candidate, error => {
        if (!error) return
        if (pathname.includes('.')) { next(error); return }
        res.sendFile(resolve(dist, 'index.html'))
      })
    })
  },
})

const port = Number(process.env.PORT ?? 2567)
const host = process.env.HOST ?? '0.0.0.0'
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT debe ser un puerto entre 1 y 65535.')
await server.listen(port, host)
console.log(`Horda del Garaje LAN lista en http://${host === '0.0.0.0' ? 'localhost' : host}:${port} (bind ${host})`)
