---
name: gpk-e2e
description: 设计、编写和评审 Gemini Power Kit 的 Playwright 离线与真机 E2E 用例，运行 pnpm e2e 并复核报告、截图和访问限制。
---

# Gemini Power Kit E2E

用户只要求看结果时直接读指定报告。执行测试时优先遵循用户指定的模式和账号，范围不明确时先跑离线。不要为了获取 HTML 而额外访问 Gemini。

## 新增或评审测试

先读 [新增 E2E 用例规范](references/authoring.md)。先定义可观察的验收条件，再选离线或真机。真机默认复用当前页面，新增刷新要说明验证目的。仅拟定方案时给出用例表和预计新增加载次数，无需启动浏览器。

## 选择和启动

在目标仓库根目录确认 `e2e/run.ts` 和 Chromium 扩展构建。默认加载 `.output/chrome-mv3`，缺失或与待测源码不符时先 `pnpm build`。测试开发版时按仓库 `docs/agent_guides/live-regression.md` 核验构建。

| 需要验证 | 命令 |
|---|---|
| 日常修改、稳定复现、两版 DOM 兼容 | `pnpm e2e` 和 `pnpm e2e modern`，可按范围单跑 |
| 真实页面上的单项行为 | `pnpm e2e theme alpha`，可换成 layout、settings、bulk-delete、outline 或 navigation |
| 真实侧栏、多选、大纲和导航 | `pnpm e2e live alpha` |
| 完整默认回归与 HTML | `GPK_HEADED=1 pnpm e2e all alpha`，需要双账号时追加 `alpha:1` |

alpha 仅为示例。真机使用已绑定的专用配置。完整回归还需要固定会话。先确认工作目录下的 `.gpk-monitor/profiles/alpha.ready` 与 `.gpk-monitor/alpha.outline`，第二账号的文件别名为 `alpha.1`。首次配置参考上述指南。

若账号绑定在另一工作区，保留目标仓库的入口和构建，只切换运行目录。在目标仓库根目录执行，替换示例路径和账号：

```sh
repo="$PWD"
(cd /path/to/bound-worktree && GPK_HEADED=1 GPK_EXTENSION_DIR="$repo/.output/chrome-mv3" node --experimental-strip-types "$repo/e2e/run.ts" all alpha)
```

`all` 默认包含 live、layout 和 theme。仅在用户明确授权对应真实写入时运行 `quick-follow`（发送）、`chain-delete`（创建并删除测试会话）。`all alpha --include-write` 会执行两者。遇到验证码按运行器提示等待用户手动处理，阻塞后停止重试，不绕过身份校验。

## 核对结果

- 优先使用本次终端输出的 `HTML:` 或 `Evidence:` 路径。完整报告在运行目录的 `.gpk-monitor/runs/<时间>/index.html` 和同目录 `report.json`。专项及离线最新结果为 `.gpk-monitor/<模式>-<别名>.json`，离线对应 `fixture-fixture.json`、`modern-modern.json`。核对时间，避免误读历史失败文件。
- 查总状态和各步 `checks`（汇总中为 `reports[].checks`）。区分失败、阻塞、降级和跳过。定位首个异常步骤、原因与实测证据。真机核对账号验证、布局和主题恢复结果、加载次数和限制事件。
- 按要求检查本轮截图能否打开，未采集截图的步骤引用断言结果。给出范围、通过数、耗时、异常与本地报告链接。离线结论限定在样本内。报告可能包含会话内容，保留在本地。
