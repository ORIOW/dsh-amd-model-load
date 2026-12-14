# dsh 0.3.0-rc.2 兼容性修复任务报告

- 日期：2026-12-15
- 仓库：`/Users/dengjiawei/Documents/work/dsh-plugin-develop/amd-model-load`
- 基线：`23d4edd`（v0.2.0）
- 提交：`b27f459`（修复 + 兼容性适配）、`d8e56dc`（code review 修复）；仅本地 commit，**未 push**
- 用户报错：`负载读取失败：transport failure for /dsh-amd-model-load/catalog: HTTP 400`

---

## 1. 根因

dsh 0.3.0-rc.2 的 `connection` 服务已经移除了 `connection.requestRejection()`（dsh 0.2.2-rc.2 起移除）：

- 插件 host 半身此前手写 `webServer.register({kind:'prefix', path:'/dsh-amd-model-load', ...})`，
  并在请求处理里调用 `connection.requestRejection(req)` 做信任判定。
- 该调用在新版抛出 `TypeError: connection.requestRejection is not a function`；
  宿主 `webServer` 捕获路由 handler 异常后统一回写 HTTP 400，浏览器半身于是报出上述错误。

修复：改用官方 `connection.rpc.handle(channel, handler)` 注册通道，路由、Host/Origin 校验、
凭据鉴权与信封编解码全部交给 Connection 服务。

---

## 2. 兼容性审计（dsh 0.3.0-rc.2，对照已安装 app.asar 源码）

| 项目 | 0.3.0-rc.2 现状 | 处理 |
| --- | --- | --- |
| Host RPC | `HostConnectionService.rpc.handle(channel, handler)`；`requestRejection` 已移除 | `lib/index.js` 改为 `connection.rpc.handle('/dsh-amd-model-load', handler)`；保留 `connection+webServer` 延迟注入；`connection` 缺失/无 `rpc.handle` 时记录日志降级 |
| 模型标签 slot | 固定 `@deepseek-ai/dsh-client-ui-deepseek-model-label-1017` 已移除（0.2.1-rc.2）；角标改由目录下发 `model.badge`（`LocalizedText` + `tone`，trigger 在名称前、menu/option 在名称后） | `lib/client.js` 删除硬编码 1017 复刻，改为通用 `model.badge` 渲染；`inject` 增加 `locale`，通过 `locale.resolveText` 解析文案；tone 复刻 Tag 配色并补 `outline` 兜底与 token fallback |
| 主题 token | 旧 `--sys-color-on-surface` / `--sys-color-danger` 不再由主题提供 | 主文本改用 `--dsw-alias-label-primary`，危险色改用 `--dsw-alias-state-error-primary`，旧 token / `light-dark()` 仅作 fallback |
| 插件配置 slot | `plugins.row.config` key 仍为 `<包名>#<行 id>`；`plugins.bundle.config` key 仍为包名；`form` 为可选新增 prop | key 与渲染逻辑保持兼容；`Card` 不依赖 `form` |
| 客户端服务/注入 | 新版客户端使用 React 19；`@deepseek-ai/dsh-client-runtime` 已不存在 | `package.json` 的 `dsh.client.inject` 更新为 connection / locale / ui-slots；React peer 放宽为 `^18.2.0 || ^19.0.0`（兼容旧/新宿主）；新增 `engines.dsh: ">=0.2.1-rc.2"` |
| 凭据服务 | `ctx.credentials.resolve(ref)` 契约不变 | 无需修改 |

---

## 3. 改动清单

```
$ git diff --stat 23d4edd..HEAD
 README.en.md         |  13 +-
 README.md            |  13 +-
 lib/client.js        | 319 +++++++++++++++++++++++++++------------------
 lib/index.js         | 209 +++++------------------------
 package.json         |  11 +-
 test/client.test.mjs | 259 ++++++++++++++++++++++++++----------
 test/e2e-live.mjs    |  68 ++--------
 test/host.test.mjs   | 361 ++++++++++++---------------------------------------
 8 files changed, 535 insertions(+), 718 deletions(-)
```

关键落点：

- `lib/index.js`：删除约 170 行手写 HTTP RPC 实现，`mountRpcChannel` 改为 `connection.rpc.handle`；未知 endpoint 错误码改为 `gateway/internal`。
- `lib/client.js`：新增 `modelBadgeOf` / `modelNameLabel`、`MODEL_BADGE_TONES`；`ModelRowBadge` 输出宿主默认标签 + 负载 chip；`Card` summary 改为 `<span>` 行内节点并修复条件 Hook；主题 token 更新。
- `package.json`：`dsh.client.inject` 更新、React peer 放宽、新增 `engines.dsh`。
- 测试：host 测试改为验证 `connection.rpc.handle` 注册约定与 handler 返回结构；client 测试新增目录角标位置/本地化/tone/畸形数据/AMD 顺序等用例；e2e-live 适配新 handler 签名。
- `README.md` / `README.en.md`：更新兼容性说明、界面文案与测试用例数。

---

## 4. 独立 Code Review 与处理

派出独立只读子代理审查 `b27f459`（含 dsh 0.3.0-rc.2 源码证据核对）：

- 结论：**blocker 0 / major 0 / minor 4 / nit 6**，可合并。
- 已处理：
  - minor m1：补充 `engines.dsh: ">=0.2.1-rc.2"`；React peer 保留 `^18.2.0 || ^19.0.0`，因为本插件仍声明兼容旧版 DSH（旧宿主使用 React 18）。
  - minor m3：未知 tone 改按宿主 Tag 默认 `outline` 兜底，并补主题 token fallback。
  - minor m4：`Card` summary 由 `<p>` 改为 `<span>`，避免宿主 `<p>` 内嵌 `<p>`。
  - nit n1/n2/n4/n5/n6：更新 priority 测试论证；畸形 badge 校验提前到调用 `resolveText` 之前并补严格 locale 测试；错误码改 `gateway/internal`；修正注释版本断言；`Card` 消除条件调用 Hook。
  - nit n3：保留 host 对注册约定与错误信封结构的测试；真实 HTTP 层现由宿主 Connection 负责，离线环境无法引入宿主包做端到端 HTTP 测试（`test/e2e-live.mjs` 依赖真实上游，本次未执行）。
- 保留项：minor m2（`locale` 为硬注入，同时保留本地兜底解析供单测/预览脚本/非注入调用）保留为有意防御，注释已说明。

---

## 5. 验证结果

`npm test`（review 修复后最终执行）：

```
PASS  32 passed, 0 failed   # load-source
PASS  50 passed, 0 failed   # catalog
PASS  16 passed, 0 failed   # balance-source
PASS  101 passed, 0 failed  # client
PASS  22 passed, 0 failed   # host (with-stub)
```

未执行：`node test/e2e-live.mjs`（会访问真实 AMD 上游，耗时约 30 秒；本次为离线验证）。

---

## 6. 使用提示

profile 以 `link:` 挂载本插件，无需重新安装或构建；**重启 DeepSeek Harness** 加载新代码即可。
重启后日志应出现 `[amd-model-load] host loaded` 与 `catalog ok`，插件卡片应恢复负载与余额显示。
