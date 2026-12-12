export const API_BASE = 'https://llm.aigokey.com';
export const IMAGE_MODELS = ['gpt-image-flash', 'gpt-image-pro', 'gpt-image-ultra'];
export const DEFAULT_MODEL = 'gpt-image-pro';

export function resolveImageModel(model) {
  return IMAGE_MODELS.includes(model) ? model : DEFAULT_MODEL;
}

export function pixelSize(ratio, resolution) {
  if (ratio === '智能') return 'auto';
  const [width, height] = ratio.split(':').map(Number);
  const longest = { '1K': 1024, '2K': 2048, '3K': 3072 }[resolution] || 2048;
  const scale = longest / Math.max(width, height);
  return `${Math.round(width * scale / 16) * 16}x${Math.round(height * scale / 16) * 16}`;
}

export function composeRequest(input) {
  const { clothing, details, modelImage, reference, description, garmentInfo, modelInfo, mode, design, removeWatermark } = input;
  const images = [];
  const roles = [];
  function addImage(image, role) {
    if (!image) return;
    images.push(image);
    roles.push(`图片 ${images.length}：${role}`);
  }
  addImage(modelImage, '指定模特身份图。以这位模特为主体，保留其面部特征、发型、肤色和体型，换上目标服装。');
  if (!modelImage) addImage(reference, '拍摄参考图。沿用图中人物的身份、姿态、镜头、构图、光线与背景。图中原有服装只可作为未指定部位的搭配。');
  const garmentStart = images.length + 1;
  clothing.forEach(image => addImage(image, '目标服装图。同一套服装的款式依据，用于确定版型、结构、颜色、面料和穿法。忽略图中人物与背景。'));
  const garmentEnd = images.length;
  details.forEach(image => addImage(image, '服装细节图。用于还原目标服装对应部位的工艺与面料，整件版型以目标服装图为准。'));
  if (modelImage) addImage(reference, '拍摄参考图。沿用其姿态、镜头、构图、光线与背景。忽略图中人物的脸、发型、体型和目标服装所覆盖部位的衣物。其余衣物可用于搭配。');
  const garmentSource = garmentStart === garmentEnd ? `图片 ${garmentStart}` : `图片 ${garmentStart}–${garmentEnd}`;
  const prompt = [
    modelImage ? '生成结果中的人物必须是图片 1 的指定模特。所有其他图片上的人物都不作为身份来源。服装、拍摄参考、模特信息或补充要求与图片 1 的人物身份冲突时，优先保留图片 1 的人物身份。' : '',
    `服装保真要求：目标服装的款式以${garmentSource}为准。逐项保留原图中的廓形、松量、衣长或裙长、领口、门襟、肩线、袖型、袖长、袖口、下摆、纽扣、颜色、面料纹理和图案。只替换目标服装覆盖的部位。`,
    '按服装原图呈现下摆与穿法。原图未展示的塞衣、卷袖、改长短、改领口或收紧版型均不可自行添加。只允许为了贴合人体姿态而出现自然垂坠和褶皱。',
    ...roles,
    `服装信息：${Object.values(garmentInfo).filter(Boolean).join('，') || '根据服装图片判断'}。`,
    `模特信息：${Object.values(modelInfo).filter(Boolean).join('，') || '根据参考图或模特图判断'}。`,
    mode === 'auto' ? `自动设计适用于 ${design.platform} 的专业服装拍摄方案。构图为${design.composition}，背景为${design.background}。` : '',
    removeWatermark ? '生成新图时跳过拍摄参考图上叠加的水印、角标和文字；保留目标服装自身的标志、印花和文字。' : '',
    description.trim() ? `补充要求：${description.trim()}` : '',
    '服装款式与拍摄参考、搭配建议或补充描述冲突时，以目标服装图为准。生成前核对可见的领口、袖口、下摆和门襟是否与原款一致。',
  ].filter(Boolean).join('\n');
  return { prompt, images };
}

export function makeImageBody({ model, prompt, images = [], count, size, quality }) {
  const fields = { model, prompt, n: count, size, quality, output_format: 'png' };
  if (images.length === 0) return { body: JSON.stringify(fields), headers: { 'Content-Type': 'application/json' }, operation: 'generations' };
  const body = new FormData();
  Object.entries(fields).forEach(([key, value]) => body.append(key, String(value)));
  images.forEach((image, index) => body.append('image', image.blob, image.name || `reference-${index + 1}.png`));
  return { body, headers: {}, operation: 'edits' };
}

export function extractImages(payload) {
  const result = payload?.result || payload?.data?.result || payload || {};
  const data = result.data || result.output?.data || [];
  return (Array.isArray(data) ? data : []).map(item => {
    const value = item?.b64_json || item?.base64 || item?.url || item?.image_url?.url || item?.image_url || item?.image || item?.output?.image_url?.url;
    if (typeof value !== 'string') return null;
    if (/^https?:\/\//i.test(value) || /^data:image\//i.test(value)) return value;
    return `data:image/png;base64,${value}`;
  }).filter(Boolean);
}

export class ImageApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest(path, key, options = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: { ...options.headers, Authorization: `Bearer ${key}` },
  });
  let data;
  try { data = await response.json(); } catch {
    throw new ImageApiError(`接口返回了无法解析的响应（HTTP ${response.status}）。请检查服务商状态。`, response.status);
  }
  if (!response.ok || data?.error) {
    const message = typeof data?.error === 'string' ? data.error : data?.error?.message || data?.message;
    const safeMessage = typeof message === 'string' && key ? message.replaceAll(key, '[已隐藏]') : message;
    throw new ImageApiError(typeof safeMessage === 'string' && safeMessage ? safeMessage : `接口请求失败（HTTP ${response.status}）`, response.status);
  }
  return data;
}
