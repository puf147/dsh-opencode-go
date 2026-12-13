# @puf147/dsh-opencode-go

DSH 的 OpenCode GO 额度面板。它在输入框下方、**上下文占用计（ContextMeter）的右侧**常驻一条 22px 高的文本条，并排显示 **5 小时 / 1 周 / 每月** 三个窗口的百分比；鼠标悬停或点击会向上展开详情，面板里是三行额度、条形、剩余比例、重置时间以及本次刷新时间，并可手动刷新。平时每 60 秒自动刷新一次。它和原有的「活动 / 用量 / 上下文」统计一样是**无边框、无背景、无阴影**的 tertiary 文本条，只使用 DSH 的主题 token。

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

- Web：**Plugins → Add plugin**，输入 `@puf147/dsh-opencode-go`（或 `@puf147/dsh-opencode-go@0.2.0`）
- Agent 工具：`plugin_manager` → `install_bundle`，target 传同样的包名

维护者发布：

```sh
npm pack --dry-run     # 检查 tarball 只包含运行文件
npm publish            # scoped 包用 npm publish --access public
```

`prepublishOnly` 会先跑 `node --test`。`market/index.json` 是可选的 Discover 索引模板，说明见 [market/README.md](market/README.md)。

## 限制

- 只读取百分比，不显示金额；网关没有按币种计价的余额接口。
- 面板固定显示 `rolling` / `weekly` / `monthly` 三个窗口；网关将来新增的其他窗口会被宿主归一化，但当前面板不绘制。
- 需要账户有可用的 OpenCode GO 套餐；没有套餐时接口返回 403，面板会显示原因。
- 面板位于会话输入框下方，因此在没有会话的页面不出现。
