# 公开来源 · 新版登录态离线回归

**新版 Bulk Delete 暂停于 Phase 1.1。** 参见[隔离范围、真实 DOM 采集与恢复计划](bulk-delete-modern.md)。

这是一份由公开片段拼接的测试页面。它能复现已保存对话的 URL、局部聊天结构和侧栏列表，没有登录凭据、原站脚本或服务端行为。只使用临时浏览器配置，禁止连接外部页面。不要据此认定真实账号通过验证。

## 证据与补齐

| 来源 | 公开采集的事实 | 本地处理及假设 |
| --- | --- | --- |
| [五处节点采集](https://github.com/voyager-crew/voyager/issues/1113#issuecomment-7167304799) | 用户气泡、回复、Lexical 输入框、当前链接的 aria-current、标题 bdi、滚动区 presentation 层、回复工具栏 | 沿用 modern.html 三轮合成聊天，增加滚动包装和部分回复工具栏。省略生成类名、遥测、未知按钮和部分中间层。 |
| [输入框采集](https://github.com/voyager-crew/voyager/issues/1113#issuecomment-7364812777) | 分栏、输入框 dock、data-composer-backing 与模型按钮 | 表单 Grid、顶栏、Settings、footer、账号占位和列表相对位置沿用原有测试外壳，未获登录页面完整确认。 |
| [消息 ID 报告](https://github.com/voyager-crew/voyager/issues/1113#issuecomment-7910397675) | 回复 ID 为 r_ 加 16 位十六进制字符 | ID 全部合成。未假定它能替代对话 ID。 |
| [最终诊断的 gemini-folders 部分](https://github.com/voyager-crew/voyager/issues/1113#issuecomment-8027911228) | 29 个列表子项，29 个 app 链接，路径 ID 均为 hex16。链接上的 data-conversation-id 长 18，零条 jslog。首行是 div，标题在 a 内，菜单 button 在链接外。 | 重复首行的已知部分，忽略被截断的子树、旁支和第三方扩展注入属性。c_ 前缀及其与 URL 的对应关系、第一行选中、标题、滚动高度均为测试设定。报告统计了一个列表上方标题，未公开完整标题节点，未伪造可挂载按钮。 |

[侧栏生成器](../../e2e/fixtures/public-sample.ts) 与[页面拼接和检查](../../e2e/public-sample.dom.ts) 分开。不同日期的片段不一定同时出现。不要用合成的 c_ 映射、标题结构或滚动样式推导生产删除目标。

## 运行

使用 Node 22.14.0，清除 GPK_SNAPSHOT 和 GPK_DOM_STRESS 后运行。public-sample 模式独立于默认基线，失败会返回非零退出码。

```sh
pnpm build
pnpm e2e
pnpm e2e modern
pnpm e2e preview
pnpm e2e public-sample
GPK_PUBLIC_SAMPLE_PROBE=1 pnpm test:run src/entrypoints/content/bulk-delete/public-sample.test.ts
```

浏览器报告位于 `.gpk-monitor/public-sample-public-sample.json`。离线 account 步骤只检查测试环境。常规 Vitest 覆盖样本结构、只读识别和复选框同步。专项检查直接调用生产 DOM 函数，便于入口失败后继续定位下游依赖，不调用删除。

## Phase 1 只读识别

用 `pnpm e2e preview` 生成可直接打开的 `.gpk-monitor/public-preview.html` 和加载 MV3 扩展后的 `.gpk-monitor/public-preview.png`。独立文件可以滚动、切换对话、输入草稿，无法加载扩展或发送消息。页面颜色、尺寸、中文示例、按钮和交互均为本地模拟。预览样式与脚本只用于 preview 模式，不进入结构回归。

`pnpm e2e public-sample` 中的 history.read 在 Chromium 内直接执行[新版列表读取函数](../../src/entrypoints/content/bulk-delete/history.dom.ts)。29 行、标题、当前链接和按钮归属均已通过检查。路径 ID 来自 /app/ 下的 16 位十六进制字符串，原生 ID 独立保留。重复 ID、多个当前行或多列表等歧义会返回空列表，不合并新旧侧栏。每次从当前 DOM 重新读取，未缓存旧节点。

暂停期 `bulk.paused` 验证新版不出现入口或多选控件。四项可选专项检查用于后续恢复适配，仍预期失败，分别对应入口、滚动容器、删除队列按 key 定位行、原生菜单按钮。

## Phase 1.1 列表归属和复选框同步

- 从唯一侧栏内的 `:scope nav [data-test-id="conversation"]` 开始读取。每行和原生链接必须属于同一个最近的 nav，链接必须归属于当前行。不限制行标签、包装层数或按钮顺序。
- 每行需要唯一的 `a[data-conversation-id][href]`。只验证已标记的对话行，忽略行外链接。缺少行标识的对话会被跳过，返回数量不能证明列表完整。标题暂缺时保留身份并返回空标题。结构异常仍返回空数组，不能将此结果当作加载结束的证据。
- 仅覆盖公开样本中确认的 /app/ 加 16 位十六进制 ID。列表外壳源自现有模拟页面，未验证登录态的多账号路由、分组、虚拟滚动或分页。节点与标识同时消失时，仅凭当前 DOM 不能推断缺失记录。
- 旧版和新版离线样本共用复选框同步函数。新版仅由测试显式传入模拟行。按行和 key 保留单个控件，移除重复或旧 key 的控件，重新绑定克隆节点的事件。Vitest 覆盖十次同步、整列表克隆及行复用。Chromium 的 history.variants 在独立 DOM 副本中验证增加包装后仍得到 29 行、移除单行标识后保留其余 28 行。

## 首次结果（b680f70，Chromium 160）

旧版和原版 modern 基线通过。public-sample 已加载 29 条链接，入口及复选框均为 0。Bulk Delete 入口超时，选择模式、复选框、多选和退出未执行。其余组通过，包括设置、桌面挂载、大纲及重载、导航、主题、引导、Quick Follow-up 和 Multi-Ask 的模拟交互。已保存会话用 URL 切换测试草稿隔离，匿名会话仍用首条回复 ID。

| 独立检查 | 当前结果 | 适配含义 |
| --- | --- | --- |
| findChatHeader | null | 依赖旧版 expandable-section。需补采列表标题和可用操作区，再确定挂载位置。 |
| findHistoryScroller | null | 给推断的容器模拟溢出后仍找不到。真实滚动归属、分页和加载结束条件待采集。 |
| getChatRows | 0 / 29 | 旧版链接选择器未覆盖 nav 下的 div 行。 |
| findConversationRowByKey | null | 即使手动赋予插件 key，仍要求 gem-nav-list-item。 |
| findActionMenuButton | null | 公开片段是原生 button，旧逻辑要求 gem-icon-button 包装。仅影响 DOM 回退的定位，未验证 RPC。 |
| 额外对照实验 | 29 条均可读，首行被识别成 A | 人为增加旧版 conversations-list 证明路径可解析。closest 会先匹配链接自身的 data-conversation-id，菜单落在行外。该包装不属于公开采集。 |

置顶排除还依赖旧图标或 jslog，报告未标明哪些行置顶。应补采已知置顶与普通行、菜单打开态、账号区和列表滚动前后的结构。在能够可靠区分置顶及核对目标之前，不能据此判定批量选择与删除安全。真实发送、撤销、跨刷新保存、RPC、菜单确认及删除均未验证。
