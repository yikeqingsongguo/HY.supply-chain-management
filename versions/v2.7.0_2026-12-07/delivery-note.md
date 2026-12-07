# 版本 2.7.0 交付说明

- 版本号：2.7.0
- 日期：2026-12-07
- 类型：功能/较大改动
- 父版本：v2.6.2
- 页面数据快照（updated_at）：2026-12-07 10:01

## 本次修改内容
首页今日待办改为本周应交新品（自然周+逾期，待交/逾期筛选，五列含采购单号/交货日期，明细列按参考表）；补录按当前映射过滤并回填；新增Cloudflare Worker→GitHub数据后端；新增佐罗/中业裕源简称与采购日期字段。

## 修改原因
用户要求首页按本周应交新品跟进，并解决WorkBuddy云资源点消耗与补录陈旧快照问题。

## 影响范围
index.template.html、index.html、console/index.html、clean.py、data.json、CHANGELOG、交付文档；数据口径新增po_date，未改历史月份口径。

## 本版本留存的完整文件
- console/index.html（采购管理台完整页面）
- console/logo-vayi.png、console/logo-mark.png（品牌图）
- index.template.html（源模板，build.py 的输入；改 index.html 无效，必须改它）

## 可恢复说明
1. **直接看当时效果**：双击本目录 `index.html`（含内联数据，零依赖）；管理台打开 `console/index.html`。
2. **回滚线上**：`git checkout v2.7.0` 后重新发布，或把本目录文件覆盖回 `supply-dashboard/`。
3. **回滚源码**：`git tag` 已打 `v2.7.0`，可 `git checkout v2.7.0` 或 `git revert` 对应提交。
4. **恢复数据**：本目录页面的内联数据即当时快照；源表历史在 `git log -- src/`。
