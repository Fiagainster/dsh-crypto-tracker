# 链上追踪：像调查员一样逐步收紧结论

这个 Skill 描述用 `dsh-crypto-tracker` 工具做学习型链上追踪的方法。目标是让用户看懂“谁把什么资产、在什么时候、经过哪条交易路径转给了谁”，同时知道哪里还不能确定。

## 追踪前先定义范围

- 确认用户给的是 **地址**、**交易哈希**，还是两者都有。
- 确认 **链**。EVM 地址在不同链上是不同账本；同地址在 Ethereum 和 Arbitrum 上的交易不能混在一起。Solana（Base58 公钥）和 Tron（T 开头 Base58Check 地址）使用不同的地址格式与数据模型，不能把同一个字符串直接套到另一条链。EVM 默认链可在设置里改；Solana/Tron 工具固定查询各自主网。
- 明确时间范围与资产。插件读取 API 返回的记录；Blockscout 支持游标分页，比 Etherscan 的单页/固定窗口覆盖更长，但仍受 `pages` 上限约束，不提供无限历史或任意区间聚合。如果结论依赖更早的数据，要明确说“当前窗口未覆盖”。
- 先问自己：用户是要看整体资金流，还是解释某一笔交易？前者用资金流/钱包工具，后者先用单笔交易工具。

## 标准流程

### 1. 先拿“事实底座”

- 如果地址格式未知，先用 `crypto_track_address` 自动识别 EVM/Solana/Tron/Bitcoin 并拿钱包概览；需要方向/资产筛选、分页资金流或单笔交易时，再按 `routedFamily` 转到专用工具。先调用 `crypto_track_usage` 查看 `capabilities`，确认目标链所需 Key 与平台开关已就绪（Bitcoin 不需要 Key）。
- `crypto_track_wallet`：先看余额、最近普通交易、最近 ERC-20 转账。需要地址标签且理由充分时再加 `includeLabels: true`。
- `crypto_track_token_flows`：当用户关心“最近进出、主要对手方、净流向、大致规模、代币异常信号”时调用。默认 `source=auto`：Blockscout 已配置时使用 Blockscout 的游标分页，否则用 Etherscan。按需用 `direction` 和 `asset` 收窄；需要更长时间范围时显式指定 `source: "blockscout"` 并提高 `pages`（默认 5，最多 20）。仔细看 `scanned`、`counters`/`totals`、`coverage.pagesFetched`、`coverage.hasMore`：`hasMore=true` 时必须说明仍有更早记录未覆盖，不能当作完整历史；若 `partial:true`，按 `coverage.streamStatus`/`failedStreams` 说明哪条流失败，失败流的计数和 `hasMore`/`pagesFetched` 是 `null`，不能当作 0 或“没有更多”。默认还会返回 `valuation`（DefiLlama 近似 USD，统一查询时间点，`searchWidth=1h`）和 `securityCoverage`/`security`（GoPlus 第三方安全信号，默认只筛查前 5 个返回的 ERC-20，缓存 6 小时）；无需这些附加信息时可用 `includeUsd=false` 或 `includeSecurity=false` 跳过。
- `crypto_track_transaction`：当用户给交易哈希，或你需要确认某笔可疑/关键交易时调用。重点核对 `status`、`from`、`to`、`value`、`fee`、`blockNumber`、`timestamp`、`input.selector`、`logs.erc20TransferEvents`。
- `crypto_track_transactions`：需要逐笔看普通交易或翻页时调用；`direction` 仅筛选当前页。
- `crypto_track_solana`：Solana 地址用这个工具。先看 SOL/SPL 余额与最近代币/SOL 转账；余额只取 Helius Wallet API 第一页（请求 `limit=100` 并包含原生 SOL，可能返回 101 项），转账默认第一页、可用 `pages` 最多取 5 页（每页 100 条），都不是完整历史；用 `balancesPage.hasMore` 与 `coverage.hasMore` 说明未覆盖范围。
- `crypto_track_tron`：Tron 地址用这个工具。它只看已确认的 TRC-20 Transfer 历史（默认第一页，可用 `pages` 最多 5 页，每页 100 条）以及 TRX/部分 TRC-20 余额；不含 TRX 原生转账、内部交易、Approval 或完整合约解析。余额元数据只覆盖前 60 个 TRC-20 合约，不能当作完整持仓；余额顺序来自 TronGrid，不保证按 USD 或可信度排序，同名/测试/空投代币需按合约地址核验。
- `crypto_track_bitcoin`：Bitcoin 地址用这个工具。读取 mempool.space 第一页交易并按 UTXO 计算该地址的净变化（`receivedSats - spentSats`）；`feeSats` 是整笔交易手续费，不是该地址份额。每笔最多列出 8 个对手方；`counterpartiesTruncated:true` 时还有未展开的对手方，不要据此说“所有对手方都在列表里”。`includeUtxos=true` 可看 UTXO；交易只取第一页（通常最多 50 条），不要当作完整历史。
- `crypto_track_cross_chain`：当用户给出疑似桥接或跨链兑换的 EVM 源交易哈希时调用，同时查 LI.FI 与 LayerZero Scan。LI.FI 返回 status/substatus、桥/工具、发送/接收 leg 与 quote；LayerZero 返回消息状态、pathway、源/目标 tx 和验证状态。它只覆盖这两个平台各自索引的路径，不轮询。

### 2. 找“转折点”，不要漫无目的地展开

从资金流结果里挑出：

- 按 `usd` 流水规模最大的 1–3 个资产/流出（确认 `valuation` 与 `price.confidence`；没有 `price` 的资产不要用 USD 排序或外推）；
- 交易次数异常多的对手方；
- 若对手方是零地址（`topCounterparties` 的 `role` 或 `recentFlows` 的 `counterpartyRole` 为 `zero-address`），通常代表铸造/销毁或特殊合约事件，不要当作普通对手方去追踪；
- 与已知事件时间接近的转账；
- 首次出现、或首次把资金集中转出的对手方；
- 涉及兑换、桥接或合约交互的交易（表现为 `to` 是合约、`input` 非空、出现内部交易或 ERC-20 日志）。

`security.signals` 可以用来决定优先审查哪些代币，但它是 GoPlus 的第三方启发式结果：例如蜜罐、隐藏 owner、高税率、可暂停转账值得核实；而 `isMintable`、`isBlacklisted` 等单字段不能直接下诈骗结论。Solana/Tron 余额工具也会返回 `security.signals`/`securityCoverage`；Solana 使用独立字段（mintable/freezable/closable/metadataMutable/transferHook 等），不能套用 EVM 字段结论。应当把它当作一条待验证线索，回到合约地址、交易日志和独立来源。

然后才考虑对这些少量对手方调用 `crypto_track_labels`。**标签是佐证，不是起点，也不是结论。** 先有资金流事实，再用标签解释实体。

`crypto_track_labels` 支持 EVM、Solana、Tron 与 Bitcoin 主网；省略 chainId/network 时按地址格式识别，同一批 1–5 个地址必须同链。Solana/Tron/Bitcoin 的 Base58 地址大小写敏感，缓存和输入都应保留原始大小写（Bech32 可由工具规范化）。非 EVM 标签同样只是第三方情报，覆盖可能不完整。

### 3. 多跳跟进

要追到下一跳时，把对手方作为新的 `address` 重新调用对应链的工具（EVM 用 `crypto_track_wallet` 或 `crypto_track_token_flows`，Solana 用 `crypto_track_solana`，Tron 用 `crypto_track_tron`，Bitcoin 用 `crypto_track_bitcoin`），并记录上一跳到本跳的交易哈希或签名作为证据。优先沿同一资产或时间上连续的资金走，避免把地址的所有历史交易都并入路径。

- 过桥、DEX 兑换、CEX 充值、聚合器或合约钱包会让资产形态和地址发生变化。
- 同一个实体可能使用多个地址；但“存在转账关系”不足以证明地址属于同一个人或同一个组织。
- 不要把“下一跳收到钱”自动等同于“最终受益人或资金已提现”。
- 当路径分叉或涉及合约内部调用时，回到关键交易用 `crypto_track_transaction` 验证，而不是只靠列表摘要。

### 4. 每个结论都配一条证据

写结论时尽量形成这样的句子：

> 在 Ethereum 上，地址 A 于 2026-xx-xx（本地时间）向地址 B 转出 12.5 USDC（交易 0x…）。B 的 MetaSleuth 标签为 X（标签查询时间…，来源为第三方标签库）；这只能说明标签库如何标记 B，不能单独证明 B 控制该地址或资金最终归属。

事实、标签、推断分开写。不要编造时间、USD 金额、身份归属、法律定性或“全部资金已追回”。引用 USD 时必须来自工具返回的 `usd`/`usdValue`：EVM 资金流是 DefiLlama 按 `valuation.priceTimestamp` 查询点返回的窗口近似估值（实际价格时间见 `price.timestamp`）；Solana/Tron 余额的 `usdValue` 是按当前查询点计算的近似余额价值。不要自行取价或把它当逐笔成交价/实时报价/已实现盈亏。Solana 的 `providerUsdValue` 是 Helius 自带估值，与 DefiLlama `usdValue` 不可混用。

## 常见误区

- **把失败交易计入资金流**：失败交易不会转移 value。回执 status 为 0x0 或列表 `success: false` 时要从实际流水中排除。
- **混淆普通交易和内部交易**：合约调用触发的原生币转账常出现在内部交易里，普通交易的 `value` 可能是 0。只看普通交易会漏掉资金流。
- **把 ERC-20 事件当作资产真相**：`Transfer` 事件的 token 名称/符号可以伪造；同一笔交易里可能有很多无关的空投或假币事件。核对合约地址与已知资产，不要按符号直接估值。
- **把净流量当余额或盈亏**：净流量只是这个窗口的流入减流出；它忽略手续费、先前持仓、代币价格变化和未收录交易，不等于已实现盈亏。
- **把窗口 USD 估值当逐笔或实时价值**：`usd` 用同一时间戳价格乘以窗口内总量，没有按每笔交易时间分别取价；它也不是成本基础或已实现盈亏。无 `price` 的资产不要强行换算。
- **把 GoPlus 信号当风险评分或安全证明**：`security.signals` 只是第三方在检查时点的启发式负面信号摘录；缓存最长 6 小时，可能误报/漏报。EVM 与 Solana 字段结构不同；`available=false`、没有 `security` 字段、未进入 `securityLimit` 或 `includeSecurity=false` 都不等于安全。
- **把 Solana/Tron 的有限页当完整历史**：Helius Wallet API 余额只取第一页，转账默认第一页、可提高到 5 页；TronGrid 转账同样默认第一页、最多 5 页，余额元数据只覆盖前 60 个合约。两者都不解析完整程序调用、合约内部交易或 NFT 完整清单。`coverage.hasMore=true` 或 `balancesPage.hasMore=true` 时必须明确说还有记录未覆盖。
- **把 Bitcoin 的 UTXO 净额当余额或盈亏**：一笔交易可能同时有收款和找零；`netSats` 是该交易中该地址的 UTXO 净变化，不是经济盈亏。`feeSats` 是整笔交易手续费，不能全部归给某个地址；mempool 未确认交易和第一页截断也要说明。
- **把 Solana/Tron 余额的当前 USD 当作转账时的价值**：`usdValue` 用当前价格计算余额，不是每笔转账发生时的价格；不要用它反推历史成交价或盈亏。
- **链上地址≠现实身份**：标签来自第三方数据库；中心化交易所、桥和托管方地址尤其容易被误读为“个人”。
- **把 MetaSleuth 风险分当事实**：本插件没有接入 Risk Score API；即使标签里出现 scammer 等字样，也要说明这是第三方标签并寻找独立证据。
- **忽略覆盖范围**：Etherscan 普通交易每页最多 25 条，资金流扫描每类最多 200 条；Blockscout 每页 50 条、受 `pages` 上限约束；Helius Wallet API 与 TronGrid 默认只取第一页，最高 5 页；Bitcoin 只取 mempool.space 第一页。结论里要写清窗口、`pagesFetched`、`hasMore`/`pageMayBeTruncated`，必要时建议用户提高 `pages`、使用平台网页或升级/自建索引。
- **忽略缓存时效**：Solana/Tron 相同 GET 请求约 30 秒内可能来自客户端内存缓存；需要最新数据时传 `fresh: true`。引用 `cacheHits` 时说明这是本地缓存，不是新的平台查询。
- **把跨链未找到当交易失败**：`crypto_track_cross_chain` 的 LI.FI 与 LayerZero Scan 都未返回结果，只能说明当前未被这两个索引覆盖；其它桥、CEX 内部划转或尚未索引的交易可能仍存在。不要把 `NOT_FOUND` 当作未上链或失败证据，也不要把两个平台的状态混用。

## 推荐回答结构

1. **范围与数据来源**：链、地址/交易、数据源、当前窗口、是否启用 USD 估值与 GoPlus 筛查（含价格时间点/缓存状态），是否启用了标签及点数消耗。
2. **最重要的发现**：最多 3 条，先事实后解释。
3. **证据表**：交易哈希或签名、区块/时间、资产与原始合约/mint、方向、金额、对手方、USD 近似值（如有）、GoPlus 信号（如有）、标签（如有，注明缓存/点数）；Solana/Tron 余额单列并注明只覆盖第一页/部分合约，转账注明页数与 `hasMore`；Bitcoin 注明 UTXO 净额口径与第一页限制。
4. **尚不能确定的部分**：缺失的历史、未核实的标签、需要检查的合约、可能的桥/兑换/归集。
5. **下一步**：最多 3 个具体查询，并说明每个查询的预估成本。

当用户要求“帮我查一下这个地址是谁的”时，先给可验证的链上画像与标签证据；如果只有第三方标签，明确说“标签库把它标为 X”，不要直接说“这就是 X 本人”。
