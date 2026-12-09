# 顶栏「待提交/推送」设计补页

Git 侧栏原有画板见 [Claude Design](https://claude.ai/code/artifact/129dd70a-3e87-48d8-8f90-a2e2f172bf16)。本补页记录顶栏新增的工作区忽略状态，视觉沿用现有顶栏浮层、宿主菜单与主题；原 Claude 画布未更新。

| 状态 | 交互 |
| --- | --- |
| 有未忽略的待办 | 顶栏数字只统计这些工作区；点击行主体进入会话，行末「⋯」提供「忽略此工作区」。 |
| 刚忽略 | 当前行立即移出，计数减少，浮层保留，显示「已忽略 {工作区}」及「撤销」。 |
| 有已忽略工作区 | 浮层底部的「已忽略（N）」默认折叠；展开后逐项恢复。恢复已干净的工作区不会立即增加待办。 |
| 无待办 | 有已忽略项时保留无数字的入口，浮层显示「没有未忽略的待办」；也没有已忽略项时隐藏入口。 |

忽略只影响当前浏览器内所选工作区的顶栏提醒，不改变 Git 状态，也不连带同仓库的其他 Worktree。

[行末操作菜单（宽屏深色）](https://github.com/wangqiongkaka/dsh-git-sidebar/blob/ede6a4e21d980c872bc8eb8a3e42e99d51d99575/ignore-pending-workspace-1ca8fdae6f6f/menu-wide.png) · [无待办时的恢复入口（窄屏浅色）](https://github.com/wangqiongkaka/dsh-git-sidebar/blob/ede6a4e21d980c872bc8eb8a3e42e99d51d99575/ignore-pending-workspace-1ca8fdae6f6f/recovery-narrow.png)
