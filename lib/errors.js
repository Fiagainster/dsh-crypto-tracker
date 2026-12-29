/** Error vocabulary shared by the crypto tracker Host code. */
export class CryptoTrackerError extends Error {
  /**
   * @param {string} code stable machine-readable code
   * @param {string} message human-readable message (never contains secrets)
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details) {
    super(message)
    this.name = 'CryptoTrackerError'
    this.code = code
    this.details = details
  }
}

/** Convert any thrown value into a safe, JSON-serializable shape. */
export function errorInfo(error) {
  if (error instanceof CryptoTrackerError) {
    return { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) }
  }
  if (error && typeof error === 'object' && typeof error.message === 'string') {
    return { code: typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR', message: error.message }
  }
  return { code: 'INTERNAL_ERROR', message: '未知错误' }
}
