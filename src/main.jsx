import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Aperture, ArrowDownToLine, ArrowUpRight, Check, ChevronDown, ChevronLeft, CircleHelp, Clock3, Copy, Expand, Eye, EyeOff, History, Image, ImagePlus, KeyRound, Layers2, LayoutGrid, LoaderCircle, Menu, Plus, Settings2, ShieldCheck, Shirt, Sparkles, Trash2, UserRound, WandSparkles, X } from 'lucide-react';
import { API_BASE, DEFAULT_MODEL, IMAGE_MODELS, apiRequest, composeRequest, extractImages, makeImageBody, pixelSize, resolveImageModel } from './image-api.mjs';
import { deleteTask, getTasks, saveTask } from './storage.mjs';
import './styles.css';

const RATIOS = ['智能', '3:4', '1:1', '9:16', '16:9', '4:3', '3:2', '2:3', '5:4', '4:5', '21:9'];
const AGES = ['老年', '中年', '青年', '青少年', '大童', '中童', '小童', '幼童'];
const STYLES = [
  { id: 'studio', title: '极简棚拍', category: 'Lookbook', subtitle: '柔和光线 · 干净背景', color: '#d6cec1', prompt: '极简高级时装 Lookbook，全身站姿，浅灰无缝影棚背景，柔和漫射光，自然舒展的姿势，精致时尚摄影' },
  { id: 'street', title: '城市街拍', category: '网感图', subtitle: '街头场景 · 自然姿态', color: '#a7aca4', prompt: '城市街头时装摄影，全身构图，现代建筑外墙与街道，午后自然光，行走中的自然姿势，杂志街拍风格' },
  { id: 'sunlight', title: '日光生活', category: '网感图', subtitle: '窗边日光 · 松弛氛围', color: '#e1d1b7', prompt: '自然生活方式时装摄影，极简室内窗边，自然日光与柔和影子，自然轻松的全身姿势，暖色调' },
  { id: 'commerce', title: '白底商拍', category: '商拍图', subtitle: '纯白影棚 · 清晰展示', color: '#e7e5e1', prompt: '专业服装电商摄影，纯白无缝影棚，全身正面展示，均匀柔和光线，真实模特，服装细节清晰' },
];
const STATUS = { queued: '等待生成', submitting: '正在提交', processing: '正在生成', completed: '生成完成', failed: '生成失败', uncertain: '待确认', interrupted: '等待恢复' };
const canSelect = task => ['completed', 'failed', 'uncertain'].includes(task.status);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const dateLabel = timestamp => new Date(timestamp).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

function IconButton({ label, children, ...props }) {
  return <button type="button" className="icon-button" aria-label={label} title={label} {...props}>{children}</button>;
}

function Modal({ title, subtitle, children, onClose, wide = false }) {
  const dialog = useRef(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current.showModal();
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);
  return <dialog ref={dialog} className={`modal ${wide ? 'modal-wide' : ''}`} onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal-header"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><IconButton label="关闭" onClick={onClose}><X size={20} /></IconButton></div>
    {children}
  </dialog>;
}

function UploadArea({ label, items, onChange, limit, compact = false, detail = false, notify, onChoose }) {
  const input = useRef(null);
  const [dragging, setDragging] = useState(false);
  async function addFiles(fileList) {
    const available = limit - items.length;
    const accepted = [];
    for (const file of Array.from(fileList)) {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { notify('请上传 JPG、PNG 或 WebP 图片'); continue; }
      if (file.size > 20 * 1024 * 1024) { notify(`${file.name} 超过了 20 MB`); continue; }
      if (accepted.length >= available) { notify(`最多可上传 ${limit} 张图片`); break; }
      try {
        const bitmap = await createImageBitmap(file);
        bitmap.close();
        accepted.push({ id: crypto.randomUUID(), blob: file, name: file.name, url: URL.createObjectURL(file) });
      } catch { notify(`${file.name} 无法读取，请选择有效图片`); }
    }
    onChange(current => [...current, ...accepted].slice(0, limit));
  }
  return <div className={`upload-area ${compact ? 'upload-compact' : ''} ${detail ? 'upload-detail' : ''} ${dragging ? 'dragging' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}>
    <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" multiple={limit > 1} aria-label={label} onChange={event => { addFiles(event.target.files); event.target.value = ''; }} />
    {items.map((item, index) => <div className="upload-preview" key={item.id}>
      <img src={item.url} alt={`${label} ${index + 1}`} />
      <button type="button" aria-label={`移除${label} ${index + 1}`} className="remove-image" onClick={() => { URL.revokeObjectURL(item.url); onChange(current => current.filter(image => image.id !== item.id)); }}><X size={12} /></button>
      <span className="image-index">{index + 1}</span>
    </div>)}
    {items.length < limit && <button type="button" className={`upload-button ${items.length ? 'upload-add' : ''}`} onClick={onChoose || (() => input.current.click())} aria-label={onChoose ? '选择系统参考图' : label}>
      <Plus size={detail ? 15 : 24} strokeWidth={1.4} /><span>{detail ? '细节图' : label === '添加服装图' ? '服装图' : ''}</span>
      {!detail && items.length === 0 && <small>{onChoose ? '选择或生成参考图' : '点击或拖拽上传'}</small>}
    </button>}
  </div>;
}

function Metadata({ kind, value, onChange }) {
  const groups = kind === 'garment' ? [
    { key: 'type', title: '服装类型', choices: ['连衣裙', '外套', '夹克', '衬衣', 'T恤', '针织衫', '内搭', '裤装', '短裤', '半裙', '套装', '配饰'] },
    { key: 'gender', title: '性别', choices: ['女装', '男装', '男女通用款'] },
    { key: 'age', title: '年龄', choices: AGES },
  ] : [{ key: 'gender', title: '性别', choices: ['女性', '男性'] }, { key: 'age', title: '年龄', choices: AGES }];
  return <details className="metadata popover-parent">
    <summary>{groups.map(group => value[group.key] || group.title).join('  |  ')}<ChevronDown size={13} /></summary>
    <div className="popover metadata-popover">{groups.map(group => <div key={group.key}><p className="field-title">{group.title}</p><div className="chips">{group.choices.map(choice => <button type="button" key={choice} className={value[group.key] === choice ? 'chip selected' : 'chip'} onClick={() => onChange({ ...value, [group.key]: value[group.key] === choice ? '' : choice })}>{choice}</button>)}</div></div>)}</div>
  </details>;
}

function SettingsModal({ settings, onSave, onClose }) {
  const [draft, setDraft] = useState(settings);
  const [visible, setVisible] = useState(false);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState(null);
  async function checkConnection() {
    if (!draft.key.trim()) { setFeedback({ message: '请输入 API Key' }); return; }
    setChecking(true);
    setFeedback(null);
    try { await apiRequest('/models', draft.key.trim(), { signal: AbortSignal.timeout(20000) }); setFeedback({ message: '连接成功，API Key 验证通过', success: true }); }
    catch (error) { setFeedback({ message: error.name === 'TimeoutError' ? '验证超时，请检查网络后重试' : error.message }); }
    finally { setChecking(false); }
  }
  return <Modal title="API 设置" subtitle="连接你的生图服务" onClose={onClose}>
    <form className="settings-form" onSubmit={event => { event.preventDefault(); onSave({ ...draft, key: draft.key.trim() }); }}>
      <label className="form-field">Base URL<div className="readonly-value"><ShieldCheck size={16} />{API_BASE}</div></label>
      <label className="form-field" htmlFor="api-key">API Key</label>
      <div className="secret-input"><KeyRound size={16} /><input id="api-key" type={visible ? 'text' : 'password'} autoComplete="off" placeholder="输入你的 API Key" value={draft.key} onChange={event => setDraft({ ...draft, key: event.target.value })} /><IconButton label={visible ? '隐藏 Key' : '显示 Key'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</IconButton></div>
      <label className="check-row"><input type="checkbox" checked={draft.remember} onChange={event => setDraft({ ...draft, remember: event.target.checked })} />在此浏览器记住 Key</label>
      <p className="muted small">勾选后保存在此浏览器的本地存储中。Key 随生图请求经本地服务发送至 {API_BASE}。</p>
      <label className="form-field" htmlFor="default-model">默认模型<select id="default-model" value={draft.model} onChange={event => setDraft({ ...draft, model: event.target.value })}>{IMAGE_MODELS.map(model => <option key={model}>{model}</option>)}</select></label>
      <label className="form-field">请求模式<select value={draft.protocol} onChange={event => setDraft({ ...draft, protocol: event.target.value })}><option value="sync">OpenAI 标准接口</option><option value="async">异步任务接口（Sub2API）</option></select></label>
      <p className="muted small">标准模式使用 /v1/images/edits。异步模式支持任务 ID 查询与中断恢复，需要服务商支持。</p>
      {feedback && <p className={feedback.success ? 'settings-feedback success' : 'settings-feedback'} role="status">{feedback.message}</p>}
      <div className="modal-footer"><button type="button" className="button secondary" onClick={checkConnection} disabled={checking}>{checking ? <LoaderCircle className="spin" size={15} /> : <Aperture size={15} />}测试连接</button><button type="submit" className="button primary"><Check size={16} />保存设置</button></div>
    </form>
  </Modal>;
}

function App() {
  const [settings, setSettings] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('batchart-settings') || '{}');
      return { key: saved.key || sessionStorage.getItem('batchart-key') || '', remember: !!saved.key, model: resolveImageModel(saved.model), protocol: saved.protocol || 'sync' };
    } catch { return { key: '', remember: false, model: DEFAULT_MODEL, protocol: 'sync' }; }
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [view, setView] = useState('create');
  const [clothing, setClothing] = useState([]);
  const [details, setDetails] = useState([]);
  const [modelImages, setModelImages] = useState([]);
  const [references, setReferences] = useState([]);
  const [mode, setMode] = useState('upload');
  const [garmentInfo, setGarmentInfo] = useState({ type: '', gender: '', age: '' });
  const [modelInfo, setModelInfo] = useState({ gender: '', age: '' });
  const [design, setDesign] = useState({ platform: '淘宝', composition: '不限', background: '非白底图' });
  const [description, setDescription] = useState('');
  const [removeWatermark, setRemoveWatermark] = useState(false);
  const [ratio, setRatio] = useState('3:4');
  const [resolution, setResolution] = useState('2K');
  const [quality, setQuality] = useState('medium');
  const [count, setCount] = useState(2);
  const [tasks, setTasks] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [preview, setPreview] = useState(null);
  const [gallery, setGallery] = useState(false);
  const [styleFilter, setStyleFilter] = useState('全部流派');
  const [selectedStyle, setSelectedStyle] = useState('studio');
  const [referenceBusy, setReferenceBusy] = useState(false);
  const [dateFilter, setDateFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [batchMode, setBatchMode] = useState(false);
  const [selection, setSelection] = useState([]);
  const polling = useRef(new Set());
  const toastTimer = useRef(null);

  function notify(message, type = 'error') {
    clearTimeout(toastTimer.current);
    setToast({ message, type });
    toastTimer.current = setTimeout(() => setToast(null), 5500);
  }

  useEffect(() => {
    getTasks().then(stored => {
      const restored = stored.map(task => ['submitting', 'queued', 'processing'].includes(task.status) ? { ...task, status: task.taskId ? 'interrupted' : 'uncertain', error: task.taskId ? '点击恢复查询，继续获取服务端结果。' : '页面在请求完成前关闭，请先检查服务商记录，再决定是否重新生成。' } : task);
      setTasks(restored.sort((a, b) => b.createdAt - a.createdAt));
      setLoaded(true);
    }).catch(() => { setLoaded(true); notify('无法读取本地创作历史，请检查浏览器存储权限'); });
    function closePopovers(event) {
      document.querySelectorAll('details[open]').forEach(element => { if (!element.contains(event.target)) element.removeAttribute('open'); });
    }
    document.addEventListener('click', closePopovers);
    return () => { document.removeEventListener('click', closePopovers); clearTimeout(toastTimer.current); };
  }, []);

  async function persistTask(task) {
    setTasks(current => [task, ...current.filter(item => item.id !== task.id)].sort((a, b) => b.createdAt - a.createdAt));
    try { await saveTask(task); }
    catch { notify('本地历史保存失败，可能是存储空间不足。请及时下载生成图片。'); }
  }

  function saveSettings(next) {
    try {
      localStorage.setItem('batchart-settings', JSON.stringify({ model: next.model, protocol: next.protocol, ...(next.remember ? { key: next.key } : {}) }));
      if (next.remember) sessionStorage.removeItem('batchart-key');
      else sessionStorage.setItem('batchart-key', next.key);
    } catch { notify('浏览器无法保存设置，当前页面仍可使用已输入的 Key'); }
    setSettings(next);
    setSettingsOpen(false);
    notify(next.key ? 'API 设置已保存' : 'API Key 已清除', 'success');
  }

  async function finishTask(task, payload) {
    const images = extractImages(payload);
    if (!images.length) throw new Error('接口未返回图片。请检查返回格式和模型能力。');
    const outputs = [];
    for (const source of images) {
      if (source.startsWith('data:')) {
        const blob = await (await fetch(source)).blob();
        outputs.push({ blob });
      } else {
        // Signed result URLs receive no API authorization header.
        try {
          const response = await fetch(source, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
          if (!response.ok) throw new Error('download failed');
          outputs.push({ blob: await response.blob() });
        } catch { outputs.push({ url: source }); }
      }
    }
    const completed = { ...task, status: 'completed', outputs, error: '', completedAt: Date.now() };
    await persistTask(completed);
    return completed;
  }

  async function pollTask(task, key) {
    if (polling.current.has(task.id)) return;
    polling.current.add(task.id);
    let current = { ...task, status: 'processing', error: '' };
    await persistTask(current);
    const started = Date.now();
    let failures = 0;
    try {
      while (Date.now() - started < 30 * 60 * 1000) {
        let payload;
        try { payload = await apiRequest(`/images/tasks/${encodeURIComponent(task.taskId)}`, key); failures = 0; }
        catch (error) {
          failures++;
          if (failures >= 3) throw error;
          await wait(4000);
          continue;
        }
        const status = String(payload?.status || payload?.data?.status || '').toLowerCase();
        if (['completed', 'succeeded', 'ready', 'done', 'success'].includes(status)) return await finishTask(current, payload);
        if (['failed', 'cancelled', 'canceled', 'error'].includes(status)) {
          const reason = payload.error?.message || payload.message;
          const failed = { ...current, status: 'failed', error: typeof reason === 'string' ? reason.replaceAll(key, '[已隐藏]') : '服务端任务失败，请检查服务商记录。' };
          await persistTask(failed);
          return failed;
        }
        await wait(3000);
      }
      throw new Error('等待结果超过 30 分钟，可稍后恢复查询。');
    } catch (error) {
      await persistTask({ ...current, status: 'interrupted', error: `${error.message} 可恢复查询同一任务。` });
    } finally { polling.current.delete(task.id); }
  }

  async function executeTask(task, requestInput, key, protocol) {
    let current = { ...task, status: 'submitting' };
    await persistTask(current);
    try {
      const request = makeImageBody(requestInput);
      const payload = await apiRequest(`/images/${request.operation}${protocol === 'async' ? '/async' : ''}`, key, { method: 'POST', body: request.body, headers: request.headers });
      if (extractImages(payload).length) return await finishTask(current, payload);
      const taskId = payload?.task_id || payload?.id || payload?.data?.task_id || payload?.data?.id;
      if (!taskId) throw new Error('接口未返回图片或任务 ID，请检查服务商记录。');
      current = { ...current, taskId: String(taskId), status: 'processing' };
      await persistTask(current);
      return await pollTask(current, key);
    } catch (error) {
      const rejected = error.status >= 400 && error.status < 500 && ![408, 409].includes(error.status);
      await persistTask({ ...current, status: current.taskId ? 'interrupted' : rejected ? 'failed' : 'uncertain', error: error.message });
    }
  }

  async function generate() {
    if (busy) return;
    if (!settings.key) { setSettingsOpen(true); notify('请先设置 API Key'); return; }
    if (!clothing.length) { notify('请先上传服装图'); return; }
    if (mode !== 'auto' && !references.length) { notify('请上传或选择至少一张参考图'); return; }
    const sharedSize = [...clothing, ...details, ...modelImages].reduce((sum, item) => sum + item.blob.size, 0);
    const largestReference = mode === 'auto' ? 0 : Math.max(0, ...references.map(item => item.blob.size));
    if (sharedSize + largestReference > 99 * 1024 * 1024) { notify('单个任务图片总大小超过 99 MB，请压缩或减少图片'); return; }
    setBusy(true);
    const snapshot = { ...settings };
    const inputs = mode === 'auto' ? [null] : references;
    const jobs = inputs.map(reference => {
      const compiled = composeRequest({ clothing, details, modelImage: modelImages[0], reference, description, garmentInfo, modelInfo, mode, design, removeWatermark: mode !== 'auto' && removeWatermark });
      const task = { id: crypto.randomUUID(), createdAt: Date.now(), status: 'queued', kind: 'tryon', title: mode === 'auto' ? `${design.platform} · 自动设计` : reference.name, prompt: compiled.prompt, description, model: snapshot.model, ratio, resolution, quality, count, size: pixelSize(ratio, resolution), outputs: [] };
      return { task, input: { ...compiled, model: snapshot.model, count, size: task.size, quality } };
    });
    for (const { task } of jobs) await persistTask(task);
    notify(`已创建 ${jobs.length} 个任务，每个任务生成 ${count} 张`, 'success');
    let cursor = 0;
    async function worker() {
      while (cursor < jobs.length) {
        const job = jobs[cursor++];
        await executeTask(job.task, job.input, snapshot.key, snapshot.protocol);
      }
    }
    await Promise.all(Array.from({ length: Math.min(2, jobs.length) }, worker));
    setBusy(false);
  }

  async function generateReference() {
    if (referenceBusy) return;
    if (!settings.key) { setGallery(false); setSettingsOpen(true); notify('请先设置 API Key'); return; }
    const style = STYLES.find(item => item.id === selectedStyle);
    const prompt = `${style.prompt}。一位成年${modelInfo.gender === '男性' ? '男性' : '女性'}时装模特穿着简洁的基础服装。用于服装换装的摄影姿势与场景参考。`;
    const task = { id: crypto.randomUUID(), createdAt: Date.now(), status: 'queued', kind: 'reference', title: `${style.title} · 系统参考图`, prompt, model: settings.model, count: 1, ratio, resolution, quality, size: pixelSize(ratio, resolution), outputs: [] };
    setReferenceBusy(true);
    notify('正在生成系统参考图，可在创作历史查看进度', 'success');
    const result = await executeTask(task, { prompt, model: settings.model, count: 1, size: task.size, quality }, settings.key, settings.protocol);
    setReferenceBusy(false);
    if (result?.status === 'completed') notify('系统参考图已生成，点击图片即可添加', 'success');
  }

  async function useOutput(output, name, destination = 'reference') {
    if (destination === 'reference' && references.length >= 8) { notify('最多选择 8 张参考图'); return; }
    try {
      let blob = output.blob;
      if (!blob) {
        const response = await fetch(output.url, { referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error();
        blob = await response.blob();
      }
      const image = { id: crypto.randomUUID(), blob, name: `${name}.png`, url: URL.createObjectURL(blob) };
      if (destination === 'reference') {
        setReferences(current => [...current, image].slice(0, 8));
        setMode('system');
      } else setModelImages([image]);
      notify(destination === 'reference' ? '已添加为参考图' : '已设为模特图', 'success');
    } catch { notify('图片链接暂时无法读取，请下载后手动上传'); }
  }

  async function removeSelected() {
    const deletable = tasks.filter(task => selection.includes(task.id) && canSelect(task));
    try {
      await Promise.all(deletable.map(task => deleteTask(task.id)));
      setTasks(current => current.filter(task => !deletable.some(item => item.id === task.id)));
      setSelection([]);
      notify(`已删除 ${deletable.length} 条本地记录`, 'success');
    } catch { notify('删除历史记录失败，请重试'); }
  }

  const visibleTasks = tasks.filter(task => {
    const date = new Date(task.createdAt);
    const today = new Date();
    const dateMatch = dateFilter === 'all' || (dateFilter === 'today' ? date.toDateString() === today.toDateString() : Date.now() - task.createdAt < 7 * 86400000);
    return dateMatch && (statusFilter === 'all' || task.status === statusFilter);
  });
  const selectableTasks = visibleTasks.filter(canSelect);
  const referenceTasks = tasks.filter(task => task.kind === 'reference' && task.status === 'completed');
  const referenceCount = mode === 'auto' ? 1 : references.length;
  const totalImages = referenceCount * count;

  return <div className="app-shell">
    {sidebarOpen && <button className="sidebar-shade" aria-label="关闭导航" onClick={() => setSidebarOpen(false)} />}
    <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#" onClick={event => { event.preventDefault(); setView('create'); }}><span className="brand-mark"><Aperture size={29} strokeWidth={1.5} /></span><span><strong>BatchArt <span>AI</span></strong><small>服装视觉创作工作台</small></span></a>
      <div className="workspace-label"><span className="workspace-dot" />我的创作空间</div>
      <div className="nav-section-label">创作</div>
      <nav className="main-nav">
        <button className={view === 'create' ? 'nav-item active' : 'nav-item'} onClick={() => { setView('create'); setSidebarOpen(false); }}><ImagePlus size={18} /><span>图片创作</span><ChevronDown size={13} /></button>
        {view === 'create' && <div className="sub-nav"><span />自由换衣</div>}
        <button className="nav-item" onClick={() => { setMode('auto'); setView('create'); setSidebarOpen(false); }}><WandSparkles size={18} /><span>自动设计</span></button>
      </nav>
      <div className="nav-section-label asset-label">资产中心</div>
      <nav><button className={view === 'history' ? 'nav-item active' : 'nav-item'} onClick={() => { setView('history'); setSidebarOpen(false); }}><History size={18} /><span>创作历史</span><span className="nav-count">{tasks.length}</span></button></nav>
      <div className="sidebar-bottom">
        <button className="key-card" onClick={() => setSettingsOpen(true)}><span className="key-icon"><KeyRound size={18} /></span><span><strong>生图 API</strong><small><i className={settings.key ? 'connected' : ''} />{settings.key ? 'API Key 已设置' : '设置 API Key'}</small></span><ArrowUpRight size={15} /></button>
        <button className="nav-item settings-nav" onClick={() => setSettingsOpen(true)}><Settings2 size={17} /><span>接口设置</span></button>
        <div className="sidebar-foot"><span>BatchArt AI</span></div>
      </div>
    </aside>

    <main className="main-content">
      <header className="topbar"><div className="breadcrumb"><IconButton label="打开导航" onClick={() => setSidebarOpen(true)}><Menu size={20} /></IconButton><span>{view === 'create' ? '图片创作' : '资产中心'}</span><ChevronLeft size={14} className="breadcrumb-arrow" /><strong>{view === 'create' ? '自由换衣' : '创作历史'}</strong></div><div className="topbar-right"><span className="service-label"><span className="status-dot" />OpenAI 兼容接口</span><button className={`connection-button ${settings.key ? 'is-connected' : ''}`} onClick={() => setSettingsOpen(true)}><KeyRound size={14} />{settings.key ? 'API 已配置' : '配置 API Key'}<Settings2 size={13} /></button></div></header>
      <div className="page-heading"><div className="page-title"><div className="heading-icon">{view === 'create' ? <Shirt size={21} /> : <History size={21} />}</div><h1>{view === 'create' ? '自由换衣' : '创作历史'}</h1></div><button className="text-button help-button" onClick={() => setPreview({ help: true })}><CircleHelp size={15} />使用指南</button></div>

      <div className={`workspace ${view === 'history' ? 'history-only' : ''}`}>
        {view === 'create' && <section className="editor-panel" aria-label="自由换衣设置">
          <div className="editor-notice"><Layers2 size={15} /><span>可上传多张<strong>参考图</strong>，每张参考图将分别创建一个任务</span></div>
          <div className="editor-scroll">
            <div className="source-grid">
              <section className="source-card clothing-card"><div className="card-title"><span>选择服装 <em>*</em></span><span className="muted count-label">{clothing.length}/6</span></div>
                <UploadArea label="添加服装图" items={clothing} onChange={setClothing} limit={6} notify={notify} />
                <UploadArea label="添加细节图" items={details} onChange={setDetails} limit={6} compact detail notify={notify} />
                <p className="upload-hint">多张图片请使用同一套服装</p>
                <Metadata kind="garment" value={garmentInfo} onChange={setGarmentInfo} />
              </section>
              <section className="source-card model-card"><div className="card-title"><span>选择模特</span><span className="optional">选填</span></div>
                <UploadArea label="添加模特图" items={modelImages} onChange={setModelImages} limit={1} notify={notify} />
                <div className="model-hint"><UserRound size={14} /><span>上传指定模特，保持人物形象</span></div>
                <Metadata kind="model" value={modelInfo} onChange={setModelInfo} />
              </section>
            </div>

            <section className="reference-card"><div className="card-title"><div>选择参考图 {mode !== 'auto' && <em>*</em>}<span className="optional">{mode === 'auto' ? 'AI 设计' : '可多选'}</span></div><button className="text-button upload-rules" onClick={() => setPreview({ rules: true })}><CircleHelp size={13} />上传规则</button></div>
              <div className="reference-tabs" role="tablist" aria-label="参考图来源">{[['upload', '上传参考图'], ['system', '系统生成参考图'], ['auto', '自动设计']].map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={mode === id} className={mode === id ? 'selected' : ''} onClick={() => setMode(id)}>{label}</button>)}</div>
              {mode === 'auto' ? <div className="design-options"><p><Sparkles size={14} />AI 根据服装设计适合平台的拍摄方案</p>{[
                ['platform', '平台', ['淘宝', '唯品会', '亚马逊', '小红书', 'Instagram']],
                ['composition', '构图', ['不限', '上半身图', '下半身图', '全身图']],
                ['background', '背景', ['非白底图', '白底图']],
              ].map(([key, title, choices]) => <div className="design-row" key={key}><span>{title}</span><div className="chips">{choices.map(choice => <button type="button" key={choice} className={design[key] === choice ? 'chip selected' : 'chip'} onClick={() => setDesign({ ...design, [key]: choice })}>{choice}</button>)}</div></div>)}</div> : <>
                <div className="reference-upload"><UploadArea label="添加参考图" items={references} onChange={setReferences} limit={8} notify={notify} onChoose={mode === 'system' ? () => setGallery(true) : undefined} /></div>
                <div className="reference-bottom"><label className="check-row watermark-control" title="生成时跳过参考图上的叠加水印"><input type="checkbox" checked={removeWatermark} disabled={!references.length} onChange={event => setRemoveWatermark(event.target.checked)} />去除水印</label><span className="counter">{references.length}<span> / 8</span></span></div>
              </>}
            </section>
            <div className="format-hint"><ShieldCheck size={13} />支持 JPG、PNG、WebP，单张最大 20 MB</div>
          </div>

          <div className="composer-wrap"><div className="composer"><label className="sr-only" htmlFor="generation-prompt">生成描述</label><textarea id="generation-prompt" value={description} onChange={event => setDescription(event.target.value)} placeholder="继续补充你的创作想法，例如场景、姿态或光线…" maxLength={6000} /><div className="composer-toolbar">
            <details className="parameter popover-parent model-parameter"><summary title={settings.model}><Aperture size={13} /><span>{settings.model.replace('gpt-image-', 'GPT Image ')}</span><ChevronDown size={12} /></summary><div className="popover parameter-popover model-options"><p className="field-title">生成模型</p>{IMAGE_MODELS.map(model => <button type="button" className={model === settings.model ? 'option selected' : 'option'} key={model} onClick={event => { saveSettings({ ...settings, model }); event.currentTarget.closest('details').removeAttribute('open'); }}>{model}{model === settings.model && <Check size={14} />}</button>)}<p className="field-title">生成质量</p><div className="chips">{[['low', '快速'], ['medium', '标准'], ['high', '精细']].map(([id, label]) => <button type="button" key={id} className={quality === id ? 'chip selected' : 'chip'} onClick={() => setQuality(id)}>{label}</button>)}</div></div></details>
            <details className="parameter popover-parent"><summary aria-label="选择图片比例和分辨率"><span>{ratio} <span className="muted">{resolution}</span></span><ChevronDown size={12} /></summary><div className="popover parameter-popover size-options"><p className="field-title">图片比例</p><div className="ratio-grid">{RATIOS.map(item => <button type="button" className={ratio === item ? 'ratio-option selected' : 'ratio-option'} key={item} onClick={() => setRatio(item)}><span className="ratio-shape" style={item === '智能' ? {} : { aspectRatio: item.replace(':', '/'), width: item.split(':')[0] / item.split(':')[1] > 1 ? 22 : undefined, height: item.split(':')[0] / item.split(':')[1] <= 1 ? 22 : undefined }} />{item}</button>)}</div><p className="field-title">分辨率</p><div className="chips">{['1K', '2K', '3K'].map(item => <button type="button" className={resolution === item ? 'chip selected' : 'chip'} key={item} onClick={() => setResolution(item)}>{item}</button>)}</div><p className="muted small actual-size">{pixelSize(ratio, resolution)} px · 具体支持范围由模型决定</p></div></details>
            <details className="parameter popover-parent quantity-parameter"><summary aria-label="生成数量">{count} 张<ChevronDown size={12} /></summary><div className="popover parameter-popover quantity-options"><p className="field-title">每张参考图生成数量</p><div className="chips">{[1, 2, 3, 4].map(item => <button type="button" className={count === item ? 'chip selected' : 'chip'} key={item} onClick={event => { setCount(item); event.currentTarget.closest('details').removeAttribute('open'); }}>{item} 张</button>)}</div></div></details>
          </div></div>
            <div className="generate-row"><span className="generation-summary">{referenceCount ? <>{referenceCount} 个任务<span>·</span>共 {totalImages} 张图片</> : '上传服装与参考图，开启创作'}</span><button type="button" className="generate-button" onClick={generate} disabled={busy || !loaded}>{busy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{busy ? '正在生成' : '开始生成'}{!busy && <ArrowUpRight size={16} />}</button></div>
          </div>
        </section>}

        <section className="history-panel" aria-label="创作历史"><div className="history-toolbar"><div className="history-title"><Clock3 size={16} /><h2>创作历史</h2><span>{tasks.length}</span></div><div className="history-actions"><button className={batchMode ? 'button toolbar-button selected' : 'button toolbar-button'} onClick={() => { setBatchMode(!batchMode); setSelection([]); }}><LayoutGrid size={13} />批量操作</button><select aria-label="日期筛选" value={dateFilter} onChange={event => setDateFilter(event.target.value)}><option value="all">全部日期</option><option value="today">今天</option><option value="week">最近 7 天</option></select></div></div>
          {batchMode && <div className="batch-toolbar"><label className="check-row"><input type="checkbox" disabled={!selectableTasks.length} checked={selectableTasks.length > 0 && selectableTasks.every(task => selection.includes(task.id))} onChange={event => setSelection(event.target.checked ? selectableTasks.map(task => task.id) : [])} />全选</label><span>已选 {selection.length} 项</span><button className="text-button danger" onClick={removeSelected} disabled={!selection.length}><Trash2 size={13} />删除记录</button></div>}
          {tasks.length > 0 && <div className="history-filters">{[['all', '全部'], ['completed', '已完成'], ['processing', '生成中'], ['uncertain', '待确认']].map(([id, title]) => <button key={id} className={statusFilter === id ? 'selected' : ''} onClick={() => setStatusFilter(id)}>{title}</button>)}</div>}
          <div className="history-scroll">{visibleTasks.length === 0 ? <div className="empty-state"><div className="empty-art"><div className="empty-card back"><Shirt size={29} strokeWidth={1} /></div><div className="empty-card front"><Image size={33} strokeWidth={1} /><span><Sparkles size={12} /></span></div></div><h3>{tasks.length ? '没有符合条件的记录' : '暂无创作记录'}</h3><p>{tasks.length ? '试试其他日期或任务状态' : '上传服装与参考图，生成结果会展示在这里'}</p></div> : <div className="task-list">{visibleTasks.map(task => <TaskCard key={task.id} task={task} batchMode={batchMode} selected={selection.includes(task.id)} onSelect={() => setSelection(current => current.includes(task.id) ? current.filter(id => id !== task.id) : [...current, task.id])} onPreview={(output, index) => setPreview({ output, task, index })} onResume={() => { if (!settings.key) { setSettingsOpen(true); return; } pollTask(task, settings.key); }} onReuse={() => { setDescription(task.description ?? (task.kind === 'reference' ? task.prompt : '')); setRatio(task.ratio); setResolution(task.resolution); setCount(task.count); setQuality(task.quality); setView('create'); notify('已载入生成参数，请确认当前服装、模特和参考图后生成', 'success'); }} onUse={output => useOutput(output, task.title)} notify={notify} />)}</div>}</div>
          <div className="history-foot"><span className="status-dot" />创作记录保存在当前浏览器<span className="history-foot-right">{API_BASE.replace('https://', '')}<ArrowUpRight size={11} /></span></div>
        </section>
      </div>
    </main>

    {settingsOpen && <SettingsModal settings={settings} onClose={() => setSettingsOpen(false)} onSave={saveSettings} />}
    {gallery && <Modal title="系统生成参考图" subtitle="选择拍摄风格，通过当前 API 生成可复用的参考图" onClose={() => setGallery(false)} wide><div className="gallery-content"><div className="gallery-filters">{['全部流派', 'Lookbook', '商拍图', '网感图'].map(item => <button className={styleFilter === item ? 'chip selected' : 'chip'} key={item} onClick={() => setStyleFilter(item)}>{item}</button>)}</div><div className="style-grid">{STYLES.filter(style => styleFilter === '全部流派' || style.category === styleFilter).map(style => <button className={selectedStyle === style.id ? 'style-card selected' : 'style-card'} key={style.id} onClick={() => setSelectedStyle(style.id)}><div className={`style-art style-${style.id}`} style={{ '--style-color': style.color }}><div className="studio-person"><UserRound size={55} strokeWidth={0.8} /></div><span>{style.category}</span>{selectedStyle === style.id && <i><Check size={14} /></i>}</div><strong>{style.title}</strong><small>{style.subtitle}</small></button>)}</div><div className="reference-generation"><p>每次生成 1 张参考图，使用当前模型与画质设置</p><button className="button primary" disabled={referenceBusy} onClick={generateReference}>{referenceBusy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{referenceBusy ? '生成中' : '生成参考图'}</button></div><h3 className="gallery-title">已生成的参考图 <span>{referenceTasks.reduce((sum, task) => sum + task.outputs.length, 0)}</span></h3>{referenceTasks.length ? <div className="gallery-results">{referenceTasks.flatMap(task => task.outputs.map((output, index) => <button key={`${task.id}-${index}`} onClick={() => useOutput(output, task.title)}><OutputImage output={output} alt={task.title} /><span><Plus size={14} />添加参考图</span></button>))}</div> : <div className="gallery-empty"><ImagePlus size={24} /><p>选择一种拍摄风格，生成第一张参考图</p></div>}</div></Modal>}
    {preview?.output && <Modal title="作品预览" subtitle={`${preview.task.model} · ${preview.task.size} · ${dateLabel(preview.task.createdAt)}`} onClose={() => setPreview(null)} wide><div className="preview-image"><OutputImage output={preview.output} alt="生成结果大图" /></div><div className="preview-footer"><button className="button secondary" onClick={() => useOutput(preview.output, preview.task.title, 'model')}><UserRound size={15} />用作模特图</button><button className="button secondary" onClick={() => useOutput(preview.output, preview.task.title)}><ImagePlus size={15} />用作参考图</button><DownloadButton output={preview.output} filename={`BatchArt-${preview.task.id}-${preview.index + 1}.png`} notify={notify} /></div></Modal>}
    {preview?.help && <Modal title="自由换衣使用指南" onClose={() => setPreview(null)}><div className="help-content"><div><span>1</span><section><h3>上传服装与模特</h3><p>服装图展示需要试穿的整套衣服，细节图补充面料与工艺。模特图选填，用于指定人物形象。</p></section></div><div><span>2</span><section><h3>选择参考方式</h3><p>上传参考图来指定姿态与场景，或在系统参考图中生成拍摄参考。自动设计可直接根据平台、构图与背景生成。</p></section></div><div><span>3</span><section><h3>配置 API 并开始生成</h3><p>在接口设置中填写 API Key。多张参考图会分别创建任务，每张参考图按所选数量出图，结果可预览、下载与复用。</p></section></div><p className="help-note">生图使用你的 API 额度，具体费用和支持的尺寸由服务商与模型决定。遇到待确认任务，请先检查服务商记录。异步任务可通过恢复查询获取结果。</p></div></Modal>}
    {preview?.rules && <Modal title="图片上传规则" onClose={() => setPreview(null)}><div className="rules-content"><p>支持 JPG、PNG、WebP，单张最大 20 MB。</p><p>服装图与细节图各最多 6 张，请使用同一套服装。模特图最多 1 张，参考图最多 8 张。</p><p>参考图应清晰展示人物姿态、构图和拍摄场景。每张参考图会分别创建一个生成任务。</p><p>请确保你拥有上传图片的使用权，并取得相关人物授权。</p></div></Modal>}
    {toast && <div role="status" className={`toast toast-${toast.type}`}>{toast.type === 'success' ? <Check size={17} /> : <CircleHelp size={17} />}<span>{toast.message}</span><button aria-label="关闭提示" onClick={() => setToast(null)}><X size={15} /></button></div>}
  </div>;
}

function OutputImage({ output, alt, ...props }) {
  const [source, setSource] = useState(output.url || '');
  useEffect(() => {
    if (!output.blob) { setSource(output.url); return; }
    const url = URL.createObjectURL(output.blob);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [output]);
  return <img {...props} src={source || undefined} alt={alt} loading="lazy" referrerPolicy="no-referrer" />;
}

function DownloadButton({ output, filename, notify, compact = false }) {
  const [downloading, setDownloading] = useState(false);
  async function download() {
    setDownloading(true);
    try {
      let blob = output.blob;
      if (!blob) {
        const response = await fetch(output.url, { referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error();
        blob = await response.blob();
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      notify('下载失败，图片可能已过期或被跨域策略拦截。可在大图预览中保存。');
    } finally { setDownloading(false); }
  }
  return <button className={compact ? 'icon-button' : 'button primary'} onClick={download} disabled={downloading} aria-label="下载图片" title="下载图片">{downloading ? <LoaderCircle size={15} className="spin" /> : <ArrowDownToLine size={15} />}{!compact && '下载图片'}</button>;
}

function TaskCard({ task, batchMode, selected, onSelect, onPreview, onResume, onReuse, onUse, notify }) {
  const active = ['queued', 'submitting', 'processing'].includes(task.status);
  const selectable = canSelect(task);
  return <article className={`task-card task-${task.status}`}><div className="task-header"><div className="task-info">{batchMode && <input type="checkbox" aria-label={`选择任务 ${task.title}`} checked={selected} onChange={onSelect} disabled={!selectable} />}<span className={`task-status ${active ? 'status-active' : ''}`}>{active ? <LoaderCircle size={12} className="spin" /> : task.status === 'completed' ? <Check size={12} /> : <CircleHelp size={12} />}{STATUS[task.status]}</span><time>{dateLabel(task.createdAt)}</time></div><button className="text-button reuse-button" onClick={onReuse}><Copy size={12} />复用参数</button></div><div className="task-meta"><span>{task.title}</span><small>{task.ratio} · {task.resolution} · {task.count} 张</small></div>
    {task.outputs.length ? <div className="output-grid">{task.outputs.map((output, index) => <div className="output-item" key={index}><button className="output-preview" aria-label={`预览生成结果 ${index + 1}`} onClick={() => onPreview(output, index)}><OutputImage output={output} alt={`${task.title} 生成结果 ${index + 1}`} /><span className="expand-icon"><Expand size={16} /></span></button><div className="output-actions"><button className="text-button" onClick={() => onUse(output)}><Plus size={12} />用作参考</button><DownloadButton output={output} filename={`BatchArt-${task.id}-${index + 1}.png`} compact notify={notify} /></div></div>)}</div> : <div className={`task-placeholder ${active ? 'is-active' : ''}`}>{active ? <><LoaderCircle size={23} className="spin" /><span>{task.status === 'queued' ? '已排入创作队列' : task.status === 'submitting' ? '正在向生图接口提交请求' : 'AI 正在创作，请稍候'}</span><small>可以继续编辑下一组创作</small></> : <><CircleHelp size={23} /><p>{task.error}</p>{task.taskId && <button className="button secondary" onClick={onResume}><History size={14} />恢复查询</button>}</>}</div>}
    {task.taskId && <div className="task-id">任务 ID <code>{task.taskId}</code><IconButton label="复制任务 ID" onClick={async () => { try { await navigator.clipboard.writeText(task.taskId); notify('任务 ID 已复制', 'success'); } catch { notify('复制失败，请手动选择任务 ID'); } }}><Copy size={11} /></IconButton></div>}
  </article>;
}

createRoot(document.getElementById('root')).render(<App />);
