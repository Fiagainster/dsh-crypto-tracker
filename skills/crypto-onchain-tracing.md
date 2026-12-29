# 链上追踪方法

先确定链、地址或交易、资产和时间范围，再按“事实、标签、推断”分开下结论。

## 流程

1. 不确定配置时先调 `crypto_track_usage`。地址格式未知或只要总览时用 `crypto_track_address`，否则直接用对应链的工具。
2. 先取事实：EVM 用 `crypto_track_wallet`、`crypto_track_token_flows`、`crypto_track_transactions`；Solana/Tron/Bitcoin 用各自钱包工具。检查 `coverage`、`hasMore` 和 `truncated`，需要更长窗口时提高 `pages` 或指定 `source: "blockscout"`，但不要把有限窗口说成完整历史。
3. 找关键交易：用 `crypto_track_transaction` 看状态、费用、输入和日志。Blockscout 可用时默认返回 `abiDecoding`，其中的 `input` 展示函数和参数，`logs.items` 展示事件和参数；注意 `fetched`、`truncated`、`hasMore`。未验证合约、未解析的代理实现和非标准事件可能没有解码结果，未解码日志保留 `topics`/`data`。
4. 对手方先筛选再解释：先从资金流里挑出最重要的 1–3 个，再用 `crypto_track_labels`；不要给所有地址打标签。跨链状态用 `crypto_track_cross_chain`；任一平台未找到只表示它未索引，不能当作交易失败。
5. Tron 要同时看 `transfers`（TRC-20）和 `nativeTransfers`（原生 TRX）；两者默认都会查。多跳追踪时沿同一资产或时间连续的交易前进，并记录每跳哈希或签名。

## 证据与回答

- 先给核心发现，再给证据：链、地址或交易哈希、方向、资产、金额、时间、对手方、数据源和覆盖范围。
- 引用 USD 时保留工具返回的近似性质、价格来源和时间点；没有价格字段就不要自行换算。
- 写清标签或 GoPlus 信号来自第三方，不能单凭它们断言身份、诈骗或安全。
- 写明尚不能确定的部分：未覆盖历史、未验证合约、未解码事件、标签误标、CEX/桥内部划转等。
- 需要继续查时，最多给 2–3 个具体下一步，并说明大概成本。

## 常见错误

- 把失败交易、内部交易、零地址或同名假币计入普通资金流。
- 把窗口净流量当余额或盈亏；把当前余额的 USD 估值当历史成交价。
- 忽略 `hasMore`、`pageMayBeTruncated`、`partial` 或失败字段的 `null`；把“未找到”说成“已失败”。
- 把 GoPlus 信号、MetaSleuth 标签或未接入的 Risk Score 当作事实结论。
- Bitcoin 的 UTXO 净额不是地址盈亏，`feeSats` 是整笔交易手续费；`counterpartiesTruncated:true` 时不能声称列出了全部对手方。
- 使用中文，语气平实，不提供投资、法律或税务结论。
