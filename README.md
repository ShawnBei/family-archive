# 家族档案 · 第二阶段

本机单家庭、单管理员试用版，支持限定范围的只读账号。打开 [家族档案](http://127.0.0.1:3210/)，首次使用自行创建账号，密码至少 10 个字符。请妥善保存密码，目前没有找回流程。优先使用虚构资料试用。

## 启动和停止

在项目根目录运行命令。需要 Docker Desktop 或 Docker Engine 和 Compose v2 以上版本。**从第一阶段升级前**按下方备份步骤停止应用并导出旧库，暂不重启旧应用。保留旧镜像，可先运行 `docker image tag family-tree-app family-tree-before-stage2`。构建并启动第二阶段用 `docker compose up -d --build --wait`，本机离线构建方法见[第二阶段验收记录](docs/第二阶段验收记录.md)。只有构建过当前版本后才可省略构建。

```sh
docker compose up -d --no-build --wait
docker compose ps
```

新电脑首次构建或改动代码后，使用 `docker compose up -d --build --wait`。构建需要能拉取 Node.js 24 Alpine、PostgreSQL 16 Alpine 和 npm 依赖。镜像备齐后，本机使用无需联网。若 Docker 的代理不可用，本次验收环境另保留了本机 Node 24 和依赖缓存镜像，详见[验收记录](docs/第一阶段验收记录.md)。

- 正常启动后两项服务均为 healthy。网页和 API 共用 `127.0.0.1:3210`，数据库只连容器内网。不要转发端口或通过公网代理访问。首次打开的本机用户可以创建管理员。
- 端口冲突时，在项目根目录的 `.env` 中设置 `FAMILY_PORT=3215`，重新启动并改用对应端口。
- 查看启动错误用 `docker compose logs --tail 60 app db`。停止用 `docker compose down`。重启用上方启动命令。
- **不要执行 `docker compose down -v`**。它会删除数据库卷和数据库连接凭据卷。目录名决定默认 Compose 项目名，改名后应沿用原项目名，例如 `docker compose -p family-tree up -d --no-build --wait`。
- 会话最长 12 小时。共用电脑离开前请退出，关闭其他已打开的档案页面。

## 试用和核对

新建“林禾”，选中本人后点“添加亲属”，分别新增父亲“林川”和母亲“许宁”。姓名可以是暂称，选“家长（性别未知）”无需指定性别。点击人卡后从详情修改姓名，或为选中人物添加亲属。选择已有成员时，“家长”指已有成员是所选人物的家长。蓝灰实线表示亲子，棕色虚线表示伴侣。同名人物用序号区分。

选人只切换档案，点击“设为中心”切换称谓起点。切换中心或筛选时保留原有排位，新的亲属记录、年份和访问权限变化可能改变布局。按住鼠标拖动图谱，用滚轮围绕指针缩放。右下角可以定位当前中心或显示全图。左侧导航与右侧详情都可以收起。

“修改人物”可补性别。“添加亲属”可选择收养、继亲或婚配，展开“时期、依据和可见范围”填写起止年份和来源。新关系默认私密。查看过去的关系时输入年份并点“查看”，清空年份后再点“查看”返回当前。姓名搜索覆盖该账号获准的人物，列表和树图共用同一套筛选。

完整流程见[第二阶段验收记录](docs/第二阶段验收记录.md)。以下数据库核对命令具有本机管理权限，结果可能包含隐私，请勿对外分享。

```sh
docker compose exec -T db psql -U postgres -d family -c "SELECT name, gender, version FROM person ORDER BY created_at;"
docker compose exec -T db psql -U postgres -d family -c "SELECT src.name AS source, edge.kind, dst.name AS target FROM relationship edge JOIN person src ON src.id=edge.source AND src.archive_id=edge.archive_id JOIN person dst ON dst.id=edge.target AND dst.archive_id=edge.archive_id;"
docker compose exec -T db psql -U postgres -d family -c "SELECT entity, version, before_value->>'name' AS old_name, after_value->>'name' AS new_name FROM revision ORDER BY created_at;"
```

`parent`、`adoptive`、`step` 从家长指向孩子，`partner` 两端无方向。应用按会话检查成员资格，数据库对档案正文启用行级隔离。账号和人物分开保存。关系时期可以在页面查询，修改历史仍在数据库核对。

## 开发环境备份与恢复

升级前暂停写入，确保 db 服务正在运行。每次更换文件名，避免覆盖已有备份。示例通过容器复制二进制文件，兼容 PowerShell。

```sh
docker compose stop app
docker compose exec -T db pg_dump -U postgres -d family -Fc --exclude-table-data=public.login_session -f /tmp/stage1.dump
docker compose cp db:/tmp/stage1.dump ./stage1.dump
docker compose exec -T db rm /tmp/stage1.dump
docker compose start app
```

转储包含账号密码散列、历史及人物正文，排除了会话。转储本身未加密，另存到加密的独立设备。不要提交到源码库或发送给亲友。

在同版本的独立空库恢复并核对。以下命令要求 `family_restore` 尚不存在，重复演练请换库名。目标环境需先用本项目初始化 db，保留默认角色 `family_app`。

```sh
docker compose exec -T db createdb -U postgres family_restore
docker compose cp ./stage1.dump db:/tmp/check.dump
docker compose exec -T db pg_restore -U postgres -d family_restore --single-transaction /tmp/check.dump
docker compose exec -T db rm /tmp/check.dump
docker compose exec -T db psql -U postgres -d family_restore -c "SELECT (SELECT count(*) FROM person) people, (SELECT count(*) FROM relationship) edges, (SELECT count(*) FROM revision) revisions, (SELECT count(*) FROM login_session) sessions;"
docker compose run --rm --no-deps -e PGDATABASE=family_restore -e PORT=3212 -p 127.0.0.1:3212:3212 app
```

打开 [恢复副本](http://127.0.0.1:3212/)，用备份时的账号登录并核对。按 Ctrl+C 结束副本。正式库仍在原端口，副本修改不会同步。演练库仍含敏感资料，应按原库标准保护。

## 开发及回退

网页使用 React、TypeScript、Vite，Fastify 同源提供网页和 `/api/v1` 接口。接口清单见 [OpenAPI](http://127.0.0.1:3210/api/v1/openapi.json)。用 Node.js 24 LTS 在本机执行 `npm ci`、`npm run check` 和 `npm run build`。应用通过 Compose 连接 PostgreSQL，无需暴露数据库端口。

启动时按文件名顺序在事务内执行 `migrations/` 中未应用的 SQL，记录在 `schema_migration`。第二阶段的 `002_kinship.sql` 保留已有关系和版本，旧关系默认私密，年份未知。迁移失败会回滚本次事务，检查日志并修复后重启。

回退时先停止写入并单独备份当前库。用上一版源码与匹配镜像，在单独库恢复升级前的备份，按上节核对。新镜像会自动升级旧库，核对回退副本时请使用第一阶段镜像。确认新增资料已处理后，再将 Compose 中应用的 `PGDATABASE` 指向核对过的库并重建应用容器。保留原卷，避免直接删表或覆盖新数据。
