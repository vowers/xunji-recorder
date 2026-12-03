const names = new Set(['qa-search','qa-submit','qa-cancel','qa-confirm','qa-next','qa-previous','qa-filter','qa-refresh','qa-details','qa-fixture-project','qa-fixture-submit','qa-fixture-route']);
const roles = new Set(['button','link','checkbox','radio','combobox','textbox','tab','menuitem','dialog','option']);
export function cleanLocator(raw){
 const {kind,value}=raw||{};
 if(typeof value!=='string')return null;
 if(((kind==='qa'||kind==='testid')&&names.has(value))||(kind==='role'&&roles.has(value)))return {kind,value};
 return null;
}
const formatLocator = ({kind,value}) => kind==='role'
 ? 'page.getByRole('+JSON.stringify(value)+')'
 : 'page.locator('+JSON.stringify('['+(kind==='qa'?'data-qa':'data-testid')+'="'+value+'"]')+')';
const stepLabel={click:'检查点击步骤与业务副作用',edit:'补充合成测试输入；录制未保存原值',submit:'复核表单提交及副作用',key:'检查键盘操作与焦点',spa:'补写站内导航后的页面断言',navigate:'补写授权测试环境和入口；录制未保留路径',scroll:'复核滚动目标与页面状态',originChange:'手动复核站点切换；草稿不会导航',autoOriginChange:'手动复核站点切换；草稿不会导航'};
export function replayDraft(events){
 const lines=[
  '// 复现草稿（默认跳过；没有已启用的导航、点击、输入或提交）',
  '// 仅供你审阅并在有权限的测试环境中改写。请单独准备测试账号和数据。',
  '// 不要将生产凭据、使用者输入原值或真实敏感数据放入用例。',
  "import { test, expect } from '@playwright/test';",
  '',
  "test.skip('录制流程：先人工审阅', async ({ page }) => {",
  '  // TODO: 确认测试环境、进入方式、初始状态及预期结果。',
 ];
 let i=0;
 for(const event of Array.isArray(events)?events.slice(0,3000):[]){
  i++;
  const label=Object.hasOwn(stepLabel,event?.kind)?stepLabel[event.kind]:'复核录制步骤';
  lines.push('  // '+i+'. '+label+'。');
  const locator=cleanLocator(event?.locator);
  if(locator){
   lines.push('  // const target'+i+' = '+formatLocator(locator)+';');
   lines.push('  // await expect(target'+i+').toHaveCount(1); // 不唯一时补充更精确的定位器');
   lines.push('  // await expect(target'+i+').toBeVisible(); // 补写业务预期后再启用');
  } else lines.push('  // TODO: 人工确认定位器或页面检查点；不要猜测目标。');
 }
 lines.push('  // TODO: 添加业务结果断言，逐步确认后再解除跳过。','});','');
 return lines.join('\n');
}
