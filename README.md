<!-- 状态: active
创建: 2026-11-13
最后更新: 2026-12-14
关联: docs/layouts/agents-order.md, docs/operations/restore-layout.md
-->
# HerdrCLI

HerdrCLI 为 [Herdr 桌面端](https://herdr.dev/) 提供 `agents-order` 多 Agent 工作区布局。你可以从同一棵侧栏树切换项目和终端，查看哪些 Agent 需要回应。

![工作区和 Agent 侧栏示意，使用示例数据](docs/images/agents-order-preview.png)

## 快速开始

在 macOS 上安装并打开 Herdr，确认终端可运行 `herdr-app`、`git` 和 `rsync`。已有自定义配置时，先按[安装与恢复说明](docs/operations/restore-layout.md)备份。

触控板离手辅助程序使用 Xcode Command Line Tools 提供的 clang 编译。

侧栏读取任务历史、校验待办来源会话时需要 Node.js（`node`），读取 Codex 子会话时需要 Python 3（`python3`）。

```bash
git clone https://github.com/djejjd/HerdrCLI.git
cd HerdrCLI
mkdir -p ~/.config/herdr-app/{mods,layouts}
rsync -a mods/{agents-order,agents-order-chrome,compact-spaces,pane-grid,native-status,session-footer,magpie-status} ~/.config/herdr-app/mods/
clang -Wall -Werror mods/agents-order/touch-lift.c -framework ApplicationServices -framework CoreFoundation -o ~/.config/herdr-app/mods/agents-order/touch-lift
rsync -a layouts/agents-order.json ~/.config/herdr-app/layouts/
herdr-app do layout.switch --name agents-order
herdr-app status
```

切换后，侧栏会按工作区列出 Agent。`herdr-app status` 应显示布局 `agents-order` 和空的 `errors` 列表。

## 可选的 Herdr 父子对话

已有 Herdr 本地 Codex 模板（`command` 使用绝对路径）时，确认 `hc`、支持 `--no-daemon` 的 Codex、Node.js 24 和 Python 3 可用。运行 `python3 scripts/dev/install-herdr-agents.py` 安装服务和启动入口。脚本会打印版本目录与模板备份位置。

如需主管优先处理，安装时加 `--supervisor-first`。此选项允许主管直接调用 `dispatch`、`message`、`decide`，允许子方直接调用 `message`、`report`。子方遇到阻塞时先说明原因和影响，主管在已有授权范围内处理。Shell、文件、网络及其他 MCP 保留原审批。重新运行不带选项的安装命令可取消这组预授权。已有会话需重开。

使用 Herdr 的 `codex` 模板，或在 Herdr 的交互式 zsh 启动文件末尾加载 `source ~/.config/herdr-app/mods/native-status/shell.zsh` 后新开终端。已加载该脚本的用户无需重复添加。使用 `herdr_agents.status` 确认工具可用。派工后核对 `parent` 为当前终端且 `directChild=true`。在侧栏选择子节点即可对话。`accept` 结束任务，在线的同一父子仍可通过 `message` 交流。

## 主要功能

- 在侧栏折叠工作区、拖动排序或重命名，点击 Agent 即可切换到对应终端。
- 从 Agent 行尾查看需要授权或回应的提示。
- 可选的 [Magpie](https://usemagpie.ai/) 集成显示当前会话可匹配的模型额度，需要 Node.js 20+ 和本机运行的 Magpie。

布局区域和依赖见[布局说明](docs/layouts/agents-order.md)。

## 贡献与许可

反馈问题请附 Herdr 版本和复现步骤，提交改动前可运行 `npm test`。[Issues](https://github.com/djejjd/HerdrCLI/issues) · [MIT License](LICENSE)
