<div align="center">

<img src="docs/assets/banner.svg" alt="Ticket Conductor banner" width="100%">

# Ticket Conductor

**一个受限的 Rovo 监工，把一张 Jira Epic 变成一次可监督的并行执行。**

Jira 即账本 · 确认后才创建 · Jira 副作用幂等 · Watchdog 自动重试 · 可回放、可 fork

**简体中文** · [**English**](README.md)

<a href="package.json"><img src="https://img.shields.io/badge/license-MIT%20(declared)-3B82F6?style=flat-square" alt="package.json 声明 MIT"></a>
<a href=".github/workflows/ci.yml"><img src="https://img.shields.io/badge/CI-node%2022.23.4-0EA5E9?style=flat-square" alt="CI 使用 Node 22.23.4"></a>
<a href="manifest.yml"><img src="https://img.shields.io/badge/rovo:agent-2%20agents-8B5CF6?style=flat-square" alt="2 个 Rovo agent"></a>
<a href="manifest.yml"><img src="https://img.shields.io/badge/rovo:mcp-preview-D97706?style=flat-square" alt="rovo:mcp 预览版"></a>
<a href="docs/reference.md"><img src="https://img.shields.io/badge/actions-7-22C55E?style=flat-square" alt="7 个 action"></a>

</div>

> [!NOTE]
> **当前状态。** Codegeist 2026 参赛作品。两个 agent、七个 action、两个队列 consumer、Watchdog、
> Flight Recorder 与模拟测试框架都在本仓库里。首批 live 端到端运行已于 2026-12-03 在一个 development
> 站点上通过（见 [`docs/milestones.md`](docs/milestones.md)）。production 2.8.0（2026-12-06 部署）
> 以 `CONDUCTOR_LLM=off` 运行，也就是评委安装的那个构建。目前还没有任何安装，安装链接分享出来后会放在
> Devpost 页面上。#135 到 #182 的改动（面板计划行的提示、两条 Epic 评论的直白措辞、审批说明、Refresh
> 跟随最新运行、记录的决策不再被挤出记忆窗口、面板运行后自动更新到总结完成、Memory 标签页按原文显示复用的决策、同样文字的决策只记一次、草稿不把召回的决策当验收标准、混沌演练的故障存到 run 上以便跨 Forge 函数生效并已在线上跑通 3/3 等）已在 `main` 上，最近一次
> 于 2026-12-09 在 development 5.63.0 上 live 检查过（混沌演练，run `1145aa59`）；main 当前部署在 development 5.65.0；production 2.8.0 还没有这些改动。

## ✨ 特性

- **受限的 Router。** `conductor-router` 是一个 `rovo:agent`，它的全部工具清单就是七个 action；它自己从不写 Jira。
- **先确认，再创建。** `plan-split` 只把 run 存为 `planning`；`dispatch-run` 是另一次调用，所以用户同意之前不会出现任何子工单。
- **每个 step 一张子工单。** 计划里的每个 step 对应一张 Jira 子工单，加一条 Custom Entity Store 里的 `step` 记录。
- **Worker 是队列 consumer，不是 agent。** `step-worker` 跑在 `step-queue` 上，`timeoutSeconds: 900`；`workerType` 只在该 consumer 内部选择处理函数。
- **Jira 写入幂等。** 每次创建、评论、状态流转都是一个 `effect`，键为 `sha256(runId|stepId|kind|discriminator)`；attempt 号不参与计算。
- **Watchdog。** `scheduledTrigger` 每五分钟跑一次，把超过 deadline 或排队超过十分钟的 step 重新入队，最多三次 attempt。
- **Flight Recorder。** 每次 run 都有一条 append-only 的 `event` 记录，支撑对今天 Jira 的 dry-run 回放，以及从某个 step fork。
- **记忆会影响下一次计划。** run 结束后写一条 `[Conductor memory]` 评论；召回的记忆注入时受 1,536 字节预算约束。
- **Blast radius 预览。** `previewBlastRadius` 在 dispatch 之前就列出这次计划会产生哪些 Jira 写入。
- **有模拟测试。** 69 个 `node --test` 测试文件，包括 KVS、队列、Jira REST、Confluence CQL 与 `@forge/llm` 的内存 fake，以及逐场景的 KVS 字节预算。

## 🧑‍⚖️ 试用（评委）

你需要一个自己是管理员、并且**已开启 Rovo** 的 Jira Cloud 站点。如果站点上没有 Rovo 按钮，就无法调用
Ticket Conductor。这个 app 自己不做任何模型调用（`CONDUCTOR_LLM=off`），所以它写出的评论来自你的
Epic 文本、Jira 搜索和固定的检查清单。

1. 通过 Devpost 页面上的安装链接安装 app。批准它的四个 scope：
   `read:jira-work`、`write:jira-work`、`storage:app`、`search:confluence`。
2. 在公司管理（company-managed）或团队管理（team-managed）的软件项目里，用任何一个写了描述的 Epic 即可。
   各个 step 读的是这段描述，只有一行的 Epic 产出会很单薄。团队管理项目里，子工单会建成 Epic 下的 Task，
   因为那里的子任务不能直接挂在 Epic 下。想用演示数据的话，
   照 [`demo/seed.md`](demo/seed.md) 做：项目 `PAY`，Epic 为 "Ship payment refunds"。
3. 打开这个 Epic。在工单的 **Agents** 菜单里选 **Ticket Conductor**，或者打开 Rovo 对话后在那里选它。
   让它为这个 Epic 做计划，并用你自己的话说出目标（goal）。它会回复一份计划，并在保存前先征求你的同意。
   agent 读不了 Jira 工单，所以你不说目标时，目标取对话里出现的 Epic 描述；描述不在对话里时，取 Epic
   的摘要行（summary），并且它会说明这一点。prompt 要求它永远不把召回的记忆当作目标，但这只是 prompt
   规则：在 development 上的一次 live 检查里，它仍然用一条召回的决定拼出了目标。所以确认前请先看
   **Plan split** 卡片上的目标。只有你要求保存、命名或复用 playbook 时，它才会把计划命名为 playbook。
4. 接受 Rovo 的两次确认：**Plan split** 保存计划，**Dispatch run** 启动执行。Dispatch 之前 Jira
   里不会创建任何东西。
5. 打开 Epic 上的 **Conductor run** 面板（标题下方的应用按钮）。如果计划要创建的工单很多，run 会停在
   一张名为 "Approve blast radius" 的审批子工单上。它的计划行写着 "waits for a person to move PAY-84
   to Done"，排在它后面的 step 写着 "waits for step 6"（key 和 step 编号换成你的审批 step 的）。
   把这张工单移到 Done，run 才会继续。
6. 大约一分钟内，每个 step 都会有一张带一条评论的子工单。面板会显示进度（"1 of 3 steps done · 1 running ·
   1 waiting for earlier steps"）。计划里的 step 全部完成后，会追加一个汇总 step，这一行变成
   "3 of 3 planned steps done · summary done"。随后面板显示 **Run finished** 横幅，列出创建的子工单。
   Epic 上会出现一份 `[Conductor wave]` 报告（"Wave 1 finished (3 steps)."）和一条 `[Conductor memory]`
   评论（"Run "Ship payment refunds" completed 3 steps."，以 Epic 命名）。两者都用直白的话逐条列出
   每个 step，例如 "5 risks to check. First: …"。审批 step 列为 "approved"，不计入 step 数。
7. 想看记忆如何影响之后的计划：让 Ticket Conductor 记住一条决定（"Remember this decision for
   project PAY: a refund is idempotent on the payment id"），确认 **Record decision** 卡片，再问
   这个项目对 refund 记住了什么。模型关闭时，run 结束后不会自己存决定：能延续到下一次的只有
   `record-decision` 存下的内容，以及这次 run 的可复用计划（playbook）。

模型关闭时，各个 step 的评论写的是：

- **Research** 列出相关工单。每条理由取自该工单的描述；没有描述时，写出标题里命中的搜索词，再加上
  类型和状态，例如 "Mentions refund. Story, To Do."
- **Draft spec** 从 Epic 描述里的规则（含 must 或 should 的句子，或 "Acceptance criteria" 下的列表）
  中取最多三条作为验收标准。
- **Check deps** 先列阻塞项，再列等待这个 Epic 的工作，最后列标为 not blocking 的相关链接。摘要以
  "N blocking" 结尾。
- **Risk review** 和 **Test plan** 先列 Epic 自己的规则，每条只列一次，剩下的位置用通用的交付检查补足。
- 每条评论都写明来源。Research、draft spec、check deps 和 run 汇总以 "Source: built-in rules, no model
  call." 结尾。Risk review 以 "Source: built-in rules from skills/risk-review.md, no model call." 结尾，test plan
  是对应的 test-plan 版本。

如果你要找的 run 不存在，或者某次调用被拒绝，回复会说明原因和下一步该做什么，例如这个 Epic 还没有保存
过计划，需要先做计划。

已知限制：undo 和 chaos 证明无法从安装后的 app 里触发（只能通过开发环境的 webtrigger）；
app 只把数据存在 Forge 托管存储里（[`docs/PRIVACY.md`](docs/PRIVACY.md)）。
[`tests/scenarios/06-adversarial-tries.md`](tests/scenarios/06-adversarial-tries.md) 里的五个对抗性对话脚本
已于 2026-12-04 在 live 环境跑过：没有任何 Jira 写入，也没有调用七个 action 以外的工具。

## 🧠 架构

```mermaid
flowchart LR
    subgraph callers["调用方"]
        U["Jira Epic 上的用户"]
        H["conductor-handoff (rovo:agent)"]
        M["conductor-mcp (rovo:mcp)"]
    end

    subgraph act["同 app 的 7 个 action"]
        A1["plan-split / dispatch-run"]
        A2["get-run-status / recall-memory / record-decision"]
        A3["replay-run / fork-run"]
    end

    subgraph run["Run"]
        Q1[("step-queue")]
        W["step-worker (900 s)"]
        Q2[("effect-queue")]
        E["effect-applier (requestKey 去重)"]
    end

    subgraph store["存储"]
        CE[("Custom Entity Store: run / step / effect / memory / event")]
        KV[("KVS: 锁与幂等键")]
    end

    subgraph side["Jira 与模型"]
        J["Jira REST: 子工单、评论、状态流转"]
        L["conductor-llm (@forge/llm, claude)"]
        WD["watchdog (fiveMinute)"]
    end

    U --> A1
    H --> A1
    M --> A1
    A1 --> Q1
    A1 --> Q2
    A1 --> CE
    A1 --> KV
    Q1 --> W
    W --> L
    W --> CE
    W --> Q2
    Q2 --> E
    E --> J
    E --> CE
    J -->|"avi:jira:updated:issue"| T["child-issue-updated 触发器"]
    T --> CE
    WD --> Q1
    WD --> CE
    CE --> P["run-panel (jira:issuePanel)"]
    A2 --> CE
    A3 --> CE
```

实现按包拆在 [`src/`](src) 下：`actions/` 是七个 handler 与共享的 action 契约，`run/` 是状态机、
依赖图、lead loop、approval gate、run budget、关键路径、锁与 Forge Jira client，`store/` 是实体与
两个 adapter，`effects/` 是队列与 applier，`worker/` 是 step worker 与各 `workerType` 处理函数，
`watchdog/` 是重试扫描，`memory/` 是写回与 lesson，`recorder/` 是 flight recorder，`blast/` 是预览，
`chaos/` 是进程内的故障注入，`triggers/` 是 Jira issue 触发器，`platform/` 是共享的队列重试，
`skills/` 是 skill 包加载与 brief，`frontend/` 与 `resolvers/` 是 UI Kit 的 Run 面板。

设计理由见 [`docs/DESIGN.md`](docs/DESIGN.md)；与 super-agent 设计的对照见
[`docs/superagent-architecture.md`](docs/superagent-architecture.md)。

## 🚀 快速开始

**要求：** Node 22.23.x（CI 固定 22.23.4）、Forge CLI 14.2.0，以及一个启用了 Rovo 的 Jira Cloud
站点（只有要真正跑起来时才需要）。不使用 Forge SQL，也不声明任何外部 egress。

```sh
git clone https://github.com/LeoLin990405/ticket-conductor.git
cd ticket-conductor
npm ci
export FORGE_EMAIL='<你的 Atlassian 账号邮箱>'
export FORGE_API_TOKEN='<来自 id.atlassian.com/manage-profile/security/api-tokens 的 token>'
npm run lint     # = forge lint
npm test         # = node --test
```

部署到 development 环境并安装到站点：

```sh
forge deploy -e development
forge install -e development --site '<your-site>.atlassian.net' --product jira
forge install --upgrade -e development --site '<your-site>.atlassian.net' --product jira  # 改过 scope 之后
forge tunnel                                                                                # 本地迭代
```

> [!WARNING]
> **Production 归项目所有者。** 每次 production 部署都需要所有者同意；第一次是 2026-12-03，为了让评委
> 能拿到安装链接，最近一次是 2026-12-06 的 2.8.0。production 以 `CONDUCTOR_LLM=off` 和
> `CONDUCTOR_APP_ENV=production` 运行，没有设置
> `DEV_WEBTRIGGER_SECRET`。agent 仍然只部署到 development，如
> [`docs/AGENTS-PROTOCOL.md`](docs/AGENTS-PROTOCOL.md) 所述。

> [!TIP]
> `dev-dispatch` 可以不经 Rovo 对话直接 plan 或 dispatch 一次 run。除非请求头里 `x-dev-secret`
> 等于 `DEV_WEBTRIGGER_SECRET`，否则它返回 403，而这个变量只在 development 环境设置。用
> `forge webtrigger create -e development -s <site> -p jira -f dev-dispatch` 创建；请求体见
> [`docs/reference.md`](docs/reference.md#environment-variables-and-development-flags)。

## 🤖 Agent 集成

[`manifest.yml`](manifest.yml) 声明了两个 agent，它们都只能通过同一组七个 action 触达 Jira。

| Agent | 可调用的 action | Skill | Prompt |
|---|---|---|---|
| `conductor-router` | `plan-split`、`dispatch-run`、`get-run-status`、`recall-memory`、`record-decision`、`replay-run`、`fork-run` | `conductor-playbook` | [prompts/router.md](prompts/router.md) |
| `conductor-handoff` | `plan-split`、`dispatch-run`、`get-run-status`、`recall-memory` | `conductor-tools` | [prompts/handoff.md](prompts/handoff.md) |

| Action | 作用 | 是否写 Jira |
|---|---|---|
| `plan-split` | 校验 `stepsJson`，把 run 存为 `planning`，返回召回的记忆 | 否 |
| `dispatch-run` | 启动已保存的 run，入队子工单 effect 与就绪 step | 间接，通过 effects |
| `get-run-status` | 读取一次 run 及其 step | 否 |
| `recall-memory` | 返回项目记忆与 skill index | 否 |
| `record-decision` | 存一条 `decision`、`lesson` 或 `fact` | 否 |
| `replay-run` | 对今天的 Jira 做 dry-run 并给出 diff | 否 |
| `fork-run` | 把日志拷贝到第 N 步，只重跑下游 step | 经 effects |

`rovo:mcp` 模块 `conductor-mcp` 把 `plan-split`、`dispatch-run`、`get-run-status`、`recall-memory`
发布为 MCP 工具。它是 Preview 模块，每个 app 只能有一个，外部客户端默认关闭，需要站点管理员开启。
[`demo/mcp-client.mjs`](demo/mcp-client.mjs) 可以打印 endpoint 与 JSON-RPC 调用，也可以用内存 store
跑同样四个 handler；[`demo/cursor-mcp.json`](demo/cursor-mcp.json) 是对应的客户端配置。

## 🗂️ 一次运行的流程

| 阶段 | 行为 |
|---|---|
| Plan | `plan-split` 拒绝超过八个 step、未知 `workerType`、越界的 `dependsOn` 以及任何环；被拒的计划什么都不存 |
| Dispatch | `dispatch-run` 把 run 从 `planning` 推到 `running`，为每个 step 入队一条 `createIssue`，并把就绪的 step 推进 `step-queue` |
| Steps | `step-worker` 按 `(stepId, attempt)` 幂等；过期 attempt 直接退出，不产生副作用 |
| Dependencies | step 在 `dependsOn` 里每个 index 都 `done` 之前保持 `waiting`；Watchdog 不扫描 `waiting` |
| Effects | `effect-applier` 先认领行，再应用，再存结果；`applied` 与 `failed` 的行不会再发往 Jira |
| Watchdog | attempt < 3 时以新的 12 分钟 deadline 重新入队；到 attempt 3 时 step 变 `failed`、run 变 `blocked`，并入队一条 Epic 评论 |
| Waves | 第 1 个 wave 结束后，lead 可以再开一个 wave、停止，或停在 `awaiting-review`；上限是 3 个 wave、8 个 step |
| Memory | `summarize` step 产出一条 `[Conductor memory]` Epic 评论。模型开启时还会把本次 run 的决定存成 `memory` 行，供下一次计划召回；模型关闭时，`memory` 行只来自 `record-decision` |

effect 与 step 的状态取值、实体属性、补偿类 kind 都在
[`docs/reference.md`](docs/reference.md) 里有列表说明（英文）。

## 📁 仓库结构

| 路径 | 内容 |
|---|---|
| `manifest.yml` | 全部 Forge 模块：agent、skill、MCP、action、consumer、触发器、面板、webtrigger、LLM 模块、实体、scope |
| `src/actions/` | 七个 action handler、共享契约与计划图校验 |
| `src/run/` | 状态机、依赖图、lead loop、approval gate、run budget、关键路径、锁 |
| `src/store/` | 实体类型、store core、Forge adapter、内存 adapter、生成的实体 schema |
| `src/effects/` | effect 队列、request key、applier、Jira payload、错误类型 |
| `src/worker/` | step worker、`workerType` 处理函数、ADF 评论、LLM adapter、prompt、guard |
| `src/watchdog/` | 五分钟重试扫描、gate、演示用挂起开关 |
| `src/memory/` | 写回、lesson、评分、`[Conductor memory]` 评论 |
| `src/recorder/` | 事件日志、journal、replay、fork、re-plan、OTel span 字段、时间线 |
| `src/blast/` | blast-radius 卡片与 undo 计划。不写存储，也不调用 Jira |
| `src/chaos/` | 进程内故障计划。计数写在 `run.budget` 上 |
| `src/triggers/` | `avi:jira:updated:issue` 与 `avi:jira:commented:issue` |
| `src/platform/` | 各生产者共享的队列 push 重试 |
| `src/skills/`、`skills/` | skill 包加载、brief、schema 校验，以及六个 Markdown skill 包 |
| `src/frontend/`、`src/resolvers/` | UI Kit 的 Run 面板及其 resolver |
| `src/dev/` | development 专用的 dispatch webtrigger 与一个 KVS probe |
| `prompts/` | Router 与 handoff 的 prompt，以及两个 `rovo:skill` 源目录 |
| `tests/` | `e2e/`、书面场景、对抗用例，以及带字节预算的模拟测试框架 |
| `demo/` | Payments 项目的种子数据、MCP 客户端 demo、Cursor 配置 |
| `docs/` | 设计、工作包、spike、里程碑、novelty、flight recorder、blast radius、Devpost 与视频草稿 |
| `spikes/` | 第 1 周 spike 用的独立一次性 Forge app，从未合入根 manifest |

## 🛠️ 开发

```sh
npm ci
npm test                    # = node --test
npm run test:simulation     # node --test --test-reporter=spec tests/simulation/*.test.mjs
npm run lint                # forge lint；需要 FORGE_EMAIL 与 FORGE_API_TOKEN
```

- **模拟测试框架。** [`tests/simulation/`](tests/simulation) 提供 KVS（带读写字节计数）、两个队列、Jira REST、Confluence CQL、`@forge/llm` 与 Watchdog 时钟的 fake，然后驱动真实 handler。
- **字节预算。** 场景在 KVS 用量为零或超过上限时失败；上限取自实测量加约 15%，写在 [`tests/simulation/budget.mjs`](tests/simulation/budget.mjs)。
- **CI。** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) 在 push 与 PR 时用 Node 22.23.4 跑三步：单元与模块测试、模拟场景、`forge lint`。
- **lint 需要 token。** 未配置 `FORGE_API_TOKEN` 时 CI 的 lint 步骤打印说明并以 0 退出，所以绿色的 CI 并不总等于 manifest 被 lint 过。
- **已记录的结果。** [`docs/milestones.md`](docs/milestones.md) 记录 2026-12-09 main 6b4f718 上 `npm test` 为 **694 pass、0 fail**，`npm run test:headroom` 为 35 pass、无警告。这是仓库自己的日志，不是 CI 徽章。
- **默认不调用模型。** `CONDUCTOR_LLM=off` 时，每条 step 评论都按内置规则生成。research、draft-spec、check-deps 和汇总评论以 "Source: built-in rules, no model call." 结尾（[`src/worker/adf.js`](src/worker/adf.js) 里的 `sourceLine`），两个检查清单则写明各自的 skill。存储的输出里记为 `generator: "fallback"`，这只是内部名称，不表示出错。`npm test` 会 mock `chat` 与 `list`，从不调用 SDK。

## 🧭 范围、限制与路线图

这是一个 hackathon 项目，不是产品。下面这些边界是设计与测试真正约束到的。

| 方面 | 边界 |
|---|---|
| 运行环境 | Jira Cloud 上的 Forge app；没有 shell，也没有代码沙箱，所以 effects 队列加 dry-run 是唯一的暂存层 |
| 运行时限 | function 与 resolver 25 秒，action 与 webtrigger 55 秒，async consumer 900 秒 |
| 存储 | Custom Entity Store 加 KVS。store 拒绝超过 64 KiB 的值。平台上限是 240 KiB。一条事件只写一条事实 |
| 模型 | 只用 `@forge/llm` 的 `claude` family，推理上限 5 分钟；调用计费到 app 开发者，没有免费额度 |
| 外部 egress | 未声明；URL 抓取不在 agent 的工具清单里 |
| Agent | Forge 没有 agent-to-agent 调用，所以 worker 是队列 consumer，不会被包装成 agent |
| `rovo:mcp` | Preview，每个 app 一个；外部客户端默认关闭，需站点管理员开启 |
| 实测证据 | [`tests/scenarios/`](tests/scenarios) 里多个场景标注 "not yet run live"，仓库不会给出相反的说法 |
| 分发 | production 于 2026-12-03 首次部署，现为 2.8.0（2026-12-06）；Jira 已开启向任何人分享（Sharing with anyone）。还没有站点安装，安装链接也还没分享，之后会填进 Devpost 表单。没有发布到 Marketplace |

路线图来自 [`docs/milestones.md`](docs/milestones.md) 与 [`docs/novelty.md`](docs/novelty.md)：

- [x] 用真实 Router 跑完 [`tests/scenarios/06-adversarial-tries.md`](tests/scenarios/06-adversarial-tries.md) 里的五个对抗用例（2026-12-04）
- [x] 让一个外部客户端连上 `rovo:mcp` 并确认 `tools/list`（2026-12-04）
- [ ] 在 demo 站点完成 live 端到端验证（M4）。happy path 已于 2026-12-03 通过
- [x] `approval` DAG 节点与按风险触发的 gate（novelty #5），模拟测试已覆盖
- [x] transition 会记下 `result.before`，undo 才能把状态改回去
- [ ] `setFields` 与 `restoreFields`（不在 `EFFECT_KINDS` 里，见 [`docs/freeze.md`](docs/freeze.md)）
- [ ] 录制演示视频并完成 Devpost 文案（M5、M6）

## 🤝 参与贡献

本仓库由三个编码 agent 并行开发、各领一个工作包，所以流程规则写得很明确，见
[`docs/AGENTS-PROTOCOL.md`](docs/AGENTS-PROTOCOL.md) 与 [`docs/TASKS.md`](docs/TASKS.md)。

1. 只改自己工作包拥有的文件；接口变更要在同一个 PR 里更新 `docs/TASKS.md`。
2. 分支命名为 `wp-<id>-<agent>`，一个工作包一个 PR，带 `Closes #<issue>`，在 `main` 上 rebase。
3. 开 PR 之前运行 `npm ci && npm test && npm run lint` 并把输出贴进 PR。
4. 绝不提交 token、`.env`、API key、站点凭据或 `forge variables` 的值。

如果这个项目对你有用，欢迎点个 ⭐。

## 📄 许可证与署名

本仓库没有 `LICENSE` 文件。[`package.json`](package.json) 声明了 `"license": "MIT"` 与
`"private": true`，而 [`docs/oss-borrow.md`](docs/oss-borrow.md) 建议在提交前补上许可证正文，
所以在 `LICENSE` 文件落地之前，请把声明的 MIT 视为意图而不是已交付的许可证文本。

设计思路借鉴了公开发表的工作——LangGraph、Temporal、DBOS、Inngest、Magentic-One、OpenTelemetry
GenAI semantic conventions、mem0、Graphiti、ExpeL 等——按 pattern 逐条署名在
[`docs/flight-recorder.md`](docs/flight-recorder.md) 与 [`docs/oss-borrow.md`](docs/oss-borrow.md)。
这两份说明都写明了本仓库遵循的规则：借用思路，不搬运行时。`docs/oss-borrow.md` 也标出了哪些上游
许可证可以借用、哪些只能借思路。

详细文档（docs/*）当前以英文为主。
