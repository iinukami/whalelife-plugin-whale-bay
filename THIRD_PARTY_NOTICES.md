# 第三方代码

《鲸湾开店》的随机数、双骰、环路移动、购铺与升级结算、店费和电脑玩家的购铺决策改编自 Monopoly Forge。上游版本固定于 [828b9595da7dac4a6592064cb69bdc4cd49a3276](https://github.com/Dimitriuses/monopoly-forge/tree/828b9595da7dac4a6592064cb69bdc4cd49a3276)。Copyright (c) 2026 Dimitriuses，采用 MIT 许可证。发行包附带[原始许可证](vendor/monopoly-forge/LICENSE)。

| 上游源文件 | 本地改编 |
| --- | --- |
| `src/utils/PRNG.ts`、`src/game/Dice.ts` | 保留 Mulberry32 和双骰取样。每盘单独传入和存回随机状态。 |
| `src/game/Board.ts`、`src/game/Movement.ts` | 保留按步遍历、索引归一化及环路移动。正向经过码头按圈数结算。 |
| `src/game/Bank.ts`、`src/game/Player.ts` | 将购地、逐级建设和玩家间转款适配为返回新余额的函数。店铺使用自己的升级价格表。 |
| `src/tiles/PropertyTile.ts`、`src/game/Rent.ts` | 按等级查表，成街时基础店费翻倍。 |
| `src/game/Bot.ts` | 采用 `shouldBuy` 的资金储备及凑齐街区策略，储备额由鲸湾决定。 |

上述移植见 [core.mjs](vendor/monopoly-forge/core.mjs)。本地适配提供的开局、决策阶段和回合上限在鲸湾插件内维护。棋盘地名、事件和店铺数值由鲸湾定义。
