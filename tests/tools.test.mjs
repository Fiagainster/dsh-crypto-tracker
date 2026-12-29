import test from 'node:test'
import assert from 'node:assert/strict'
import { CryptoTrackerError } from '../lib/errors.js'
import { registerCryptoTools } from '../lib/tools.js'

function register(app) {
  const tools = []
  registerCryptoTools({
    tools: {
      register(tool) {
        tools.push(tool)
        return () => {}
      },
    },
  }, app)
  return tools
}

test('tool execution returns structured error codes and keeps cancellation as rejection', async () => {
  const app = {
    async walletOverview() {
      throw new CryptoTrackerError('INVALID_ADDRESS', 'address is invalid')
    },
    async usageReport() {
      throw new CryptoTrackerError('ABORTED', 'request aborted')
    },
  }
  const tools = register(app)
  const wallet = tools.find(tool => tool.name === 'crypto_track_wallet')
  assert.ok(wallet)
  assert.deepEqual(JSON.parse(await wallet.execute({ address: 'bad' }, {})), {
    ok: false,
    error: { code: 'INVALID_ADDRESS', message: 'address is invalid' },
  })

  const controller = new AbortController()
  controller.abort()
  const usage = tools.find(tool => tool.name === 'crypto_track_usage')
  await assert.rejects(() => usage.execute({}, { signal: controller.signal }), /request aborted/)
})
