// 测试环境：Node 自带的 Request/Response 足够跑 Worker，只需要 stub 上游 fetch 和 Cache API。

export function jsonResponse(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    ...init
  })
}

export function stubFetch(handler) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url
    calls.push({ url, init })
    return handler(url, init)
  }
  return {
    calls,
    restore() {
      globalThis.fetch = original
    }
  }
}

// 收集 ctx.waitUntil，测试里可以等后台写缓存完成
export function makeCtx() {
  const pending = []
  return {
    pending,
    waitUntil(promise) {
      pending.push(promise)
    },
    flush() {
      return Promise.all(pending)
    }
  }
}

export function makeRequest(path, headers = {}) {
  return new Request('https://tvhub.test' + path, {
    headers: { Accept: 'application/json', ...headers }
  })
}

// 极简 Cache API 桩：键值存 Response，命中时 clone，避免 body 被读第二次
export function installCache() {
  const store = new Map()
  globalThis.caches = {
    default: {
      async match(key) {
        const hit = store.get(String(key))
        return hit ? hit.clone() : undefined
      },
      async put(key, response) {
        store.set(String(key), response.clone())
      },
      async delete(key) {
        return store.delete(String(key))
      }
    }
  }
  return store
}

export function removeCache() {
  delete globalThis.caches
}
