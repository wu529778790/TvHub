import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publicDir = path.join(root, 'public')
const port = Number(process.env.PORT || 8787)

const memoryCache = new Map()

globalThis.caches = {
  default: {
    async match(key) {
      const entry = memoryCache.get(String(key))
      if (!entry) return undefined
      if (entry.expiresAt < Date.now()) {
        memoryCache.delete(String(key))
        return undefined
      }
      return new Response(entry.body.slice(0), { headers: entry.headers })
    },
    async put(key, response) {
      const body = await response.clone().arrayBuffer()
      memoryCache.set(String(key), {
        body,
        headers: Object.fromEntries(response.headers),
        expiresAt: Date.now() + 10 * 60 * 1000
      })
    },
    async delete(key) {
      return memoryCache.delete(String(key))
    }
  }
}

const { default: worker } = await import('../src/index.js')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2'
}

const assets = {
  async fetch(request) {
    const url = new URL(request.url)
    let pathname = '/'
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      pathname = url.pathname
    }
    if (pathname === '/') pathname = '/index.html'
    const filePath = path.join(publicDir, path.normalize(pathname))

    if (!filePath.startsWith(publicDir)) {
      return new Response('Forbidden', { status: 403 })
    }

    try {
      const data = await readFile(filePath)
      return new Response(data, {
        headers: {
          'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        }
      })
    } catch {
      const data = await readFile(path.join(publicDir, 'index.html'))
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      })
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = `http://127.0.0.1:${port}${req.url}`

  try {
    const request = new Request(url, {
      method: req.method,
      headers: req.headers
    })
    const response = await worker.fetch(request, { ...process.env, ASSETS: assets }, { waitUntil: promise => promise.catch(() => {}) })
    const body = Buffer.from(await response.arrayBuffer())
    const headers = Object.fromEntries(response.headers)
    res.writeHead(response.status, headers)
    res.end(body)
  } catch (error) {
    console.error(error)
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('本地开发服务器出错：' + error.message)
  }
})

server.listen(port, () => {
  console.log(`TvHub 本地开发：http://127.0.0.1:${port}`)
})
