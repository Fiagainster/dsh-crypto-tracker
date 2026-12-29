# 虚拟币追踪（dsh-crypto-tracker）

一个给 DeepSeek Harness 用的链上查询插件。装好后直接在对话里问就行：

- “查一下 0x... 最近在以太坊上收了什么币”
- “这笔交易是从哪条链跨过来的？”
- “这个 Solana 地址有哪些代币，有没有明显风险？”

插件把 Etherscan、Blockscout、Helius、TronGrid、mempool.space、LI.FI、LayerZero、DefiLlama、GoPlus、MetaSleuth 的数据封装成 11 个 Agent 工具，并附带两份给模型用的 Skill。它不交易、不盯盘，也不搭服务器或数据库；数据全部来自这些平台的接口，能看到多少取决于它们的覆盖范围和额度。

## 安装

要求 DSH `^0.4.0-rc.1`。从 npm 安装：

```sh
dsh plugin --profile desktop add dsh-crypto-tracker
```

`desktop` 是当前 DSH Desktop 使用的 profile 名示例，不是 GitHub 或 npm 账号。换成你自己的 DSH profile 即可；已经装过的不需要重复安装。

也可以从 GitHub 安装：

```sh
dsh plugin --profile desktop add github:Fiagainster/dsh-crypto-tracker
```

或者下载 [GitHub Releases](https://github.com/Fiagainster/dsh-crypto-tracker/releases) 里的 `.tgz`，在 DSH 的 Plugins 页面用本地路径安装。

装好后进入 **Settings → 虚拟币追踪**，填入 API Key 并保存。页面只显示“已保存”或“未配置”，不会回显密钥。

## 需要哪些 Key

| 平台 | 用途 |
| --- | --- |
| Etherscan | EVM 余额、普通交易和单笔交易 |
| Blockscout | EVM 资金流的分页数据和地址信息；Etherscan 也可作为资金流数据源 |
| Helius | Solana |
| TronGrid | Tron |
| MetaSleuth | 地址标签。需要 Address Label API Key，不是 Risk Score Key |

Bitcoin、跨链状态、DefiLlama 价格和 GoPlus 安全信号不需要 Key。设置页还提供平台开关、默认 EVM 链和连接测试；MetaSleuth 如果开启了 Request Signing，还需要填写可选的 API Secret。

## 能做什么

- **EVM**：余额、普通交易分页、单笔交易详情、资金流汇总（按资产和对手方）
- **Solana / Tron / Bitcoin**：余额、最近转账或交易；Bitcoin 还支持 UTXO 列表
- **跨链**：用 EVM 源交易哈希查询 LI.FI 和 LayerZero 的状态
- **地址标签**：支持 EVM、Solana、Tron、Bitcoin，也可以按地址格式自动识别链
- **其他**：地址自动路由、本地用量和免费额度估算

对应工具是 `crypto_track_wallet`、`crypto_track_transactions`、`crypto_track_transaction`、`crypto_track_token_flows`、`crypto_track_solana`、`crypto_track_tron`、`crypto_track_bitcoin`、`crypto_track_cross_chain`、`crypto_track_labels`、`crypto_track_address`、`crypto_track_usage`。字段级的说明和排查规则在 `skills/` 和工具描述里，这里不展开。

## 使用前须知

- 很多查询只覆盖最近一页或有限窗口，不代表完整历史或全部持仓。
- USD 是近似估值，不是成交价、成本基础或盈亏。
- GoPlus 只是第三方启发式信号，MetaSleuth 只是第三方标签，都不能直接当作安全、身份或投资结论。
- 某个数据源失败时，结果会带 `partial: true` 和 `warnings`；失败字段是 `null`，不要当成 0。
- 多数功能需要你自己的 API Key，额度和可用链以各平台的当前计划为准。
- 设置、用量和缓存保存在本机 DSH 目录；插件没有自己的服务器，也没有遥测。

## 开发

需要 Node.js 22+。纯 JavaScript，没有构建步骤和第三方运行时依赖。

```sh
node --test "tests/*.test.mjs"
```

当前有 112 项测试。代码在 `index.js`、`client.js`、`lib/`，给模型的 Skill 在 `skills/`。

- npm：https://www.npmjs.com/package/dsh-crypto-tracker
- GitHub：https://github.com/Fiagainster/dsh-crypto-tracker
- 问题反馈：https://github.com/Fiagainster/dsh-crypto-tracker/issues
- 版本：0.1.0（DSH `^0.4.0-rc.1`）
