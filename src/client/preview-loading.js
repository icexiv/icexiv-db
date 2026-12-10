// Loading stage labels, default hints, and progress formatting for the 3D preview shell.

export const PREVIEW_LOAD_PHASES = {
  sdk: '加载 3D 渲染组件',
  meta: '获取模型信息',
  prepare: '准备场景配置',
  engine: '初始化 3D 引擎',
  'model-files': '下载模型资源',
  'actor-files': '下载角色资源',
  'action-files': '下载动作资源',
  equipment: '下载装备资源',
  weapon: '下载武器资源',
  actor: '下载角色资源',
  chara: '下载生物模型',
  chocobo: '下载陆行鸟资源',
  furniture: '下载家具资源',
  action: '下载动作资源',
  territory: '下载场景资源',
  'unpack-model': '装配 3D 模型',
  'unpack-actor': '装配角色模型',
  'unpack-effect': '装配特效与时间轴',
  'first-frame': '编译管线并绘制首帧',
  materials: '加载材质',
  geometry: '读取模型几何',
};

export const PREVIEW_PHASE_DETAILS = {
  sdk: '正在导入 WebGPU 渲染 SDK',
  meta: '正在读取模型与染色元数据',
  prepare: '正在解析场景与装配参数',
  engine: '正在启动渲染 Worker 与 WASM',
  'first-frame': '正在编译着色器并渲染首帧',
};

export function formatPreviewLoading(phase, done = 0, total = 0, detail = '') {
  if (!phase) {
    return {active: false, phase: '', text: '', detail: '', indeterminate: true, percent: null};
  }
  const base = PREVIEW_LOAD_PHASES[phase] ?? phase;
  const safeDone = Number.isFinite(done) && done > 0 ? Math.floor(done) : 0;
  const safeTotal = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
  const count = safeTotal > 0 ? ` · ${safeDone}/${safeTotal}` : safeDone > 0 ? ` · ${safeDone} 个文件` : '…';
  const resolvedDetail = String(detail || '').trim() || PREVIEW_PHASE_DETAILS[phase] || '';
  if (safeTotal > 0) {
    const percent = Math.max(4, Math.min(100, Math.round((safeDone / safeTotal) * 100)));
    return {
      active: true,
      phase,
      text: base + count,
      detail: resolvedDetail,
      indeterminate: false,
      percent,
    };
  }
  return {
    active: true,
    phase,
    text: base + count,
    detail: resolvedDetail,
    indeterminate: true,
    percent: null,
  };
}
