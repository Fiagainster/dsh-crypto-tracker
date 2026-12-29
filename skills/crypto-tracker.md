# 虚拟币追踪

用 `dsh-crypto-tracker` 查链上数据。先看数据，再下结论；不要编造工具没有返回的内容。

## 开始前

- 问配置、额度或“现在能用什么”时，先调用 `crypto_track_usage`。以 `capabilities` 和 `providers` 为准。
- 工具失败返回 `{ok:false,error:{code,message}}`。按 `code` 处理，用 `message` 向用户解释。
- 不要向用户索要 API Key、Secret 或签名；配置问题指引到「设置 → 虚拟币追踪」。不要重试已关闭或缺少 Key 的平台。

## 选工具

| 需求 | 工具与要点 |
| --- | --- |
| 地址格式未知或只要概览 | `crypto_track_address` |
| EVM 余额、最近交易/转账 | `crypto_track_wallet` |
| EVM 普通交易分页 | `crypto_track_transactions` |
| EVM 资金流、主要对手方、GoPlus 信号 | `crypto_track_token_flows`；看 `coverage` 的窗口与 `hasMore` |
| EVM 单笔交易及 ABI/日志解码 | `crypto_track_transaction`；Blockscout 可用时默认返回 `abiDecoding`，需要程序化调用可传 `decode:false` 关闭 |
| Solana | `crypto_track_solana` |
| Tron | `crypto_track_tron`：`transfers` 是 TRC-20，`nativeTransfers` 是原生 TRX；默认都查，`includeNativeTransfers:false` 可跳过 TRX |
| Bitcoin | `crypto_track_bitcoin` |
| 跨链交易状态 | `crypto_track_cross_chain`；只查 LI.FI 与 LayerZero Scan |
| 地址标签 | `crypto_track_labels`；1–5 个同链地址，每未缓存地址 1 点 |
| 配置与本地用量 | `crypto_track_usage` |

更多参数、字段和平台限制看工具定义与返回字段。

## 控制成本

- `crypto_track_wallet` 的 `includeLabels` 默认 false，只在标签会影响判断时才开。`crypto_track_labels` 先选最关键的 1–3 个对手方，同链最多 5 个一批；标签缓存 24 小时。
- Tron 只关心 TRC-20 时设 `includeNativeTransfers:false`；EVM 单笔交易不需要解码时设 `decode:false`。
- `includeUsd`、`includeSecurity` 可按需关闭；增加 `pages` 或强制 `fresh` 会增加请求和额度。
- 额度以 `crypto_track_usage` 和各平台控制台为准，不要自行猜。

## 数据边界

- 标签是第三方情报；GoPlus 是第三方启发式信号；USD 是近似估值。都不能单独当作身份、安全、投资或法律结论。
- 代币名称/符号可伪造；失败交易不计入资金流；零地址通常是铸造/销毁，不是普通对手方。
- 看 `hasMore`、`truncated`、`partial`：`partial:true` 时失败流的字段是 `null`，不能说“没有更多”或 0；结论要说明缺失范围。
- 工具没有提供的能力不要假装支持。

回答用中文，先给结论，再给关键证据和不能确定的部分。
