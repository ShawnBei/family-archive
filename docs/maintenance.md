# 家族档案使用与维护指南 · 第六阶段

[返回中文首页](../README.zh-CN.md) · [English](../README.md)

本机独立档案与共同管理试用版，支持家庭成员提交建议和访客只读访问。打开 [家族档案](http://127.0.0.1:3210/)，首次使用自行创建账号，密码至少 10 个字符。请妥善保存密码，目前没有找回流程。优先使用虚构资料试用。

## 启动和停止

在项目根目录运行命令。需要 Docker Desktop 或 Docker Engine 和 Compose v2 以上版本。**已有档案时**先停止应用，备份旧库并保留镜像，见下方升级说明。新环境用 `docker compose up -d --build --wait` 构建。已构建当前版本时，可直接运行以下命令。

```sh
docker compose up -d --no-build --wait
docker compose ps
```

新电脑首次构建或改动代码后，使用 `docker compose up -d --build --wait`。构建需要能拉取 Node.js 24 Alpine、PostgreSQL 16 Alpine 和 npm 依赖。镜像备齐后，本机使用无需联网。若 Docker 的代理不可用，本次验收环境另保留了本机 Node 24 和依赖缓存镜像，本阶段需要包含 Sharp 的缓存镜像，见[第三阶段验收记录](第三阶段验收记录.md)。

- 正常启动后两项服务均为 healthy。网页和 API 共用 `127.0.0.1:3210`，数据库只连容器内网。不要转发端口或通过公网代理访问。首次打开的本机用户可以创建管理员。
- 端口冲突时，在项目根目录的 `.env` 中设置 `FAMILY_PORT=3215`，重新启动并改用对应端口。
- 查看启动错误用 `docker compose logs --tail 60 app db`。停止用 `docker compose down`。重启用上方启动命令。
- **不要执行 `docker compose down -v`**。它会删除数据库卷和数据库连接凭据卷和照片卷。目录名决定默认 Compose 项目名，改名后应沿用原项目名，例如 `docker compose -p family-tree up -d --no-build --wait`。
- 会话最长 12 小时。共用电脑离开前请退出，关闭其他已打开的档案页面。

## 试用和核对

新建“林禾”，选中本人后点“添加亲属”，分别新增父亲“林川”和母亲“许宁”。姓名可以是暂称，选“家长（性别未知）”无需指定性别。点击人卡后从详情修改姓名，或为选中人物添加亲属。选择已有成员时，“家长”指已有成员是所选人物的家长。蓝灰实线表示亲子，棕色虚线表示伴侣。同名人物用序号区分。

选人只切换档案，点击“设为中心”切换称谓起点。切换中心或筛选时保留原有排位，新的亲属记录、年份和访问权限变化可能改变布局。按住鼠标拖动图谱，用滚轮围绕指针缩放。右下角可以定位当前中心或显示全图。左侧导航与右侧详情都可以收起。

“修改人物”可补性别。“添加亲属”可选择收养、继亲或婚配，展开“时期、依据和可见范围”填写起止年份和来源。新关系默认私密。查看过去的关系时输入年份并点“查看”，清空年份后再点“查看”返回当前。姓名搜索覆盖该账号获准的人物，列表和树图共用同一套筛选。

点“人物资料与经历”查看个人资料和经手事件，左侧“大事记”“城市足迹”“家庭照片”查看全部记录。共享前请核对口述原文、照片画面和人物范围，默认仅维护者可见。照片和事件的原始内容会留在本机，历史版本可能仍包含敏感资料。完整流程见[第三阶段验收记录](第三阶段验收记录.md)。以下数据库核对命令具有本机管理权限，结果可能包含隐私，请勿对外分享。

```sh
docker compose exec -T db psql -U postgres -d family -c "SELECT name, gender, version FROM person ORDER BY created_at;"
docker compose exec -T db psql -U postgres -d family -c "SELECT src.name AS source, edge.kind, dst.name AS target FROM relationship edge JOIN person src ON src.id=edge.source AND src.archive_id=edge.archive_id JOIN person dst ON dst.id=edge.target AND dst.archive_id=edge.archive_id;"
docker compose exec -T db psql -U postgres -d family -c "SELECT entity, version, before_value->>'name' AS old_name, after_value->>'name' AS new_name FROM revision ORDER BY created_at;"
```

`parent`、`adoptive`、`step` 从家长指向孩子，`partner` 两端无方向。应用按会话检查成员资格，数据库对档案正文启用行级隔离。账号和人物分开保存。关系时期可以在页面查询，管理员可在“家人协作”中查看历史版本。

## 照片和头像

将鼠标移到人物卡片上，点击卡片边缘浮现的减号折叠对应分支。再次悬停同一张卡片，点击原位加号展开。左侧可一次展开所有已折叠的分支。触屏上按钮直接显示。

选中人物，在右侧点“上传头像”，上传新照片或挑选此人的照片、相册草稿。确认圆形预览后点“保存头像”。树图、列表和人物档案显示居中裁剪的缩略图。新上传的照片默认仅维护者可见，其他账号只能看到已获授权的头像。更换和移除头像都会保留相册照片。

默认 Compose 项目用 `family-tree_media` 卷存储照片。应用容器内的目录为 `/app/media/<档案ID>/<照片ID>/`，其中 `original` 为原图，`copy.jpg` 为分享副本。头像缩略图按需生成。请勿直接改动卷内文件，备份需同时保留数据库与照片。

## 邀请家人和审核

管理员从左侧“家人协作 → 成员授权”生成定向邀请码，私下交给接收者。退出管理员账号后，在同一台电脑登录页点“我有邀请码”。家人核对认领对象和可见人物，确认后加入。请勿共用账号，同一浏览器的标签页共享登录状态。

“我的提交 → 新建草稿”可加入多项修改。保存后点“整组提交”。管理员从“待我审核”核对原值、新值、影响人物和依据。旧版恢复也要经过审核。完整试用流程和限制见[第四阶段验收记录](第四阶段验收记录.md)。

## 共同管理、导出和恢复

管理员点左侧「管理交接与导出」，选择已有的家庭成员，验证密码后邀请共同管理。受邀人登录自己的账号，在「管理邀请」确认。接任后双方均能维护正式资料。旧管理员可卸任，最后一位管理员受保护。私密资料由原记录人保管，卸任后不会转给接任者。

「资料导出」可按接收者权限选人生成亲友打印网页或 GEDCOM 7 文件。传承包另需独立恢复口令，含账号密码散列、原图和授权历史，排除个人私密字段及未发布资料。请将口令和文件分开保存。在全新空环境初始化页选择「从传承包恢复」，仅恢复时核验过的管理员可立即登录。逐项复核其余账号后再开放。详见[第五阶段验收记录](第五阶段验收记录.md)。

## 分支审核、打印与独立档案

在「家人协作 → 成员授权」展开家庭成员的分支审核，指定已有可见人物。新增人物、私密资料、照片与跨范围变更仍由管理员审核。「城市足迹」可筛选城市、年份、待核地点和当前展开的人物。「管理交接与导出 → 资料导出」可预览亲友分享及家族关系分册。

登录页的「创建独立档案」会为另一位维护者建立独立的空档案。已有家庭的成员仍须通过「我有邀请码」加入。档案之间核对已故人物时，用「家人协作 → 档案关联」。两位管理者分别确认相同版本，额外分享亲子关系须单独批准。关联和分支审核委派不会通过传承包转移。

## 从第五阶段升级

停止应用，保留当前镜像和一致性备份。确认下列名称尚未使用。已有 0.6.0 的本机无需重复升级。

```sh
docker compose stop app
docker image tag family-tree-app family-tree-before-stage6
node scripts/archive.mjs backup family-tree ./backups/before-stage6
docker compose up -d --build --wait
```

启动自动应用 007 至 009 迁移。回退应保留新卷和最新一致性备份，用旧镜像及配对旧备份在空项目恢复，复核变更和撤权。详见[第六阶段验收记录](第六阶段验收记录.md)。

## 从第四阶段升级

沿用以下第三阶段升级流程，将示例中的 `before-stage4` 均换成未使用的 `before-stage5` 名称。迁移 `006_succession.sql` 增加交接记录、私密资料和照片草稿的归属、恢复授权复核状态与最后管理员保护。回退须在隔离空项目中配对使用升级前的镜像和备份，保留新卷供核对。

## 从第三阶段升级

先停止应用并保留旧镜像及一致性备份，确保 backups 目录存在，示例名称尚未使用。

```sh
docker compose stop app
docker image tag family-tree-app family-tree-before-stage4
node scripts/archive.mjs backup family-tree ./backups/before-stage4
docker compose up -d --build --wait
```

启动自动应用 `005_collaboration.sql`，增加成员角色与认领约束、邀请、变更组、草稿照片、审计和待处理通知。备份校验失败时先用 `docker compose start app` 恢复原服务。回退时先保存当前版本的完整备份。按下文的空项目恢复步骤，改用升级前的旧镜像和配对备份。旧版本无法识别新授权和待审记录，勿直接连接升级后的库。保留原卷，单独核对期间新增的内容和撤权情况。

## 从第二阶段升级

先暂停编辑。下列数据库单独备份只适用于尚无媒体卷的第二阶段。请将示例文件名换成新的唯一名称。

```sh
docker compose stop app
docker image tag family-tree-app family-tree-before-stage3
docker compose exec -T db pg_dump -U postgres -d family -Fc --exclude-table-data=public.login_session -f /tmp/before3.dump
docker compose cp db:/tmp/before3.dump ./before3.dump
docker compose exec -T db pg_restore --file=/dev/null /tmp/before3.dump
docker compose exec -T db rm /tmp/before3.dump
docker compose up -d --build --wait
```

应用启动时按文件名在事务内执行未应用的 SQL。第三阶段的 `003_memories.sql` 增加人物资料、事件、参与人和照片。原图与分享副本在独立的 `media` 卷。迁移失败会回滚本次事务，检查日志后重试。

如需回退，暂停应用，先备份第三阶段全部资料。用第二阶段源码及对应镜像在独立 Compose 项目中仅启动空数据库，将升级前的转储复制进 db 容器，用 `pg_restore -U postgres -d family --single-transaction` 从文件恢复，再启动旧应用并核对。保留原卷，单独处理升级后的新增资料及照片。

## 本机灾备与恢复

需要 Node.js 24 和 Docker Compose。在项目根目录执行，项目名按实际部署替换。整个备份期间不启动应用或其他写入程序。备份目录须尚不存在，父目录须存在。首次备份请在项目目录创建 backups 文件夹。

```sh
docker compose stop app
node scripts/archive.mjs backup family-tree ./backups/family-backup-01
docker compose start app
```

确认输出“备份完成”。目录包含 `family.dump`、`media.tar` 和 `manifest.json`。转储排除会话，恢复脚本会作废未消费的邀请。备份包含账号散列、历史和全部私密信息。照片包包括原图和草稿。脚本不加密，不要上传或提交，需另存到受保护的独立设备。检查失败请保留原卷，重新启动应用后排查，再更换目录重试。

仅恢复来源可信的本机备份。以下示例使用独立的新项目名，事先确保测试端口可用。在项目根目录用第二份 Compose 配置指定恢复端口，或先在当前终端设置环境变量 `FAMILY_PORT=3226`（PowerShell 用 `$env:FAMILY_PORT="3226"`）。

```sh
docker image tag family-tree-app family-recovery-app
docker compose -p family-recovery up -d --wait db
node scripts/archive.mjs restore family-recovery ./backups/family-backup-01
docker compose -p family-recovery up -d --no-build --wait
```

打开 [恢复副本](http://127.0.0.1:3226/)，用原账号登录核对人物、原图、口述和权限。完成后运行 `docker compose -p family-recovery stop`，清除刚才设置的端口变量。脚本拒绝写入非空目标。中途失败时不得启动不完整副本，改用新空项目重试。校验清单用于发现文件损坏，不能证明备份来源。

## 开发

Node.js 24 LTS 下运行 `npm ci`、`npm run check` 和 `npm run build`。应用通过 Compose 连接 PostgreSQL。接口清单见 [OpenAPI](http://127.0.0.1:3210/api/v1/openapi.json)。
