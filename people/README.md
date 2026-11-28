# 人民日报每日精选：发现 → 读源审核 → 素材包 → App预览采纳

## 当前交付与不作的承诺

1.6.0内置8篇已逐篇读官方源的事实索引；另有1篇真实增补包供导入。`SOURCES.md`列出全部9篇核验范围。原12篇自编素材已从运行库移除，原文只在`docs/archive/writing-legacy-1.5.2.json`本地源码归档；`data/writing-retired.json`仅退役ID与标题，旧收藏不删、不冒充真实报道。

不转载全文、图片、范文或长引文；本格式**不允许正文/引文字段**。只保留标题、署名、刊登日期、版次、官方原链、主题与≤180字中性事实摘要。摘要明确非原文；报道中的事实只核对到源文，不意味着独立调查或获得转载授权。

日常routine由父级单独配置，本代码没有设置定时任务。1.6.1起经审核的ready包由 `tools/publish-people.sh` 自动合并进Pages上的 `live/people-materials.json`，App联网时读取（失败回退缓存/内置），仍可手动导入。统计后端仍未接入。

## 固定外部inbox（routine首先读此文档）

`/workspace/qingjin-people-inbox/README.md`是本说明的副本。

- `candidates/index.json`：仅发现的官方链接、标题提示、发现时间、索引页URL与SHA256。候选不是已核验素材。
- `reviewed/*.json`：完整素材包，必须逐篇实际读取官方文章后填写。
- `reviewed/*.json.review.json`：同名逐篇审核清单，见下文。
- `ready/*.json`：准备成功、可由App导入的只读交付包；不表示用户已经导入。
- `archived/`：本轮已被修订替代的旧准备包，保留元数据历史，不作为最新导入推荐。
- `state/discovery.json`：连通性、请求/索引哈希、去重及退避状态。
- `state/last-prepared.json`：最近成包路径和哈希，`appImportsConfirmed:0`，不可虚报使用者已采纳。

日常任务**只写上述inbox**，不改`/workspace/qingjin`开发树、不改生产data、不推送、不发布、不改真题collector。不把用户的作文/收藏/照片/Key写入inbox。时间带UTC+8或Z并准确记录，不把抓取日期当文章刊登日期。

## 有限发现（可选入口，不是内容审核）

```sh
python3 /workspace/qingjin/people/discover.py --inbox /workspace/qingjin-people-inbox --day YYYY-MM-DD
```

仅请求`paper.people.com.cn/robots.txt`和当日主报一版目录，串行、间隔3秒、15秒超时、每资源≤768KB、最多发现40个链接。无递归整站爬取，不抓正文或PDF，不保存HTML。已成功日期不重抓；重定向、403/登录/付费/robots拒绝立即停止。404 robots视为未提供规则，不代表授权转载。429至少退避一小时，其他失败10分钟后才允许下一次调用，不反复即时重试、不轮换UA/IP；网络断开只记失败状态，保留旧候选及ready包。

只发现一版不保证有适合作文的内容。routine可用公共WebSearch定向寻找同一官方主报的文化、生态、科技、民生、人物等文章；发现后仍须逐篇读原文。没有适合的内容就空缺，不凑数。

## 每篇真实审核门槛

- 打开并**阅读官方原文**，不凭搜索snippet、转载聚合页或模型记忆编写。
- 标题取主标题，可保留栏目；刊登日期/版次以文章报尾为准，不误取侧栏别的版次；署名如无则空字符串，不补造。
- 摘要只写原文明确陈述的事实，不仿写文风、虚构对话、添加评价、扩写故事或生成范文。引用字段不开放；标题之外不摘录原句。
- 只准`http(s)://paper.people.com.cn/rmrb/{pc|pad}/content/YYYYMM/DD/content_数字.html`，工具转为https/pc规范原链；不接受任意people子域、附件、查询参数、凭据、第三方URL。
- 付费/登录/封锁/明确禁止自动访问或复制时不绕过。失效/无法读全文/事实或权利有疑问：留候选，不能标记审核通过。
- 权利只声明`link-and-summary-only`，不是获授权；收到权利异议需停止后续分发并人工处理已有包。用户导入的离线包不会因服务器撤回自动消失，应明确通知。

## 稳定schema v1（所有字段必需，未知字段拒绝）

包：`{kind:"qingjin-people-materials",schemaVersion:1,generatedAt:ISO时间,items:[...]}`；≤512KB、≤200条。

每条字段：

| 字段 | 规则 |
|---|---|
| id | `pd-YYYYMMDD-content数字`，由官方原链确定 |
| title / author | 纯文本，≤100字符；author无署名可空 |
| publishedAt / edition | 真实`YYYY-MM-DD`且与原链相符；版次两位数字或空 |
| source / url | 固定`人民日报` / 上述官方白名单原链 |
| tags | 1至5项，单项≤16字符 |
| summary / summaryKind | ≤180字符短事实摘要 / 固定`事实摘要（非原文）` |
| fetchedAt / checkedAt | 带Z或+08:00的ISO时间，核验不早于获取 |
| reviewStatus | 固定`official-page-read`（提供者已读源声明） |
| sourceStatus | 固定`available-at-check`（非永久有效保证） |
| rights | 固定`link-and-summary-only` |

真实完整范例为inbox的`reviewed/initial.json`（8篇，App内置，导入时应显示重复）和`reviewed/supplement.json`（1篇，App未内置，可实测新增）。范例是2026年历史刊登文章，不冒称当天新闻。

审核旁车：`{"kind":"qingjin-people-review","checks":[{"id":"与该篇相同", "officialPageRead":true,"titleChecked":true,"dateChecked":true,"authorChecked":true,"editionChecked":true,"factsChecked":true,"rightsChecked":true}]}`。每篇唯一一行，任何一项未核实不可填true；机器验证清单完整性，**不能证明填写者真的看过原文**。

```sh
node /workspace/qingjin/people/inbox.cjs validate /workspace/qingjin-people-inbox/reviewed/supplement.json
node /workspace/qingjin/people/inbox.cjs prepare /workspace/qingjin-people-inbox/reviewed/supplement.json --inbox /workspace/qingjin-people-inbox
```

`prepare`只接受外部inbox/reviewed普通文件和完整旁车，输出带内容哈希的ready文件；禁止开发树/符号链接，无覆盖同名冲突。重复准备相同包幂等。不要用报告脚本变量指向`data/*.json`。

## App导入与数据安全

`#/writing` → 点击可见原生file控件（选择文件/Choose File）或其显式关联标签 → 新增/重复/内容冲突预览 → 主动勾选可信来源确认 → 加入本机 → 查看更新后的列表。

也可展开“粘贴素材JSON（备用导入）”，粘贴完整包后主动“校验并预览”，再走完全相同的严格schema、预览、确认、去重追加路径；不是备份恢复。文件输入不再隐藏、不通过异步模拟click触发，另有取消/未弹窗口指引。粘贴修改、清空、重选文件或离开路由使旧预览失效；不因此更改已存素材/学习记录。

- 不后台请求原链/第三方、不上传，不会执行包内HTML或把包当学习备份恢复；白名单、日期、ID、大小、字段、HTML/控制字符逐项校验。
- 同源内容ID、规范URL与标题+日期去重；已有同源内容有冲突时保留旧文，明确跳过，不悄悄改写。
- 各文章独立localStorage键`qingjin-people-article-v1:ID`，只追加；并发不同ID不互相覆盖。存储不足时显示已保存数量/失败，可重试补齐；不清原记录。
- 题库与素材完全隔离；独立收藏仍使用原`favorites.writing`，旧ID保留为停用标记。学习备份包含本机新增素材包；恢复旧备份不会清除独立素材，恢复新备份也只追加。
- 本地pack的审核标志是**未签名提供者声明**，App不联网复核真假/可达性。用户应只信任可信来源包；官方域名不等于内容已经获官方授权。
- 当前不支持自动远程更新/删除/内容替换。未来全站每日自动同步需要固定HTTPS托管、内容审核/版权/发布授权；另行设计，不能宣称已上线。

## 自动上线（1.6.1起）

```sh
/workspace/qingjin/tools/publish-people.sh            # 上线ready/里尚未上线的包
/workspace/qingjin/tools/publish-people.sh --dry-run  # 只校验+合并+测试，不commit/push
```

- 未上线判定：`state/published.json` 按ready包文件SHA256记录，幂等。每个包须通过 `QingjinPeople.validate`、逐篇存在完整 `reviewed/*.review.json` 核验记录、文件名哈希与内容一致、来源仅 `paper.people.com.cn` 人民日报文章原链、摘要引号内原文累计≤80字。
- 按文章ID/规范链接/标题+刊登日合并去重；已存在但内容不同的条目保留旧文并报告“冲突跳过”。
- 全程在origin/main的临时克隆里进行；失败即丢弃，不推送、不记录。push为普通push，被拒绝即失败，不强推。
- 输出：stdout最后一行JSON；退出码0=成功/无新包，1=失败未发布，3=已推送但线上暂未核验到（重跑会补核验，不重复提交）。
- 上线条目为只读索引，不会因收到异议自动撤回已缓存到用户设备的数据；需要撤回时修改线上文件，用户端下次联网覆盖列表，但已手动导入本机的条目保留。
