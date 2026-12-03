// These describe planned capabilities only and do not request permissions or run integrations.
export const settingsCatalog=[
  {id:'collection',title:'录制与采集',items:[
    ['页面变化回看与截图规则','预留 rrweb 页面变化回看及更细的截图规则。当前候选截图在录制首页按次选择。'],
    ['诊断规则扩展','诊断模式已可在上方设置；更细的站点规则与筛选规划中。'],
  ]},
  {id:'evidence',title:'证据、回放与报告',items:[
    ['会话时间线与回放','预留步骤、截图与异常关联，回放入口放在记录详情内。'],
    ['报告与问题单草稿','预留 HTML 报告、选取证据和 Issue 适配，正式提交前人工确认。'],
  ]},
  {id:'privacy',title:'隐私与本地存储',items:[
    ['采集范围与脱敏','预留更细的站点范围和脱敏规则；当前截图仍须人工审核。'],
    ['容量与保留策略','预留本地存储容量和记录保留配置，默认不上传。'],
  ]},
  {id:'integrations',title:'本地服务与集成',items:[
    ['本地服务与 Agent','预留配对、MCP 接入和可选 ACP 管理。'],
    ['监控与日志','预留关联请求和日志的适配器配置，连接需要另行授权。'],
  ]},
];
