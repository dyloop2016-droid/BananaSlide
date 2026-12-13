import React, { useEffect, useState } from 'react';
import { DesignAsset, AssetVersion, loadAssets, deleteAsset } from '../services/assetStorage';
import { Layout, Brush, Download, Trash2, Images, Clock, ImageOff, Send } from 'lucide-react';

interface DesignAssetsProps {
  onPreview: (image: string) => void;
  onSendToWorkspaceRef: (image: string) => void;
  onSendToSingleRef: (image: string) => void;
}

type Filter = 'all' | 'workspace' | 'single';

const formatTime = (ts: number) => {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const kindLabel = (kind: AssetVersion['kind']) => {
  switch (kind) {
    case 'edit': return '局部修改';
    case 'variant': return '变体';
    default: return '生成';
  }
};

const downloadImage = (base64: string, name: string) => {
  const link = document.createElement('a');
  link.href = `data:image/png;base64,${base64}`;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

const DesignAssets: React.FC<DesignAssetsProps> = ({ onPreview, onSendToWorkspaceRef, onSendToSingleRef }) => {
  const [assets, setAssets] = useState<DesignAsset[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);

  const reload = async () => {
    setLoading(true);
    try {
      setAssets(await loadAssets());
    } catch (e) {
      console.warn('加载设计资产失败', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reload();
  }, []);

  // 只展示已有生成结果（版本）的资产；没有版本的记录是尚未生成完的草稿
  const visible = assets.filter(a => a.versions.length > 0);
  const workspaceCount = visible.filter(a => a.source === 'workspace').length;
  const singleCount = visible.filter(a => a.source === 'single').length;
  const list = filter === 'all' ? visible : visible.filter(a => a.source === filter);

  const handleDelete = async (asset: DesignAsset) => {
    const tip = asset.source === 'workspace'
      ? '确定从设计资产中移除该记录吗？（不会影响设计工作台中的页面）'
      : '确定删除该单页设计及其全部版本吗？删除后不可恢复。';
    if (!window.confirm(tip)) return;
    try {
      await deleteAsset(asset.id);
      setAssets(prev => prev.filter(a => a.id !== asset.id));
    } catch (e) {
      window.alert('删除失败，请稍后重试');
    }
  };

  return (
    <div className="p-6 md:p-8 overflow-y-auto h-full bg-gray-50">
      <div className="max-w-[1400px] mx-auto">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <Images size={24} className="text-yellow-500" />
              设计资产
            </h2>
            <p className="text-sm text-gray-500 mt-1">
              保留设计工作台与单页设计的全部历史结果，单页设计的生成与每一次局部修改都会作为版本留存，方便随时回看。
            </p>
          </div>
          <div className="flex bg-gray-100 p-1 rounded-lg gap-1 w-fit">
            {[
              { val: 'all' as Filter, label: `全部 (${visible.length})` },
              { val: 'workspace' as Filter, label: `工作台 (${workspaceCount})` },
              { val: 'single' as Filter, label: `单页设计 (${singleCount})` }
            ].map(f => (
              <button
                key={f.val}
                onClick={() => setFilter(f.val)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${filter === f.val ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-900'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="h-[50vh] flex items-center justify-center text-gray-400 text-sm">加载中...</div>
        ) : list.length === 0 ? (
          <div className="h-[50vh] flex flex-col items-center justify-center text-gray-400 bg-white rounded-2xl border border-dashed border-gray-200">
            <ImageOff size={40} className="text-gray-300 mb-3" />
            <p className="text-base font-semibold text-gray-600">暂无设计资产</p>
            <p className="text-xs mt-1">在「设计工作台」或「单页设计」中生成内容后，结果会自动保存到这里。</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {list.map(asset => {
              const cover = asset.versions[0]?.image;
              const isWorkspace = asset.source === 'workspace';
              return (
                <div key={asset.id} className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden hover:shadow-lg transition-shadow flex flex-col">
                  <div className="relative aspect-[16/10] bg-gray-50 group">
                    {cover ? (
                      <img
                        src={`data:image/png;base64,${cover}`}
                        alt={asset.title}
                        loading="lazy"
                        className="w-full h-full object-contain cursor-zoom-in"
                        onClick={() => onPreview(cover)}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-gray-300">
                        <ImageOff size={28} />
                      </div>
                    )}
                    <div className="absolute top-2 left-2 flex items-center gap-1.5">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isWorkspace ? 'bg-blue-100 text-blue-700 border border-blue-200' : 'bg-yellow-100 text-yellow-700 border border-yellow-200'}`}>
                        {isWorkspace ? '工作台' : '单页设计'}
                      </span>
                    </div>
                    <button
                      onClick={() => handleDelete(asset)}
                      title="从设计资产中删除"
                      className="absolute top-2 right-2 bg-white/80 hover:bg-red-500 text-gray-600 hover:text-white rounded-full p-1.5 opacity-0 group-hover:opacity-100 transition-all shadow-sm"
                    >
                      <Trash2 size={14} />
                    </button>
                    {cover && (
                      <div className="absolute inset-x-2 bottom-2 flex gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => onSendToWorkspaceRef(cover)}
                          title="把当前图片设为设计工作台的风格参考图"
                          className="flex-1 flex items-center justify-center gap-1 bg-white/95 hover:bg-blue-50 text-blue-700 border border-blue-200 rounded-md py-1 text-[10px] font-bold shadow-sm"
                        >
                          <Layout size={11} /> 用作工作台参考
                        </button>
                        <button
                          onClick={() => onSendToSingleRef(cover)}
                          title="把当前图片加入单页设计的参考图"
                          className="flex-1 flex items-center justify-center gap-1 bg-white/95 hover:bg-yellow-50 text-yellow-700 border border-yellow-200 rounded-md py-1 text-[10px] font-bold shadow-sm"
                        >
                          <Brush size={11} /> 用作单页参考
                        </button>
                      </div>
                    )}
                    <div className="absolute top-2 right-10 bg-black/50 text-white text-[10px] px-2 py-0.5 rounded-full">
                      {asset.versions.length} 个版本
                    </div>
                  </div>

                  <div className="p-4 flex-1 flex flex-col gap-3">
                    <div>
                      <p className="text-sm font-semibold text-gray-900 line-clamp-2" title={asset.title}>
                        {asset.title || (isWorkspace ? '工作台页面' : '单页设计')}
                      </p>
                      <div className="flex items-center gap-2 mt-1 text-[11px] text-gray-400">
                        <Clock size={11} />
                        <span>{formatTime(asset.updatedAt)}</span>
                      </div>
                    </div>

                    {!isWorkspace && asset.referenceImages && asset.referenceImages.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-bold text-gray-400 uppercase">参考图</span>
                        <div className="flex gap-1">
                          {asset.referenceImages.map((ref, i) => (
                            <img
                              key={i}
                              src={`data:image/png;base64,${ref}`}
                              alt={`参考图 ${i + 1}`}
                              className="w-7 h-7 rounded object-cover border border-gray-200"
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5 pt-2 border-t border-gray-100">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">版本历史</span>
                      </div>
                      <div className="flex gap-1.5 overflow-x-auto pb-1">
                        {asset.versions.map((v, idx) => {
                          const versionNo = asset.versions.length - idx;
                          return (
                            <div
                              key={idx}
                              className="relative flex-shrink-0 w-20 h-14 rounded-md overflow-hidden border border-gray-200 group/ver cursor-zoom-in"
                              title={`v${versionNo} · ${kindLabel(v.kind)}${v.prompt ? ' · ' + v.prompt : ''}`}
                              onClick={() => onPreview(v.image)}
                            >
                              <img src={`data:image/png;base64,${v.image}`} alt={`v${versionNo}`} loading="lazy" className="w-full h-full object-contain bg-gray-50" />
                              <div className="absolute bottom-0 left-0 right-0 bg-black/55 text-white text-[8px] flex items-center justify-between px-1 py-0.5">
                                <span>v{versionNo}</span>
                                <span className={v.kind === 'edit' ? 'text-yellow-300' : ''}>{kindLabel(v.kind)}</span>
                              </div>
                              <button
                                onClick={(e) => { e.stopPropagation(); downloadImage(v.image, `${asset.source}-${asset.id.slice(0, 4)}-v${versionNo}.png`); }}
                                title="下载该版本"
                                className="absolute top-0.5 right-0.5 bg-white/80 hover:bg-gray-900 text-gray-700 hover:text-white rounded p-0.5 opacity-0 group-hover/ver:opacity-100 transition-opacity"
                              >
                                <Download size={10} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default DesignAssets;
