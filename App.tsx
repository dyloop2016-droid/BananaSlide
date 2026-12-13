import React, { useState, useRef, useEffect } from 'react';
import { Layout, Images, Plus, Layers, Wand2, DownloadCloud, X, Brush, Sun, Moon } from 'lucide-react';
import { GenerationSettings, SlideData, ModelType, AspectRatio, ImageSize, GeneratorType, ApiKeys, VolcengineModel, VolcengineResolution } from './types';
import SettingsPanel from './components/SettingsPanel';
import SlideRow from './components/SlideRow';
import DesignAssets from './components/DesignAssets';
import SinglePageDesign from './components/SinglePageDesign';
import { ImageGeneratorFactory } from './services/imageGeneratorFactory';
import { fileToBase64 } from './services/generators/geminiGenerator';
import { loadSlides, saveSlides, readLegacySlides, clearLegacySlides } from './services/slideStorage';
import { loadAssets, saveAsset, findAssetBySource, snapshotSettings, DesignAsset, AssetVersion } from './services/assetStorage';

const DEFAULT_SETTINGS: GenerationSettings = {
  pptStyle: '',
  colorScheme: '',
  designRequirements: '',
  referenceImage: null,
  model: ModelType.PRO,
  aspectRatio: AspectRatio.WIDESCREEN,
  customAspectRatio: '21:9',
  imageSize: ImageSize.K1,
  generatorType: GeneratorType.GEMINI,
  volcengineModel: VolcengineModel.SEEDDREAM_4_5,
  volcengineResolution: VolcengineResolution.K2
};

const DEFAULT_API_KEYS: ApiKeys = {
  geminiApiKey: '',
  volcengineAccessKey: '',
  volcengineSecretKey: '',
  volcengineEndpoint: ''
};

const loadSavedApiKeys = (): ApiKeys => {
  try {
    const saved = localStorage.getItem('bananaslide-apikeys');
    if (saved) {
      return { ...DEFAULT_API_KEYS, ...JSON.parse(saved) };
    }
  } catch (e) {
    console.error('Failed to load API keys', e);
  }
  return DEFAULT_API_KEYS;
};

const loadSavedSettings = (): GenerationSettings => {
  try {
    const saved = localStorage.getItem('bananaslide-settings');
    if (saved) {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
    }
  } catch (e) {
    console.error('Failed to load settings', e);
  }
  return DEFAULT_SETTINGS;
};

const createEmptySlide = (): SlideData => ({
  id: crypto.randomUUID(),
  contentPrompt: '',
  contentImage: null,
  generatedImages: [],
  variantCount: 2,
  status: 'idle'
});

const createDefaultSlides = (): SlideData[] => [createEmptySlide(), createEmptySlide()];

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'workspace' | 'single' | 'assets'>('workspace');
  const [settings, setSettings] = useState<GenerationSettings>(loadSavedSettings);
  const [apiKeys, setApiKeys] = useState<ApiKeys>(loadSavedApiKeys);
  const [slides, setSlides] = useState<SlideData[]>(createDefaultSlides);
  const [slidesLoaded, setSlidesLoaded] = useState(false);
  const [isBatchGenerating, setIsBatchGenerating] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [singleRefQueue, setSingleRefQueue] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('bananaslide-theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {}
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  });

  const batchInputRef = useRef<HTMLInputElement>(null);

  // 全局日间/夜间模式：切换 html.dark，样式覆盖见 index.html
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('bananaslide-theme', theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 2600);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    localStorage.setItem('bananaslide-apikeys', JSON.stringify(apiKeys));
  }, [apiKeys]);

  useEffect(() => {
    const { referenceImage, ...settingsToSave } = settings;
    localStorage.setItem('bananaslide-settings', JSON.stringify(settingsToSave));
  }, [settings]);

  useEffect(() => {
    let cancelled = false;

    const restoreSlides = async () => {
      try {
        const stored = await loadSlides();
        if (cancelled) return;
        if (stored) {
          setSlides(stored);
          // 把已有工作台结果迁移进设计资产库，保证历史不丢失
          await migrateWorkspaceSlidesToAssets(stored).catch(e => console.warn('迁移工作台资产失败', e));
        } else {
          const legacy = readLegacySlides();
          if (legacy) {
            setSlides(legacy);
            await saveSlides(legacy);
            clearLegacySlides();
            await migrateWorkspaceSlidesToAssets(legacy).catch(e => console.warn('迁移工作台资产失败', e));
          }
        }
      } catch (e) {
        console.warn('读取幻灯片本地数据失败', e);
      } finally {
        if (!cancelled) setSlidesLoaded(true);
      }
    };

    restoreSlides();
    return () => { cancelled = true; };
  }, []);

  // 图片为 base64 大对象，localStorage 装不下，改用 IndexedDB；写入做防抖避免频繁落盘
  useEffect(() => {
    if (!slidesLoaded) return;
    const timer = setTimeout(() => {
      saveSlides(slides).catch(e => console.warn('幻灯片本地保存失败', e));
    }, 500);
    return () => clearTimeout(timer);
  }, [slides, slidesLoaded]);

  const addSlide = () => {
    setSlides(prev => [...prev, createEmptySlide()]);
  };

  const handleBatchUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const newSlides: SlideData[] = [];
      for (let i = 0; i < e.target.files.length; i++) {
        try {
          const file = e.target.files[i];
          const base64 = await fileToBase64(file);
          newSlides.push({
            id: crypto.randomUUID(),
            contentPrompt: '', 
            contentImage: base64,
            generatedImages: [],
            variantCount: 2,
            status: 'idle'
          });
        } catch (err) {
          console.error("Error reading file", err);
        }
      }
      setSlides(prev => [...prev, ...newSlides]);
    }
  };

  const updateSlide = (id: string, updates: Partial<SlideData>) => {
    setSlides(prev => prev.map(s => s.id === id ? { ...s, ...updates } : s));
  };

  const deleteSlide = (id: string) => {
    setSlides(prev => prev.filter(s => s.id !== id));
  };

  // 一键把任意结果图设为设计工作台的风格参考图
  const sendToWorkspaceRef = (image: string) => {
    setSettings(prev => ({ ...prev, referenceImage: image }));
    setActiveTab('workspace');
    setPreviewImage(null);
    setToastMessage('已设为设计工作台的风格参考图');
  };

  // 一键把任意结果图加入单页设计的参考图
  const sendToSingleRef = (image: string) => {
    setActiveTab('single');
    setPreviewImage(null);
    setSingleRefQueue(prev => (prev.includes(image) ? prev : [...prev, image]));
    setToastMessage('已发送到单页设计参考图');
  };

  // 把一次工作台生成结果写入设计资产库：同一 slide 的多次生成会在同一资产上追加版本，历史不丢失
  const recordWorkspaceAsset = async (slide: SlideData, images: string[]) => {
    if (images.length === 0) return;
    try {
      const now = Date.now();
      const newVersions: AssetVersion[] = images.map(img => ({ image: img, kind: 'variant', createdAt: now }));
      const existing = await findAssetBySource('workspace', slide.id);
      if (existing) {
        existing.versions = [...newVersions, ...existing.versions];
        existing.updatedAt = now;
        existing.title = slide.contentPrompt?.trim() || existing.title || `页面 ${slide.id.slice(0, 4)}`;
        existing.settings = snapshotSettings(settings);
        await saveAsset(existing);
      } else {
        const asset: DesignAsset = {
          id: crypto.randomUUID(),
          source: 'workspace',
          sourceId: slide.id,
          title: slide.contentPrompt?.trim() || `页面 ${slide.id.slice(0, 4)}`,
          settings: snapshotSettings(settings),
          versions: newVersions,
          createdAt: now,
          updatedAt: now
        };
        await saveAsset(asset);
      }
    } catch (e) {
      console.warn('保存工作台设计资产失败', e);
    }
  };

  // 启动时把已有的工作台结果（老数据）补录进资产库，已存在的跳过
  const migrateWorkspaceSlidesToAssets = async (list: SlideData[]) => {
    try {
      const existing = await loadAssets();
      const known = new Set(existing.filter(a => a.source === 'workspace').map(a => a.sourceId));
      for (const slide of list) {
        if (slide.generatedImages.length === 0 || known.has(slide.id)) continue;
        const now = Date.now();
        const versions: AssetVersion[] = slide.generatedImages.map(img => ({ image: img, kind: 'variant', createdAt: now }));
        await saveAsset({
          id: crypto.randomUUID(),
          source: 'workspace',
          sourceId: slide.id,
          title: slide.contentPrompt?.trim() || `页面 ${slide.id.slice(0, 4)}`,
          settings: snapshotSettings(settings),
          versions,
          createdAt: now,
          updatedAt: now
        });
      }
    } catch (e) {
      console.warn('迁移工作台资产失败', e);
    }
  };

  const generateSlide = async (id: string) => {
    const slideIndex = slides.findIndex(s => s.id === id);
    if (slideIndex === -1) return;
    const slide = slides[slideIndex];

    updateSlide(id, { status: 'generating', errorMessage: undefined });

    try {
      console.log('生成图片 - API类型:', settings.generatorType);
      console.log('生成图片 - 火山引擎Key长度:', apiKeys.volcengineSecretKey?.length || 0);
      console.log('生成图片 - Gemini Key长度:', apiKeys.geminiApiKey?.length || 0);

      const generator = ImageGeneratorFactory.createGenerator(settings.generatorType, apiKeys);

      const images = await generator.generateVariations(
        settings,
        slide.contentPrompt,
        slide.contentImage,
        slide.variantCount
      );
      updateSlide(id, { status: 'success', generatedImages: images });
      // 结果同步写入设计资产库，便于在「设计资产」中回看
      await recordWorkspaceAsset(slide, images);
    } catch (error: any) {
      const errorMsg = error.toString();
      console.error('生成图片错误:', errorMsg);
      if (errorMsg.includes("API key") || errorMsg.includes("Key") || errorMsg.includes("未设置")) {
        const detailMsg = apiKeys.volcengineSecretKey ?
          `API Key已填写，长度: ${apiKeys.volcengineSecretKey.length}，但仍提示错误: ${error.message}` :
          "请在设置中填写火山方舟 API Key";
        updateSlide(id, { status: 'error', errorMessage: detailMsg });
      } else {
        updateSlide(id, { status: 'error', errorMessage: error.message || "生成失败" });
      }
    }
  };

  const handleBatchGenerate = async () => {
    setIsBatchGenerating(true);
    const targets = slides.filter(s => s.generatedImages.length === 0 || s.status === 'error' || s.status === 'idle');
    
    for (const slide of targets) {
      await generateSlide(slide.id);
    }
    setIsBatchGenerating(false);
  };

  const handleDownloadAll = () => {
    let delay = 0;
    slides.forEach((slide, sIdx) => {
      slide.generatedImages.forEach((img, iIdx) => {
        setTimeout(() => {
          const link = document.createElement('a');
          link.href = `data:image/png;base64,${img}`;
          link.download = `slide-${sIdx + 1}-v${iIdx + 1}.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        }, delay);
        delay += 300; 
      });
    });
  };

  const hasGeneratedImages = slides.some(s => s.generatedImages.length > 0);

  return (
    <div className="h-full flex flex-col bg-gray-50/50 font-sans relative">
      <header className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between flex-shrink-0 z-30 shadow-sm sticky top-0">
        <div className="flex items-center gap-3">
          <div className="bg-gradient-to-br from-yellow-400 to-yellow-600 text-white p-2 rounded-xl shadow-lg shadow-yellow-200/50">
             <Layers size={22} className="text-slate-900" />
          </div>
          <div className="hidden md:block">
            <h1 className="text-lg font-bold text-gray-900 tracking-tight leading-none">BananaSlide工作台</h1>
            <p className="text-[10px] text-yellow-600 font-bold tracking-wide mt-0.5">AI PRESENTATION DESIGNER</p>
          </div>
        </div>
        
        <div className="flex bg-gray-100/80 p-1 rounded-lg gap-1">
          <button
            onClick={() => setActiveTab('workspace')}
            className={`px-3 md:px-5 py-1.5 rounded-md text-sm font-semibold transition-all flex items-center gap-2 ${activeTab === 'workspace' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-200/50'}`}
          >
            <Layout size={16} strokeWidth={2} />
            <span className="hidden md:inline">设计工作台</span>
          </button>
          <button
            onClick={() => setActiveTab('single')}
            className={`px-3 md:px-5 py-1.5 rounded-md text-sm font-semibold transition-all flex items-center gap-2 ${activeTab === 'single' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-200/50'}`}
          >
            <Brush size={16} strokeWidth={2} />
            <span className="hidden md:inline">单页设计</span>
          </button>
          <button
            onClick={() => setActiveTab('assets')}
            className={`px-3 md:px-5 py-1.5 rounded-md text-sm font-semibold transition-all flex items-center gap-2 ${activeTab === 'assets' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-200/50'}`}
          >
            <Images size={16} strokeWidth={2} />
            <span className="hidden md:inline">设计资产</span>
          </button>
        </div>

        {activeTab === 'workspace' && (
        <div className="flex items-center gap-2">
            <button 
              onClick={() => batchInputRef.current?.click()}
              className="flex items-center gap-1.5 bg-gray-100 text-gray-700 px-3 py-2 rounded-lg hover:bg-gray-200 transition-all text-xs font-semibold"
              title="批量上传图片"
            >
              <Layers size={16} />
              <span className="hidden xl:inline">批量上传</span>
            </button>
            <input type="file" ref={batchInputRef} multiple accept="image/*" className="hidden" onChange={handleBatchUpload} />

            <button 
              onClick={handleBatchGenerate}
              disabled={isBatchGenerating || slides.length === 0}
              title="批量生成所有页面"
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-white transition-all ${
                isBatchGenerating || slides.length === 0 
                ? 'bg-gray-300 cursor-not-allowed' 
                : 'bg-gradient-to-r from-yellow-500 to-orange-500 hover:shadow-md'
              }`}
            >
              <Wand2 size={16} className={isBatchGenerating ? "animate-spin" : ""} />
              <span className="hidden xl:inline">{isBatchGenerating ? '生成中...' : '批量生成'}</span>
            </button>

            <div className="h-6 w-px bg-gray-300 mx-1"></div>

            <button 
              onClick={handleDownloadAll}
              disabled={!hasGeneratedImages}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg transition-all text-xs font-semibold ${
                hasGeneratedImages 
                ? 'bg-gray-900 text-white hover:bg-gray-800 shadow-md cursor-pointer' 
                : 'bg-gray-100 text-gray-400 cursor-not-allowed'
              }`}
            >
              <DownloadCloud size={16} />
              <span className="hidden xl:inline">批量下载结果</span>
            </button>
        </div>
        )}

        <button
          onClick={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
          title={theme === 'dark' ? '切换到日间模式' : '切换到夜间模式'}
          className="ml-2 flex items-center gap-1.5 bg-gray-100 text-gray-700 px-3 py-2 rounded-lg hover:bg-gray-200 transition-all text-xs font-semibold flex-shrink-0"
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          <span className="hidden xl:inline">{theme === 'dark' ? '日间模式' : '夜间模式'}</span>
        </button>
      </header>

      <main className="flex-1 overflow-y-auto bg-gray-50 scroll-smooth">
        {activeTab === 'workspace' ? (
          <div className="flex flex-col min-h-full">
            
            <SettingsPanel 
              settings={settings} 
              apiKeys={apiKeys}
              onSettingsChange={setSettings} 
              onApiKeysChange={setApiKeys}
            />

            <div className="flex-1 px-4 md:px-6 py-6">
              <div className="max-w-[1400px] mx-auto space-y-8 pb-20">
                {slides.length === 0 ? (
                  <div className="border-3 border-dashed border-gray-200 rounded-3xl h-[60vh] flex flex-col items-center justify-center text-gray-400 bg-white">
                      <div className="bg-gray-50 p-6 rounded-full mb-4">
                          <Layout size={48} className="text-gray-300" />
                      </div>
                      <h3 className="text-lg font-bold text-gray-700">开始您的 PPT 设计</h3>
                      <p className="text-sm mt-2 text-gray-500 max-w-xs text-center">点击下方 "添加空白页面" 或上方 "批量上传" 开启您的创作之旅</p>
                  </div>
                ) : (
                  slides.map((slide, index) => (
                    <SlideRow 
                      key={slide.id} 
                      slide={slide} 
                      index={index} 
                      onUpdate={updateSlide}
                      onDelete={deleteSlide}
                      onGenerate={generateSlide}
                      onPreview={setPreviewImage}
                      onSendToWorkspaceRef={sendToWorkspaceRef}
                      onSendToSingleRef={sendToSingleRef}
                    />
                  ))
                )}
                
                <button 
                  onClick={addSlide}
                  className="w-full py-6 border-2 border-dashed border-gray-300 rounded-2xl flex items-center justify-center gap-2 text-gray-500 hover:text-yellow-600 hover:border-yellow-400 hover:bg-yellow-50/50 transition-all group font-semibold"
                >
                  <Plus size={24} className="group-hover:scale-110 transition-transform" />
                  添加新页面
                </button>
              </div>
            </div>

          </div>
        ) : activeTab === 'single' ? (
          <SinglePageDesign
            settings={settings}
            apiKeys={apiKeys}
            onSettingsChange={setSettings}
            onPreview={setPreviewImage}
            pendingReferences={singleRefQueue}
            onPendingReferencesHandled={() => setSingleRefQueue([])}
            onSendToWorkspaceRef={sendToWorkspaceRef}
          />
        ) : (
          <DesignAssets
            onPreview={setPreviewImage}
            onSendToWorkspaceRef={sendToWorkspaceRef}
            onSendToSingleRef={sendToSingleRef}
          />
        )}
      </main>

      {previewImage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <button 
            onClick={() => setPreviewImage(null)}
            className="absolute top-6 right-6 text-white/70 hover:text-white bg-white/10 hover:bg-white/20 rounded-full p-2 transition-colors"
          >
            <X size={32} />
          </button>
          <div className="relative max-w-full max-h-full overflow-auto flex items-center justify-center">
            <img 
              src={`data:image/png;base64,${previewImage}`} 
              alt="Preview" 
              className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl" 
            />
          </div>
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-3">
            <button
              onClick={() => sendToWorkspaceRef(previewImage)}
              className="flex items-center gap-2 bg-white/90 hover:bg-white text-blue-700 px-4 py-2 rounded-full text-sm font-bold shadow-lg"
            >
              <Layout size={16} /> 用作工作台参考图
            </button>
            <button
              onClick={() => sendToSingleRef(previewImage)}
              className="flex items-center gap-2 bg-white/90 hover:bg-white text-yellow-700 px-4 py-2 rounded-full text-sm font-bold shadow-lg"
            >
              <Brush size={16} /> 用作单页参考图
            </button>
          </div>
        </div>
      )}

      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] bg-gray-900 text-white text-sm font-semibold px-5 py-2.5 rounded-full shadow-xl animate-in fade-in slide-in-from-bottom-2">
          {toastMessage}
        </div>
      )}
    </div>
  );
};

export default App;
