import { HttpError } from './errors.js'

// 所有上游请求都走这里：统一挂超时，调用方只负责把 AbortError 翻译成业务错误。
export async function fetchWithTimeout(input, init, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function readTextLimited(response, maxBytes) {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new HttpError(413, '片源返回内容过大', 'too_large')
      }
      chunks.push(decoder.decode(value, { stream: true }))
    }
    chunks.push(decoder.decode())
    return chunks.join('')
  } finally {
    reader.releaseLock?.()
  }
}

export async function readBytesLimited(response, maxBytes) {
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new HttpError(413, '图片过大')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock?.()
  }
  const buffer = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    buffer.set(chunk, offset)
    offset += chunk.byteLength
  }
  return buffer
}

export function corsHeaders(request, env) {
  const origin = request.headers.get('Origin')
  if (!origin) return {}
  const self = new URL(request.url).origin
  const allowed = String((env && env.ALLOWED_ORIGIN) || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  if (origin !== self && !allowed.includes(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  }
}

export function json(data, status, request, env, extraHeaders) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(request ? corsHeaders(request, env) : {}),
    ...(extraHeaders || {})
  }
  return new Response(JSON.stringify(data), { status: status || 200, headers })
}
