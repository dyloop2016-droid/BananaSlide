import React, { useEffect, useRef, useState } from 'react';
import {
  GenerationSettings,
  ApiKeys,
  GeneratorType,
  ModelType,
  AspectRatio,
  ImageSize,
  VolcengineModel,
  VolcengineResolution,
  VOLCENGINE_ASPECT_RATIOS
} from '../types';
import { ImageGeneratorFactory } from '../services/imageGeneratorFactory';
import {
  loadAssets,
  saveAsset,
  snapshotSettings,
  DesignAsset,
  AssetVersion
} from '../services/assetStorage';
import {
  Upload,
  X,
  Sparkles,
  Loader2,
  Download,
  ZoomIn,
  Brush,
  ImagePlus,
  RotateCcw,
  FilePlus,
  Layout
} from 'lucide-react';

interface SinglePageDesignProps {
  settings: GenerationSettings;
  apiKeys: ApiKeys;
  onSettingsChange: (newSettings: GenerationSettings) => void;
  onPreview: (image: string) => void;
  pendingReferences: string[];
  onPendingReferencesHandled: () => void;
  onSendToWorkspaceRef: (image: string) => void;
}

interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAX_REFS = 3;

const GEMINI_RATIOS = [
  { val: AspectRatio.WIDESCREEN, label: '16:9' },
  { val: AspectRatio.VERTICAL, label: '9:16' },
  { val: AspectRatio.LANDSCAPE, label: '4:3' },
  { val: AspectRatio.PORTRAIT, label: '3:4' },
  { val: AspectRatio.SQUARE, label: '1:1' }
];

const loadImage = (src: string): Promise<HTMLImageElement> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
};

const toBase64 = (dataUrl: string) => dataUrl.split(',')[1];

const cropRegion = async (base64: string, region: Region): Promise<string> => {
  const img = await loadImage(`data:image/png;base64,${base64}`);
  const sx = Math.round(region.x * img.naturalWidth);
  const sy = Math.round(region.y * img.naturalHeight);
  const sw = Math.max(16, Math.round(region.w * img.naturalWidth));
  const sh = Math.max(16, Math.round(region.h * img.naturalHeight));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法裁剪图片区域');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return toBase64(canvas.toDataURL('image/png'));
};

const compositeRegion = async (base64: string, patch: string, region: Region): Promise<string> => {
  const img = await loadImage(`data:image/png;base64,${base64}`);
  const patchImg = await loadImage(`data:image/png;base64,${patch}`);

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法合成图片');

  ctx.drawImage(img, 0, 0);
  ctx.drawImage(
    patchImg,
    region.x * img.naturalWidth,
    region.y * img.naturalHeight,
    region.w * img.naturalWidth,
    region.h * img.naturalHeight
  );
  return toBase64(canvas.toDataURL('image/png'));
};

const MAX_REF_EDGE = 2048;

// 参考图统一转为 PNG：后续缩略图、裁剪、接口都按 data:image/png 处理，直传 JPEG/WebP 会出现格式与声明不一致
const fileToReferenceBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = async () => {
      try {
        const img = await loadImage(reader.result as string);
        const scale = Math.min(1, MAX_REF_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('无法处理参考图');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(toBase64(canvas.toDataURL('image/png')));
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

const buildDesignPrompt = (settings: GenerationSettings, description: string, refCount: number) => {
  const lines: string[] = [];
  lines.push('你是资深视觉设计师，请完成一张高品质的单页视觉设计（幻灯片单页）。');
  if (refCount > 0) {
    lines.push(`已提供 ${refCount} 张参考图，请综合提炼其版式结构、配色体系与视觉语言，不要简单拼接或照搬。`);
  }
  lines.push(`【设计风格】${settings.pptStyle || '现代极简商务'}`);
  if (settings.colorScheme) lines.push(`【配色方案】${settings.colorScheme}`);
  if (settings.designRequirements) lines.push(`【细节要求】${settings.designRequirements}`);
  if (description) lines.push(`【本页设计描述】${description}`);
  lines.push('【输出要求】构图完整、层级清晰、留白得当；如有文字请保证清晰可读、无乱码；不要出现多余边框、水印或拼图痕迹。');
  return lines.join('\n');
};

const buildRegionEditPrompt = (editPrompt: string) => {
  return [
    '这是一张设计画面的局部截图，你只需要重绘该局部区域。',
    `修改要求：${editPrompt}`,
    '请保持与整体画面一致的风格、配色、光影、质感与透视关系。',
    '输出高清的局部画面，不要添加边框、水印、编号或说明文字。'
  ].join('\n');
};

const SinglePageDesign: React.FC<SinglePageDesignProps> = ({
  settings,
  apiKeys,
  onSettingsChange,
  onPreview,
  pendingReferences,
  onPendingReferencesHandled,
  onSendToWorkspaceRef
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const [sessionId, setSessionId] = useState<string>(() => crypto.randomUUID());
  const [sessionCreatedAt, setSessionCreatedAt] = useState<number>(() => Date.now());
  const [referenceImages, setReferenceImages] = useState<string[]>([]);
  const [refNotice, setRefNotice] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<'idle' | 'generating' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [versions, setVersions] = useState<string[]>([]);          // 仅图像，与 versionMeta 对齐
  const [versionMeta, setVersionMeta] = useState<AssetVersion[]>([]); // 版本元数据（含类型/提示词/时间）
  const [currentIndex, setCurrentIndex] = useState(0);

  const [selection, setSelection] = useState<Region | null>(null);
  const [editPrompt, setEditPrompt] = useState('');
  const [editStatus, setEditStatus] = useState<'idle' | 'generating' | 'error'>('idle');
  const [editError, setEditError] = useState('');

  const currentImage = versions[currentIndex] || null;
  const keyMissing = settings.generatorType === GeneratorType.GEMINI
    ? !apiKeys.geminiApiKey
    : !apiKeys.volcengineSecretKey;

  const resetRegionState = () => {
    setSelection(null);
    setEditPrompt('');
    setEditStatus('idle');
    setEditError('');
  };

  const handleAddReferences = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []) as File[];
    if (files.length === 0) return;

    const remaining = MAX_REFS - referenceImages.length;
    if (remaining <= 0) {
      e.target.value = '';
      return;
    }

    const next: string[] = [];
    for (const file of files.slice(0, remaining)) {
      try {
        next.push(await fileToReferenceBase64(file));
      } catch (err) {
        console.error('读取参考图失败', err);
      }
    }
    setReferenceImages(prev => [...prev, ...next]);
    setRefNotice('');
    e.target.value = '';
  };

  const removeReference = (index: number) => {
    setReferenceImages(prev => prev.filter((_, i) => i !== index));
    setRefNotice('');
  };

  // 把当前画布上的结果图直接加入参考图，便于基于结果做迭代设计
  const addCurrentAsReference = () => {
    if (!currentImage) return;
    if (referenceImages.includes(currentImage)) {
      setRefNotice('当前结果已在参考图中');
      return;
    }
    if (referenceImages.length >= MAX_REFS) {
      setRefNotice(`参考图已满（${MAX_REFS} 张），请先移除一张`);
      return;
    }
    setReferenceImages(prev => [...prev, currentImage]);
    setRefNotice('已把当前结果加入参考图');
  };

  const selectVersion = (index: number) => {
    setCurrentIndex(index);
    resetRegionState();
  };

  // 把当前会话（参考图/描述/版本历史）写入设计资产库，刷新后不丢失
  const persistSession = async (overrides?: {
    versions?: AssetVersion[];
    referenceImages?: string[];
    description?: string;
  }) => {
    const versionsToSave = overrides?.versions ?? versionMeta;
    const refsToSave = overrides?.referenceImages ?? referenceImages;
    const descToSave = overrides?.description ?? description;
    try {
      const existing = (await loadAssets()).find(a => a.id === sessionId);
      // 空状态不覆盖已有内容：避免恢复时读到旧记录后把版本历史写没了
      const finalVersions = versionsToSave.length > 0 ? versionsToSave : (existing?.versions || []);
      const finalRefs = refsToSave.length > 0 ? refsToSave : (existing?.referenceImages || []);
      const finalDesc = descToSave.trim() ? descToSave : (existing?.description || '');
      if (finalVersions.length === 0 && finalRefs.length === 0 && !finalDesc.trim()) return;

      const now = Date.now();
      const asset: DesignAsset = {
        id: sessionId,
        source: 'single',
        title: finalDesc.trim() || '单页设计',
        description: finalDesc,
        referenceImages: finalRefs,
        settings: snapshotSettings(settings),
        versions: finalVersions,
        createdAt: existing?.createdAt || sessionCreatedAt || now,
        updatedAt: now
      };
      await saveAsset(asset);
    } catch (e) {
      console.warn('保存单页设计资产失败', e);
    }
  };

  // 挂载时恢复最近一次单页会话，实现跨刷新续作
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const all = await loadAssets();
        const mine = all.filter(a => a.source === 'single');
        if (mine.length > 0 && !cancelled) {
          const latest = mine[0]; // loadAssets 已按 updatedAt 降序
          setSessionId(latest.id);
          setSessionCreatedAt(latest.createdAt);
          setReferenceImages(latest.referenceImages || []);
          setDescription(latest.description || '');
          setVersionMeta(latest.versions);
          setVersions(latest.versions.map(v => v.image));
          setCurrentIndex(0);
          setStatus(latest.versions.length > 0 ? 'success' : 'idle');
        }
      } catch (e) {
        console.warn('恢复单页设计会话失败', e);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 接收外部（设计资产 / 工作台结果）一键发送过来的参考图
  useEffect(() => {
    if (pendingReferences.length === 0) return;
    const available = MAX_REFS - referenceImages.length;
    if (available <= 0) {
      setRefNotice(`参考图已满（${MAX_REFS} 张），请先移除一张再发送`);
      onPendingReferencesHandled();
      return;
    }
    const toAdd = pendingReferences.filter(img => !referenceImages.includes(img)).slice(0, available);
    if (toAdd.length > 0) {
      setReferenceImages(prev => [...prev, ...toAdd]);
      setRefNotice(toAdd.length < pendingReferences.length ? `已达上限，仅加入 ${toAdd.length} 张` : '');
    }
    onPendingReferencesHandled();
  }, [pendingReferences]);

  // 参考图/描述/版本变更时防抖落盘；生成或局部修改成功后会立即触发一次保存
  useEffect(() => {
    const timer = setTimeout(() => { persistSession(); }, 600);
    return () => clearTimeout(timer);
  }, [referenceImages, description, versionMeta]);

  const startNewSession = async () => {
    await persistSession(); // 先把当前会话保存下来，旧会话留在资产库中
    setSessionId(crypto.randomUUID());
    setSessionCreatedAt(Date.now());
    setReferenceImages([]);
    setDescription('');
    setVersions([]);
    setVersionMeta([]);
    setCurrentIndex(0);
    setStatus('idle');
    setErrorMessage('');
    resetRegionState();
  };

  const handleGenerate = async () => {
    if (!description.trim() && referenceImages.length === 0) {
      setStatus('error');
      setErrorMessage('请先上传参考图或填写设计描述');
      return;
    }

    setStatus('generating');
    setErrorMessage('');

    try {
      const generator = ImageGeneratorFactory.createGenerator(settings.generatorType, apiKeys);
      const image = await generator.generateFromPrompt(
        settings,
        buildDesignPrompt(settings, description.trim(), referenceImages.length),
        referenceImages
      );

      const now = Date.now();
      const newMeta: AssetVersion[] = [{ image, kind: 'generate', createdAt: now }, ...versionMeta];
      setVersionMeta(newMeta);
      setVersions(prev => [image, ...prev]);
      setCurrentIndex(0);
      setStatus('success');
      resetRegionState();
      await persistSession({ versions: newMeta }); // 立即落盘，避免刷新丢失
    } catch (error: any) {
      console.error('单页设计生成失败:', error);
      setStatus('error');
      setErrorMessage(error.message || '生成失败，请稍后重试');
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!currentImage) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    dragStartRef.current = { x, y };
    setSelection({ x, y, w: 0, h: 0 });
    setEditStatus('idle');
    setEditError('');
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const cy = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    setSelection({
      x: Math.min(start.x, cx),
      y: Math.min(start.y, cy),
      w: Math.abs(cx - start.x),
      h: Math.abs(cy - start.y)
    });
  };

  const handlePointerUp = () => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) return;
    setSelection(prev => {
      if (!prev || prev.w < 0.02 || prev.h < 0.02) return null;
      return prev;
    });
  };

  const handleRegionEdit = async () => {
    if (!currentImage || !selection || !editPrompt.trim()) return;

    setEditStatus('generating');
    setEditError('');

    try {
      const generator = ImageGeneratorFactory.createGenerator(settings.generatorType, apiKeys);
      const crop = await cropRegion(currentImage, selection);

      const ratioW = Math.max(1, Math.round(selection.w * 100));
      const ratioH = Math.max(1, Math.round(selection.h * 100));
      const editSettings: GenerationSettings = {
        ...settings,
        aspectRatio: AspectRatio.CUSTOM,
        customAspectRatio: `${ratioW}:${ratioH}`
      };

      const patch = await generator.generateFromPrompt(
        editSettings,
        buildRegionEditPrompt(editPrompt.trim()),
        [crop]
      );
      const merged = await compositeRegion(currentImage, patch, selection);

      const now = Date.now();
      const editMeta: AssetVersion = {
        image: merged,
        kind: 'edit',
        prompt: editPrompt.trim(),
        createdAt: now
      };
      const newMeta: AssetVersion[] = [editMeta, ...versionMeta];
      setVersionMeta(newMeta);
      setVersions(prev => [merged, ...prev]);
      setCurrentIndex(0);
      resetRegionState();
      await persistSession({ versions: newMeta }); // 局部修改结果也写入版本历史
    } catch (error: any) {
      console.error('局部修改失败:', error);
      setEditStatus('error');
      setEditError(error.message || '局部修改失败，请稍后重试');
    }
  };

  const downloadImage = (base64: string, index: number) => {
    const link = document.createElement('a');
    link.href = `data:image/png;base64,${base64}`;
    link.download = `single-page-v${versions.length - index}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const isGenerating = status === 'generating';
  const isEditing = editStatus === 'generating';

  return (
    <div className="max-w-[1600px] mx-auto p-4 md:p-6 grid grid-cols-1 xl:grid-cols-[400px_1fr] gap-6 pb-20">
      {/* 左侧：Agent 控制面板 */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 space-y-5 h-fit">
        <div>
          <div className="flex items-center gap-2">
            <div className="bg-yellow-500 text-white p-1.5 rounded-lg">
              <Brush size={16} />
            </div>
            <h2 className="text-base font-bold text-gray-900">单页设计</h2>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-700 border border-yellow-200">
              AGENT 模式
            </span>
            <button
              onClick={startNewSession}
              title="保存当前会话并开始新的单页设计（旧会话保留在设计资产中）"
              className="ml-auto flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-md border border-gray-200 text-gray-600 hover:bg-gray-50 hover:text-gray-900 transition-colors"
            >
              <FilePlus size={12} /> 新建
            </button>
          </div>
          <p className="text-xs text-gray-500 mt-2 leading-relaxed">
            上传 1~3 张参考图并描述设计想法，Agent 会整合参考图与提示词生成单页；生成后可框选区域做局部精修。
          </p>
        </div>

        {/* 参考图 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-xs font-bold text-gray-700">
              <ImagePlus size={14} className="text-yellow-600" />
              参考图
            </label>
            <span className="text-[10px] text-gray-400">{referenceImages.length}/{MAX_REFS}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {referenceImages.map((img, idx) => (
              <div key={idx} className="relative group aspect-square rounded-lg overflow-hidden border border-gray-200 bg-gray-50">
                <img src={`data:image/png;base64,${img}`} alt={`参考图 ${idx + 1}`} className="w-full h-full object-cover" />
                <button
                  onClick={() => removeReference(idx)}
                  className="absolute top-1 right-1 bg-black/50 hover:bg-red-500 text-white rounded-full p-0.5 transition-colors"
                  title="移除"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {referenceImages.length < MAX_REFS && (
              <button
                onClick={() => fileInputRef.current?.click()}
                className="aspect-square rounded-lg border-2 border-dashed border-gray-300 flex flex-col items-center justify-center text-gray-400 hover:border-yellow-400 hover:text-yellow-600 hover:bg-yellow-50/50 transition-all"
              >
                <Upload size={16} />
                <span className="text-[10px] mt-1">添加</span>
              </button>
            )}
          </div>
          <input type="file" ref={fileInputRef} className="hidden" accept="image/*" multiple onChange={handleAddReferences} />
          {refNotice && (
            <p className="text-[10px] text-amber-600 leading-relaxed">{refNotice}</p>
          )}
        </div>

        {/* 设计描述 */}
        <div className="space-y-2">
          <label className="flex items-center gap-1.5 text-xs font-bold text-gray-700">
            <Sparkles size={14} className="text-yellow-600" />
            设计描述提示词
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="描述这一页的主题、结构、重点元素与想呈现的视觉效果，例如：产品发布会封面，深色背景，中央大标题，右侧产品图..."
            className="w-full h-32 bg-gray-50 border border-gray-300 rounded-xl p-3 text-sm text-gray-900 font-medium resize-none focus:ring-2 focus:ring-yellow-500 focus:border-yellow-500 placeholder-gray-400"
          />
        </div>

        {/* 模型与尺寸 */}
        <div className="space-y-3 pt-3 border-t border-gray-100">
          <div className="space-y-1.5">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">API 服务</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => onSettingsChange({ ...settings, generatorType: GeneratorType.GEMINI })}
                className={`py-1.5 rounded-md text-xs font-semibold border transition-all ${settings.generatorType === GeneratorType.GEMINI ? 'bg-blue-50 border-blue-400 text-blue-700' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
              >
                Gemini
              </button>
              <button
                onClick={() => onSettingsChange({ ...settings, generatorType: GeneratorType.VOLCENGINE })}
                className={`py-1.5 rounded-md text-xs font-semibold border transition-all ${settings.generatorType === GeneratorType.VOLCENGINE ? 'bg-orange-50 border-orange-400 text-orange-700' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
              >
                火山引擎
              </button>
            </div>
          </div>

          {settings.generatorType === GeneratorType.GEMINI ? (
            <>
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Gemini 模型</span>
                <select
                  value={settings.model}
                  onChange={(e) => onSettingsChange({ ...settings, model: e.target.value as ModelType })}
                  className="w-full bg-gray-50 border border-gray-300 rounded-md px-2 py-1.5 text-xs font-medium text-gray-900 focus:ring-2 focus:ring-blue-500"
                >
                  <option value={ModelType.FLASH}>Gemini 2.5 Flash (快速)</option>
                  <option value={ModelType.PRO}>Gemini 3 Pro (高质量)</option>
                </select>
              </div>
              <div className={`space-y-1.5 ${settings.model !== ModelType.PRO ? 'opacity-40 pointer-events-none' : ''}`}>
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">图像品质</span>
                <div className="flex bg-gray-100 p-0.5 rounded-md">
                  {[ImageSize.K1, ImageSize.K2, ImageSize.K4].map(size => (
                    <button
                      key={size}
                      onClick={() => onSettingsChange({ ...settings, imageSize: size })}
                      className={`flex-1 py-1 rounded text-[10px] font-medium transition-all ${settings.imageSize === size ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">图像比例</span>
                <div className="flex flex-wrap gap-1 bg-gray-100 p-1 rounded-md">
                  {GEMINI_RATIOS.map(ratio => (
                    <button
                      key={ratio.val}
                      onClick={() => onSettingsChange({ ...settings, aspectRatio: ratio.val })}
                      className={`flex-1 min-w-[35px] py-1 rounded text-[10px] font-medium transition-all ${settings.aspectRatio === ratio.val ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      {ratio.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Seedream 模型</span>
                <select
                  value={settings.volcengineModel}
                  onChange={(e) => onSettingsChange({ ...settings, volcengineModel: e.target.value as VolcengineModel })}
                  className="w-full bg-gray-50 border border-gray-300 rounded-md px-2 py-1.5 text-xs font-medium text-gray-900 focus:ring-2 focus:ring-orange-500"
                >
                  <option value={VolcengineModel.SEEDDREAM_5_5}>Seedream 5.5（最新）</option>
                  <option value={VolcengineModel.SEEDDREAM_4_5}>Seedream 4.5</option>
                  <option value={VolcengineModel.SEEDDREAM_4_0}>Seedream 4.0</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">分辨率</span>
                <div className="flex bg-gray-100 p-0.5 rounded-md">
                  {[VolcengineResolution.K2, VolcengineResolution.K4].map(res => (
                    <button
                      key={res}
                      onClick={() => onSettingsChange({ ...settings, volcengineResolution: res })}
                      className={`flex-1 py-1 rounded text-[10px] font-medium transition-all ${settings.volcengineResolution === res ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      {res}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">图片比例</span>
                <div className="flex flex-wrap gap-1 bg-gray-100 p-1 rounded-md">
                  {VOLCENGINE_ASPECT_RATIOS.slice(0, 6).map(ratio => (
                    <button
                      key={ratio.val}
                      onClick={() => onSettingsChange({ ...settings, aspectRatio: ratio.val })}
                      className={`flex-1 min-w-[35px] py-1 rounded text-[10px] font-medium transition-all ${settings.aspectRatio === ratio.val ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      {ratio.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {keyMissing && (
            <p className="text-[10px] text-amber-600 leading-relaxed">
              尚未配置 {settings.generatorType === GeneratorType.GEMINI ? 'Gemini' : '火山方舟'} API Key，请到「设计工作台」顶部完成配置（全局生效）。
            </p>
          )}
        </div>

        <button
          onClick={handleGenerate}
          disabled={isGenerating}
          className={`w-full py-3 rounded-xl flex items-center justify-center gap-2 font-bold transition-all shadow-sm ${
            isGenerating
              ? 'bg-yellow-50 text-yellow-500 cursor-not-allowed border border-yellow-200'
              : 'bg-yellow-500 text-white hover:bg-yellow-600 hover:shadow-md hover:-translate-y-0.5'
          }`}
        >
          {isGenerating ? (
            <>
              <Loader2 size={18} className="animate-spin" />
              Agent 正在设计...
            </>
          ) : (
            <>
              <Sparkles size={18} />
              生成单页设计
            </>
          )}
        </button>

        {status === 'error' && errorMessage && (
          <p className="text-xs text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2 leading-relaxed">
            {errorMessage}
          </p>
        )}

        {versions.length > 0 && (
          <div className="space-y-2 pt-3 border-t border-gray-100">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">设计版本</span>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {versions.map((img, idx) => (
                <button
                  key={idx}
                  onClick={() => selectVersion(idx)}
                  className={`relative flex-shrink-0 w-20 h-14 rounded-lg overflow-hidden border-2 transition-all ${currentIndex === idx ? 'border-yellow-500' : 'border-transparent hover:border-gray-300'}`}
                  title={`版本 v${versions.length - idx}`}
                >
                  <img src={`data:image/png;base64,${img}`} alt={`版本 ${idx}`} className="w-full h-full object-contain bg-gray-50" />
                  <span className="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-[9px] text-center py-0.5">
                    v{versions.length - idx}
                    {versionMeta[idx]?.kind === 'edit' ? ' · 局部修改' : ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 右侧：画布与局部修改 */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 flex flex-col min-h-[520px]">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-bold text-gray-900">设计画布</h3>
            <p className="text-[11px] text-gray-400 mt-0.5">拖拽框选区域后，填写修改提示词即可局部重绘</p>
          </div>
          {currentImage && (
            <div className="flex items-center gap-2 flex-wrap justify-end">
              <button
                onClick={addCurrentAsReference}
                title="把当前结果加入左侧参考图，用于继续迭代"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-yellow-300 bg-yellow-50 text-yellow-700 text-xs font-semibold hover:bg-yellow-100"
              >
                <ImagePlus size={14} /> 加入参考图
              </button>
              <button
                onClick={() => onSendToWorkspaceRef(currentImage)}
                title="把当前结果设为设计工作台的风格参考图"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 text-xs font-semibold hover:bg-blue-100"
              >
                <Layout size={14} /> 用作工作台参考
              </button>
              <button
                onClick={() => onPreview(currentImage)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 text-gray-700 text-xs font-semibold hover:bg-gray-50"
              >
                <ZoomIn size={14} /> 放大
              </button>
              <button
                onClick={() => downloadImage(currentImage, currentIndex)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-semibold hover:bg-gray-800"
              >
                <Download size={14} /> 下载
              </button>
            </div>
          )}
        </div>

        {currentImage ? (
          <div className="flex-1 flex flex-col">
            <div className="flex-1 flex items-center justify-center bg-gray-50 rounded-xl border border-gray-100 p-4 overflow-auto">
              <div
                className="relative inline-block select-none touch-none cursor-crosshair"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
              >
                <img
                  src={`data:image/png;base64,${currentImage}`}
                  alt="单页设计结果"
                  draggable={false}
                  className="block max-w-full max-h-[62vh] rounded-lg shadow-sm"
                />
                {selection && selection.w > 0 && selection.h > 0 && (
                  <div
                    className="absolute border-2 border-yellow-500 bg-yellow-300/20 pointer-events-none"
                    style={{
                      left: `${selection.x * 100}%`,
                      top: `${selection.y * 100}%`,
                      width: `${selection.w * 100}%`,
                      height: `${selection.h * 100}%`
                    }}
                  />
                )}
              </div>
            </div>

            {/* 局部修改工具条 */}
            <div className="mt-4 p-4 bg-gray-50 border border-gray-200 rounded-xl space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-gray-700">
                <Brush size={14} className="text-yellow-600" />
                局部修改
                {selection && (
                  <span className="ml-auto flex items-center gap-2">
                    <span className="text-[10px] font-medium text-gray-400">
                      已选区域 {Math.round(selection.w * 100)}% × {Math.round(selection.h * 100)}%
                    </span>
                    <button
                      onClick={resetRegionState}
                      className="text-[10px] font-semibold text-gray-500 hover:text-red-500 flex items-center gap-1"
                      title="清除选区"
                    >
                      <RotateCcw size={11} /> 清除
                    </button>
                  </span>
                )}
              </div>

              {!selection ? (
                <p className="text-xs text-gray-400">在图片上按住并拖拽，框选出需要修改的区域。</p>
              ) : (
                <>
                  <textarea
                    value={editPrompt}
                    onChange={(e) => setEditPrompt(e.target.value)}
                    placeholder="描述该区域要如何修改，例如：把这块文字换成“年度增长”，并保持左侧图文对齐..."
                    className="w-full h-20 bg-white border border-gray-300 rounded-lg p-2.5 text-sm text-gray-900 font-medium resize-none focus:ring-2 focus:ring-yellow-500 focus:border-yellow-500 placeholder-gray-400"
                  />
                  <button
                    onClick={handleRegionEdit}
                    disabled={isEditing || !editPrompt.trim()}
                    className={`w-full py-2.5 rounded-lg flex items-center justify-center gap-2 text-sm font-bold transition-all ${
                      isEditing || !editPrompt.trim()
                        ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                        : 'bg-gray-900 text-white hover:bg-gray-800'
                    }`}
                  >
                    {isEditing ? (
                      <>
                        <Loader2 size={16} className="animate-spin" /> 局部重绘中...
                      </>
                    ) : (
                      <>
                        <Sparkles size={16} /> 生成局部修改
                      </>
                    )}
                  </button>
                  {editStatus === 'error' && editError && (
                    <p className="text-xs text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2 leading-relaxed">
                      {editError}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-200">
            <div className="bg-white p-5 rounded-full shadow-sm mb-4">
              <Brush size={36} className="text-gray-300" />
            </div>
            <p className="text-sm font-semibold text-gray-600">还没有设计结果</p>
            <p className="text-xs mt-1 max-w-xs text-center leading-relaxed">
              在左侧上传参考图并填写设计描述，点击「生成单页设计」开始
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default SinglePageDesign;
