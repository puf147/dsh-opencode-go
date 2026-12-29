# @puf147/dsh-opencode-go

DSH 的 OpenCode GO 工具：**额度面板 + delta 模型路由**。输入框下方、**上下文占用计（ContextMeter）的右侧**常驻一条 22px 高的文本条，并排显示 **5 小时 / 1 周 / 每月** 三个窗口的百分比；鼠标悬停或点击会向上展开详情，面板里是三行额度、条形、剩余比例、重置时间以及本次刷新时间，并可手动刷新。平时每 60 秒自动刷新一次。它和原有的「活动 / 用量 / 上下文」统计一样是**无边框、无背景、无阴影**的 tertiary 文本条，只使用 DSH 的主题 token。插件还会把 DSH 内置目录没有的新模型接成独立的 `opencode-go-live` 路由。

## 显示内容

```
● GO   5h 1%      1周 31%      每月 41%
```

展开后的面板（示意）：

```
OpenCode GO                         ⟳
5 小时滚动窗口                     1%
▏
剩余 99%                    18:00 重置
每周窗口                          31%
▓▓▓
剩余 69%                    周一 08:00 重置
每月额度                          41%
▓▓▓▓
剩余 59%                  12/23 16:50 重置
刷新于 17:40
```

- 数值是网关返回的**使用**百分比；条形按使用比例填充，满格表示该窗口已用完。面板每行同时给出剩余比例和重置时间。
- 颜色按使用比例变化：低于 50% 为绿色，50–79% 为琥珀色，80% 及以上为红色。
- 自动刷新间隔默认 60 秒，页面隐藏时暂停，重新可见且数据过期时立即补一次；面板内的刷新按钮会绕过宿主缓存直接请求网关。
- 读取失败时保留上一次成功的数据，圆点变红、数值变淡，展开面板可看到原因。
- 完全没有配置凭据时，横条收成「GO 未配置」，点击仍可展开查看错误并刷新。

## 数据从哪来

OpenCode GO 在推理网关上同时提供额度接口：

```
GET {baseURL}/v1/usage
Authorization: Bearer <OPENCODE_GO_API_KEY>
```

浏览器不接触 API key：宿主读取凭据、请求网关、把三个窗口归一化后返回给面板。GET 请求在宿主侧缓存约半个刷新周期，多个标签页不会重复打网关；POST（手动刷新）不读缓存。

## 动态 delta 模型

除了额度，宿主还会读同一个网关的实时模型目录：

```
GET {baseURL}/v1/models
Authorization: Bearer <OPENCODE_GO_API_KEY>
```

它把实时返回的 chat 模型与 DSH 内置 `opencode-go` 目录做差集，**只把内置目录没有的模型**注册到一条独立路由 `opencode-go-live`。

- 已内置的模型完全不经过新路由，原 provider 的代码、配置和请求都不变
- 新模型使用同一套 pi-ai 协议实现和同一个 `withOpenCodeSessionHeader` 包装器，请求仍然由 pi-ai 编码
- 插件启动时拉一次，之后每 6 小时刷新一次；`GET/POST /dsh-opencode-go/live-models` 可查看状态或手动触发刷新
- 当前线上目录与内置目录一致（31 个 chat 模型 / 31 个），所以 delta 为空，模型选择器里不会多出路由；OpenCode 新增模型后，下一次刷新才会出现 `OpenCode GO (live)`

需要明确的限制：delta 模型在旧 provider 里**没有对应请求**，所以“逐字节完全一样”只能保证“同一 pi-ai 模板 + 同一 provider 包装”；上下文重放、tool-update、图片等边缘路径仍可能与 `llm-pi-ai` 有差异。已有模型永远走原 provider，不受影响。

## 配置

默认值匹配 DSH 自带的 `opencode-go` 路由：

| 字段 | 默认值 | 说明 |
|---|---|---|
| `baseURL` | `https://opencode.ai/zen/go` | 网关地址，带不带 `/v1` 都可以 |
| `apiKeyEnv` | `OPENCODE_GO_API_KEY` | 凭据引用名 |
| `refreshSeconds` | `60` | 自动刷新周期，15–3600 秒 |
| `timeoutMs` | `15000` | 单次请求超时 |

需要改配置时，在 profile 的 `cordis.patch.yml` 里覆盖该行：

```yaml
- id: dsh-opencode-go
  name: "@puf147/dsh-opencode-go"
  config:
    apiKeyEnv: MY_OPENCODE_GO_KEY
    refreshSeconds: 120
```

## 安装与发布

用户安装：

- Web：**Plugins → Add plugin**，输入 `@puf147/dsh-opencode-go`（或 `@puf147/dsh-opencode-go@0.4.0`）
- Agent 工具：`plugin_manager` → `install_bundle`，target 传同样的包名

当前版本面向 DSH `^0.4.0-rc.2`，delta 适配器依赖与 DSH 0.4 对齐的 `@earendil-works/pi-ai@1.11.0`。从源码目录安装或开发时先在插件目录执行 `pnpm install`；从 npm 安装会自动安装依赖。

维护者发布：

```sh
npm pack --dry-run     # 检查 tarball 只包含运行文件
npm publish            # scoped 包用 npm publish --access public
```

`prepublishOnly` 会先跑 `node --test`。`market/index.json` 是可选的 Discover 索引模板，说明见 [market/README.md](market/README.md)。

## 限制

- 只读取百分比，不显示金额；网关没有按币种计价的余额接口。
- 面板固定显示 `rolling` / `weekly` / `monthly` 三个窗口；网关将来新增的其他窗口会被宿主归一化，但当前面板不绘制。
- delta 模型没有旧 provider 的历史请求可对照；它的上下文/重放/工具变更边缘路径可能与 `llm-pi-ai` 不同，已有模型不受影响。
- 需要账户有可用的 OpenCode GO 套餐；没有套餐时接口返回 403，面板会显示原因。
- 面板位于会话输入框下方，因此在没有会话的页面不出现。
