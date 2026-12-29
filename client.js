/* global window, document */
window.__ModuleLoader__.load({
  id: 'dsh-crypto-tracker',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'cryptoTracker'

    const REF = {
      etherscan: 'CRYPTO_TRACKER_ETHERSCAN_API_KEY',
      blockscout: 'CRYPTO_TRACKER_BLOCKSCOUT_API_KEY',
      helius: 'CRYPTO_TRACKER_HELIUS_API_KEY',
      trongrid: 'CRYPTO_TRACKER_TRONGRID_API_KEY',
      metasleuthKey: 'CRYPTO_TRACKER_METASLEUTH_API_KEY',
      metasleuthSecret: 'CRYPTO_TRACKER_METASLEUTH_API_SECRET',
    }

    const ACTIONS = {
      balance: 'actionBalance',
      txlist: 'actionTxlist',
      txlistinternal: 'actionInternal',
      tokentx: 'actionTokentx',
      eth_getTransactionByHash: 'actionTxByHash',
      eth_getTransactionReceipt: 'actionReceipt',
      eth_getBlockByNumber: 'actionBlock',
      labels: 'actionLabels',
      'batch-labels': 'actionBatchLabels',
      'chain-list': 'actionChainList',
      'test.balance': 'actionTestBalance',
      address: 'actionAddress',
      counters: 'actionCounters',
      transaction: 'actionBlockscoutTransaction',
      'transaction.logs': 'actionBlockscoutLogs',
      'test.address': 'actionTestAddress',
      'test.chain-list': 'actionTestChainList',
      'test.labels': 'actionTestLabels',
      'prices.historical': 'actionPrices',
      'prices.current': 'actionPrices',
      token_security: 'actionTokenSecurity',
      'wallet.balances': 'actionSolanaBalances',
      'wallet.transfers': 'actionSolanaTransfers',
      'test.getSlot': 'actionTestHelius',
      account: 'actionTronAccount',
      'trc20.balances': 'actionTronBalances',
      'trc20.info': 'actionTronInfo',
      'trc20.transfers': 'actionTronTransfers',
      'native.transfers': 'actionTronNativeTransfers',
      'test.trc20-info': 'actionTestTronGrid',
      'bitcoin.address': 'actionBitcoinAddress',
      'bitcoin.transactions': 'actionBitcoinTransactions',
      'bitcoin.utxos': 'actionBitcoinUtxos',
      'lifi.status': 'actionLifiStatus',
      'layerzero.messages': 'actionLayerzeroMessages',
    }

    // The configuration panel is generated from this list. To add a platform,
    // add its definition plus the matching Host/settings support; the selector
    // and form will pick it up without changing the page layout.
    const PROVIDERS = [
      {
        id: 'etherscan',
        nameKey: 'etherscanName', roleKey: 'etherscanRole', descKey: 'etherscanDesc', limitKey: 'etherscanLimit',
        testNoteKey: 'testNoteEtherscan',
        keyField: 'etherscanKey', keyRef: REF.etherscan,
        linkHref: 'https://etherscan.io/myapikey', linkLabelKey: 'getEtherscanKey',
      },
      {
        id: 'blockscout',
        nameKey: 'blockscoutName', roleKey: 'blockscoutRole', descKey: 'blockscoutDesc', limitKey: 'blockscoutLimit',
        testNoteKey: 'testNoteBlockscout',
        keyField: 'blockscoutKey', keyRef: REF.blockscout,
        linkHref: 'https://dev.blockscout.com/', linkLabelKey: 'blockscoutLink',
      },
      {
        id: 'helius',
        nameKey: 'heliusName', roleKey: 'heliusRole', descKey: 'heliusDesc', limitKey: 'heliusLimit',
        testNoteKey: 'testNoteHelius',
        keyField: 'heliusKey', keyRef: REF.helius,
        linkHref: 'https://dashboard.helius.dev/', linkLabelKey: 'heliusLink',
      },
      {
        id: 'trongrid',
        nameKey: 'trongridName', roleKey: 'trongridRole', descKey: 'trongridDesc', limitKey: 'trongridLimit',
        testNoteKey: 'testNoteTrongrid',
        keyField: 'trongridKey', keyRef: REF.trongrid,
        linkHref: 'https://www.trongrid.io/', linkLabelKey: 'trongridLink',
      },
      {
        id: 'metasleuth',
        nameKey: 'metasleuthName', roleKey: 'metasleuthRole', descKey: 'metasleuthDesc', limitKey: 'metasleuthLimit',
        testNoteKey: 'testNoteMetasleuth',
        keyField: 'metasleuthKey', keyRef: REF.metasleuthKey,
        secretField: 'metasleuthSecret', secretRef: REF.metasleuthSecret, hasSecret: true,
        linkHref: 'https://docs.metasleuth.io/blocksec-aml-api/address-label-api/apis', linkLabelKey: 'metaDocs',
      },
    ]
    const CREDENTIAL_REFS = [...new Set(PROVIDERS.flatMap(provider => [provider.keyRef, provider.secretRef].filter(Boolean)))]

    function providerById(id) {
      return PROVIDERS.find(provider => provider.id === id) ?? PROVIDERS[0]
    }

    const zh = {
      nav: '虚拟币追踪',
      title: '虚拟币追踪',
      lead: '选择平台并配置 API Key。',
      loading: '正在读取插件状态…',
      loadFailed: '读取插件状态失败',
      retry: '重试',
      providerLabel: '配置平台',
      enableLabel: '启用',
      capabilityTitle: '当前可用能力',
      capabilityOff: '未就绪',
      capabilityEvm: 'EVM 查询',
      capabilityFlows: 'EVM 资金流',
      capabilityLabels: '地址标签',
      capabilitySolana: 'Solana 查询',
      capabilityTron: 'Tron 查询',
      capabilityBitcoin: 'Bitcoin 查询',
      capabilityCrossChain: '跨链状态',
      capabilityUsage: '用量与配置',
      capabilityNone: '尚未配置带 API Key 的 EVM、Solana 或 Tron 数据源；Bitcoin 查询、跨链状态、地址自动路由（Bitcoin）、地址标签（如已配置）、用量与配置仍可用。请在上方选择一个平台填入 API Key 以解锁更多链。',
      platformMempool: 'mempool.space',
      platformCrosschain: '跨链状态',
      actionBitcoinAddress: '比特币地址',
      actionBitcoinTransactions: '比特币交易',
      actionBitcoinUtxos: '比特币 UTXO',
      actionLifiStatus: 'LI.FI 状态',
      actionLayerzeroMessages: 'LayerZero 消息',
      actionBlockscoutTransaction: 'Blockscout 交易',
      actionBlockscoutLogs: 'Blockscout 日志',
      actionTronNativeTransfers: 'TRX 转账',
      etherscanName: 'Etherscan',
      etherscanRole: '链上数据',
      etherscanDesc: '余额、交易、内部交易与 ERC-20 转账。',
      etherscanLimit: '免费：3 次/秒 · 100,000 次/天（账号共享），付费链与 PRO 未解锁。',
      blockscoutName: 'Blockscout',
      blockscoutRole: '扩展历史',
      blockscoutDesc: '完整分页交易、内部交易、ERC-20 转账、地址信息与交易 ABI/日志解码。',
      blockscoutLimit: '免费：100,000 credits/天 · 5 RPS；Base 需付费，实际可用链以 Blockscout 为准。',
      blockscoutLink: 'Blockscout API ↗',
      heliusName: 'Helius（Solana）',
      heliusRole: 'Solana 数据',
      heliusDesc: 'SOL/SPL 余额与最近代币转账，官方 Wallet API（Beta）。',
      heliusLimit: '免费计划：1M credits/月（项目共享）· RPC 10 req/s；余额接口官方标注约 100 credits/次。',
      heliusLink: 'Helius 控制台 ↗',
      trongridName: 'TronGrid（Tron）',
      trongridRole: 'TRON 数据',
      trongridDesc: 'TRX、TRC-20 余额与最近已确认的 TRC-20 和原生 TRX 转账（含 USDT）。',
      trongridLimit: '每日 Credits 与每秒限额以 TronGrid 控制台为准；同一账户下所有 Key 共享额度。',
      trongridLink: 'TronGrid 控制台 ↗',
      metasleuthName: 'MetaSleuth',
      metasleuthRole: '地址标签',
      metasleuthDesc: '地址实体、标签、分类与描述链接。',
      metasleuthLimit: '仅 Address Label API · 按 API 计划计点 · 标签缓存 24 小时。',
      getEtherscanKey: '申请免费 Key ↗',
      metaDocs: '文档 ↗',
      apiKey: 'API Key',
      saved: '已保存',
      notSet: '未配置',
      savedPlaceholder: '已保存，输入新 Key 可替换',
      emptyPlaceholder: '输入 API Key',
      requestSigning: '请求签名（可选）',
      secretLabel: 'API Secret',
      secretSavedPlaceholder: '已保存，输入新 Secret 可替换',
      secretEmptyPlaceholder: 'MetaSleuth 控制台的 API Secret',
      secretHelp: 'MetaSleuth 为该 API 启用 Request Signing 时填写；保存后本插件会为请求签名。',
      saveKeys: '保存',
      saving: '保存中…',
      unsavedKeyHint: '有未保存的密钥改动，保存后再测试。',
      test: '测试',
      testing: '测试中…',
      testNoteEtherscan: '测试消耗 1 次免费调用。',
      testNoteBlockscout: '测试读取一个地址，约消耗 20 credits。',
      testNoteHelius: '测试调用一次 RPC getSlot，消耗少量 Helius credits。',
      testNoteTrongrid: '测试读取一次 USDT 合约元数据；额度消耗以 TronGrid 为准。',
      testNoteMetasleuth: '测试验证 Key（填写 Secret 时同时签名）；首次标签测试消耗 1 点，之后命中缓存。',
      clearKey: '清除密钥',
      confirmClear: '确认清除',
      confirmClearHint: '清除已保存的密钥？之后需要重新填写。',
      confirmClearAction: '清除',
      cancel: '取消',
      showKey: '显示明文',
      hideKey: '隐藏明文',
      savedKeys: '密钥已保存。',
      clearedKeys: '已清除保存的密钥。',
      keyEmpty: '请输入 API Key。',
      defaultChain: '默认链',
      defaultChainHint: 'Agent 未传 chainId 时使用这里的选择。',
      chainSourceLive: '实时',
      chainSourceCache: '本地缓存',
      chainSourceStale: '旧缓存',
      chainSourceFallback: '内置子集',
      chainGroupMainnet: '免费主网',
      chainGroupTestnet: '免费测试网',
      chainGroupPaid: '付费链（不可选）',
      chainGroupUnknown: '其他',
      chainPaidSuffix: '需付费',
      usageTitle: '用量',
      usageLocal: '仅本插件',
      refresh: '刷新',
      refreshing: '刷新中…',
      resetUsage: '清空统计',
      confirmResetHint: '只清除本机记录，不影响平台额度。',
      confirmAction: '清空',
      todayWord: '今日',
      callsUnit: '次',
      okWord: '成功',
      failWord: '失败',
      cacheWord: '缓存命中',
      etherscanQuotaTitle: 'Etherscan 免费额度估算',
      etherscanRemainingValue: '约 {remaining} 次/天剩余',
      etherscanUsed: '本插件已用 {used}',
      etherscanAriaValue: '本插件今日已用 {used} 次，粗估剩余 {remaining} 次',
      blockscoutRemainingValue: '约 {remaining} credits 剩余',
      blockscoutNoData: '首次请求后显示。',
      platformDefillama: 'DefiLlama',
      platformGoplus: 'GoPlus',
      platformHelius: 'Helius',
      platformTrongrid: 'TronGrid',
      actionPrices: '价格查询',
      actionTokenSecurity: '代币安全',
      actionSolanaBalances: 'Solana 余额',
      actionSolanaTransfers: 'Solana 转账',
      actionTestHelius: '连接测试',
      actionTronAccount: 'TRON 账户',
      actionTronBalances: 'TRC-20 余额',
      actionTronInfo: '代币信息',
      actionTronTransfers: 'TRC-20 转账',
      actionTestTronGrid: '连接测试',
      metaRemainingValue: '{remaining} / {limit} 点剩余',
      metaUsed: '已用 {used} 点',
      metaReset: '{time} 重置',
      providerReading: '平台读数',
      metaExpired: '额度窗口已到，等待下一次查询刷新。',
      metaNoData: '首次标签查询后显示。',
      monthSummary: '本月 {total} 次 · 标签点数 {points}',
      recentTitle: '最近调用',
      recentEmpty: '暂无调用记录。',
      eventSuccess: '成功',
      eventError: '失败',
      eventPoints: '{n} 点',
      actionBalance: '余额',
      actionTxlist: '普通交易',
      actionInternal: '内部交易',
      actionTokentx: 'ERC-20 转账',
      actionTxByHash: '交易详情',
      actionReceipt: '交易回执',
      actionBlock: '区块时间',
      actionLabels: '地址标签',
      actionBatchLabels: '批量标签',
      actionChainList: '链列表',
      actionTestBalance: '连接测试',
      actionAddress: '地址信息',
      actionCounters: '地址计数',
      actionTestAddress: '连接测试',
      actionTestChainList: '连接测试',
      actionTestLabels: '标签测试',
      detailsTitle: '额度与数据边界',
      boundaryEtherscan: 'Etherscan 免费计划为 3 次/秒、100,000 次/天，按账号下所有 Key 合计；只使用官方标记为免费的链和免费接口，PRO / PRO+ 与付费链不会因为安装插件而解锁。',
      boundaryMeta: 'MetaSleuth 只接入 Address Label API；Risk Score 是独立计费的 API，本插件未接入，也不判断风险分。点数和每日上限以你的 API 计划为准。',
      boundaryData: '只读取 API 返回的最近记录，没有实时报价、完整持仓或自动监控。USD 仅是按窗口时间点或当前查询点计算的近似估值，不是成本基础或已实现盈亏；标签、安全信号与代币符号可能来自第三方或合约自报，结论应回到交易哈希和合约地址核实。',
      boundarySolana: 'Solana 使用 Helius Wallet API：余额和转账都只取第一页（最多 100 条），转账只含代币/SOL 转移，不是完整交易历史或程序调用。Wallet API 为 Beta；余额估值同时保留 Helius 的 providerUsdValue 与 DefiLlama 的 usdValue，两者可能不同。',
      boundaryTron: 'Tron 只解析已确认的 TRC-20 Transfer（不含 TRX 原生转账、内部交易、Approval 或完整合约调用）；余额取最多 200 个，元数据与估值只覆盖前 60 个 TRC-20 合约。TronGrid 额度以控制台为准。',
      footerNote: '密钥保存在 DSH 凭据库 · 用量仅保存在本机。',
      networkError: '无法连接 DSH 主进程，请稍后重试。',
      notInWeb: '设置页需要通过 DSH Web 界面打开。',
      unknownError: '未知错误',
      refreshedOk: '状态已刷新。',
      usageResetOk: '本地用量已清空。',
    }

    const en = {
      nav: 'Crypto tracker',
      title: 'Crypto tracker',
      lead: 'Choose a platform and configure its API key.',
      loading: 'Reading plugin state…',
      loadFailed: 'Could not read plugin state',
      retry: 'Retry',
      providerLabel: 'Platform',
      enableLabel: 'Enable',
      capabilityTitle: 'Available now',
      capabilityOff: 'not ready',
      capabilityEvm: 'EVM query',
      capabilityFlows: 'EVM flows',
      capabilityLabels: 'Address labels',
      capabilitySolana: 'Solana query',
      capabilityTron: 'Tron query',
      capabilityBitcoin: 'Bitcoin query',
      capabilityCrossChain: 'Cross-chain status',
      capabilityUsage: 'Usage and settings',
      capabilityNone: 'No keyed EVM, Solana or Tron data source is configured yet. Bitcoin queries, cross-chain status, address routing (Bitcoin), address labels (if configured), usage and settings are still available. Choose a platform above and enter an API key to unlock more chains.',
      platformMempool: 'mempool.space',
      platformCrosschain: 'Cross-chain',
      actionBitcoinAddress: 'Bitcoin address',
      actionBitcoinTransactions: 'Bitcoin transactions',
      actionBitcoinUtxos: 'Bitcoin UTXOs',
      actionLifiStatus: 'LI.FI status',
      actionLayerzeroMessages: 'LayerZero messages',
      actionBlockscoutTransaction: 'Blockscout transaction',
      actionBlockscoutLogs: 'Blockscout logs',
      actionTronNativeTransfers: 'TRX transfers',
      etherscanName: 'Etherscan',
      etherscanRole: 'On-chain data',
      etherscanDesc: 'Balances, transactions, internal transfers, and ERC-20 transfers.',
      etherscanLimit: 'Free: 3 calls/second · 100,000 calls/day (shared by the account); paid chains and PRO endpoints stay locked.',
      blockscoutName: 'Blockscout',
      blockscoutRole: 'Extended history',
      blockscoutDesc: 'Paginated transactions, internal transfers, ERC-20 transfers, address context, and transaction ABI/log decoding.',
      blockscoutLimit: 'Free: 100,000 credits/day · 5 RPS; Base requires a paid plan, and chain availability follows Blockscout.',
      blockscoutLink: 'Blockscout API ↗',
      heliusName: 'Helius (Solana)',
      heliusRole: 'Solana data',
      heliusDesc: 'SOL/SPL balances and recent token transfers via the official Wallet API (Beta).',
      heliusLimit: 'Free plan: 1M credits/month (shared by the project) · 10 RPC req/s; the balances endpoint is documented at about 100 credits per call.',
      heliusLink: 'Helius console ↗',
      trongridName: 'TronGrid (Tron)',
      trongridRole: 'TRON data',
      trongridDesc: 'TRX and TRC-20 balances plus recent confirmed TRC-20 and native TRX transfers, including USDT.',
      trongridLimit: 'Daily credits and per-second limits follow your TronGrid console; all keys in an account share the allowance.',
      trongridLink: 'TronGrid console ↗',
      metasleuthName: 'MetaSleuth',
      metasleuthRole: 'Address labels',
      metasleuthDesc: 'Entity names, labels, categories, and description links.',
      metasleuthLimit: 'Address Label API only · points follow your API plan · labels cached for 24 hours.',
      getEtherscanKey: 'Get a free key ↗',
      metaDocs: 'Docs ↗',
      apiKey: 'API Key',
      saved: 'Saved',
      notSet: 'Not set',
      savedPlaceholder: 'Saved — enter a new key to replace it',
      emptyPlaceholder: 'Enter API key',
      requestSigning: 'Request signing (optional)',
      secretLabel: 'API secret',
      secretSavedPlaceholder: 'Saved — enter a new secret to replace it',
      secretEmptyPlaceholder: 'The API secret from the MetaSleuth console',
      secretHelp: 'Fill this when Request Signing is enabled for this API in MetaSleuth; saved secrets are used to sign requests.',
      saveKeys: 'Save',
      saving: 'Saving…',
      unsavedKeyHint: 'Unsaved key changes. Save before testing.',
      test: 'Test',
      testing: 'Testing…',
      testNoteEtherscan: 'A test uses one free call.',
      testNoteBlockscout: 'A test reads one address and uses about 20 credits.',
      testNoteHelius: 'The test calls RPC getSlot once and uses a small number of Helius credits.',
      testNoteTrongrid: 'The test reads USDT contract metadata once; credit usage follows TronGrid.',
      testNoteMetasleuth: 'The test verifies the key (and signs when a secret is saved); the first label test uses 1 point, then the cache is used.',
      clearKey: 'Clear keys',
      confirmClear: 'Confirm removal',
      confirmClearHint: 'Remove the saved keys? You will need to enter them again.',
      confirmClearAction: 'Clear',
      cancel: 'Cancel',
      showKey: 'Show',
      hideKey: 'Hide',
      savedKeys: 'Keys saved.',
      clearedKeys: 'Saved keys cleared.',
      keyEmpty: 'Enter an API key first.',
      defaultChain: 'Default chain',
      defaultChainHint: 'Used when an Agent omits chainId.',
      chainSourceLive: 'live',
      chainSourceCache: 'cached',
      chainSourceStale: 'stale cache',
      chainSourceFallback: 'bundled subset',
      chainGroupMainnet: 'Free mainnets',
      chainGroupTestnet: 'Free testnets',
      chainGroupPaid: 'Paid chains (unavailable)',
      chainGroupUnknown: 'Other',
      chainPaidSuffix: 'paid',
      usageTitle: 'Usage',
      usageLocal: 'This plugin only',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      resetUsage: 'Clear stats',
      confirmResetHint: 'Only local records are cleared; provider quota is not affected.',
      confirmAction: 'Clear',
      todayWord: 'Today',
      callsUnit: 'calls',
      okWord: 'ok',
      failWord: 'failed',
      cacheWord: 'cache hits',
      etherscanQuotaTitle: 'Etherscan free quota estimate',
      etherscanRemainingValue: '~{remaining} calls/day left',
      etherscanUsed: '{used} used by plugin',
      etherscanAriaValue: '{used} calls by this plugin today; roughly {remaining} remaining',
      blockscoutRemainingValue: '~{remaining} credits left',
      blockscoutNoData: 'Appears after the first request.',
      platformDefillama: 'DefiLlama',
      platformGoplus: 'GoPlus',
      platformHelius: 'Helius',
      platformTrongrid: 'TronGrid',
      actionPrices: 'Price lookup',
      actionTokenSecurity: 'Token security',
      actionSolanaBalances: 'Solana balances',
      actionSolanaTransfers: 'Solana transfers',
      actionTestHelius: 'Connection test',
      actionTronAccount: 'TRON account',
      actionTronBalances: 'TRC-20 balances',
      actionTronInfo: 'Token info',
      actionTronTransfers: 'TRC-20 transfers',
      actionTestTronGrid: 'Connection test',
      metaRemainingValue: '{remaining} / {limit} points left',
      metaUsed: '{used} points used',
      metaReset: 'resets {time}',
      providerReading: 'provider reading',
      metaExpired: 'The reset window has passed; refresh after the next lookup.',
      metaNoData: 'Appears after the first label lookup.',
      monthSummary: 'This month: {total} calls · {points} label points',
      recentTitle: 'Recent calls',
      recentEmpty: 'No calls yet.',
      eventSuccess: 'Success',
      eventError: 'Failed',
      eventPoints: '{n} pts',
      actionBalance: 'Balance',
      actionTxlist: 'Transactions',
      actionInternal: 'Internal transfers',
      actionTokentx: 'ERC-20 transfers',
      actionTxByHash: 'Transaction',
      actionReceipt: 'Receipt',
      actionBlock: 'Block time',
      actionLabels: 'Address labels',
      actionBatchLabels: 'Batch labels',
      actionChainList: 'Chain list',
      actionTestBalance: 'Connection test',
      actionAddress: 'Address info',
      actionCounters: 'Address counters',
      actionTestAddress: 'Connection test',
      actionTestChainList: 'Connection test',
      actionTestLabels: 'Label test',
      detailsTitle: 'Limits and data notes',
      boundaryEtherscan: 'Etherscan free plan: 3 calls/second and 100,000 calls/day, shared by every key in the account. Only chains and endpoints marked free in the official list are used; PRO / PRO+ and paid chains are not unlocked by installing this plugin.',
      boundaryMeta: 'MetaSleuth integration covers Address Label API only. Risk Score is a separately billed API, not integrated here, and this plugin does not judge risk scores. Points and daily limits follow your API plan.',
      boundaryData: 'Only recent records returned by the APIs are read. There are no real-time quotes, complete holdings, or monitoring. USD values are approximations at a window timestamp or the current query point, not cost basis or realized profit and loss. Labels, security signals, and token symbols can come from third parties or self-reporting contracts; verify conclusions against transaction hashes and contract addresses.',
      boundarySolana: 'Solana uses the Helius Wallet API: balances and transfers read the first page only (up to 100 entries each); transfers cover token/SOL movements, not full transaction history or program calls. The Wallet API is Beta. Balance rows keep both Helius providerUsdValue and DefiLlama usdValue, which may differ.',
      boundaryTron: 'Tron parses confirmed TRC-20 Transfer records only (no native TRX history, internal transactions, approvals, or full contract calls). Balances read up to 200 tokens, and metadata/valuation cover the first 60 TRC-20 contracts. TronGrid quotas follow your console.',
      footerNote: 'Keys live in the DSH credential store · usage is stored on this machine only.',
      networkError: 'Could not reach the DSH Host. Try again shortly.',
      notInWeb: 'Open this settings page in the DSH Web interface.',
      unknownError: 'Unknown error',
      refreshedOk: 'State refreshed.',
      usageResetOk: 'Local usage cleared.',
    }

    const CSS = [
      '.ct-root{display:flex;flex-direction:column;gap:22px;width:100%;min-width:0;padding:2px 0 8px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}',
      '.ct-head{display:flex;flex-direction:column;gap:4px}',
      '.ct-title{margin:0;font-size:18px;line-height:26px;font-weight:600}',
      '.ct-lead{margin:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary)}',
      '.ct-section{display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.ct-section-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
      '.ct-section-title{margin:0;font-size:13px;line-height:20px;font-weight:600}',
      '.ct-provider-bar{display:flex;align-items:flex-end;gap:16px;flex-wrap:wrap}',
      '.ct-provider-select-wrap{display:flex;flex-direction:column;gap:6px;flex:1 1 250px;max-width:380px;min-width:0}',
      '.ct-provider-select{width:100%}',
      '.ct-switch-wrap{display:flex;align-items:center;gap:8px;padding-bottom:8px;color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.ct-switch{width:36px;height:20px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);position:relative;padding:0;cursor:pointer;transition:background-color .15s ease,border-color .15s ease}',
      '.ct-switch::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .15s ease,background-color .15s ease}',
      '.ct-switch[aria-checked="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary)}',
      '.ct-switch[aria-checked="true"]::after{transform:translateX(16px);background:var(--dsw-alias-bg-base)}',
      '.ct-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.ct-switch:disabled{opacity:.55;cursor:default}',
      '.ct-config{display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.ct-provider-desc{margin:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-primary)}',
      '.ct-meta-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}',
      '.ct-note{margin:0;font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary)}',
      '.ct-field{display:flex;flex-direction:column;gap:6px;min-width:0}',
      '.ct-label{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.ct-label-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ct-status{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.ct-status[data-on="true"]{color:var(--dsw-alias-state-success-primary)}',
      '.ct-input,.ct-select{height:34px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;box-sizing:border-box}',
      '.ct-input{width:100%;min-width:0;padding:0 10px}',
      '.ct-select{min-width:0;max-width:100%;padding:0 28px 0 10px;cursor:pointer}',
      '.ct-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.8}',
      '.ct-input:focus-visible,.ct-select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;border-color:var(--dsw-alias-brand-primary)}',
      '.ct-input:disabled,.ct-select:disabled{opacity:.6;cursor:default}',
      '.ct-input-row{display:flex;align-items:center;gap:8px;min-width:0}',
      '.ct-input-row .ct-input{flex:1 1 auto}',
      '.ct-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ct-actions-split{justify-content:space-between}',
      '.ct-btn{display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 12px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color .15s ease,border-color .15s ease,color .15s ease}',
      '.ct-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-brand-primary)}',
      '.ct-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.ct-btn:disabled{opacity:.55;cursor:default}',
      '.ct-btn-primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);background:transparent}',
      '.ct-btn-small{height:26px;padding:0 8px;font-size:11px}',
      '.ct-link{color:var(--dsw-alias-brand-primary);text-decoration:none;font-size:11px;white-space:nowrap}',
      '.ct-link:hover{text-decoration:underline}',
      '.ct-link-btn{padding:0;border:0;background:transparent;font:inherit;font-size:11px;color:var(--dsw-alias-label-secondary);text-decoration:underline;text-underline-offset:2px;cursor:pointer}',
      '.ct-link-btn:hover{color:var(--dsw-alias-label-primary)}',
      '.ct-link-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px}',
      '.ct-link-btn:disabled{opacity:.55;cursor:default}',
      '.ct-link-btn-danger{color:var(--dsw-alias-state-error-primary)}',
      '.ct-notice{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:8px;padding:8px 10px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:1.5}',
      '.ct-notice-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}',
      '.ct-notice[data-kind="success"] .ct-notice-dot{color:var(--dsw-alias-state-success-primary)}',
      '.ct-notice[data-kind="error"] .ct-notice-dot{color:var(--dsw-alias-state-error-primary)}',
      '.ct-notice[data-kind="warning"] .ct-notice-dot{color:var(--dsw-alias-state-warn-primary)}',
      '.ct-test{display:flex;gap:8px;padding:2px 0 2px 10px;border-left:2px solid var(--dsw-alias-border-l2);font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary)}',
      '.ct-test[data-kind="success"]{border-left-color:var(--dsw-alias-state-success-primary)}',
      '.ct-test[data-kind="error"]{border-left-color:var(--dsw-alias-state-error-primary)}',
      '.ct-test[data-kind="warning"]{border-left-color:var(--dsw-alias-state-warn-primary)}',
      '.ct-confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0 0;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.ct-divider{border-top:0.5px solid var(--dsw-alias-border-l1);margin:0}',
      '.ct-details{border-top:0.5px solid var(--dsw-alias-border-l1);padding-top:12px}',
      '.ct-details > summary{cursor:pointer;font-size:12px;line-height:1.5;font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.ct-details > summary::marker{color:var(--dsw-alias-label-secondary)}',
      '.ct-details-body{display:flex;flex-direction:column;gap:8px;padding:10px 0 0 16px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}',
      '.ct-details-body ul{margin:0;padding-left:16px;display:flex;flex-direction:column;gap:6px}',
      '.ct-inline-details{border-top:0;padding-top:0}',
      '.ct-inline-details > summary{font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary)}',
      '.ct-inline-details .ct-details-body{padding-left:0}',
      '.ct-usage-today{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}',
      '.ct-usage-today strong{font-size:19px;line-height:1.1;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.ct-usage-row{display:grid;grid-template-columns:88px minmax(0,1fr);gap:12px;align-items:start;padding:10px 0;border-top:0.5px solid var(--dsw-alias-border-l1)}',
      '.ct-capabilities{display:flex;flex-wrap:wrap;gap:6px;margin:0}',
      '.ct-capability{font-size:11px;line-height:18px;padding:1px 8px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}',
      '.ct-capability[data-on="true"]{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.ct-usage-name{font-size:12px;font-weight:500;line-height:1.5;color:var(--dsw-alias-label-primary);padding-top:1px}',
      '.ct-usage-main{display:flex;flex-direction:column;gap:5px;min-width:0}',
      '.ct-usage-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}',
      '.ct-usage-value{font-size:12px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.ct-usage-meta{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.ct-bar{height:4px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;border:0.5px solid var(--dsw-alias-border-l1);box-sizing:border-box;max-width:300px}',
      '.ct-bar-fill{height:100%;border-radius:999px;background:var(--dsw-alias-brand-primary)}',
      '.ct-ledger{display:flex;flex-wrap:wrap;gap:3px;align-items:center}',
      '.ct-cell{width:9px;height:9px;border-radius:2px;border:0.5px solid var(--dsw-alias-border-l2);background:transparent;box-sizing:border-box}',
      '.ct-cell[data-used="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary)}',
      '.ct-month{margin:0;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.ct-event{display:grid;grid-template-columns:52px minmax(0,1fr) auto;gap:8px;align-items:baseline;padding:6px 0;font-size:11px;border-bottom:0.5px solid var(--dsw-alias-border-l1)}',
      '.ct-event-time{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.ct-event-main{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}',
      '.ct-event-action{color:var(--dsw-alias-label-primary)}',
      '.ct-event-meta{color:var(--dsw-alias-label-secondary)}',
      '.ct-event-side{display:flex;align-items:center;gap:6px;justify-content:flex-end;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.ct-event-status{font-size:10px;color:var(--dsw-alias-state-success-primary)}',
      '.ct-event-status[data-error="true"]{color:var(--dsw-alias-state-error-primary)}',
      '.ct-empty{margin:0;padding:10px 0 2px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.ct-footer{margin:0;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-secondary)}',
      '.ct-loading{font-size:12px;color:var(--dsw-alias-label-secondary);padding:8px 0}',
      '.ct-error{display:flex;flex-direction:column;gap:10px;align-items:flex-start;font-size:12px}',
      '.ct-error-message{color:var(--dsw-alias-state-error-primary)}',
      '@media (max-width:560px){.ct-usage-row{grid-template-columns:1fr;gap:4px}.ct-event{grid-template-columns:52px minmax(0,1fr)}.ct-event-side{grid-column:2;justify-content:flex-start}.ct-provider-bar{align-items:flex-start}.ct-switch-wrap{padding-bottom:0}}',
      '@media (max-width:420px){.ct-provider-select-wrap{flex-basis:100%;max-width:none}.ct-input-row{flex-wrap:wrap}.ct-actions-split{align-items:flex-start}}',
      '@media (prefers-reduced-motion:reduce){.ct-btn,.ct-switch,.ct-switch::after{transition:none}}',
    ].join('')

    function tr(t, key, vars) {
      let text = ''
      try { text = t(key) } catch { text = '' }
      if (typeof text !== 'string' || text.length === 0) text = key
      if (vars) {
        text = text.replace(/\{(\w+)\}/g, (_match, name) => vars[name] === undefined || vars[name] === null ? '' : String(vars[name]))
      }
      return text
    }

    function errorText(error, t) {
      if (error && typeof error === 'object' && error.code === 'NOT_IN_WEB') return tr(t, 'notInWeb')
      if (error && typeof error === 'object' && error.code === 'NETWORK_ERROR') return tr(t, 'networkError')
      if (error && typeof error === 'object' && typeof error.message === 'string' && error.message.length > 0) return error.message
      return tr(t, 'unknownError')
    }

    async function apiFetch(path, init) {
      if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') {
        const error = new Error('NOT_IN_WEB')
        error.code = 'NOT_IN_WEB'
        throw error
      }
      let response
      try {
        response = await window.fetch(path, { credentials: 'same-origin', ...init })
      } catch {
        const failure = new Error('NETWORK_ERROR')
        failure.code = 'NETWORK_ERROR'
        throw failure
      }
      let data = null
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || data.ok === false) {
        const error = new Error(data?.error?.message || data?.message || `HTTP ${response.status}`)
        error.code = data?.error?.code || data?.code
        throw error
      }
      return data
    }

    function actionLabel(t, action) {
      const key = ACTIONS[action]
      return key ? tr(t, key) : String(action || '')
    }

    const PLATFORM_NAME_KEYS = {
      etherscan: 'etherscanName',
      blockscout: 'blockscoutName',
      metasleuth: 'metasleuthName',
      defillama: 'platformDefillama',
      goplus: 'platformGoplus',
      helius: 'platformHelius',
      trongrid: 'platformTrongrid',
      mempool: 'platformMempool',
      crosschain: 'platformCrosschain',
    }

    function platformName(t, id) {
      const key = PLATFORM_NAME_KEYS[id]
      if (key) return tr(t, key)
      return id ? String(id) : '—'
    }

    function formatEventTime(ms) {
      if (!Number.isFinite(ms)) return '—'
      const date = new Date(ms)
      const now = new Date()
      const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
      if (sameDay) return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
      return date.toLocaleDateString([], { month: '2-digit', day: '2-digit' })
    }

    function formatReset(seconds) {
      if (!Number.isFinite(seconds)) return ''
      return new Date(seconds * 1000).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    }

    function CryptoTrackerSettings({ t, credentialsApi }) {
      const prefix = React.useId().replace(/[^a-zA-Z0-9_-]/g, '')
      const alive = React.useRef(true)
      const noticeTimer = React.useRef(null)
      const [state, setState] = React.useState(null)
      const [credentials, setCredentials] = React.useState(null)
      const [loading, setLoading] = React.useState(true)
      const [loadError, setLoadError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [selectedId, setSelectedId] = React.useState('etherscan')
      const [drafts, setDrafts] = React.useState({ etherscanKey: '', metasleuthKey: '', metasleuthSecret: '' })
      const [reveal, setReveal] = React.useState({ etherscanKey: false, metasleuthKey: false, metasleuthSecret: false })
      const [busy, setBusy] = React.useState({})
      const [testResults, setTestResults] = React.useState({})
      const [confirmClear, setConfirmClear] = React.useState(null)
      const [confirmReset, setConfirmReset] = React.useState(false)

      const notify = React.useCallback((kind, text) => {
        if (!alive.current) return
        setNotice({ kind, text, id: Date.now() })
        if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current)
        noticeTimer.current = window.setTimeout(() => {
          noticeTimer.current = null
          if (alive.current) setNotice(null)
        }, 8000)
      }, [])

      const loadCredentials = React.useCallback(async () => {
        const response = await credentialsApi.describe(CREDENTIAL_REFS)
        if (!response.ok) throw new Error(response.error?.message || 'credential read failed')
        return response.value
      }, [credentialsApi])

      const refresh = React.useCallback(async (initial = false, announce = false) => {
        if (initial) setLoading(true)
        try {
          const [data, creds] = await Promise.all([
            apiFetch('/api/crypto-tracker/state', { method: 'GET' }),
            loadCredentials(),
          ])
          if (!alive.current) return
          setState(data)
          setCredentials(creds)
          setLoadError(null)
          if (announce) notify('success', tr(t, 'refreshedOk'))
        } catch (error) {
          if (!alive.current) return
          if (initial) setLoadError(errorText(error, t))
          else if (announce) notify('error', errorText(error, t))
        } finally {
          if (alive.current && initial) setLoading(false)
        }
      }, [loadCredentials, notify, t])

      React.useEffect(() => {
        alive.current = true
        void refresh(true)
        const timer = window.setInterval(() => {
          if (document.visibilityState !== 'hidden') void refresh(false)
        }, 7000)
        return () => {
          alive.current = false
          window.clearInterval(timer)
          if (noticeTimer.current !== null) {
            window.clearTimeout(noticeTimer.current)
            noticeTimer.current = null
          }
        }
      }, [refresh])

      const isBusy = key => Boolean(busy[key])
      const setBusyKey = (key, value) => setBusy(prev => ({ ...prev, [key]: value }))

      const saveKey = async id => {
        const busyKey = `save.${id}`
        if (isBusy(busyKey)) return
        const provider = providerById(id)
        const key = String(drafts[provider.keyField] ?? '').trim()
        const secret = provider.hasSecret ? String(drafts[provider.secretField] ?? '').trim() : ''
        if (key.length === 0 && secret.length === 0) { notify('error', tr(t, 'keyEmpty')); return }
        setConfirmClear(null)
        setBusyKey(busyKey, true)
        try {
          if (key.length > 0) {
            const response = await credentialsApi.set(provider.keyRef, key)
            if (!response.ok) throw new Error(response.error?.message || 'credential write failed')
          }
          if (provider.hasSecret && secret.length > 0) {
            const response = await credentialsApi.set(provider.secretRef, secret)
            if (!response.ok) throw new Error(response.error?.message || 'credential write failed')
          }
          setDrafts(prev => ({
            ...prev,
            [provider.keyField]: '',
            ...(provider.hasSecret ? { [provider.secretField]: '' } : {}),
          }))
          setTestResults(prev => ({ ...prev, [id]: null }))
          notify('success', tr(t, 'savedKeys'))
          await refresh(false)
        } catch (error) {
          notify('error', errorText(error, t))
        } finally {
          setBusyKey(busyKey, false)
        }
      }

      const clearKeys = async id => {
        const busyKey = `clear.${id}`
        if (isBusy(busyKey)) return
        const provider = providerById(id)
        setConfirmClear(null)
        setBusyKey(busyKey, true)
        try {
          for (const ref of [provider.keyRef, provider.secretRef].filter(Boolean)) {
            const response = await credentialsApi.unset(ref)
            if (!response.ok) throw new Error(response.error?.message || 'credential removal failed')
          }
          setTestResults(prev => ({ ...prev, [id]: null }))
          setDrafts(prev => ({
            ...prev,
            [provider.keyField]: '',
            ...(provider.hasSecret ? { [provider.secretField]: '' } : {}),
          }))
          notify('success', tr(t, 'clearedKeys'))
          await refresh(false)
        } catch (error) {
          notify('error', errorText(error, t))
        } finally {
          setBusyKey(busyKey, false)
        }
      }

      const updateSetting = async patch => {
        if (isBusy('settings')) return
        setBusyKey('settings', true)
        try {
          const data = await apiFetch('/api/crypto-tracker/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(patch),
          })
          setState(data)
        } catch (error) {
          notify('error', errorText(error, t))
        } finally {
          setBusyKey('settings', false)
        }
      }

      const changeProvider = event => {
        setSelectedId(event.target.value)
        setConfirmClear(null)
      }

      const togglePlatform = (id, next) => {
        if (!state) return
        void updateSetting({ platforms: { ...state.settings.platforms, [id]: next } })
      }

      const changeChain = event => {
        const value = Number(event.target.value)
        if (!Number.isSafeInteger(value) || value <= 0) return
        void updateSetting({ defaultChainId: value })
      }

      const testPlatform = async id => {
        const busyKey = `test.${id}`
        if (isBusy(busyKey)) return
        setConfirmClear(null)
        setBusyKey(busyKey, true)
        setTestResults(prev => ({ ...prev, [id]: null }))
        try {
          const data = await apiFetch('/api/crypto-tracker/test', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ platform: id }),
          })
          const warning = typeof data.warning === 'string' && data.warning.length > 0
          setTestResults(prev => ({
            ...prev,
            [id]: {
              kind: warning ? 'warning' : 'success',
              message: warning ? `${data.message} ${data.warning}` : data.message,
            },
          }))
          await refresh(false)
        } catch (error) {
          setTestResults(prev => ({ ...prev, [id]: { kind: 'error', message: errorText(error, t) } }))
        } finally {
          setBusyKey(busyKey, false)
        }
      }

      const refreshNow = async () => {
        if (isBusy('refresh')) return
        setBusyKey('refresh', true)
        try { await refresh(false, true) } finally { setBusyKey('refresh', false) }
      }

      const resetUsage = async () => {
        if (isBusy('reset')) return
        setBusyKey('reset', true)
        try {
          await apiFetch('/api/crypto-tracker/usage/reset', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          })
          setConfirmReset(false)
          notify('success', tr(t, 'usageResetOk'))
          await refresh(false)
        } catch (error) {
          notify('error', errorText(error, t))
        } finally {
          setBusyKey('reset', false)
        }
      }

      const head = h('div', { className: 'ct-head' },
        h('h2', { className: 'ct-title' }, tr(t, 'title')),
        h('p', { className: 'ct-lead' }, tr(t, 'lead')),
      )

      if (loading && !state) {
        return h(React.Fragment, null, h('style', null, CSS),
          h('div', { className: 'ct-root' }, head, h('p', { className: 'ct-loading', role: 'status' }, tr(t, 'loading'))),
        )
      }

      if (!state) {
        return h(React.Fragment, null, h('style', null, CSS),
          h('div', { className: 'ct-root' }, head,
            h('div', { className: 'ct-error', role: 'alert' },
              h('span', { className: 'ct-error-message' }, tr(t, 'loadFailed')),
              h('span', { className: 'ct-note' }, loadError || tr(t, 'notInWeb')),
              h('button', { type: 'button', className: 'ct-btn ct-btn-primary', onClick: () => void refresh(true) }, tr(t, 'retry')),
            ),
          ),
        )
      }

      const settings = state.settings
      const usage = state.usage
      const today = usage.today
      const month = usage.month
      const chains = state.chains?.chains ?? []
      const chainSource = state.chains?.source ?? 'fallback'
      const sourceLabelKey = chainSource === 'live' ? 'chainSourceLive'
        : chainSource === 'cache' ? 'chainSourceCache'
          : chainSource === 'stale' ? 'chainSourceStale' : 'chainSourceFallback'
      const currentChainId = settings.defaultChainId
      const groups = { mainnet: [], testnet: [], paid: [], unknown: [] }
      for (const chain of chains) {
        if (chain.tier === 'paid') groups.paid.push(chain)
        else if (chain.free) (chain.network === 'testnet' ? groups.testnet : groups.mainnet).push(chain)
        else groups.unknown.push(chain)
      }
      const hasCurrentOption = chains.some(chain => chain.id === currentChainId)

      const provider = providerById(selectedId)
      const providerId = provider.id
      const providerName = tr(t, provider.nameKey)
      const keyField = provider.keyField
      const secretField = provider.secretField
      const keyDraft = String(drafts[keyField] ?? '')
      const secretDraft = provider.hasSecret ? String(drafts[secretField] ?? '') : ''
      const keyCred = credentials?.[provider.keyRef]
      const secretCred = provider.hasSecret ? credentials?.[provider.secretRef] : null
      const keyConfigured = Boolean(keyCred?.configured)
      const secretConfigured = Boolean(secretCred?.configured)
      const hasConfigured = keyConfigured || secretConfigured
      const enabled = Boolean(settings.platforms[providerId])
      const saving = isBusy(`save.${providerId}`)
      const testing = isBusy(`test.${providerId}`)
      const clearing = isBusy(`clear.${providerId}`)
      const settingsBusy = isBusy('settings')
      const keyBusy = saving || clearing || testing
      const hasUnsavedDrafts = keyDraft.trim().length > 0 || (provider.hasSecret && secretDraft.trim().length > 0)
      const canSave = keyDraft.trim().length > 0 || (provider.hasSecret && secretDraft.trim().length > 0)
      const testResult = testResults[providerId]

      const platformToday = today.byPlatform ?? {}
      const ethCalls = platformToday.etherscan?.calls ?? 0
      const ethLimit = usage.quota?.etherscan?.limit ?? 100000
      const ethRemaining = usage.quota?.etherscan?.estimatedRemaining ?? Math.max(0, ethLimit - ethCalls)
      const ethPercent = Math.min(100, ethLimit > 0 ? (ethCalls / ethLimit) * 100 : 0)
      const ethWidth = ethCalls > 0 ? `${Math.max(ethPercent, 0.8)}%` : '0%'
      const metaQuota = usage.quota?.metasleuth ?? null
      const metaLimit = Number.isFinite(metaQuota?.limit) ? metaQuota.limit : null
      const metaRemaining = Number.isFinite(metaQuota?.remaining) ? metaQuota.remaining : null
      const metaUsed = Number.isFinite(metaQuota?.used) ? metaQuota.used : null
      const metaExpired = metaLimit !== null && Number.isFinite(metaQuota?.resetAt) && metaQuota.resetAt * 1000 <= Date.now()
      const metaReady = metaLimit !== null && metaRemaining !== null && !metaExpired
      const metaCells = metaReady && metaLimit > 0 && metaLimit <= 40
        ? Array.from({ length: metaLimit }, (_, index) => ({ key: index, used: index < Math.min(metaLimit, Math.max(0, metaUsed ?? 0)) }))
        : []
      const metaPercent = metaLimit && metaLimit > 0 && metaUsed !== null ? Math.min(100, (metaUsed / metaLimit) * 100) : 0
      const blockscoutConfigured = Boolean(credentials?.[REF.blockscout]?.configured)
      const blockscoutCalls = platformToday.blockscout?.calls ?? 0
      const blockscoutRemaining = Number.isFinite(usage.quota?.blockscout?.remaining) ? usage.quota.blockscout.remaining : null
      const readyEtherscan = Boolean(credentials?.[REF.etherscan]?.configured) && settings.platforms.etherscan !== false
      const readyBlockscout = blockscoutConfigured && settings.platforms.blockscout !== false
      const readyHelius = Boolean(credentials?.[REF.helius]?.configured) && settings.platforms.helius !== false
      const readyTrongrid = Boolean(credentials?.[REF.trongrid]?.configured) && settings.platforms.trongrid !== false
      const readyLabels = Boolean(credentials?.[REF.metasleuthKey]?.configured) && settings.platforms.metasleuth !== false
      const readyChainData = readyEtherscan || readyBlockscout || readyHelius || readyTrongrid

      const chainName = id => {
        if (!Number.isFinite(id)) return ''
        const chain = chains.find(item => item.id === id)
        return chain ? chain.name.replace(/\s+(Mainnet|Testnet|Sepolia|Hoodi)$/i, '') : `#${id}`
      }

      const providerSelectId = `${prefix}-provider`
      const chainSelectId = `${prefix}-chain`
      const keyInputId = `${prefix}-key`
      const secretInputId = `${prefix}-secret`
      const usageTitleId = `${prefix}-usage`
      const keyStatusId = `${prefix}-key-status`

      const providerOptions = PROVIDERS.map(item => h('option', { key: item.id, value: item.id }, `${tr(t, item.nameKey)} · ${tr(t, item.roleKey)}`))
      const chainOptions = []
      const addGroup = (labelKey, items, disabled) => {
        if (!items || items.length === 0) return
        chainOptions.push(h('optgroup', { label: tr(t, labelKey), key: labelKey },
          items.map(chain => h('option', {
            key: chain.id,
            value: String(chain.id),
            disabled: disabled && chain.id !== currentChainId,
          }, `${chain.name} · ${chain.symbol}${disabled ? ` · ${tr(t, 'chainPaidSuffix')}` : ''}`)),
        ))
      }
      addGroup('chainGroupMainnet', groups.mainnet, false)
      addGroup('chainGroupTestnet', groups.testnet, false)
      addGroup('chainGroupPaid', groups.paid, true)
      addGroup('chainGroupUnknown', groups.unknown, false)
      if (!hasCurrentOption) chainOptions.push(h('option', { key: 'current-unknown', value: String(currentChainId) }, `#${currentChainId} · ${tr(t, 'chainGroupUnknown')}`))

      const noticeNode = notice ? h('div', { className: 'ct-notice', 'data-kind': notice.kind, role: 'status', 'aria-live': 'polite' },
        h('span', { className: 'ct-notice-dot', 'aria-hidden': true }),
        h('span', null, notice.text),
      ) : null

      const keyStatus = keyConfigured ? tr(t, 'saved') : tr(t, 'notSet')
      const keyFieldNode = h('div', { className: 'ct-field' },
        h('div', { className: 'ct-label-row' },
          h('label', { className: 'ct-label', htmlFor: keyInputId }, tr(t, 'apiKey')),
          h('span', { className: 'ct-status', id: keyStatusId, 'data-on': keyConfigured }, keyStatus),
        ),
        h('div', { className: 'ct-input-row' },
          h('input', {
            id: keyInputId,
            className: 'ct-input',
            type: reveal[keyField] ? 'text' : 'password',
            value: keyDraft,
            onChange: event => {
              setDrafts(prev => ({ ...prev, [keyField]: event.target.value }))
              setTestResults(prev => ({ ...prev, [providerId]: null }))
            },
            placeholder: keyConfigured ? tr(t, 'savedPlaceholder') : tr(t, 'emptyPlaceholder'),
            autoComplete: 'off',
            spellCheck: false,
            disabled: keyBusy,
            'aria-describedby': keyStatusId,
          }),
          h('button', {
            type: 'button',
            className: 'ct-btn ct-btn-small',
            'aria-label': tr(t, reveal[keyField] ? 'hideKey' : 'showKey'),
            disabled: keyBusy,
            onClick: () => setReveal(prev => ({ ...prev, [keyField]: !prev[keyField] })),
          }, tr(t, reveal[keyField] ? 'hideKey' : 'showKey')),
        ),
      )

      const secretNode = provider.hasSecret ? h('details', { className: 'ct-details ct-inline-details' },
        h('summary', null, `${tr(t, 'requestSigning')}${secretConfigured ? ` · ${tr(t, 'saved')}` : ''}`),
        h('div', { className: 'ct-details-body' },
          h('div', { className: 'ct-field' },
            h('div', { className: 'ct-label-row' },
              h('label', { className: 'ct-label', htmlFor: secretInputId }, tr(t, 'secretLabel')),
              h('span', { className: 'ct-status', 'data-on': secretConfigured }, secretConfigured ? tr(t, 'saved') : tr(t, 'notSet')),
            ),
            h('div', { className: 'ct-input-row' },
              h('input', {
                id: secretInputId,
                className: 'ct-input',
                type: reveal[secretField] ? 'text' : 'password',
                value: secretDraft,
                onChange: event => {
                  setDrafts(prev => ({ ...prev, [secretField]: event.target.value }))
                  setTestResults(prev => ({ ...prev, [providerId]: null }))
                },
                placeholder: secretConfigured ? tr(t, 'secretSavedPlaceholder') : tr(t, 'secretEmptyPlaceholder'),
                autoComplete: 'off',
                spellCheck: false,
                disabled: keyBusy,
              }),
              h('button', {
                type: 'button',
                className: 'ct-btn ct-btn-small',
                'aria-label': tr(t, reveal[secretField] ? 'hideKey' : 'showKey'),
                disabled: keyBusy,
                onClick: () => setReveal(prev => ({ ...prev, [secretField]: !prev[secretField] })),
              }, tr(t, reveal[secretField] ? 'hideKey' : 'showKey')),
            ),
          ),
          h('p', { className: 'ct-note' }, tr(t, 'secretHelp')),
        ),
      ) : null

      const providerConfig = h('section', { className: 'ct-section', 'aria-label': tr(t, 'providerLabel') },
        h('div', { className: 'ct-provider-bar' },
          h('div', { className: 'ct-provider-select-wrap' },
            h('label', { className: 'ct-label', htmlFor: providerSelectId }, tr(t, 'providerLabel')),
            h('select', {
              id: providerSelectId,
              className: 'ct-select ct-provider-select',
              value: providerId,
              disabled: keyBusy,
              onChange: changeProvider,
            }, providerOptions),
          ),
          h('div', { className: 'ct-switch-wrap' },
            h('span', null, tr(t, 'enableLabel')),
            h('button', {
              type: 'button',
              role: 'switch',
              className: 'ct-switch',
              'aria-checked': enabled,
              'aria-label': `${tr(t, 'enableLabel')} ${providerName}`,
              disabled: settingsBusy || keyBusy,
              onClick: () => togglePlatform(providerId, !enabled),
            }),
          ),
        ),
        h('p', { className: 'ct-provider-desc' }, tr(t, provider.descKey)),
        h('div', { className: 'ct-meta-row' },
          h('p', { className: 'ct-note' }, tr(t, provider.limitKey)),
          h('a', { className: 'ct-link', href: provider.linkHref, target: '_blank', rel: 'noopener noreferrer' }, tr(t, provider.linkLabelKey)),
        ),
        h('div', { className: 'ct-config' },
          keyFieldNode,
          secretNode,
          h('div', { className: 'ct-actions ct-actions-split' },
            h('div', { className: 'ct-actions' },
              h('button', {
                type: 'button',
                className: 'ct-btn ct-btn-primary',
                disabled: saving || clearing || testing || !canSave,
                onClick: () => void saveKey(providerId),
              }, saving ? tr(t, 'saving') : tr(t, 'saveKeys')),
              h('button', {
                type: 'button',
                className: 'ct-btn',
                disabled: saving || clearing || testing || !keyConfigured || hasUnsavedDrafts,
                title: hasUnsavedDrafts ? tr(t, 'unsavedKeyHint') : (!keyConfigured ? tr(t, 'apiKey') : undefined),
                onClick: () => void testPlatform(providerId),
              }, testing ? tr(t, 'testing') : tr(t, 'test')),
            ),
            hasConfigured ? h('button', {
              type: 'button',
              className: 'ct-link-btn ct-link-btn-danger',
              disabled: saving || clearing || testing,
              onClick: () => setConfirmClear(providerId),
            }, tr(t, 'clearKey')) : null,
          ),
          hasUnsavedDrafts ? h('p', { className: 'ct-note' }, tr(t, 'unsavedKeyHint')) : null,
          testResult ? h('div', { className: 'ct-test', 'data-kind': testResult.kind, role: 'status' }, testResult.message) : null,
          h('p', { className: 'ct-note' }, tr(t, provider.testNoteKey)),
          confirmClear === providerId ? h('div', { className: 'ct-confirm', role: 'group', 'aria-label': tr(t, 'confirmClear') },
            h('span', null, tr(t, 'confirmClearHint')),
            h('div', { className: 'ct-actions' },
              h('button', {
                type: 'button',
                className: 'ct-btn ct-btn-small ct-btn-primary',
                disabled: clearing || saving || testing,
                onClick: () => void clearKeys(providerId),
              }, tr(t, 'confirmClearAction')),
              h('button', {
                type: 'button',
                className: 'ct-btn ct-btn-small',
                disabled: clearing,
                onClick: () => setConfirmClear(null),
              }, tr(t, 'cancel')),
            ),
          ) : null,
        ),
      )

      const capabilityItems = [
        { id: 'evm', label: tr(t, 'capabilityEvm'), on: readyEtherscan },
        { id: 'flows', label: tr(t, 'capabilityFlows'), on: readyEtherscan || readyBlockscout },
        { id: 'labels', label: tr(t, 'capabilityLabels'), on: readyLabels },
        { id: 'solana', label: tr(t, 'capabilitySolana'), on: readyHelius },
        { id: 'tron', label: tr(t, 'capabilityTron'), on: readyTrongrid },
        { id: 'bitcoin', label: tr(t, 'capabilityBitcoin'), on: true },
        { id: 'crosschain', label: tr(t, 'capabilityCrossChain'), on: true },
        { id: 'usage', label: tr(t, 'capabilityUsage'), on: true },
      ]
      const capabilitySection = h('section', { className: 'ct-section', 'aria-label': tr(t, 'capabilityTitle') },
        h('h3', { className: 'ct-section-title' }, tr(t, 'capabilityTitle')),
        h('div', { className: 'ct-capabilities' },
          capabilityItems.map(item => h('span', {
            key: item.id,
            className: 'ct-capability',
            'data-on': item.on,
            title: item.on ? item.label : `${item.label} · ${tr(t, 'capabilityOff')}`,
          }, item.on ? item.label : `${item.label} · ${tr(t, 'capabilityOff')}`)),
        ),
        readyChainData ? null : h('p', { className: 'ct-note' }, tr(t, 'capabilityNone')),
      )

      const chainSection = h('section', { className: 'ct-section', 'aria-label': tr(t, 'defaultChain') },
        h('div', { className: 'ct-field' },
          h('label', { className: 'ct-label', htmlFor: chainSelectId }, tr(t, 'defaultChain')),
          h('div', { className: 'ct-actions' },
            h('select', {
              id: chainSelectId,
              className: 'ct-select',
              style: { flex: '1 1 250px', maxWidth: '360px' },
              value: String(currentChainId),
              disabled: settingsBusy || chains.length === 0,
              title: tr(t, 'defaultChainHint'),
              onChange: changeChain,
            }, chainOptions),
            h('span', { className: 'ct-status' }, tr(t, sourceLabelKey)),
          ),
          state.chains?.warning ? h('p', { className: 'ct-note' }, state.chains.warning) : null,
        ),
      )

      const metaValue = metaReady ? tr(t, 'metaRemainingValue', { remaining: metaRemaining, limit: metaLimit }) : '—'
      const metaSub = metaExpired
        ? tr(t, 'metaExpired')
        : !metaReady
          ? tr(t, 'metaNoData')
          : `${tr(t, 'metaUsed', { used: metaUsed ?? 0 })}${Number.isFinite(metaQuota.resetAt) ? ` · ${tr(t, 'metaReset', { time: formatReset(metaQuota.resetAt) })}` : ''} · ${tr(t, 'providerReading')}`

      const usageRows = [
        h('div', { className: 'ct-usage-row', key: 'etherscan' },
          h('span', { className: 'ct-usage-name' }, tr(t, 'etherscanName')),
          h('div', { className: 'ct-usage-main' },
            h('div', { className: 'ct-usage-line' },
              h('span', { className: 'ct-usage-value' }, tr(t, 'etherscanRemainingValue', { remaining: ethRemaining.toLocaleString() })),
              h('span', { className: 'ct-usage-meta' }, tr(t, 'etherscanUsed', { used: ethCalls })),
            ),
            h('div', {
              className: 'ct-bar',
              role: 'progressbar',
              'aria-label': tr(t, 'etherscanQuotaTitle'),
              'aria-valuemin': 0,
              'aria-valuemax': ethLimit,
              'aria-valuenow': Math.min(ethCalls, ethLimit),
              'aria-valuetext': tr(t, 'etherscanAriaValue', { used: ethCalls, remaining: ethRemaining.toLocaleString() }),
            }, h('div', { className: 'ct-bar-fill', style: { width: ethWidth } })),
          ),
        ),
        ...(blockscoutConfigured || blockscoutCalls > 0 ? [
          h('div', { className: 'ct-usage-row', key: 'blockscout' },
            h('span', { className: 'ct-usage-name' }, tr(t, 'blockscoutName')),
            h('div', { className: 'ct-usage-main' },
              h('div', { className: 'ct-usage-line' },
                h('span', { className: 'ct-usage-value' }, blockscoutRemaining !== null
                  ? tr(t, 'blockscoutRemainingValue', { remaining: blockscoutRemaining.toLocaleString() })
                  : '—'),
                h('span', { className: 'ct-usage-meta' }, blockscoutRemaining !== null
                  ? tr(t, 'etherscanUsed', { used: blockscoutCalls })
                  : tr(t, 'blockscoutNoData')),
              ),
            ),
          ),
        ] : []),
        h('div', { className: 'ct-usage-row', key: 'metasleuth' },
          h('span', { className: 'ct-usage-name' }, tr(t, 'metasleuthName')),
          h('div', { className: 'ct-usage-main' },
            h('div', { className: 'ct-usage-line' },
              h('span', { className: 'ct-usage-value' }, metaValue),
              metaReady && metaCells.length > 0 ? h('div', { className: 'ct-ledger', 'aria-hidden': true },
                metaCells.map(cell => h('span', { key: cell.key, className: 'ct-cell', 'data-used': cell.used })),
              ) : null,
              metaReady && metaCells.length === 0 ? h('div', {
                className: 'ct-bar',
                role: 'progressbar',
                'aria-label': tr(t, 'metasleuthName'),
                'aria-valuemin': 0,
                'aria-valuemax': metaLimit,
                'aria-valuenow': Math.min(metaUsed ?? 0, metaLimit),
              }, h('div', { className: 'ct-bar-fill', style: { width: `${Math.max(metaPercent, 0)}%` } })) : null,
            ),
            h('span', { className: 'ct-usage-meta' }, metaSub),
          ),
        ),
      ]

      const recentNode = usage.recent.length === 0
        ? h('p', { className: 'ct-empty' }, tr(t, 'recentEmpty'))
        : usage.recent.map(event => h('div', { className: 'ct-event', key: event.id },
            h('span', { className: 'ct-event-time' }, formatEventTime(event.at)),
            h('span', { className: 'ct-event-main' },
              h('span', { className: 'ct-event-meta' }, platformName(t, event.platform)),
              h('span', { className: 'ct-event-action' }, actionLabel(t, event.action)),
              event.chainId ? h('span', { className: 'ct-event-meta' }, chainName(event.chainId)) : null,
            ),
            h('span', { className: 'ct-event-side' },
              event.points > 0 ? h('span', null, tr(t, 'eventPoints', { n: event.points })) : null,
              h('span', null, `${Math.round(event.durationMs)} ms`),
              h('span', { className: 'ct-event-status', 'data-error': !event.ok }, event.ok ? tr(t, 'eventSuccess') : tr(t, 'eventError')),
            ),
          ))

      const usageSection = h('section', { className: 'ct-section', 'aria-labelledby': usageTitleId },
        h('div', { className: 'ct-section-head' },
          h('div', { className: 'ct-label-row' },
            h('h3', { className: 'ct-section-title', id: usageTitleId }, tr(t, 'usageTitle')),
            h('span', { className: 'ct-status' }, tr(t, 'usageLocal')),
          ),
          h('div', { className: 'ct-actions' },
            h('button', { type: 'button', className: 'ct-link-btn', disabled: isBusy('refresh'), onClick: () => void refreshNow() }, isBusy('refresh') ? tr(t, 'refreshing') : tr(t, 'refresh')),
            h('button', { type: 'button', className: 'ct-link-btn ct-link-btn-danger', onClick: () => setConfirmReset(true) }, tr(t, 'resetUsage')),
          ),
        ),
        confirmReset ? h('div', { className: 'ct-confirm', role: 'group', 'aria-label': tr(t, 'resetUsage') },
          h('span', null, tr(t, 'confirmResetHint')),
          h('div', { className: 'ct-actions' },
            h('button', { type: 'button', className: 'ct-btn ct-btn-small', disabled: isBusy('reset'), onClick: () => setConfirmReset(false) }, tr(t, 'cancel')),
            h('button', { type: 'button', className: 'ct-btn ct-btn-small ct-btn-primary', disabled: isBusy('reset'), onClick: () => void resetUsage() }, tr(t, 'confirmAction')),
          ),
        ) : null,
        h('div', { className: 'ct-usage-today' },
          h('span', null, tr(t, 'todayWord')),
          h('strong', null, String(today.total)),
          h('span', null, tr(t, 'callsUnit')),
          h('span', { className: 'ct-usage-meta' },
            `· ${tr(t, 'okWord')} ${today.ok} · ${tr(t, 'failWord')} ${today.error}`,
            today.cacheHits > 0 ? ` · ${tr(t, 'cacheWord')} ${today.cacheHits}` : '',
          ),
        ),
        usageRows,
        h('p', { className: 'ct-month' }, tr(t, 'monthSummary', { total: month.total, points: month.byPlatform?.metasleuth?.points ?? 0 })),
        h('details', { className: 'ct-details' },
          h('summary', null, `${tr(t, 'recentTitle')}${usage.recent.length > 0 ? ` (${usage.recent.length})` : ''}`),
          h('div', { className: 'ct-details-body' }, recentNode),
        ),
        h('details', { className: 'ct-details' },
          h('summary', null, tr(t, 'detailsTitle')),
          h('div', { className: 'ct-details-body' },
            h('ul', null,
              h('li', null, tr(t, 'boundaryEtherscan')),
              h('li', null, tr(t, 'boundaryMeta')),
              h('li', null, tr(t, 'boundarySolana')),
              h('li', null, tr(t, 'boundaryTron')),
              h('li', null, tr(t, 'boundaryData')),
            ),
          ),
        ),
        h('p', { className: 'ct-footer' }, tr(t, 'footerNote')),
      )

      return h(React.Fragment, null, h('style', null, CSS),
        h('div', { className: 'ct-root' },
          head,
          noticeNode,
          providerConfig,
          h('div', { className: 'ct-divider' }),
          capabilitySection,
          h('div', { className: 'ct-divider' }),
          chainSection,
          h('div', { className: 'ct-divider' }),
          usageSection,
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote:credentials'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        function SettingsSection() {
          return h(CryptoTrackerSettings, { t, credentialsApi: ctx.remote.credentials })
        }
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'crypto-tracker: locale dictionaries')
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'crypto-tracker',
          order: 70,
          label: () => t('nav'),
          locale: NS,
        }, SettingsSection)), 'crypto-tracker: settings section')
        // The Settings page is the primary entry. Also contribute the same panel
        // to the bundle page in Plugin Manager, whose own-package layout does not
        // claim a section that shares this package's Host module name.
        ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-crypto-tracker',
          locale: NS,
        }, SettingsSection)), 'crypto-tracker: plugin manager page')
      },
    }
  },
})
