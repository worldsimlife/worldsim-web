# space-sync

把本仓库的共享层（engine + web + pack 种子/主题）打包成同步包，供 Muse 空间构建方以文件替换方式应用。仓库是唯一源码，空间是部署目标。

## 用法

```sh
node tools/space-sync/sync.js [--pack westworld] [--out tools/space-sync/out]
```

产物：`tools/space-sync/out/`（gitignore 排除），含 `engine/`、`web/src/`（共享 React 界面源码 App/Reception/Chronicle/theme.css，不含部署适配层 api.ts/main.tsx/shims）、`packs/<pack>/seed.json|pack.json|theme.json|assets/` 与 `sync-manifest.json`（记录仓库 commit、pack、生成时间）。界面与原西部世界空间完全一致是硬标准：同步后逐屏截图对照（门槛/接待/登车/舞台/世界抽屉五页签，桌面+移动）。

## 纪律

- 改动先落仓库（本地 commit 即可，不必 push），再打包同步进空间验证；或空间验证完以 diff 回流仓库。不能两边同时改同一层。
- 空间侧记录当前同步的 commit（见 manifest），版本落后一眼可见。
- Muse 专属适配层（模型调用、数据库、素材路径、空间图标）留在空间侧，不进同步包；开源侧对应适配器在 `packages/server` + `packages/llm`。
- 同步前先跑仓库单测：`npm test`。
- 先小范围验证：拿一个小模块试同步，确认构建方忠实替换、不自作主张改写，再全量推进；同步后做关键场景行为对照。
- 空间适配层服务端禁止推失效（`ctx.invalidateQueries`）：推送会让 Muse 宿主换一份文档整页全刷（2026-12-28 MuseDesk 验证，西部世界/西西里同日停掉）。mutation 到达一律靠客户端本地失效/就地合并（web 层 onSuccess 点名 invalidate 或 setQueryData，meta 带 skipAutoInvalidate）；新增 mutation 时先在客户端交代到达，再落服务端。
