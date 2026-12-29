# 虚拟币追踪，先看证据，再下结论

这个 Skill 用于操作 `dsh-crypto-tracker` 插件。它帮助用户学习链上查询，不是自动交易、不是投资建议，也不是合规审查结论。

## 先确定能做什么

- **Etherscan**：链上事实数据源。查询原生币余额、普通交易、内部交易、ERC-20 转账、单笔交易与回执。需要用户自己在「设置 → 虚拟币追踪」填入 Etherscan API Key。
- **Blockscout**：扩展历史数据源。提供游标分页的普通交易、内部交易、ERC-20 转账和地址上下文，用于超出 Etherscan 最近一页/固定窗口的追踪。需要填入 Blockscout API Key；免费层约 100,000 credits/天，同一请求消耗的 credits 因端点而异。
- **Helius（Solana）**：通过官方 Wallet API 查询 Solana 主网地址的 SOL/SPL 余额（含 DefiLlama 当前近似 USD，并保留 Helius 的每小时估值 `providerUsdValue`）与最近代币/SOL 转账。需要用户在设置里填入 Helius API Key；Wallet API 为 Beta。余额只取第一页（请求 `limit=100` 且 `showNative=true`，包含原生 SOL，可能返回 101 项）；转账默认第一页，可用 `pages`（1–5）扩展，每页最多 100 条。
- **TronGrid（Tron）**：查询 Tron 主网的 TRX 余额、部分 TRC-20 余额与元数据、最近已确认的 TRC-20 转账（适合 TRC-20 USDT）。需要 TronGrid API Key；只解析 `type=Transfer`，不含 TRX 原生转账、内部交易或完整合约调用；余额最多 200 个，元数据/估值最多覆盖前 60 个合约。转账默认第一页，可用 `pages`（1–5）扩展，每页最多 100 条。
- **Bitcoin（mempool.space）**：无需 API Key。通过 Esplora REST 查询主网 BTC 余额（已确认 + 内存池）、第一页交易中该地址的 UTXO 净变化、可选 UTXO 列表与 DefiLlama 当前 BTC 近似 USD。只读第一页（通常最多 50 条，未实现翻页），公共实例有限流；`feeSats` 是整笔交易手续费，不是该地址份额。
- **跨链状态（LI.FI + LayerZero Scan）**：无需 API Key。按 EVM 源交易哈希查询 LI.FI `/status`（仅 LI.FI 索引的路由/兑换）与 LayerZero Scan（仅 LayerZero 消息）。只查当前状态，不轮询；两个平台都未找到不等于交易失败或未上链。
- **DefiLlama（免费价格）**：`crypto_track_token_flows` 默认按窗口内最新交易时间查询历史价格，给出资产的近似 USD 流入、流出和净流量。无需 API Key；没有可靠价格或链未覆盖时不估算。
- **GoPlus（免费代币安全信号）**：`crypto_track_token_flows` 默认筛查返回的前几个 ERC-20；`crypto_track_solana`/`crypto_track_tron` 也默认筛查返回的 SPL/TRC-20 余额。EVM 返回 `security.signals`（蜜罐、未开源、隐藏 owner、高税率等）；Solana 使用独立接口字段（mintable/freezable/closable/metadataMutable/transferHook 等）。无需 API Key；不是风险评分或审计，未返回数据不等于安全。
- **MetaSleuth**：地址情报来源。本插件只接入了 **Address Label API**，返回第三方维护的实体标签、分类、属性与描述链接。支持 EVM 以及 Solana(-3)/Tron(-2)/Bitcoin(-1)，可按地址格式自动识别；同一批 1–5 个地址必须同链。需要用户自己填入对应的 Address Label API Key；如账号启用了 Request Signing，还需 API Secret。
- **不要**把 MetaSleuth 风险评分说成已接入。Risk Score API 是独立的付费 Key 和服务，当前插件不调用、不显示风险分。
- 本插件是只读的初步调查子集，不是各平台 API 的全量客户端。未接入合约 ABI/源码与完整事件解码、TRX 原生转账/内部交易、Helius DAS/增强交易、GoPlus 地址/授权检测、LI.FI 报价/路由、DefiLlama 池子/TVL、MetaSleuth Risk Score 等；不要暗示这些能力可用。也不提供实时报价、自动监控、定时提醒、完整持仓、成本基础、税务或已实现盈亏。USD 字段只是窗口历史价格或当前查询点的近似估值。

## 先检查配置和用量

当用户问“配置好了吗”“还剩多少额度”“现在能用什么”，或你不确定配置时，先调用 `crypto_track_usage`。它只读本地数据，不花钱。顶层 `summary` 给出可用情况，`capabilities` 列出 `providers`、`keyless`、`availableTools`、`unavailableTools`、每个工具缺少的 Key/被关闭的平台和 `nextSteps`；`nextSteps` 会区分“缺少 Key”和“Key 已存在但平台关闭”，分别提示配置或启用。`usage` 只保留非空平台的今日/本月统计、配额与最近 5 条调用。优先用它回答，不要凭空猜测。

工具在本地校验或执行失败时返回 JSON：`{ok:false,error:{code,message}}`。需要按 `error.code` 区分原因，同时用 `error.message` 向用户解释；不要只复述 `Error:`，也不要把结构化的 `ok:false` 当作工具崩溃。

如果用户只配置了部分 Key，按 `capabilities` 如实说明：例如仅 Blockscout 可用 EVM 资金流，但 EVM 钱包/普通交易仍需 Etherscan；仅 MetaSleuth 可以使用 EVM、Solana、Tron 与 Bitcoin 主网地址标签；完全没有 Key 时仍然可以使用 **Bitcoin 查询、跨链状态、Bitcoin 自动路由**、设置、用量与 Skills。不要因为某个平台不可用而反复重试，也不要编造数据。

回答时区分四种额度数字：

1. **本插件今日调用数**：只统计这个插件发出的请求，本地保存。
2. **Etherscan 免费额度估算**：免费计划为每秒 3 次、每天 100,000 次，且每日上限按账号下所有 Key 合计。插件只能估算自己今天发出的调用，无法看到其他程序或账号的消耗。
3. **MetaSleuth 点数**：取自最近一次 `X-RateLimit-*` 响应头，包括上限、已用、剩余、重置时间。它是最近一次观测值，不保证实时等于控制台。
4. **Blockscout credits**：取自最近一次 `X-Credits-Remaining` 响应头；免费层每日约 100,000 credits，余额会按端点成本消耗。本插件记录的是请求次数，不是 credits 消耗数。

`crypto_track_usage` 的本地调用数也会计入无需 Key 的 DefiLlama 价格请求和 GoPlus 安全请求；GoPlus 缓存命中单独记为缓存命中，不重复请求。

Helius 与 TronGrid 的调用次数也会按平台记录在本地统计中，但插件不读取它们的官方剩余额度；需要准确剩余额度时看各自控制台。Helius Free 计划文档显示 1M credits/月（项目共享）、10 RPC req/s，余额接口约 100 credits/次；TronGrid 每日额度以控制台为准。

**永远不要在聊天中要求用户粘贴 API Key、API Secret 或签名。** 需要配置时，指引用户打开「设置 → 虚拟币追踪」。如果工具报 Key 缺失或无效，直接说明原因和设置路径，不要猜测 Key。

如果用户问如何创建新 Key：Helius 在 `https://dashboard.helius.dev/` 注册/登录后，在项目中复制 API Key；TronGrid 在 `https://www.trongrid.io/` 登录控制台，在 API key 列表页创建并复制 Key。两者都让用户本人在设置页填写，不要在聊天中回显。

## 选对工具

| 用户想了解 | 调用 | 主要代价与边界 |
| --- | --- | --- |
| 地址大致情况：余额、最近交易和代币转账 | `crypto_track_wallet` | Etherscan 3 次调用；返回最近一页，不是完整持仓 |
| 按页看普通交易，按收/付/自转筛选 | `crypto_track_transactions` | Etherscan 1 次调用；筛选只作用于当前页 |
| 最近资金从哪来、到哪去、大致规模多少、代币有无明显异常 | `crypto_track_token_flows` | `source=auto`：Blockscout 已配置并启用时优先游标分页（每类最多 `pages×50` 条，默认 5 页/最多 20 页），否则 Etherscan（每类最多 200 条）；默认附加 DefiLlama 近似 USD 与 GoPlus 安全信号；看 `coverage.hasMore`，不是全历史 |
| 单笔交易为什么成功/失败、手续费多少、调用了什么 | `crypto_track_transaction` | Etherscan 3 次调用：交易、回执、区块时间 |
| 地址属于哪个实体、有什么标签 | `crypto_track_labels` | MetaSleuth：每个未缓存地址 1 点，1–5 个同链地址一批，缓存 24 小时；支持 EVM/Solana/Tron/Bitcoin，省略 chainId 时按地址格式识别 |
| Solana 地址的 SOL/SPL 余额与最近代币/SOL 转账 | `crypto_track_solana` | Helius Wallet API：转账按 `pages` 请求（默认 1、最多 5，每页 1 次）；`includeBalances` 默认 true 另加 1 次余额请求；`includeUsd` 默认 true 另加 1 次 DefiLlama 请求；余额只取第一页，转账仍不是完整历史 |
| Tron 地址的 TRX/TRC-20 余额与最近 TRC-20 转账 | `crypto_track_tron` | TronGrid：转账按 `pages` 请求（默认 1、最多 5，每页 1 次）；余额默认读取账户、余额与最多 3 次元数据查询，另加 1 次 DefiLlama 价格请求；只含 TRC-20 Transfer |
| Bitcoin 地址的 BTC 余额、第一页交易净变化与可选 UTXO | `crypto_track_bitcoin` | 无需 Key：1 次地址统计、1 次交易列表；`includeUtxos=true` 另 1 次 UTXO；`includeUsd=true` 另 1 次 DefiLlama；只读第一页，公共实例有限流 |
| 跨链桥/兑换的源交易状态 | `crypto_track_cross_chain` | 无需 Key：LI.FI 与 LayerZero 各 1 次公开请求；可传 `fromChain`/`toChain`/`bridge` 缩小 LI.FI 查询；不轮询 |
| 不确定地址属于 EVM、Solana、Tron 还是 Bitcoin，只要一个概览 | `crypto_track_address` | 按地址格式自动路由；EVM 需要 Etherscan，Solana 需要 Helius，Tron 需要 TronGrid，Bitcoin 无需 Key；`limit` 最多 25。资金流/方向/资产筛选仍用专用工具 |
| 配置状态与本地用量 | `crypto_track_usage` | 无外部请求 |

`chainId` 省略时使用插件设置里的默认链。**可用免费链以 Etherscan 实时链列表为准**：Base、BNB Chain、OP Mainnet、Avalanche、Gnosis 等目前可能是付费计划；Ethereum、Polygon、Arbitrum One、Linea、Mantle、Celo 等目前可免费查询。碰到“付费链/免费计划不支持”的错误，不要反复重试，换免费链并解释限制。

如果 Etherscan、Blockscout、Helius、TronGrid 或 MetaSleuth 已在设置中关闭，工具会报 `PLATFORM_DISABLED`。请用户到设置启用，不要绕过。

做资金流或追踪分析时，若结果来自 Blockscout，检查 `coverage.pagesFetched`、`coverage.hasMore` 和 `coverage.totals`；需要更长的窗口时，把 `source` 指定为 `blockscout` 并逐步提高 `pages`（不必一次拉满 20）。`addressInfo` 是 Blockscout 的地址名称/tags/isScam 等上下文，仍属于第三方标签，不能单独证明身份；空的名称/ENS/reputation/tags 会省略，也不再重复输出 `publicTags`。自动模式失败时会回退 Etherscan 并在 `warnings` 说明原因；不要把回退后的短窗口当作 Blockscout 全量结果。

资金流结果里：

- `assets` 默认只展示前 20 个（`assetsLimit`），完整数量在 `assetsTotal`，省略数量在 `assetsOmitted`；未展示的资产仍然进入了 `scanned`/`counters` 的窗口汇总。
- `topCounterparties` 最多 6 个对手方、每个最多 4 个资产；零地址会标为 `role:"zero-address"`，`recentFlows` 中对应标为 `counterpartyRole:"zero-address"`，通常代表铸造/销毁或特殊合约事件，不是普通对手方。
- `valuation` 说明估值是否启用、源数据时间戳和已定价/未定价数量；`includeUsd=false` 时仅为 `enabled:false`。`price` 与 `usd` 是按同一个窗口查询时间点（`searchWidth=1h`）返回的近似值，不是每笔交易的成交价、实时报价或已实现盈亏。可以引用 `valuation.priceTimestamp` 与各资产的 `price.timestamp`；关注 `price.confidence`，没有 `price` 的资产不要估算。
- `securityCoverage` 说明 GoPlus 筛查了多少个返回资产；默认只筛查前 `securityLimit` 个 ERC-20（默认 5），原生币跳过，`includeSecurity=false` 可跳过全部筛查，此时顶层只保留 `enabled:false`。`security.available=false` 或资产没有 `security` 字段，只表示未取得数据或未筛查，不能写成“安全”。未传 `asset` 时不返回空的 `assetFilter`；Solana/Tron 的 `filters` 未指定资产时不带 `asset`。
- 若顶层 `partial:true`，查看 `coverage.streamStatus` 与 `coverage.failedStreams`：失败流在 `scanned`、对应的 `pagesFetched`、`hasMore`、`coverage.*Fetched` 中是 `null`，不能解释为 0、空结果或“没有更多”。结论要说明缺失的数据流和 `warnings`；只有成功流的数据可用于判断。
- `security.signals` 是 GoPlus 在检查时点返回的显著信号摘录，不是评分。`isMintable`、`isBlacklisted`、`ownerChangeBalance` 等也可能存在于 USDT/USDC 等主流资产；需要结合合约地址、交易证据和来源判断。
- Solana/Tron 钱包工具的余额默认也带 `security` 与顶层 `securityCoverage`（`includeSecurity=false` 可跳过，此时只保留 `enabled:false`；`securityLimit` 默认 5）。Solana 的字段结构与 EVM 不同；原生 SOL/TRX 不筛查，未筛查/无数据/失败都不等于安全。

Solana/Tron 结果里：

- `transfersFetched` 是本次拉取的原始条数，`transfersParsed` 是归一化后条数，`transfersMatched` 是方向/资产筛选后条数，`transfersReturned` 是最终返回条数；看 `coverage.pagesRequested`、`pagesFetched` 与 `hasMore`，`hasMore=true` 时必须说明还有更早记录未覆盖。增大 `pages` 会按页增加平台请求和 credits 消耗。
- `crypto_track_solana` 的 `balances` 只取 Helius Wallet API 第一页（请求 `limit=100`，并包含原生 SOL，可能返回 101 项）并按 `balancesLimit` 截断；`usdValue` 用 DefiLlama 当前价格计算，`providerUsdValue` 是 Helius 自带的每小时估值，两者可能不同（即使 `includeUsd=false`，Helius 仍会返回该参考值）。`balancesPage.hasMore=true` 表示还有更多资产未取。
- `crypto_track_tron` 的 `balances` 只对前 60 个 TRC-20 合约取元数据；`balancesPage.fetched` 是余额接口返回数量，`considered` 是实际取元数据的数量，`returned` 是展示数量。超过范围的代币不应被当作“全部持仓”。余额按 TronGrid 返回顺序展示，不保证按 USD 或可信度排序；同名、测试或空投代币较多，需按合约地址核验。`trx` 是 TRX 原生余额；不要把 `transfers` 当作 TRX 转账历史。
- 两者都只返回代币/SOL 或 TRC-20 转账，不解析程序调用、合约内部交易、NFT 完整清单或 ATA 创建；需要这些信息时要明确说当前工具未覆盖。
- Solana/Tron 客户端对相同 GET 请求有约 30 秒内存缓存；重复查询会命中缓存并计入 `cacheHits`，不重复消耗平台额度。需要最新数据时可在 Solana/Tron/自动路由工具上传 `fresh: true` 强制刷新。
- Bitcoin 工具返回 `balance`（confirmed/mempool/total sats 与 BTC）、`valuation`（BTC 当前近似 USD）、`transactions`（每笔的 `netSats`、`receivedSats`、`spentSats`、`direction`、整笔交易 `feeSats`、`counterparties`）、`coverage.pageMayBeTruncated`；`includeUtxos=true` 时返回按金额排序的 UTXO。每笔交易最多列出 8 个去重对手方；若 `counterpartiesTruncated:true`，用 `counterpartiesOmitted` 和 `counterpartyCount` 说明还有未展开的对手方。Bitcoin 没有 GoPlus 安全筛查，也没有 ERC-20/Solana/Tron 那种按资产汇总。
- Bitcoin 的 `feeSats` 归属说明只在 `coverage.note` 中，不再每笔重复；未请求 UTXO 时不带 `utxos`/`utxosPage`。所有资金流与钱包工具在 `includeUsd=false` 时 `valuation` 仅为 `enabled:false`。
- 跨链工具返回 `found`、`lifi`（status/substatus/tool/sending/receiving/quote）与 `layerzero`（messages 中的状态、pathway、源/目标 tx 和验证状态）；空字段会省略。未索引时 `lifi` 只保留 `provider`/`found`/`status`，`layerzero` 只保留 `found:false`。LI.FI 未找到只代表 LI.FI 未索引，LayerZero 未找到只代表没有 LayerZero 消息；不要据此断言交易失败。

## 省点数的规矩

MetaSleuth Address Label API 通常按点数计费，用户的额度可能很紧。

- 先查询 `crypto_track_wallet` 时，`includeLabels` 默认 `false`。只有在标签可能改变解释时才设为 `true`。
- 要理解多个对手方时，先根据资金流结果选出**最值得核实的 1–3 个对手方**，再调用 `crypto_track_labels`，不要不加区分地给所有对手方打标签。
- 同一地址同一链在 24 小时内重复查询会命中本地缓存，通常不扣点。工具结果的 `cached` 字段会明确说明。
- 如果 MetaSleuth 返回额度用尽，停止标签查询，改用 Etherscan 的链上事实继续，并告诉用户何时重置（UTC 00:00，北京时间 08:00）。
- 测试连接按钮首次可能用测试地址消耗 1 点，之后命中缓存。

## 读结果时守住证据边界

- **标签是第三方情报**：`label`、`categories`、`attributes` 可以帮助识别 CEX、项目方、合约或已知实体，但可能过时、缺失或误标。不要把标签当成地址唯一身份，也不要把“被标记为某实体”扩写成“这个人实施了某行为”。
- **代币符号和名称由合约自报**，可以伪造。大额同名代币不一定有价值；应优先核对合约地址、转账事件和多个来源。
- **交易失败不转移价值**。报告里 `success: false` 或状态 failed 的交易不能计入实际资金流。
- **内部交易**是智能合约执行过程中产生的价值转移；普通交易的 `value` 和内部交易不必然重复，也不代表完整路径。
- **换币或跨链会改变资产形态**。同一笔交易可能同时出现“代币流出 + 原生币流入”，这是资金流视角，不是损失或收益。
- **最近记录不是完整历史**。余额是当前节点的结果，交易列表只是最近一页；Blockscout 分页也可能因 `pages` 上限出现 `coverage.hasMore=true`；Solana/Tron 默认只取第一页，可提高到最多 5 页，但仍不是完整历史。不能据此断言“全部资金”“唯一路径”“已经全部转走”。
- **USD 是近似估值**：引用插件返回的 `usd`/`usdValue` 时同时说明价格来源、时间点/查询点和 `confidence`；EVM 资金流的 `usd` 是窗口末近似，Solana/Tron 余额的 `usdValue` 是当前近似；都不要说成逐笔成交价、实时价格、成本基础或已实现盈亏，也不要在没有价格时自己补算。Solana 的 `providerUsdValue` 与 DefiLlama `usdValue` 不可混用。
- **GoPlus 是第三方信号**：只引用实际返回的字段，把“观察到/第三方标记”与“已证实”分开；未筛查、无数据、查询失败都不等于安全，也不要把它说成风险评分或审计。
- 单笔交易的 ERC-20 Transfer 日志只识别出合约地址与原始数量，未获取代币符号和精度；不要直接把它解释为“转了多少 USDC”。
- 对 `check` 类问题，结论用“观察到 / 可能 / 尚未验证”三层表达。无法确认时明确说缺什么证据。

## 回答给学习者的方式

1. 先用一两句话回答核心发现，并标明链、地址或交易哈希。
2. 用表格列出关键证据：方向、资产、金额（带符号）、时间、交易哈希/签名、对手方；有 USD 估值时注明近似与价格时间点，有安全信号时注明 GoPlus 与检查时点/缓存。长哈希可以截短显示，但保留可点击的 Etherscan/MetaSleuth、Solscan 或 Tronscan 链接。
3. 解释这个结果意味着什么，再解释**不能**推出什么。
4. 如果继续追踪，给出最多 2–3 个具体的下一步查询建议（例如核实某个对手方标签、查看一笔关键交易、检查某个合约地址），说明预计花费的点数或调用。
5. 使用中文，语气平实；不要把链上数据包装成投资建议或法律结论。
