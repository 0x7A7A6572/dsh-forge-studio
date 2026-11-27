# @zzerx/dsh-plugin-usage-billing

从既有会话日志聚合真实 token 用量，按事件发生时刻的价格**写时锁定**费用。入口可以放在侧栏底部或输入框下方，点开就能看到本月花了多少、离预算还有多远。不伪造样本：没有数据就显示空快照，未收录的模型绝不静默计 0。

配置界面在**侧栏「插件」→ 计费**的详情页里。完整说明见 [docs/guide.zh.md](docs/guide.zh.md)。

## 安装

```bash
dsh plugin --profile <你的 profile 名> add @zzerx/dsh-plugin-usage-billing
```

## License

MIT
