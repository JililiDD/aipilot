<p align="center">
  <img src="../assets/logo.png" alt="AIPilot logo" width="180">
</p>

<h1 align="center">AIPilot</h1>

<p align="center">
  面向 Coding Agent 的文档驱动、阶段门控产品开发工作流插件。
</p>

<p align="center">
  <img alt="Release 2.15.1" src="https://img.shields.io/badge/release-2.15.1-12B5EA">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0B1537">
  <img alt="Claude Code、Codex 和 Pi" src="https://img.shields.io/badge/agents-Claude%20Code%20%7C%20Codex%20%7C%20Pi-F7B32B">
</p>

<p align="center">
  <a href="../README.md">English</a> | 中文 | <a href="README_ja-JP.md">日本語</a> | <a href="README_es-ES.md">Español</a>
</p>

AIPilot 是一套面向 AI Coding Agent 的专业工作流 Skill 集合，旨在对日常软件开发流程进行自动化与结构化管理。它将产品开发提炼为一个可审查的阶段门控过程：定义需求、作出设计决策、创建可执行计划、编写与实施代码、审查结果，并将已批准的更新合并回项目文档中。用户只需从单一入口启动，AIPilot 便会自动检查项目状态并将任务路由至相应的 Skill。

配合 [ezreview](https://github.com/JililiDD/ezreview)，AIPilot 可将 Markdown 文档渲染为可交互的 HTML 页面供浏览器端审查。你可以在浏览器中直接对特定标题、段落或界面元素添加批注；AIPilot 会将反馈自动应用至 Markdown 源码、刷新 HTML 预览，并持续审查直至批准或拒绝当前版本。拒绝后会停止流程、保留 Markdown 源文件并询问下一步。

## 安装 AIPilot

### Claude Code

```bash
claude plugin marketplace add JililiDD/aipilot
claude plugin install aipilot@aipilot
```

### Codex

```bash
codex plugin marketplace add JililiDD/aipilot
codex plugin add aipilot@aipilot
```

### Pi（1.10 及以上）

```bash
pi install git:github.com/JililiDD/aipilot@v2.15.1
```

安装后重启 Pi 或执行 `/reload`。也可以在目标项目中运行 `pi -e /本地路径/aipilot`，临时加载本地版本。

## 选择 Agent 和模型（可选）

**不需要安装 Pi。** 手动模式（Manual）下，用宿主自带的模型选择功能，例如 Claude Code 的 `/model`；AIPilot 不会按配置自动切换模型。简单模式（Simple）用一个主模型跑完整套流程，未指定时沿用当前宿主。高级模式（Advanced）可为每个阶段单独指定模型，未指定的阶段沿用主模型。三种模式都保留独立评审和原有确认步骤。

| 命令 | 用途 |
|---|---|
| `/aipilot-config` | 选择模式、配置范围和需要的模型。 |
| `/aipilot-config manual` | 关闭自动模型切换，保留已保存的模型配置。 |
| `/aipilot-config simple` | 只使用一个主 Agent，不删除高级配置。 |
| `/aipilot-config advanced` | 恢复各阶段的配置，包括评审和仲裁。 |
| `/aipilot-config status` | 查看生效的配置，不修改设置。 |

**Claude Code** 输入 `/aipilot-config`，启用路由模块时会直接打开表单，不经过模型回合；**Codex** 输入 `$aipilot-config`，快捷命令也用 `$` 开头。先核对表单中的项目路径。最后一页列出当前范围内保留或新选的每个模型，可直接修改思考强度，默认值为已保存的等级。最后一步确认才会保存，中途取消不改变原配置。

宿主会自动启动插件自带的本地 MCP 服务 `aipilot`，通过标准输入输出通信。不用开浏览器、监听网络端口或另开终端。服务和路由脚本需要能在 `PATH` 中找到 Node.js 18+，建议使用仍受支持的 LTS 版本。打开表单和回显结果可能消耗模型额度，翻页、校验和保存由程序完成，不需要逐页询问模型。首次使用后，表单会先显示上次获取的模型列表，同时在后台刷新；保存时用刷新后的列表检查新选项。没有表单工具的宿主（如 Antigravity）由工作流编排器列出选项。

在 Pi 以外，模型来自已登录的 CLI 模型目录，不使用写死的模型清单。Claude Code、Codex 和 Antigravity（`agy`）使用各自的登录凭据。目录可能过期，不代表实时额度。

**切换模型时如何保留上下文：**

- Claude Code 启用插件的路由模块后，编排器只需声明主阶段。下一次请求就在原会话内使用该阶段配置的 Claude 模型，不用等你再发一条消息。阶段切换或本轮结束时撤销覆盖，继续任务时重新声明。Claude Code 有时会沿用本轮原来的思考强度。
- 在 Codex 中，`stage` 工具会核对当前模型和指定的思考强度，一致就留在当前会话，不一致就 Fork 当前会话：阶段模型能看到之前的全部对话，完成后把报告和文件改动交回主会话。也可以直接用 Codex 自带的 `/model` 在原会话切换，上下文完整。
- **实验功能，默认关闭：**在 `$aipilot-config` 中开启 **Codex TUI model switch** 后，Codex 终端界面（TUI）会改为在同一会话内切换，而不是 Fork。当前轮次以一行 `AIPilot →` 结束，随后 AIPilot 用阶段模型自动开启下一轮，并把后续轮次的默认模型和思考强度恢复原样。如果你中断、发送或排队了其他消息，或配置发生变化，AIPilot 会取消切换，不自动重试。该功能使用 Codex 的实验性共享 App Server 接口，首次调用时需要你允许该工具。
- 未启用路由模块的 Claude Code 在同服务商切换时也使用 Fork。
- 分叉会继承之前的对话，但原会话只收到报告和文件改动，不会自动合并子会话的完整对话。实验接口 `codex-session` 仅供外部控制器在自己创建的线程内逐轮切换模型，不会接管你打开的 Codex 窗口。
- 跨服务商或无法取得会话 ID 时，只交接当前任务所需的说明和文档。评审和仲裁始终使用独立上下文。
- 在 Claude Code 和 Codex 中，`judge` 按配置请求模型和思考强度，最多等待 30 分钟。宿主把报告交回开发阶段，自动修复、验证并复审，不再单独询问是否评审。宿主的权限要求和更短的超时限制仍然生效。未配置模型时，使用宿主的独立评审代理。

所选 CLI 按自身权限访问项目。项目设置优先于全局设置，两者都保存在仓库外的 `~/.aipilot/` 下。详见[配置与交接](../skills/workflow-orchestrator/references/agent-routing.md)。

**使用 Pi 时**，原生菜单列出 Pi 本地可用的模型，常用模型排在前面。选择 `Save and use` 立即生效。进入手动模式时，如果当前模型仍是 `aipilot/auto`，请用 Pi 的 `/model` 选择其他模型。高级模式通过 `aipilot/auto` 在同一会话内切换模型。安装 `pi-subagents` 后，带 AIPilot 标记的评审和仲裁使用独立上下文。切换服务商时，新服务商可能收到历史对话、代码和工具输出。

Pi 使用单独的 `~/.pi/agent/aipilot.json` 和受信任项目的 `.pi/aipilot.json`。手动改文件后执行 `/reload`。在 Claude Code、Codex 和 Pi 中，快捷切换默认都作用于当前项目；追加 `--global`（例如 `/aipilot-config manual --global`）可切换全局模式。

## 单一入口启动

你无需手动选择 Skill。`workflow-orchestrator` 会读取当前项目状态，恢复中断的记录，并自动将工作路由至对应阶段的 Skill。

使用 Slash 命令或自然语言 Prompt 启动或恢复工作：

```text
/aipilot 构建一个 TODO 列表应用
```
*或*
```text
/aipilot quick 把设置页标题改为左对齐
```
*或*
```text
使用 AIPilot 构建一个 TODO 列表应用。
```

在 **Codex** 中，从插件列表中选择 AIPilot 或选择 `Aipilot: Workflow Orchestrator` 作为入口（也可以直接用自然语言说明要做极小改动；Codex 不使用 `/aipilot` 斜杠命令）。

AIPilot 会为每个新请求选择三条通道之一：

| 通道 | 什么时候用 | 流程 | 独立审查 | 留下的记录 |
| --- | --- | --- | --- | --- |
| **Quick** | 通过 [`quick-lane.md`](../skills/workflow-orchestrator/references/quick-lane.md) 全部准入条件的极小改动 | 修改 → 验证 | 无 | `docs/aipilot/CHANGELOG.md` 一行 `[quick]` |
| **Standard** | 其他边界清楚的改动 | 需求 →（设计）→ 计划 → 开发 ⇄ 审查 → 合并回写 | 有 | 一个 work-item |
| **Project** | 新产品，或存在必须先验证的部分 | 路线图，然后每个阶段走一次 Standard | 有 | 路线图 + 每阶段一个 work-item |

**Quick 适用于**展示文案、对齐、间距、局部样式、注释、拼写，或一眼可见原因的局部小修；**绝不适用于**业务逻辑、共享组件或全局 token、新页面，以及规格契约变更。`/aipilot quick <请求>`（或在 Codex 中明确要求走快速通道）用于请求 Quick 通道，但不会豁免任何准入条件：显式请求且不满足条件时，AIPilot 会说明不符合哪条、不改文件，并询问走 Standard（推荐）还是缩小范围；自动识别且不满足条件时，直接走 Standard。如果 Quick 验证意外失败，AIPilot 会逐处撤销本次改动（保留你原有的未提交修改）并转入 Standard。

在 Standard 或 Project 中，如果 `design-spec.md` 已覆盖所有相关界面、改动不改变其中内容且没有 `[design]` 待定项，`dev-plan-builder` 会直接写只引用 `D-n` 的 Design 章节，不再进入 `design-spec-builder`。

```mermaid
flowchart LR
    Entry["/aipilot"] --> Orchestrator["workflow-orchestrator"]
    Orchestrator --> Requirement["product-spec-builder"]
    Requirement --> Design["design-spec-builder"]
    Design --> Plan["dev-plan-builder"]
    Plan --> Build["dev-builder"]
    Build --> Review["code-reviewer"]
    Review --> Merge["合并回写"]
    Review -->|审查意见| Build
```

* **智能阶段路由：** 对于无 UI 界面（如后端/CLI）的任务，系统会自动跳过视觉设计阶段（`design-spec-builder`）。发布准备（Release Readiness，`release-builder`）只在你要求时运行，例如打包、部署、公开发布或最终交接之前；它会自动把上次发布以来的 `[quick]` 记录纳入发布说明，并支持纯 quick 发布。
* **人工门控审查：** AIPilot 默认会在阶段边界处暂停，允许你在下一个 Skill 启动前审查当前文档，确保不会将误解的需求转化为错误的实施。

## 选择 AIPilot 停下的频率

对现有项目做 Standard 或 Project 改动时（Quick 不适用），AIPilot 会在开头一次性问完：执行模式、汇报粒度（选 (c) 时不适用）、提交策略（没有 Git 时不问）和测试分级（已有记录时不问）。执行模式在当前会话内有效。

| 模式 | 行为 |
| --- | --- |
| **(a) 每个阶段后停下**（推荐） | AIPilot 在需求、设计（需要时）、计划完成后各停一次，让你审查并确认。计划包含新页面时，仍会在计划阶段问一次是否保留视觉确认停点。 |
| **(b) 只在计划后停一次** | AIPilot 只在计划完成后请你确认一次。 |
| **(c) Goal 模式** | AIPilot 一直运行到结束，中途不提问。它把每个未知项记成假设，最终报告会列出所有假设、推断出的设计和顺带发现的 bug。 |

新产品沿用默认模式 (a)，开头不问这组问题；在新会话里继续已有 work-item 时，开发前仍会确认一次汇报粒度。无论哪种模式，AIPilot 都会直接修复 code review 的意见并重新审查，不会停下来问你。Goal 模式遇到只有你能解决的阻碍时仍会停下，例如需要破坏性操作，或者缺陷无法复现。要一次跑完多个 roadmap 阶段，可以让 AIPilot 做完剩下的所有阶段：它会提议使用 goal 模式，等你确认后才开始。

开头的这组提问包含提交策略（不会被记住，每次改动照常询问；没有 Git 的项目跳过）：

- `manual`（推荐）：AIPilot 从不提交，由你检查并提交工作区。
- `branch`：AIPilot 在 `aipilot/<work-item>` 分支上提交，包括最后的文档更新，由你做 git merge。
- `auto`：每次 code review 通过后，AIPilot 在当前分支上提交。

Quick 改动跳过这组提问，且默认不提交；只有当次请求明确要求提交时才会提交（例如 `/aipilot quick 把设置页标题改为左对齐，并提交`），且只提交本次改动的内容，不会带上你之前未提交的改动。

## 使用 ezreview 进行 HTML 文档审查（可选）

AIPilot 与 [ezreview](https://github.com/JililiDD/ezreview) 结合，为产品规格、设计规格、计划和 UI 原型提供交互式的浏览器审查循环。

1. **零 Token 消耗渲染：** AIPilot 使用 [marked](https://github.com/markedjs/marked) 将 Markdown 源码本地转换为临时 HTML 文件，不消耗任何 API Token。内置的 [Mermaid](https://github.com/mermaid-js/mermaid) 使用离线 ELK 布局绘制流程图，渲染失败时回退 Dagre。Mermaid 仍是唯一图源。每张图可全屏查看、适应宽度或完整视图，也可缩放；退出全屏后再使用 `ezreview` 批注。
2. **浏览器内批注：** `ezreview` 在浏览器中打开页面并提供批注工具，允许你针对具体标题、段落或界面元素附带反馈意见。
3. **自动化更新循环：** AIPilot 直接将反馈更新至 Markdown 源码，回复批注，并重新加载 HTML 预览以进行下一轮审查。
4. **批准、拒绝与清理：** 批准（Approve）会正常结束审查。拒绝（Disapprove）仅否决当前预览：AIPilot 会停止流程、保留 Markdown 或原始视觉产物，并询问你接下来想怎么做；拒绝不会推进工作流，也不会回滚源文件。审查结束后，ezreview 会删除临时 HTML 及其批注历史。

## 各 Skill 职责一览

工作流编排器会根据项目状态自动选择这些 Skill，但在需要时你也可以直接调用任何 Skill。

| Skill | 职责 |
| --- | --- |
| [`workflow-orchestrator`](../skills/workflow-orchestrator/SKILL.md) | 编排工作流阶段、跟踪项目状态、管理确认门控，并合并已批准的工作 |
| [`product-spec-builder`](../skills/product-spec-builder/SKILL.md) | 通过结构化访谈明确需求、作用域、行为、数据边界及验收标准 |
| [`design-spec-builder`](../skills/design-spec-builder/SKILL.md) | 将模糊的视觉方向转化为具体的布局、排版、组件交互及设计决策 |
| [`dev-plan-builder`](../skills/dev-plan-builder/SKILL.md) | 构建包含有序任务、复用策略及验证测试计划的可执行阶段路线图 |
| [`dev-builder`](../skills/dev-builder/SKILL.md) | 实施已批准的计划、收集执行证据，并在测试/构建失败时诊断根因 |
| [`code-reviewer`](../skills/code-reviewer/SKILL.md) | 基于产品规格、设计指南、实施计划及测试证据，在干净上下文中开展代码审查 |
| [`release-builder`](../skills/release-builder/SKILL.md) | 验证打包、权限、隐私合规、发布说明（包含 `[quick]` 记录，支持纯 quick 发布）及部署准备情况 |
| [`note-keeper`](../skills/note-keeper/SKILL.md) | 将架构决策、发现的坑点及项目指南记录至持久化记忆中 |

另有两个命令型 Skill：[`aipilot-config`](../skills/aipilot-config/SKILL.md) 与 [`aipilot-habits`](../skills/aipilot-habits/SKILL.md)，分别用于模型路由配置和个人习惯学习。

## 跨会话保持项目记忆

AIPilot 将持久上下文存储在项目文档中。`workflow-orchestrator` 会在后续会话启动时读取仍然生效的记忆文件。这些文件只保存仍然有效、且规格书中没有写明的内容。

### `memory/decisions.md` 记录影响未来工作的决策

用于记录约束未来实施且未在产品/设计规格中明确的技术或架构选择。例如服务边界、持久化策略、身份验证模型、事务边界或改变产品长期设计方向的决策。

当项目替换某个决策时，旧条目会移入归档，由新条目取代它的位置。

### `memory/lessons.md` 记录约束与坑点

用于记录通过实施、诊断或集成工作发现的事实。例如第三方 API 限制、未公开的 SDK 行为、构建系统陷阱、平台权限要求或未来工作必须遵守的仓库规范。

避免后续会话在另一轮调试中重复踩坑。

### `memory/agent-guideline.md` 记录工作流改进

用于记录关于 AIPilot 应如何计划、提问、暂停、审查或汇报工作的项目专属指令。这些规则会在不改变 AIPilot 全局配置的前提下仅改变当前项目的日常工作流。

如果工作流存在缺陷，告诉 AIPilot 应该改进什么并使其生效。例如：

```text
For this project, always show API contract changes before writing the implementation plan. Remember this as a workflow rule.
```

### `memory/archive.md` 保存不再生效的条目

当新条目取代旧条目，或合并回写时发现规格书已经写明其内容，该条目就会离开上述三个文件。原文会连同日期和原因一起移入 `memory/archive.md`。如果只有一部分仍然有效，这部分会留在原文件中。AIPilot 不会把归档当作指引，只在追溯某个决策，或准备重新采用曾被否决的方案之前才会打开它。

如果两个条目互相矛盾，且无法判断哪个有效，AIPilot 会询问你。对于只是看起来与规格书重复的旧条目，AIPilot 也会先询问你一次，再决定是否归档。

## 让 AIPilot 学习你的习惯（可选）

AIPilot 可以从你在 Pi、Claude Code 和 Codex 里输入的消息中学习你的习惯，三个工具共用同一份。默认是手动模式：在你主动开始学习之前，AIPilot 不会读取你的消息。

- **学什么**：产品应该是什么样、Agent 该怎么和你配合、代码该怎么写。
- **手动模式（默认）**：已有习惯照常生效，只在你主动开始时学习。
- **自动模式**：在 Claude Code 中，会话结束时就学习，不限新消息条数。三个工具还会在会话开始时检查，新消息满 10 条就学习。Pi 在会话中每 10 条消息再检查一次。这个条数可以修改。
- **首次学习**：如果没有指定条数，会读取三个工具中所有项目已保存的会话。
- **怎么学**：模型读取你的新消息，并参考最多 100 条更早的消息，以便发现重复的要求。之后再简短复核一次，去掉只适合某个产品的规则，然后告诉你学到、更新或删除了什么。在 Pi 和自动模式下，学习在后台进行。如果没学完就更换或关闭 Pi 会话，下次会接着学。在 Claude Code 和 Codex 中，**Learn now** 最多等 45 秒就回复，没学完的部分在后台继续。
- **用什么模型学**：你配置的 AIPilot 主模型。在 Claude Code 和 Codex 中，如果主模型属于其他工具、没有设置，或处于 Manual 模式，就用当前工具的默认模型。
- **怎么忘**：你推翻某个偏好后，AIPilot 会更新或删除对应的习惯。只要还在已删除清单中，删除的习惯就可以恢复。
- **在哪生效**：所有新会话（无论是否使用 AIPilot 工作流）以及 AIPilot 的评审。当前要求和项目规则始终优先。习惯不能代替你的授权，也不能降低质量要求。

在 Pi 或 Claude Code 中输入 `/aipilot-habits`，在 Codex 中输入 `$aipilot-habits`。这个命令没有参数，所有操作都在菜单里：

| 菜单 | 作用 |
|---|---|
| View all habits and reasons | 按类别显示全部习惯和学习原因。 |
| Delete a habit | 选一条习惯，查看原因后确认删除。 |
| Restore a deleted habit | 选一条已删除的习惯，确认恢复。 |
| Learn now | 从新消息、最近 50/100/300 条、全部消息或自定义条数中学习。 |
| Settings | 修改模式和下面的上限。 |

| 设置 | 默认 | 选项 |
|---|---|---|
| 模式 | Manual | Automatic、Manual、Off |
| 自动学习所需的新消息条数 | 10 | 10、20、30、50 |
| 生效习惯的上限 | 30 | 30、50、100 |
| 保留的已删除习惯上限 | 50 | 20、50、100 |

- **Off** 会停止学习和应用，保留已有习惯。关闭期间的消息永远不会用于学习。
- 如果清单已满，新习惯放不下，AIPilot 会提示你。请删除一条习惯，或调高上限。
- 清单越长，每个会话增加的内容越多。清单短时，Agent 更容易遵守。
- 启用 Claude Code mod 后，菜单直接打开，不消耗模型回合。在不能显示表单的环境（例如 print 模式）中，命令只显示习惯。

**Codex**：插件 hook 需要你信任后才会运行。打开 `/hooks`，信任 AIPilot 的 `SessionStart` hook。更新插件后可能需要重新确认。

Claude Code 和 Codex 需要 `PATH` 中有 Node.js 18+。习惯保存在项目之外的 `~/.aipilot/habits.json`。模型会收到哪些数据，见[隐私政策](../PRIVACY.md)。

## 选择 AIPilot 项目文档的存储位置

首次运行 AIPilot 时会初始化项目并询问文档存储路径。接受 `docs/aipilot/` 保存在项目内部，或指定任何自定义目录。

自定义目录可以位于仓库内部或外部。对于外部文档根目录，AIPilot 可以创建一个以项目命名的子文件夹，以便多个项目共享一个父目录。外部文档不会随 Git 分支或仓库克隆移动，因此请仅在确有必要时选择该选项。

AIPilot 会将解析后的位置写入项目根目录的 `AGENTS.md` 中的 `## AIPilot` 标题下。后续会话会在打开项目状态前读取该指针。默认布局为：

```text
docs/aipilot/
├── product-spec.md
├── design-spec.md
├── architecture.md       # 绘制第一批架构视图时生成
├── dev-phase-plan.md
├── CHANGELOG.md          # 合并回写记录、[quick] 记录和发布标记
├── BACKLOG.md            # 可选的待办想法，经你确认后创建
├── memory/               # 记录第一条记忆时生成
│   ├── decisions.md
│   ├── lessons.md
│   ├── agent-guideline.md
│   └── archive.md        # 首个条目失效时生成
├── design-assets/
└── work-items/
    ├── 2026-07-02-1432-cancel-running-jobs.md   # 每个进行中的工作项一个文件
    └── merged/
```

主规格书描述已批准的产品状态。活动工作项拥有挂起的 Requirement、Design、Plan 及 Execution Record，直至审查结束。合并回写会就地更新主规格书（直接改写变更的条目、删除已移除的行为，避免文档越堆越长），同时在 `CHANGELOG.md` 记下历史并将已完成的工作项移动至 `work-items/merged/`。如果另一个工作项的任务已全部完成但尚未合并回写，AIPilot 会提醒你完成合并回写或放弃它。

冷启动会创建 `work-items/`、`work-items/merged/` 以及 `design-assets/`。`memory/` 目录保持延迟创建：记录第一条记忆的 Skill 会随对应的 Markdown 文件及必需标题一并创建它。

## 第三方软件

AIPilot 内置三个开源组件，用于离线文档审查：

- [ezreview](https://github.com/JililiDD/ezreview) `1.0.1` 打开可审查的 HTML，返回锚定到元素的批注，并支持拒绝当前版本
- [marked](https://github.com/markedjs/marked) `18.0.6` 无需运行下载即可渲染 Markdown
- [mermaid](https://github.com/mermaid-js/mermaid) `12.2.0` 使用内置 ELK 布局绘制图；`elkjs` 另按 EPL-2.0 授权

参阅 [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) 获取源码与许可证详情。
