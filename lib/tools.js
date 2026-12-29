/** Model-facing tool definitions. Each tool returns a JSON string as its canonical value. */
import { errorInfo } from './errors.js'

function jsonTool(definition) {
  return {
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    timeoutMs: 75000,
    host: 'independent',
    async execute(args, exec) {
      try {
        const value = await definition.run(args && typeof args === 'object' ? args : {}, exec?.signal)
        return JSON.stringify(value)
      } catch (error) {
        if (exec?.signal?.aborted) throw error
        return JSON.stringify({ ok: false, error: errorInfo(error) })
      }
    },
  }
}

/** Register the crypto tracker tools through the Host tools service. */
export function registerCryptoTools(ctx, app) {
  const chainParam = {
    type: 'integer',
    minimum: 1,
    description: '可选 Etherscan V2 chainId；省略时使用设置中的默认链（初始为 1 = Ethereum）。可用免费链以 Etherscan 实时 chainlist 为准，Base、BNB Chain、OP Mainnet、Avalanche 等当前被标为付费计划。',
  }
  const labelChainParam = {
    type: 'integer',
    description: '可选 MetaSleuth chain_id：EVM 使用正数（省略时用设置默认链）；Solana -3、Tron -2、Bitcoin -1。省略时也可按地址格式自动识别。',
  }

  const tools = [
    jsonTool({
      name: 'crypto_track_wallet',
      description: '查询一个 EVM 地址在指定链上的原生币余额、最近普通交易和最近 ERC-20 转账。返回结构化 JSON，包含方向、金额、成功状态、时间、Etherscan/MetaSleuth 链接。设 includeLabels=true 会额外查询目标地址的 MetaSleuth 地址标签；每个未缓存地址消耗 1 个 MetaSleuth 点数并缓存 24 小时。历史只覆盖最近一页，不代表完整持仓或实时价格；代币名称/符号可能被合约伪造。需要 Etherscan API Key。',
      parameters: {
        type: 'object',
        properties: {
          address: { type: 'string', description: '0x 开头的 40 位十六进制 EVM 地址。' },
          chainId: chainParam,
          limit: { type: 'integer', minimum: 1, maximum: 25, description: '返回的最近交易与 ERC-20 转账各取多少条，默认 10；最多 25。' },
          includeLabels: { type: 'boolean', description: '是否额外用 MetaSleuth 查询目标地址标签；默认 false。为 true 时每个未缓存地址消耗 1 点，24 小时内重复查询不重复扣点。' },
        },
        required: ['address'],
        additionalProperties: false,
      },
      run: (args, signal) => app.walletOverview(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_transactions',
      description: '按页查询一个 EVM 地址的普通交易列表，并可按相对该地址的资金方向筛选。返回 JSON，含每笔交易的方向、成功/失败、原生币金额、方法名、区块和时间。direction 只筛选当前页；这不是全量计数。需要 Etherscan API Key。',
      parameters: {
        type: 'object',
        properties: {
          address: { type: 'string', description: '0x 开头的 40 位十六进制 EVM 地址。' },
          chainId: chainParam,
          limit: { type: 'integer', minimum: 1, maximum: 25, description: '每页条数，默认 10；最多 25。' },
          page: { type: 'integer', minimum: 1, maximum: 10, description: '页码，默认 1；最多 10（受 Etherscan 分页窗口限制）。' },
          direction: { type: 'string', enum: ['all', 'in', 'out', 'self'], description: '相对该地址的交易方向：all（默认）、in 收款、out 付款、self 自转。只筛选本页结果。' },
        },
        required: ['address'],
        additionalProperties: false,
      },
      run: (args, signal) => app.listTransactions(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_token_flows',
      description: '扫描地址的普通交易、内部交易与 ERC-20 转账，按资产汇总流入、流出和净流量，列出主要对手方与最近资金流。source=auto 时，若 Blockscout Key 已配置且平台启用，会使用 Blockscout 的游标分页（每类最多 pages×50 条，并返回 counters 总数与 hasMore），否则使用 Etherscan（每类最多 200 条）；也可显式指定来源。如果某个数据流失败，顶层会带 partial:true，coverage.streamStatus 标明每条流 ok/failed，failedStreams 列出失败项；失败流在 scanned、pagesFetched、hasMore 与 coverage.*Fetched 中为 null，不能当成 0 或没有更多。默认用 DefiLlama 免费历史价格，按窗口内最新交易时点给资产加近似 USD 估值，按 USD 流水规模排序并用 assetsLimit 截断（不是逐笔估值、成本基础或已实现盈亏；无可靠价格的资产不估算，估值失败不阻断资金流）。默认还会用无需 Key 的 GoPlus Token Security 对返回的前 securityLimit 个 ERC-20 资产做第三方安全信号筛查（缓存默认 6 小时；结果是检查时点的启发式信号，不是风险评分或审计；未返回数据不等于安全）。适合回答“最近钱从哪来、到哪去、大致规模多少、哪些代币有显著异常信号”；不是全量历史，也不等于会计意义上的已实现盈亏。Etherscan/Blockscout 数据需要对应平台 API Key，DefiLlama 与 GoPlus 无需 Key。',
      parameters: {
        type: 'object',
        properties: {
          address: { type: 'string', description: '0x 开头的 40 位十六进制 EVM 地址。' },
          chainId: chainParam,
          source: { type: 'string', enum: ['auto', 'etherscan', 'blockscout'], description: '数据源：auto（默认，已配置并启用 Blockscout 时优先用它做分页，否则用 Etherscan）、etherscan 或 blockscout。' },
          pages: { type: 'integer', minimum: 1, maximum: 20, description: '仅 Blockscout：普通交易、ERC-20 转账和内部交易每类最多请求多少页（每页 50 条），默认 5，最多 20。实际数量受平台页数与 next_page_params 限制。' },
          direction: { type: 'string', enum: ['all', 'in', 'out'], description: '只统计流入（in）、流出（out）或两者（all，默认）。' },
          asset: { type: 'string', description: '可选资产筛选：代币合约地址、代币符号，或 native / 链的原生币符号（如 ETH、POL）。省略则汇总所有资产。' },
          limit: { type: 'integer', minimum: 1, maximum: 25, description: '最近资金流明细返回多少条，默认 10；不影响汇总扫描范围。' },
          includeUsd: { type: 'boolean', description: '是否调用 DefiLlama 免费价格接口为资产补充近似 USD 估值，默认 true。设为 false 可跳过价格请求。' },
          assetsLimit: { type: 'integer', minimum: 1, maximum: 50, description: 'assets 数组最多返回多少个资产，默认 20；最多 50。完整数量看 assetsTotal，被省略的数量看 assetsOmitted。' },
          includeSecurity: { type: 'boolean', description: '是否用 GoPlus 免费 Token Security 对返回资产中的 ERC-20 做第三方安全信号筛查，默认 true。设为 false 可跳过安全请求。' },
          securityLimit: { type: 'integer', minimum: 1, maximum: 10, description: '最多筛查多少个将返回的 ERC-20 资产，默认 5；最多 10。每个未缓存代币消耗 1 次 GoPlus 请求，结果默认缓存 6 小时。未进入筛查的资产不等于安全。' },
        },
        required: ['address'],
        additionalProperties: false,
      },
      run: (args, signal) => app.analyzeTokenFlows(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_solana',
      description: '查询 Solana 主网钱包（Helius Wallet API）：SOL/SPL 余额（默认附带 DefiLlama 当前近似 USD）与最近代币/SOL 转账，可按方向或资产筛选。需要 Helius API Key。默认只取 Wallet API 第一页，可用 pages（1–5）扩展：每页转账最多 100 条（本地筛选后返回 limit 条）；余额请求 limit=100 且 showNative=true，可能返回 101 项（含原生 SOL），最终返回 balancesLimit 个。默认用 GoPlus Solana Token Security 筛查返回的 SPL 代币（includeSecurity=false 可跳过，结果缓存 6 小时；不是风险评分）。即使 includeUsd=false，Helius 自带的 providerUsdValue 仍可能出现在余额中，它是提供方参考估值，不是本次 DefiLlama 查询。转账列表有页数上限，不是完整交易历史，不解析程序调用、NFT 完整清单或 ATA 创建。余额接口为 Beta、官方标注约 100 credits/次，USD 是近似当前价值，不是成本基础或已实现盈亏。余额与转账查询相互独立，部分失败会出现在 warnings。',
      parameters: {
        type: 'object',
        properties: {
          address: { type: 'string', description: '有效的 Solana Base58 公钥（32 字节解码）。' },
          limit: { type: 'integer', minimum: 1, maximum: 50, description: '返回的最近转账条数，默认 10；最多 50。' },
          direction: { type: 'string', enum: ['all', 'in', 'out'], description: '相对该地址的转账方向：all（默认）、in 收款、out 付款。' },
          asset: { type: 'string', description: '可选资产筛选：SPL mint、代币符号或 native / SOL。省略则返回全部转账。' },
          includeBalances: { type: 'boolean', description: '是否读取 SOL/SPL 余额，默认 true；设为 false 可跳过余额查询和价格请求。' },
          balancesLimit: { type: 'integer', minimum: 1, maximum: 50, description: '返回的余额条数，默认 20；最多 50。' },
          includeUsd: { type: 'boolean', description: '是否用 DefiLlama 当前价格计算余额的近似 USD，默认 true；设为 false 可跳过价格请求。' },
          pages: { type: 'integer', minimum: 1, maximum: 5, description: '仅 Solana 转账：最多请求多少页，每页最多 100 条，默认 1；每多一页多 1 次 Helius Wallet API 请求。' },
          includeSecurity: { type: 'boolean', description: '是否用 GoPlus Solana Token Security 对返回的 SPL 余额做第三方安全信号筛查，默认 true；设为 false 可跳过安全请求。' },
          securityLimit: { type: 'integer', minimum: 1, maximum: 10, description: '最多筛查多少个返回的 SPL 代币，默认 5；最多 10。结果缓存 6 小时，未筛查/无数据不等于安全。' },
          fresh: { type: 'boolean', description: '是否忽略 Helius 响应约 30 秒的内存缓存并强制刷新，默认 false。' },
        },
        required: ['address'],
        additionalProperties: false,
      },
      run: (args, signal) => app.solanaWalletOverview(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_address',
      description: '地址自动路由入口：按地址格式自动选择 EVM（需要 Etherscan）、Solana（需要 Helius）、Tron（需要 TronGrid）或 Bitcoin（mempool.space，无需 Key），返回对应链的钱包概览。可用 network 强制指定族；EVM 返回余额、最近普通交易/ERC-20 转账与可选 MetaSleuth 标签，Solana/Tron 返回余额、最近转账以及可选的 GoPlus 代币安全信号，Bitcoin 返回余额、第一页交易净变化和可选 UTXO。它只提供默认概览；EVM 资金流请用 crypto_track_token_flows，Solana/Tron/Bitcoin 的方向、分页或筛选请用各自专用工具。EVM/Solana/Tron 需要对应平台 API Key，Bitcoin 不需要。',
      parameters: {
        type: 'object',
        properties: {
          address: { type: 'string', description: 'EVM（0x+40 hex）、Solana（Base58 32 字节公钥）、Tron（T 开头 Base58Check）或 Bitcoin（Base58Check / Bech32）地址。' },
          network: { type: 'string', enum: ['auto', 'evm', 'solana', 'tron', 'bitcoin'], description: '默认 auto，按地址格式识别；也可显式指定。' },
          chainId: { type: 'integer', minimum: 1, description: '仅 EVM：Etherscan V2 chainId；省略时用设置中的默认链。' },
          limit: { type: 'integer', minimum: 1, maximum: 25, description: '返回的最近记录/转账条数，默认 10；最多 25。' },
          includeLabels: { type: 'boolean', description: '仅 EVM：是否用 MetaSleuth 查询目标地址标签，默认 false；每个未缓存地址消耗 1 点。' },
          includeBalances: { type: 'boolean', description: '仅 Solana/Tron：是否读取余额，默认 true。' },
          balancesLimit: { type: 'integer', minimum: 1, maximum: 50, description: '仅 Solana/Tron：返回的余额条数，默认 20；最多 50。' },
          includeUsd: { type: 'boolean', description: '仅 Solana/Tron/Bitcoin：是否用 DefiLlama 当前价格计算余额近似 USD，默认 true。' },
          includeSecurity: { type: 'boolean', description: '仅 Solana/Tron：是否用 GoPlus 对返回的代币余额做第三方安全信号筛查，默认 true。' },
          securityLimit: { type: 'integer', minimum: 1, maximum: 10, description: '仅 Solana/Tron：最多筛查多少个返回的代币，默认 5；最多 10。未筛查/无数据不等于安全。' },
          includeTransactions: { type: 'boolean', description: '仅 Bitcoin：是否读取第一页地址交易，默认 true。' },
          includeUtxos: { type: 'boolean', description: '仅 Bitcoin：是否读取 UTXO 列表，默认 false。' },
          utxoLimit: { type: 'integer', minimum: 1, maximum: 50, description: '仅 Bitcoin：最多展示多少个 UTXO，默认 20。' },
          fresh: { type: 'boolean', description: '仅 Solana/Tron/Bitcoin：是否忽略约 30 秒内存缓存并强制刷新，默认 false。' },
        },
        required: ['address'],
        additionalProperties: false,
      },
      run: (args, signal) => app.routeAddress(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_tron',
      description: '查询 Tron 主网钱包（TronGrid）：TRX 余额、部分 TRC-20 余额及元数据（DefiLlama 当前近似 USD）、已确认的 TRC-20 transfers 和原生 TRX nativeTransfers；可按方向或资产筛选。需要 TronGrid API Key。两类转账默认各取第一页，可用 pages（1–5）扩展，每页最多 100 条；传 includeNativeTransfers=false 跳过原生 TRX。TRC-20 只解析 Transfer，原生只保留成功的 TransferContract；不含内部交易或完整合约调用。默认用 GoPlus 筛查返回的 TRC-20 余额（includeSecurity=false 可跳过，缓存 6 小时；不是风险评分）。余额最多 200 个，元数据/估值最多前 60 个合约；顺序不保证按 USD 或可信度排序，同名/测试/空投代币按合约核验。USD 为近似值，不是成本基础或盈亏；部分失败见 warnings。',
      parameters: {
        type: 'object',
        properties: {
          address: { type: 'string', description: '有效的 Tron Base58Check 地址（T 开头，34 位，带校验和）。' },
          limit: { type: 'integer', minimum: 1, maximum: 50, description: 'TRC-20 与原生 TRX 转账各自返回的最近条数，默认 10；最多 50。' },
          direction: { type: 'string', enum: ['all', 'in', 'out'], description: '相对该地址的转账方向：all（默认）、in 收款、out 付款。' },
          asset: { type: 'string', description: '可选资产筛选：TRC-20 合约地址、代币符号或名称；TRX / TRON 可筛原生 TRX。' },
          includeNativeTransfers: { type: 'boolean', description: '是否查询原生 TRX TransferContract 转账到 nativeTransfers，默认 true；设为 false 可省去对应 TronGrid 请求。' },
          includeBalances: { type: 'boolean', description: '是否读取 TRX/TRC-20 余额，默认 true；设为 false 可跳过账户、余额、元数据和价格请求。' },
          balancesLimit: { type: 'integer', minimum: 1, maximum: 50, description: '返回的 TRC-20 余额条数，默认 20；最多 50。' },
          includeUsd: { type: 'boolean', description: '是否用 DefiLlama 当前价格计算 TRX/TRC-20 余额的近似 USD，默认 true；设为 false 可跳过价格请求。' },
          pages: { type: 'integer', minimum: 1, maximum: 5, description: 'TRC-20 与原生 TRX 转账各自最多请求多少页，每页最多 100 条，默认 1。' },
          includeSecurity: { type: 'boolean', description: '是否用 GoPlus Tron Token Security 对返回的 TRC-20 余额做第三方安全信号筛查，默认 true；设为 false 可跳过安全请求。' },
          securityLimit: { type: 'integer', minimum: 1, maximum: 10, description: '最多筛查多少个返回的 TRC-20 代币，默认 5；最多 10。结果缓存 6 小时，未筛查/无数据不等于安全。' },
          fresh: { type: 'boolean', description: '是否忽略 TronGrid 响应约 30 秒的内存缓存并强制刷新，默认 false。' },
        },
        required: ['address'],
        additionalProperties: false,
      },
      run: (args, signal) => app.tronWalletOverview(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_bitcoin',
      description: '查询 Bitcoin 主网钱包（mempool.space，无需 API Key）：已确认/内存池余额、第一页地址交易的 BTC 净变化，可选 UTXO 列表与 DefiLlama 当前 BTC 近似 USD。交易按收到的 UTXO 与花掉的 UTXO 计算该地址净额，方向 in/out 基于净额；feeSats 是整笔交易手续费，不能归到单一地址。每笔交易最多列出 8 个去重对手方；超过时返回 counterpartiesTruncated:true 和 counterpartiesOmitted，完整数量见 counterpartyCount。只取第一页（通常最多 50 条），未实现翻页，不是完整历史。公共实例有限流或可能超时；请求超时返回 MEMPOOL_TIMEOUT 并保留余额等已成功部分，限流和网络失败会明确报错。',
      parameters: {
        type: 'object',
        properties: {
          address: { type: 'string', description: 'Bitcoin 主网地址：Base58Check（1/3 开头）或 Bech32/Bech32m（bc1 开头）。' },
          limit: { type: 'integer', minimum: 1, maximum: 25, description: '返回的最近交易条数，默认 10；最多 25。' },
          direction: { type: 'string', enum: ['all', 'in', 'out'], description: '按该地址的净变化筛选：all（默认）、in（净流入）、out（净流出）；中性交易只在 all 中返回。' },
          includeTransactions: { type: 'boolean', description: '是否读取第一页地址交易，默认 true；设为 false 可只查余额。' },
          includeUtxos: { type: 'boolean', description: '是否读取 UTXO 列表，默认 false。' },
          utxoLimit: { type: 'integer', minimum: 1, maximum: 50, description: '最多展示多少个 UTXO（按金额从大到小），默认 20；最多 50。' },
          includeUsd: { type: 'boolean', description: '是否用 DefiLlama 当前价格计算 BTC 余额的近似 USD，默认 true。' },
          fresh: { type: 'boolean', description: '是否忽略 mempool.space 响应约 30 秒的内存缓存并强制刷新，默认 false。' },
        },
        required: ['address'],
        additionalProperties: false,
      },
      run: (args, signal) => app.bitcoinWalletOverview(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_cross_chain',
      description: '按 EVM 源交易哈希查询跨链状态：同时查询 LI.FI /status（LI.FI 索引的桥/兑换）和 LayerZero Scan（LayerZero 消息）。返回 found、LI.FI 的 status/substatus/tool/发送与接收摘要/quote、LayerZero 消息列表（最多 10 条）与状态；空字段会省略，未索引时只保留最少状态（如 lifi 的 provider/found/status、layerzero 的 found:false）。无需 API Key。LI.FI 只覆盖其索引的路由，LayerZero Scan 只覆盖 LayerZero 消息；404/NOT_FOUND 只表示该平台未索引，不代表交易失败或未上链，跨链也可能使用其它桥。本工具只查当前状态，不轮询、不重试交易。',
      parameters: {
        type: 'object',
        properties: {
          txHash: { type: 'string', description: 'EVM 源交易哈希（0x 开头的 64 位十六进制）。' },
          fromChain: { type: 'integer', minimum: 1, description: '仅 LI.FI：可选的源链 chainId，可加快查询。' },
          toChain: { type: 'integer', minimum: 1, description: '仅 LI.FI：可选的目标链 chainId。' },
          bridge: { type: 'string', description: '仅 LI.FI：可选的桥/工具名，如 stargate、across。' },
        },
        required: ['txHash'],
        additionalProperties: false,
      },
      run: (args, signal) => app.crossChainStatus(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_transaction',
      description: '按交易哈希查询一笔 EVM 交易：状态、区块与时间、原生币转账、执行手续费、输入 selector 以及 ERC-20 Transfer 摘要。若 Blockscout 已配置并启用，默认追加 abiDecoding：decoded input（method/参数）与逐条日志解码（event/参数）；decode:false 可关闭，decode:true 强制尝试，decodeLogLimit（1–50，默认 12）控制展示条数。解码依赖 Blockscout 的已验证 ABI；未验证合约、未解析的代理实现或非标准事件可能缺失，未解码日志保留 topics/data。需要 Etherscan API Key；默认解码会额外调用 Blockscout 交易详情与日志端点。',
      parameters: {
        type: 'object',
        properties: {
          txHash: { type: 'string', description: '0x 开头的 64 位十六进制交易哈希。' },
          chainId: chainParam,
          decode: { type: 'boolean', description: '是否用 Blockscout 的已验证 ABI 解码输入和日志；省略时在 Blockscout 已配置并启用时自动开启，false 关闭，true 强制尝试。' },
          decodeLogLimit: { type: 'integer', minimum: 1, maximum: 50, description: 'abiDecoding.logs.items 最多返回多少条，默认 12；完整抓取数量见 fetched/truncated/hasMore。' },
        },
        required: ['txHash'],
        additionalProperties: false,
      },
      run: (args, signal) => app.explainTransaction(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_labels',
      description: '用 MetaSleuth Address Label API 查询 1–5 个同链地址的实体标签、分类、属性和描述链接，支持 EVM、Solana、Tron 与 Bitcoin 主网。返回 JSON，并标明哪些结果来自本地缓存。每个未缓存地址消耗 1 个 Address Label 点数，成功结果缓存 24 小时。EVM 用正数 chainId（默认设置链），Solana -3、Tron -2、Bitcoin -1；省略时按地址格式自动识别，同一批地址必须同链。只接入 Address Label API；MetaSleuth 风险评分（Risk Score API）是独立的付费 Key 和服务，本工具不查询也不判断风险分。',
      parameters: {
        type: 'object',
        properties: {
          addresses: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'string' }, description: '1–5 个同链地址：EVM（0x+40 hex）、Solana（Base58 公钥）、Tron（T 开头 Base58Check）或 Bitcoin（Base58Check / Bech32）。每个未缓存地址消耗 1 点。' },
          chainId: labelChainParam,
          network: { type: 'string', enum: ['auto', 'evm', 'solana', 'tron', 'bitcoin'], description: '默认 auto，按地址格式识别；也可显式指定族。同一批地址必须同链。' },
        },
        required: ['addresses'],
        additionalProperties: false,
      },
      run: (args, signal) => app.lookupLabels(args, signal),
    }),
    jsonTool({
      name: 'crypto_track_usage',
      description: '查看插件当前配置状态（不含密钥）与可用能力：顶层 summary、defaultChainId、configured；capabilities 包含 providers、keyless、tools、availableTools/unavailableTools 与 nextSteps，可据此判断缺少的 Key、被关闭的平台和当前能做什么。返回精简的本地调用统计、Etherscan 免费额度估算，以及最近一次 MetaSleuth 点数与 Blockscout credits 响应头快照；只保留非空平台的今日/本月统计和最近 5 条调用，不含静态平台说明或重复设置。usage.byPlatform.*.points 是本地累计观测点数，quota.metasleuth 是最近一次平台响应头快照，两者口径不同。调用统计包含无需 Key 的 DefiLlama、GoPlus、mempool.space、LI.FI/LayerZero 请求，以及 Helius、TronGrid 请求。只读取本地数据，不发起外部请求。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      run: async () => app.usageReport(),
    }),
  ]

  const disposers = tools.map(tool => ctx.tools.register(tool))
  return () => { for (const dispose of disposers) dispose() }
}
