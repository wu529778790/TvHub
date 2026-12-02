// 统一的业务错误：带 HTTP 状态码和可选的机器可读 code，最外层统一转成 JSON。
export class HttpError extends Error {
  constructor(status, message, code) {
    super(message)
    this.status = status
    this.code = code || ''
  }
}
