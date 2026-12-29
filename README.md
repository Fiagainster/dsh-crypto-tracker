# 虚拟币追踪（dsh-crypto-tracker）

一个给 DeepSeek Harness 用的链上学习插件：在设置页配置平台和 API Key，在对话中让 Agent 用同一套工具查询 EVM、Solana、Tron 与 Bitcoin 地址、交易和资金流，并用内置 Skill 学习如何读证据。

> 它不是交易机器人、投资建议工具或合规审查系统。插件只读取 API 返回的数据，不自动追踪、不监控。USD 估值是基于公开历史价格的窗口近似，不是逐笔成交价、成本基础或已实现盈亏。

## 功能

- **Etherscan API V2（链上事实）**：原生币余额、普通交易、内部交易、ERC-20 转账、按页筛选普通交易、单笔交易的交易/回执/区块时间、输入选择器识别、ERC-20 `Transfer` 日志摘要。
- **Blockscout API v2（扩展历史）**：用游标分页读取普通交易、内部交易、ERC-20 转账与地址上下文（名称、tags、isScam 等），补足 Etherscan 单页/固定窗口的限制。免费层目前为 100,000 credits/天、5 RPS，支持所有链但 Base 除外。
- **Helius Wallet API（Solana）**：读取 SOL/SPL 代币余额和最近代币/SOL 转账；余额默认用 DefiLlama 当前价格补充近似 USD，并保留 Helius 自带的每小时估值作参考。需要 Helius API Key；Wallet API 目前为 Beta，余额接口官方标注约 100 credits/次。余额只取第一页（请求参数 `limit=100` 且 `showNative=true`，包含原生 SOL，因此实际可能返回 101 项）；转账默认取第一页，可用 `pages`（1–5）扩展，每页最多 100 条。
- **TronGrid v1（Tron）**：读取 TRX 余额、TRC-20 余额（代币元数据 + DefiLlama 当前近似 USD）和最近已确认的 TRC-20 转账，适合追踪 TRC-20 USDT。需要 TronGrid API Key；余额最多取 200 个，元数据/估值最多覆盖前 60 个合约；转账只解析 `type=Transfer`，不含 TRX 原生转账或内部交易。
- **Bitcoin（mempool.space）**：通过公开的 Esplora REST 读取已确认/内存池 BTC 余额、第一页交易中该地址的 UTXO 净变化、可选 UTXO 列表与 DefiLlama 当前 BTC 近似 USD；**无需 API Key**。只取第一页（通常最多 50 条，未实现翻页），公共实例可能限流或超时。
- **跨链状态（LI.FI + LayerZero Scan）**：按 EVM 源交易哈希同时查询 LI.FI `/status`（LI.FI 索引的桥/兑换）和 LayerZero Scan（LayerZero 消息），返回 found、LI.FI 的 status/substatus/tool/收付摘要/quote、LayerZero 消息列表与状态。**无需 API Key**；只查当前状态，不轮询；两个平台都未索引不等于交易失败。
- **DefiLlama 免费价格（USD 近似估值）**：资金流分析默认按窗口内最新交易时间查询 DefiLlama 历史价格，为原生币和 ERC-20 资产补充近似 USD 流入/流出/净流量，并按 USD 流水规模排序；无需 API Key。没有可靠价格或链未覆盖的资产不估算，估值失败不会阻断资金流。
- **GoPlus Token Security（第三方安全信号）**：EVM 资金流默认筛查返回的前几个 ERC-20 资产；Solana/Tron 钱包工具也默认筛查返回的 SPL/TRC-20 余额。EVM 返回蜜罐、未开源、隐藏 owner、税率、黑名单/可增发等信号；Solana 使用独立接口，返回 mintable、freezable、closable、metadataMutable、transferHook 等字段。结果缓存 6 小时；它是第三方启发式检测，不是风险评分或审计，未返回数据不等于安全。
- **MetaSleuth Address Label API（地址情报）**：单地址标签、批量标签（1–5 个同链地址）、实体分类/属性/描述链接。支持 EVM 链以及 Solana（chain_id -3）、Tron（-2）、Bitcoin（-1）；可按地址格式自动识别链，也可显式传 chainId/network。可选 API Secret 支持官方 Request Signing；不接入 Risk Score API。
- **设置页（设置 → 虚拟币追踪）**：用一个平台下拉选择当前要配置的 API，只展示该平台的字段与启用开关；包含 Etherscan、Blockscout、Helius（Solana）、TronGrid（Tron）、MetaSleuth 的 Key / 可选 Secret、默认链、连接测试、实时链列表、紧凑的“当前可用能力”提示和用量/额度摘要。最近调用与限制说明默认折叠，新增平台时扩展平台定义即可沿用同一布局。
- **用量与能力自检**：本插件每次外部请求的平台、动作、链、成功/失败、耗时、点数；按今日/本月汇总；`crypto_track_usage` 会返回 `capabilities`（当前可用工具、缺失 Key、已关闭的平台、下一步建议）；包含无需 Key 的 DefiLlama 价格请求和 GoPlus 安全请求，以及 Helius/TronGrid 请求；MetaSleuth 点数取自 `X-RateLimit-*` 响应头，Blockscout credits 取自 `X-Credits-Remaining` 响应头；数据只保存在本机。
- **Agent 工具**：`crypto_track_wallet`、`crypto_track_transactions`、`crypto_track_token_flows`、`crypto_track_transaction`、`crypto_track_labels`、`crypto_track_solana`、`crypto_track_tron`、`crypto_track_bitcoin`、`crypto_track_cross_chain`、`crypto_track_address`（按地址格式自动路由）、`crypto_track_usage`。
- **学习用 Skills**：`crypto-tracker`（工具选择、免费边界、省点数、回答方式）和 `crypto-onchain-tracing`（地址/交易/多跳追踪的方法与误区）。

## 安装与启用

包名是 `dsh-crypto-tracker`，是一个纯 JavaScript 的 DSH bundle，不需要构建步骤，也没有第三方 npm 运行时依赖。

> 下面的 `desktop` 是 DSH 的本地 **profile 名**示例，不是 GitHub 或 npm 账号。当前 DSH Desktop 会话使用的 profile 就是 `desktop`；如果你实际使用的 profile 名不同（可查看环境变量 `DSH_PROFILE` 或 DSH 的 profile 列表），请替换命令中的 `desktop`。如果已经在当前 profile 安装了本插件，不需要重复安装。

### 从 npm 安装

在已安装 `dsh` CLI 的环境中执行：

```sh
dsh plugin --profile desktop add dsh-crypto-tracker
```

### 从 GitHub 安装

在已安装 `dsh` CLI 的环境中执行：

```sh
dsh plugin --profile desktop add github:Fiagainster/dsh-crypto-tracker
```

也可以下载 GitHub Releases 上的 `dsh-crypto-tracker-0.1.0.tgz`，再执行：

```sh
dsh plugin --profile desktop add ./dsh-crypto-tracker-0.1.0.tgz
```

### 从本地开发目录安装

1. 在 DSH 打开 **Plugins（插件）**，选择 **Add plugin / 添加插件**，填入本目录的绝对路径并安装。
2. 确认插件条目已启用；安装后设置页出现在 **Settings（设置）→ 虚拟币追踪**。
3. 打开设置页，填入自己的 API Key，点击「保存密钥」。

同一个配置面板也会显示在 **Plugins → 虚拟币追踪 → 设置** 标签页中；两处修改的是同一组凭据和设置。设置页默认只展示当前选中平台的表单，避免把每个平台的内容同时堆在一页。

安装后如果页面还停留在旧版本，刷新一次 DSH Web 页面。设置页通过同源的 DSH Host 路由读写非敏感设置和用量；在非 Web 环境（例如 `file://`）中只能看到错误提示，请通过 DSH Web 界面打开设置。

## 配置

所有密钥只保存在 DSH 的凭据库，不写进插件代码、项目文件或用量日志。

| 设置 | 凭据引用 | 说明 |
| --- | --- | --- |
| Etherscan API Key | `CRYPTO_TRACKER_ETHERSCAN_API_KEY` | 免费 Key 即可。 |
| Blockscout API Key | `CRYPTO_TRACKER_BLOCKSCOUT_API_KEY` | 从 Blockscout Developer Portal 创建的 API Key；用于扩展历史与地址上下文。 |
| Helius API Key | `CRYPTO_TRACKER_HELIUS_API_KEY` | 从 Helius Dashboard 创建/复制的项目 API Key；用于 Solana Wallet API 与 RPC 连接测试。 |
| TronGrid API Key | `CRYPTO_TRACKER_TRONGRID_API_KEY` | 从 TronGrid 控制台 API key 列表创建的 Key；用于 TRC-20 余额、元数据和转账查询。 |
| MetaSleuth API Key | `CRYPTO_TRACKER_METASLEUTH_API_KEY` | 必须是 **Address Label API** 的 Key；Risk Score Key 不能用于这个接口。 |
| MetaSleuth API Secret | `CRYPTO_TRACKER_METASLEUTH_API_SECRET` | 可选。只有账号启用 Request Signing 时才需要；保存后每个请求都会签名。 |
| 默认链 | 插件数据 `settings.json` | Agent 工具未传 `chainId` 时使用；初始为 Ethereum（1）。 |
| 平台开关 | 插件数据 `settings.json` | Etherscan、Blockscout、Helius、TronGrid 与 MetaSleuth 可独立关闭。 |

在设置页输入新 Key 会替换旧值；页面只显示“已保存 / 未配置”，不会回显完整密钥。MetaSleuth Secret 若已启用 Request Signing，必须与 Key 来自同一个 Address Label API 服务。

### 创建 Solana / Tron 的 Key

- **Helius**：打开 [Helius Dashboard](https://dashboard.helius.dev/)，注册并登录，按控制台提示创建或进入项目，在 API Keys 处复制项目 Key。官方当前 Free 计划为 1M credits/月（项目共享）、10 RPC req/s；Wallet API 在 Free 计划内，余额接口标注约 100 credits/次。
- **TronGrid**：打开 [TronGrid](https://www.trongrid.io/)，登录控制台，在 API key 列表页创建 Key（可按官方建议选择开发/只读分析等类型并配置安全策略），复制 Key。所有 Key 共享账户每日 Credit 配额与每秒限额，具体额度以控制台为准。
- 拿到 Key 后回到 DSH 的「设置 → 虚拟币追踪」，在平台下拉中分别选择 **Helius（Solana）** 和 **TronGrid（Tron）**，把 Key 填入 API Key 并保存，然后点击「测试」。不要把 Key 发到聊天或写进项目文件。

## 无 Key / 部分 Key 时的可用能力

插件按平台独立降级，不会因为缺少某个 Key 而整体崩溃。下表只列“带 Key 平台”额外解锁的能力；Bitcoin 查询、跨链状态、Bitcoin 地址自动路由、设置页、`crypto_track_usage` 与 Skills 始终可用（公共接口限流时除外）：

| 已配置情况 | 可用能力 | 暂不可用 |
| --- | --- | --- |
| 完全无 Key | **Bitcoin 查询、跨链状态（LI.FI/LayerZero）、地址自动路由（Bitcoin）**、设置页、`crypto_track_usage`、Skills | 需要 Key 的 EVM、Solana、Tron 查询会返回明确的缺 Key 提示 |
| 仅 Etherscan | EVM 钱包、普通交易、单笔交易、EVM 资金流；资金流可用免费 DefiLlama/GoPlus 增强 | 地址标签、Solana、Tron |
| 仅 Blockscout | `crypto_track_token_flows` 的 EVM 分页资金流，并附带 DefiLlama/GoPlus | EVM 钱包/普通交易/单笔交易、标签、Solana、Tron |
| 仅 MetaSleuth | EVM、Solana、Tron 与 Bitcoin 主网地址标签 | 其余带 Key 的链上查询 |
| 仅 Helius | `crypto_track_solana`；余额 USD 使用免费 DefiLlama | EVM、Tron、地址标签 |
| 仅 TronGrid | `crypto_track_tron`；余额 USD 使用免费 DefiLlama | EVM、Solana、地址标签 |
| 多个 Key | 按平台叠加；`crypto_track_token_flows` 优先 Blockscout，失败回退 Etherscan | 仍受各 API 首屏/分页、额度和数据模型限制 |

Bitcoin（mempool.space）与跨链状态（LI.FI/LayerZero）不需要 Key，因此无论上表哪种配置，`crypto_track_bitcoin`、`crypto_track_cross_chain` 以及 `crypto_track_address` 的 Bitcoin 路由都可以使用（网络或公共实例限流时除外）。这给了零 Key 用户可用的真实链上数据入口。

`crypto_track_usage` 的顶层 `summary` 与 `capabilities` 会把当前状态量化：`providers` 表示每个 Key 是否已配置/平台是否启用/是否就绪，`keyless` 标出无需 Key 的数据源，`tools` 给出每个工具是否可用及缺少的 Key/被关闭的平台，`availableTools`/`unavailableTools` 和 `nextSteps` 可直接用于回答“我现在能用什么”。`nextSteps` 与 `summary` 会区分“没有 Key”和“Key 已配置但平台被关闭”，分别提示配置或启用，不会让用户重新填写已有 Key。返回结果已精简：去掉重复的设置和静态平台说明，用量只保留非空平台的今日/本月统计、配额与最近 5 条调用。设置页仍显示完整配置、“当前可用能力”标签和最近调用；无任何链上数据源时会给出设置提示。如果平台被关闭但 Key 存在，工具会报 `PLATFORM_DISABLED`，不会绕过开关。

## 免费与付费边界（请如实看待）

| 平台 | 插件实际调用 | 免费边界 | 付费或未接入 |
| --- | --- | --- | --- |
| Etherscan API V2 | `account.balance`、`account.txlist`、`account.txlistinternal`、`account.tokentx`；`proxy.eth_getTransactionByHash`、`eth_getTransactionReceipt`、`eth_getBlockByNumber` | 官方免费计划为 **3 次/秒、100,000 次/天**，每日上限按账号下**所有 Key 合计**。只使用官方链列表中标记为免费的链。 | PRO / PRO+ 接口未调用；付费链不会解锁；插件不会自动升级任何账号。 |
| Blockscout API v2 | `/addresses/{hash}/transactions`、`/token-transfers`、`/internal-transactions`、`/addresses/{hash}`、`/counters` | 免费层为 **100,000 credits/天、5 RPS**，仅 Base 等受限链需要付费（以官方当前支持列表为准）。普通端点默认 20 credits/次，具体端点成本不同；本插件只读取响应头报告的剩余 credits。 | 免费层之外的链或额度需要用户自行升级 Blockscout 计划；插件不会解锁付费链或绕过 credits 限制。 |
| Helius | JSON-RPC `getSlot`（连接测试）；Wallet API `GET /v1/wallet/{address}/balances`、`GET /v1/wallet/{address}/transfers` | 官方当前 Free 计划：**1M credits/月（项目共享）、10 RPC req/s、DAS 与 Enhanced 2 req/s**；Wallet API 在 Free 计划内，余额接口文档标注 **100 credits/请求**，转账接口按 Helius 账单计。实际价格调整以官方为准。 | 未接入付费计划、LaserStream、Webhooks、DAS 完整资产清单或发送交易功能；Wallet API 为 Beta。超出额度时接口可能限流或失败。 |
| TronGrid | `GET /v1/accounts/{address}`、`/v1/accounts/{address}/trc20/balance`、`/v1/trc20/info`、`/v1/accounts/{address}/transactions/trc20` | 每个账户有每日 Credit 配额，同一账户下所有 Key 共享每日配额与每秒限额；具体数值以 **TronGrid 控制台** 显示为准。生产请求应带 `TRON-PRO-API-KEY`。 | 未接入其它 TronGrid v1 端点、TRX 原生转账/内部交易历史、节点写接口或付费额度管理。无 Key 的公共请求可能被严格限流。 |
| DefiLlama Coins API | `coins.llama.fi/prices/historical/{timestamp}/{coinIds}?searchWidth=1h` | 当前使用公开免费端点，**无需 API Key**；每次最多 60 个 coin ID，按一个共同的窗口时间戳查询。免费端点的限流、覆盖链与可用性由 DefiLlama 决定，插件不保证额度。 | 未接入付费 Pro 端点、实时订阅或逐笔历史价格；无价格的资产保持未估值。 |
| GoPlus Token Security | EVM：`/api/v1/token_security/{chainId}?contract_addresses={address}`；Solana：`/api/v1/solana/token_security?contract_addresses={mint}`；Tron：`/api/v1/token_security/tron?contract_addresses={contract}`（均为单地址请求） | 官方免费版页面显示约 **150K CU/月、30K CU/天、150 CU/分钟**；本插件不携带 Key，单地址逐个查询，默认最多筛查 5 个返回的代币，结果缓存 6 小时。实际可用性与限额以 GoPlus 为准。 | 未接入付费额度、批量 Key 或其它安全/地址 API；不输出风险评分。免费接口限流或失败时对应资产不提供安全数据。 |
| mempool.space Esplora REST | `GET /api/address/{address}`、`/api/address/{address}/txs`、`/api/address/{address}/utxo` | 公共接口**无需 API Key**，官方会限流；本插件只读主网，交易只取第一页（通常最多 50 条），UTXO 默认不读取。 | 未接入自建 Esplora、测试网、交易广播或内存池实时订阅；高负载或大量 UTXO 的地址可能返回 400/429，公共实例繁忙时也可能超时；插件会以 warning 说明，可稍后重试。 |
| LI.FI / LayerZero Scan | LI.FI `GET /status`；LayerZero Scan `GET /messages/tx/{tx}` | 公开接口，**无需 API Key**（可能限流）。LI.FI 只索引 LI.FI 路由/兑换；LayerZero Scan 只返回 LayerZero 消息。 | 不覆盖所有桥和所有跨链服务；404/NOT_FOUND 只代表各自未索引，不代表失败。只查当前状态，不自动轮询或重试交易，也不发起任何链上交易。 |
| MetaSleuth | Address Label API 的 `/labels`、`/batch-labels`；连接测试用 `/chain-list` 验证 Key/签名（无点数成本） | API 属于 MetaSleuth 的 API 订阅体系；可用性、每日点数和速率限制取决于你的 Key/计划。支持 25 条链，本插件已适配 EVM 与 Solana(-3)/Tron(-2)/Bitcoin(-1)；每日重置时间为 UTC 00:00。 | **Risk Score API 未接入**；它与 Address Label API 使用不同的 Key 和计费。本插件不显示、不推断风险评分。 |

Etherscan 的链列表是动态读取的（`https://api.etherscan.io/v2/chainlist`，无需 Key，本地缓存 24 小时）。在编写本文时，Base、BNB Chain、OP Mainnet、Avalanche、Gnosis、HyperEVM 等被标为付费链；Ethereum、Polygon、Arbitrum One、Linea、Mantle、Celo 等可免费查询。**实际可用链以该实时列表为准**，设置页会把付费链标成“需付费”并禁用。

免费额度估算的局限：

- 本插件今日调用数只统计本插件发出的请求，看不到其他程序、同一个账号的其他 Key 或其他设备。
- Etherscan 的官方每日上限是账号级；页面上的“粗估剩余”只是 `100,000 − 本插件今日调用数`，不是账户真实剩余。
- MetaSleuth 的点数快照取自最近一次响应头。如果重置时间已过、但还没有新的标签查询，页面会显示“等待下一次标签查询刷新”，不会假装拿到实时配额。
- Blockscout 的 credits 快照取自最近一次 `X-Credits-Remaining` 响应头；本插件统计的是请求次数，不是 credits 消耗，无法看到其他程序或设备的消耗。
- `crypto_track_usage` 中 `usage.byPlatform.metasleuth.points` 是本地累计观测点数，`quota.metasleuth` 是最近一次平台响应头快照；两者口径不同，不能直接相减当作误差。

## 工具

所有工具都返回结构化 JSON 字符串；EVM 工具的 `chainId` 省略时使用设置中的默认链。`crypto_track_solana`、`crypto_track_tron` 与 `crypto_track_bitcoin` 固定查询各自主网。工具在本地校验或执行失败时返回 `{ "ok": false, "error": { "code": "...", "message": "..." } }`，调用方可以用 `code` 稳定区分错误类型；请求被宿主取消时仍按取消处理。

| 工具 | 作用 | 调用成本 | 关键限制 |
| --- | --- | --- | --- |
| `crypto_track_wallet` | 余额 + 最近普通交易 + 最近 ERC-20 转账；可选目标地址标签 | Etherscan 3 次；`includeLabels=true` 时 MetaSleuth 每个未缓存地址 1 点 | 历史只覆盖最近一页，不是完整持仓或实时价格；代币符号可伪造 |
| `crypto_track_transactions` | 按页查询普通交易，按 `all / in / out / self` 筛选 | Etherscan 1 次 | 每页最多 25 条；筛选只作用于当前页 |
| `crypto_track_token_flows` | 扫描普通交易、内部交易、ERC-20 转账，汇总流入/流出/净流量、主要对手方、最近明细；`source=auto` 时在 Blockscout 已配置并启用时优先用 Blockscout 游标分页，否则用 Etherscan。默认用 DefiLlama 加近似 USD 估值、用 GoPlus 筛查返回的 ERC-20 资产 | `pages` 默认 5、最多 20（Blockscout 每类最多 `pages×50` 条）；Etherscan 每类最多 200 条；DefiLlama 每次最多 60 个 coin ID；GoPlus 默认最多 5 个代币（每币 1 次请求，缓存 6 小时） | 不是全量历史；USD 是窗口末共同价格近似，不是逐笔估值、成本基础或已实现盈亏；GoPlus 只是第三方启发式信号；`hasMore=true` 时必须说明仍有更早记录 |
| `crypto_track_solana` | 查询 Solana 钱包：SOL/SPL 余额（DefiLlama 当前近似 USD）、最近代币/SOL 转账与 GoPlus Solana 安全信号 | 转账按页请求（`pages` 默认 1、最多 5，每页 1 次）；`includeBalances=true` 时另 1 次余额请求（文档约 100 credits）；`includeUsd=true` 时另 1 次 DefiLlama 当前价格请求；`includeSecurity=true` 时最多 5 次 GoPlus 请求（缓存 6 小时）；相同请求 30 秒内命中内存缓存，`fresh=true` 强制刷新 | 转账默认第一页、最多 `pages×100` 条；余额只取第一页（请求 `limit=100`，并包含原生 SOL，可能返回 101 项）；不是完整交易历史/程序调用；Wallet API 为 Beta；余额 USD 是当前近似值，不是成本基础或已实现盈亏 |
| `crypto_track_tron` | 查询 Tron 钱包：TRX 余额、部分 TRC-20 余额与元数据（DefiLlama 当前近似 USD）、GoPlus Tron 安全信号、最近已确认 TRC-20 转账 | 转账按页请求（`pages` 默认 1、最多 5，每页 1 次）；`includeBalances=true` 时另 1 次账户、1 次余额、最多 3 次元数据（20 个/请求）与 1 次 DefiLlama 当前价格请求；`includeSecurity=true` 时最多 5 次 GoPlus 请求（缓存 6 小时）；相同请求 30 秒内命中内存缓存，`fresh=true` 强制刷新 | 默认第一页、最多 `pages×100` 条已确认 `type=Transfer`（过滤 Approval）；不含 TRX 原生转账/内部交易；余额最多 200 个，元数据/估值只覆盖前 60 个合约 |
| `crypto_track_bitcoin` | 查询 Bitcoin 主网：已确认/内存池余额、第一页交易中该地址的 UTXO 净变化、可选 UTXO 列表与 DefiLlama 当前 BTC 近似 USD | 无需 Key：1 次地址统计、1 次交易列表；`includeUtxos=true` 时另 1 次 UTXO 请求；`includeUsd=true` 时另 1 次 DefiLlama 请求；30 秒内存缓存，`fresh=true` 强制刷新 | 只读第一页（通常最多 50 条），未实现翻页；每笔交易最多列出 8 个对手方，超出时 `counterpartiesTruncated`/`counterpartiesOmitted` 会标明；`feeSats` 是整笔交易手续费，不是地址份额；公共实例可能限流或超时；大量 UTXO 地址可能无法返回 UTXO 列表 |
| `crypto_track_cross_chain` | 按 EVM 源交易哈希同时查询 LI.FI 与 LayerZero：状态/substatus/tool、收付摘要、quote、LayerZero 消息与验证状态 | 无需 Key：通常 2 次公开 REST 请求（LI.FI 和 LayerZero）；可用 `fromChain`/`toChain`/`bridge` 缩小 LI.FI 查询 | 只查当前状态，不轮询；LI.FI 仅覆盖其索引的路由，LayerZero Scan 仅覆盖 LayerZero 消息；未找到不等于交易失败；其它桥/跨链服务不在覆盖内 |
| `crypto_track_address` | 按地址格式自动路由到 EVM（Etherscan）、Solana（Helius）、Tron（TronGrid）或 Bitcoin（mempool.space）的钱包概览；`network` 可强制指定族 | 取决于路由到的平台；Bitcoin 不消耗 Key；仅做默认概览，不额外调用 EVM 的 Blockscout 资金流 | EVM 走 `crypto_track_wallet` 语义；Solana/Tron/Bitcoin 走各自钱包工具语义。方向/资产筛选请用专用工具；`limit` 最多 25，`chainId` 仅 EVM |
| `crypto_track_transaction` | 单笔交易的交易/回执/区块时间，状态、执行手续费、选择器、ERC-20 Transfer 日志摘要 | Etherscan 3 次 | 手续费只计算 `gasUsed × effectiveGasPrice`，不含 L2 的 L1 数据费或 blob 费；ERC-20 日志只有合约地址和原始数量，未获取代币精度/符号 |
| `crypto_track_labels` | 查询 1–5 个同链地址的 MetaSleuth 实体标签、分类、属性、描述；支持 EVM、Solana(-3)、Tron(-2)、Bitcoin(-1) | MetaSleuth：每个未缓存地址 1 点，结果缓存 24 小时 | 同一批地址必须同链；只接入 Address Label API，不返回 Risk Score；标签是第三方情报 |
| `crypto_track_usage` | 查看配置状态（不含密钥）、`capabilities` 能力自检、本地用量、免费额度估算、MetaSleuth 点数与 Blockscout credits 快照 | 无外部请求 | 只读本地数据；Etherscan 数字是保守估算 |

EVM 工具的 `limit` 上限为 25。资金流扫描在 Etherscan 下每类最多 200 条；在 Blockscout 下每页 50 条，`pages` 默认 5、最多 20，可通过 `direction` 与 `asset` 收窄，`coverage.hasMore` 表示仍未覆盖更早记录。Blockscout 只统计 ERC-20 转账（通过 `token_type` 过滤），非 ERC-20 数量在 `excludedNonErc20TokenTransfers` 中报告；自动模式失败会回退 Etherscan 并在 `warnings` 说明。

如果某个资金流数据流查询失败，顶层会标记 `partial:true`；`coverage.streamStatus` 给出每条流 `ok`/`failed`，`coverage.failedStreams` 列出失败项，失败流在 `scanned` 中的计数以及对应的 `pagesFetched`、`hasMore`、`coverage.*Fetched` 都为 `null`。其余成功流仍按正常结构返回并带 `warnings`；不要把 `null` 当成 `0`、空结果或“没有更多”。Etherscan 与 Blockscout 都遵循这一规则。

Blockscout 的 `addressInfo` 会省略空的名称、ENS、reputation 与 tags，并移除与合并后 `tags` 重复的 `publicTags`；`isContract`、`isVerified`、`isScam` 等布尔值保留，避免把“没有标签”误解为“不是合约”或“已验证”。

资金流结果的 `assets` 默认只返回前 20 个（`assetsLimit` 1–50），完整数量见 `assetsTotal`，省略数量见 `assetsOmitted`。有 DefiLlama 价格的资产按 USD 流水规模优先排序；`price.usd`、`price.confidence` 与 `usd.inflow/outflow/net` 给出近似估值，`valuation.priceTimestamp` 是统一查询的时间点，每个 `price.timestamp` 是 DefiLlama 实际返回的价格时间（`searchWidth=1h`，可能落在查询点附近），`valuation.note` 说明局限。`includeUsd=false` 时可跳过价格请求，`valuation` 仅保留 `enabled:false`。GoPlus 筛查默认开启（`includeSecurity=false` 可跳过），结果位于各资产的 `security` 与顶层 `securityCoverage`；默认只筛查最终返回资产中的前 `securityLimit`（1–10，默认 5）个 ERC-20，原生币跳过；`signals` 只是 GoPlus 返回的显著信号摘录，未筛查、无数据或查询失败都不等于安全。关闭 GoPlus 时顶层 `securityCoverage` 仅保留 `enabled:false`。未传 `asset` 时不返回空的 `assetFilter`；Solana/Tron 的 `filters` 也未指定资产时不带 `asset` 字段。

零地址（`0x000…0000`）仍保留在资金流统计中，但会在 `topCounterparties` 标为 `role:"zero-address"`、在 `recentFlows` 标为 `counterpartyRole:"zero-address"`。它通常代表 ERC-20 铸造/销毁或特殊合约事件，不应直接当作普通对手方去追踪或归类。

`crypto_track_solana`/`crypto_track_tron` 也支持 `includeSecurity`（默认 true）和 `securityLimit`（默认 5、最多 10）：分别筛查返回的 SPL/TRC-20 余额（原生 SOL/TRX 跳过），结果写入余额对象的 `security` 和顶层 `securityCoverage`；关闭筛查或余额查询时 `securityCoverage` 仅保留 `enabled:false`。Solana 使用 GoPlus 的独立 Solana 接口字段（mintable/freezable/closable/metadataMutable/transferHook 等），Tron 使用其 EVM 风格字段；缓存键对 Solana/Tron 保留大小写，避免 Base58 地址大小写敏感导致误命中。

首次测试 MetaSleuth Key 的按钮会验证 Key/签名并查询一次测试地址标签（1 点），成功后在本地缓存 24 小时；Blockscout 连接测试读取一次测试地址，约消耗 20 credits。

Solana/Tron 工具返回 `transfersFetched`（本次拉取的原始条数）、`transfersParsed`（归一化后的转账条数）、`transfersMatched`（方向/资产筛选后）、`transfersReturned`（最终返回）、`coverage.pagesRequested`、`coverage.pagesFetched` 与 `coverage.hasMore`。`crypto_track_solana` 的余额同时给出 DefiLlama `usdValue` 与 Helius 自带的 `providerUsdValue`，两者可能不同；`crypto_track_tron` 的 TRX 与 TRC-20 余额给出 DefiLlama 当前近似估值。两者都不对转账历史逐笔估值。

Solana/Tron 的 HTTP 响应在客户端内存中缓存约 30 秒（不落盘，插件重载即清空）；重复查询同一地址会命中缓存并计入本地 `cacheHits`，不会重复请求平台或消耗 credits。工具传 `fresh=true` 可跳过缓存。

Bitcoin 工具以 `mempool.space` 的 UTXO 数据计算每个地址在交易中的净变化：`receivedSats - spentSats = netSats`，方向按净额分为 in/out/neutral；同时给出整笔交易手续费 `feeSats`（不能归到单一地址）。`includeUtxos=true` 时按金额从大到小展示 UTXO；余额分为已确认与 mempool 两部分，USD 按当前 BTC 价格近似。每笔交易的 `counterparties` 最多列 8 个去重地址；超过时返回 `counterpartiesTruncated:true` 与 `counterpartiesOmitted`，完整数量见 `counterpartyCount`。交易只取第一页（通常最多 50 条），`coverage.pageMayBeTruncated` 提示可能还有更早记录，`hasMore` 固定为 null，因为本工具未实现翻页。单次 mempool.space 请求默认超时 30 秒，不自动重试；超时会返回 `MEMPOOL_TIMEOUT`，普通网络失败返回 `MEMPOOL_NETWORK`。交易列表或 UTXO 等附加请求超时时，工具会保留已成功的余额并附带 warning。

为减少重复，Bitcoin 的手续费归属说明只保留在 `coverage.note`，不再每笔交易重复 `feeNote`；未请求 UTXO 时不返回 `utxos`/`utxosPage`。所有资金流与钱包工具在 `includeUsd=false` 时，`valuation` 仅保留 `enabled:false`，不附带已跳过的价格说明。

`crypto_track_labels` 支持 EVM、Solana、Tron 与 Bitcoin 主网。省略 `chainId`/`network` 时按地址格式自动识别；EVM 默认使用设置中的默认链，Solana/Tron/Bitcoin 分别映射为 -3/-2/-1。同一批 1–5 个地址必须同链；混合链会直接拒绝，避免把标签打到错误账本。本地标签缓存对非 EVM 链保留 Base58 大小写。

`crypto_track_cross_chain` 对同一个 EVM 源交易哈希并行查询 LI.FI 与 LayerZero。LI.FI 返回状态、substatus、桥/工具、发送与接收 leg、quote 摘要；LayerZero 返回每条消息的 pathway、源/目标状态、交易哈希、验证状态。两个平台互不替代：LI.FI 未找到只代表 LI.FI 未索引，LayerZero 未找到只代表没有对应消息；本工具不会把“未索引”说成“交易失败”，也不会自动轮询、重播或发起交易。

跨链结果会省略空字段：未索引时 `lifi` 只保留 `provider`/`found`/`status`，`layerzero` 只保留 `found:false`（没有消息时不带空数组和计数）；未传筛选条件时省略 `filters`。这不会改变状态语义，`coverage.note` 仍提示未找到不等于失败。

## 用量、隐私与存储

非敏感数据位于：

```
<DSH_HOME>/storages/crypto-tracker/<profile>/
  settings.json       平台开关、默认链
  usage.json          本地调用统计、MetaSleuth 点数与 Blockscout credits 最近快照（含 Helius/TronGrid 调用次数）
  chains.json         Etherscan 链列表缓存
  labels-cache.json   MetaSleuth 标签缓存（包含查询过的地址和标签）
  token-security-cache.json  GoPlus 代币安全摘要缓存（包含查询过的代币合约与摘要；6 小时）
```

- 用量记录包含时间、平台、动作、链 ID、耗时、成功/失败、点数；**不记录查询地址、交易哈希或 API Key**。
- 标签缓存为了节省额度，会保存查询过的地址及其标签 24 小时；清除缓存可在移除插件后删除对应数据文件（插件目前未提供单独清空缓存按钮）。
- GoPlus 安全缓存保存查询过的代币合约地址及 GoPlus 返回的安全摘要 6 小时；缓存命中只计本地统计，不重复请求。DefiLlama 价格结果不落盘缓存。
- DSH 凭据库负责保存 API Key/Secret。设置页提供“清除已保存的 Key”。
- 请求直接发往 `api.etherscan.io`、`api.blockscout.com`、`aml.blocksec.com`、`coins.llama.fi`、`api.gopluslabs.io`、`api.helius.xyz`、`mainnet.helius-rpc.com`、`api.trongrid.io`、`mempool.space`、`li.quest` 与 `scan.layerzero-api.com`；插件没有自己的服务器或遥测。DefiLlama、GoPlus、mempool.space 与跨链状态请求无需 API Key，但 URL 会包含被查询的资产合约/地址、交易哈希（GoPlus 还包含链 ID）；Helius RPC 的 Key 放在查询参数中，Helius Wallet API 与 TronGrid 使用请求头认证。
- 网络层默认优先直连，直连超过约 15 秒或失败时自动尝试本机 HTTP 代理 `http://127.0.0.1:7890`（CONNECT 隧道）；对 Etherscan API 主机会先尝试本机代理，代理不可用时仍回退直连。为避免重复扣点，通常只有 GET/HEAD 等幂等请求会在网络故障后自动换路；MetaSleuth 标签 POST 不自动经代理重发。只读的 Helius RPC POST（`mainnet.helius-rpc.com`）被显式允许在传输失败后尝试代理；其它 POST 仍保持单次尝试。可用环境变量 `CRYPTO_TRACKER_PROXY` 覆盖地址，或设为 `off` 禁用自动代理回退。两者都失败时会明确返回网络错误，不会无限重试。
- “清空本地统计”只清空 `usage.json` 里的记录和点数快照，不影响平台真实配额，也不清除标签缓存或密钥。

## 数据与学习边界

- Etherscan 余额是节点当前结果；交易列表和资金流只覆盖 API 返回的最近记录。不能据此断言“全部资金”“唯一路径”或“已追回”。
- 失败交易不转移原生币；插件在资金流汇总中跳过失败交易、自转和零金额记录。单笔交易报告会单独显示状态。
- 单笔交易的 `fee` 是**执行层手续费**（`gasUsed × effectiveGasPrice`），不是所有链上的最终总费用；Arbitrum 等 L2 的 L1 数据费、EIP-4844 的 blob 费未计入，报告里会明确标注 `scope: execution-only`。
- 单笔交易报告的 `logs.erc20Transfers` 最多列出 6 条事件；总事件数在 `logs.erc20TransferEvents`，被截断数量在 `logs.erc20TransfersTruncated`，避免把摘要误当成完整列表。
- 回执查询失败时会标记为 `receiptState: failed`、`pending: null`，不会误报为交易仍在 pending。
- 代币名称/符号由合约自报，可能冒充；不要仅凭符号估值。应核对合约地址、交易哈希和日志。
- MetaSleuth 标签是第三方情报，可能过时、缺失或误标；它不是地址的唯一身份，也不是法律结论。
- MetaSleuth 标签覆盖 EVM 与 Solana/Tron/Bitcoin；非 EVM 标签的链路/实体聚合仍取决于其数据覆盖，不能把标签当作地址唯一身份。同一批多链地址会拒绝查询。
- MetaSleuth Risk Score API 未接入；不要声称插件给出了风险评分。
- USD 金额是同一窗口时间点的 DefiLlama 价格乘以窗口内流入/流出总量，属于近似估值；它不是逐笔成交价、当前实时报价、成本基础、已实现盈亏或税务/合规意见。DefiLlama 价格可能滞后、缺失或受低流动性影响，插件只展示返回的 `confidence`，不会把没有价格的资产强行换算。
- GoPlus 的代币安全结果是第三方在检查时点的启发式信号，可能误报、漏报或过时；`isMintable`、`isBlacklisted`、`ownerChangeBalance` 等中心化控制也可能存在于主流资产。插件不提供风险评分、审计结论或“安全/诈骗”的二元判定。
- Solana 的 GoPlus 字段是另一套结构（mintable/freezable/closable/metadataMutable/transferHook 等），`trusted_token` 也只是其自身标记；不要直接套用 EVM 的 `isOpenSource`/`buyTax` 等结论，也不要把单字段当作诈骗结论。
- Solana 的 Helius Wallet API 余额只返回**第一页**（请求 `limit=100`，另含原生 SOL，可能返回 101 项）；转账默认第一页，可用 `pages` 最多取 5 页（每页 100 条），但仍不是完整持仓/完整交易历史或程序调用；`hasMore=true` 表示仍有更早记录。Helius Wallet API 为 Beta，响应字段可能变化。
- Tron 工具只覆盖 TRC-20 `Transfer` 记录和部分 TRC-20 余额；不包含 TRX 原生转账历史、合约内部交易、Approval 详情或完整智能合约解析。TronGrid 的 TRC-20 元数据/估值最多覆盖前 60 个合约，超出部分不展示；余额按 TronGrid 返回顺序展示，不保证按 USD 或可信度排序，同名、测试或空投代币需按合约地址核验。
- Bitcoin 工具按 UTXO 净变化描述地址在单笔交易中的收/支，交易可能同时包含收款与找零；净额不等于该地址的经济盈亏。只读取 mempool.space 第一页交易，未实现翻页；`feeSats` 不归属到单一地址。公共实例限流或超时、内存池未确认波动和大量 UTXO 地址可能使部分字段不可用（会以 `warnings` 说明）。
- 跨链状态只覆盖 LI.FI 索引入账的路径和 LayerZero 消息；其它桥、CEX 内部划转或未索引交易不会被发现。LI.FI 的 DONE/PENDING/FAILED 与 LayerZero 的 INFLIGHT/DELIVERED 等状态语义不同；两个平台同时未找到只能说明“当前未被这两个索引覆盖”，不能证明交易未上链、失败或资金未移动。
- 插件不生成税务或合规意见，也不自动跨链追踪。MetaSleuth 网页可以用于人工可视化分析，工具结果会附带网页链接；这不等同于插件调用了 MetaSleuth 的追踪 API。
- 需要更完整历史或付费链时，请使用对应平台的网页或升级平台计划；本插件不会绕过平台限制。

## 开发

要求 Node.js 22 或更高版本。无需安装依赖、无需构建。

```powershell
# 语法检查
node --check index.js
node --check client.js
Get-ChildItem lib -Filter *.js | ForEach-Object { node --check $_.FullName }

# 单元测试（纯函数、存储、客户端、Service 逻辑）
node --test "tests/*.test.mjs"
```

Etherscan、Blockscout、Helius、TronGrid 与 MetaSleuth 的真实调用都要求用户自己的 Key，仓库中**不包含**任何 Key 或真实密钥。所有真实 Key 都只通过设置页写入 DSH 凭据库。

目录：

```
index.js                 Host 入口：工具、Skill、可选 Web 路由
client.js                设置页（React，无构建步骤）
lib/etherscan.js         Etherscan V2 客户端、限速、错误分类
lib/blockscout.js        Blockscout v2 客户端、分页、地址上下文与 credits 计量
lib/pricing.js           DefiLlama 免费历史价格与 USD 近似估值
lib/goplus.js            GoPlus Token Security 客户端、信号归一化与 6 小时缓存
lib/metasleuth.js        MetaSleuth 客户端、Request Signing、额度响应头
lib/helius.js            Helius Solana 客户端、地址校验、转账归一化与 RPC 测试
lib/tron.js              TronGrid 客户端、Base58Check 校验、TRC-20 余额/元数据/转账
lib/bitcoin.js           mempool.space 客户端、Bitcoin 地址校验、UTXO 净变化与缓存
lib/crosschain.js        LI.FI 与 LayerZero Scan 客户端、跨链状态归一化
lib/analysis.js          交易/资金流归一化与纯函数分析
lib/service.js           Host 操作：钱包、交易、资金流、标签缓存、测试、状态
lib/tools.js             11 个 Agent 工具定义
lib/routes.js            同源设置/测试/用量路由
lib/settings-store.js    设置与原子写
lib/usage-store.js       本地用量账本
lib/chain-catalog.js     Etherscan 实时链目录与缓存
lib/network.js           直连与 7890 本机代理回退
skills/                  两个运行时 Skill
tests/                   Node 内置测试
```

## 发布说明

- **GitHub Release**：版本号与 `vX.Y.Z` tag 保持一致，用 `npm pack` 生成 `dsh-crypto-tracker-X.Y.Z.tgz`，再执行 `gh release create vX.Y.Z dsh-crypto-tracker-X.Y.Z.tgz`。用户可以直接从 GitHub 仓库安装，或下载 Release tarball 安装。
- **npm**：`package.json` 已移除 `private` 限制，`publishConfig.registry` 固定为 `https://registry.npmjs.org/`。维护者先在本机执行 `npm login --registry https://registry.npmjs.org/`，再执行 `npm publish`；发布后用户可用 `dsh plugin --profile desktop add dsh-crypto-tracker` 安装。新包首次发布时 registry 可能短暂只显示 `0.0.0-stage` 占位版本，等处理完成或在 npmjs.com 确认后，确认 `npm view dsh-crypto-tracker versions` 出现实际版本号再宣告可用。
- **DSH 插件发现**：DSH 不内置中央官方插件市场，Discover 使用用户自行添加的 format 1 索引源。GitHub 仓库已加 `dsh-plugin` 等 topics，供支持按 topic 采集的社区索引发现；安装本身不依赖任何中心索引。

## 官方资料

- [MetaSleuth Address Label API](https://docs.metasleuth.io/blocksec-aml-api/address-label-api/apis)
- [MetaSleuth Request Signing](https://docs.metasleuth.io/blocksec-aml-api/introduction/request-signing)
- [MetaSleuth Response Format](https://docs.metasleuth.io/blocksec-aml-api/introduction/response-format)
- [Etherscan Rate Limits](https://docs.etherscan.io/rate-limits)
- [Etherscan Supported Chains](https://docs.etherscan.io/supported-chains)
- [Etherscan API V2 setup](https://docs.etherscan.io/set-up-your-api-key)
- [Blockscout API v2 authorization and routes](https://docs.blockscout.com/devs/blockscout-api-responses-and-routes)
- [Blockscout API overview and plans](https://docs.blockscout.com/devs/blockscout-api)
- [DefiLlama API documentation](https://defillama.com/docs/api)
- [GoPlus Token Security API](https://gopluslabs.io/en/security-api)
- [Helius docs and dashboard](https://www.helius.dev/docs)
- [Helius Wallet API balances](https://www.helius.dev/docs/wallet-api/balances.md)
- [TronGrid API key and network selection](https://developers.tron.network/reference/select-network)
- [TronGrid TRC-20 transaction history](https://developers.tron.network/docs/get-trc20-transaction-history)
- [mempool.space REST API](https://mempool.space/docs/api/rest)
- [mempool open-source project](https://github.com/mempool/mempool)
- [LI.FI status tracking](https://docs.li.fi/introduction/user-flows-and-examples/status-tracking.md)
- [LayerZero Scan message lookup by tx](https://docs.layerzero.network/v2/tools/layerzeroscan/mainnet/messages/get-messagestx)

版本：0.1.0。DSH 兼容范围：`^0.4.0-rc.1`。
