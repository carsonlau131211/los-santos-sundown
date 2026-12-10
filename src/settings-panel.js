import {PRESETS as GRAPHICS_PRESETS} from './graphics-options.js';

const PRESETS = [
  {id:'low', name:'低', tag:'LOW', detail:'省電手機'},
  {id:'medium', name:'中', tag:'MEDIUM', detail:'平衡畫質與效能'},
  {id:'high', name:'高', tag:'HIGH', detail:'標準 PC'},
  {id:'ultra', name:'極致', tag:'ULTRA', detail:'RTX 5070 電影級光影'}
];
const CONTROLS = {
  chunkRadius:{key:'radius', kind:'number'}, shadowQuality:{key:'shadow', kind:'number'},
  bloomEnabled:{key:'bloom', kind:'boolean'}, bloomStrength:{key:'bloomStrength', kind:'number'},
  aaMode:{key:'aa', kind:'string'}, pixelRatio:{key:'pixelRatio', kind:'number'},
  reflectionsEnabled:{key:'reflections', kind:'boolean'}, waterEnabled:{key:'water', kind:'boolean'},
  perfEnabled:{key:'monitor', kind:'boolean'}
};
const finite = (n, fallback=0) => Number.isFinite(Number(n)) ? Number(n) : fallback;
const display = n => Number.isFinite(Number(n)) && n !== null && n !== undefined ? Number(n).toLocaleString('zh-TW',{maximumFractionDigits:0}) : '—';

/** Mount once; refresh mutates existing nodes so sliders keep focus and pointer capture.
 * The caller owns renderer options, persistence, modal focus, and the HUD monitor.
 */
export function mountSettings(container, {getOptions, applyPreset, change, getStats, toggleSound, toggleTouch, getExtras}) {
  if (!container || typeof getOptions !== 'function' || typeof change !== 'function') {
    throw new TypeError('mountSettings requires a container, getOptions and change');
  }
  const doc = container.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'settings-panel';
  root.innerHTML = `
    <div class="settings-intro"><span>GRAPHICS / STREAMING</span><p>即時調整畫質與載入範圍，保留目前進度。</p></div>
    <fieldset class="settings-section preset-section"><legend>畫質預設 <span id="settingsPresetLabel">自訂</span></legend>
      <div class="settings-presets" role="group" aria-label="畫質預設">${PRESETS.map(p=>`<button type="button" class="settings-preset" data-quality="${p.id}" aria-pressed="false"><span class="preset-top"><strong>${p.name}</strong><small>${p.tag}</small></span><span class="preset-detail">${p.detail}</span></button>`).join('')}</div>
      <p class="settings-help">選擇預設會套用一組設定；個別調整後顯示為「自訂」。</p>
    </fieldset>
    <fieldset class="settings-section"><legend>世界載入 <small>WORLD STREAMING</small></legend>
      <div class="settings-range-head"><label for="chunkRadius">區塊半徑</label><output id="chunkRadiusValue" for="chunkRadius"></output></div>
      <input id="chunkRadius" type="range" min="1" max="5" step="1" aria-describedby="chunkRadiusHelp chunkRadiusDistance">
      <div class="settings-range-ticks" aria-hidden="true"><span>1 · 輕量</span><span>3 · 平衡</span><span>5 · 遠景</span></div>
      <p id="chunkRadiusDistance" class="settings-distance"></p>
      <p id="chunkRadiusHelp" class="settings-help">每區塊 1,000 公尺。直徑為兩端區塊中心距離；實載網格包含中心格，世界邊界與載入佇列會影響實際數量。</p>
      <dl class="settings-live" aria-label="即時世界載入狀態"><div><dt>已載入</dt><dd id="settingsLoaded">—</dd></div><div><dt>待載入</dt><dd id="settingsPending">—</dd></div><div><dt>目前網格 X / Z</dt><dd id="settingsGrid">— / —</dd></div><div><dt>即時幀率</dt><dd><span id="settingsFps">—</span> <small>FPS</small></dd></div></dl>
    </fieldset>
    <fieldset class="settings-section"><legend>光影與清晰度 <small>RENDERING</small></legend>
      <div class="settings-control"><label for="shadowQuality">陰影解析度 <small>較高數值增加顯示卡負載</small></label><select id="shadowQuality"><option value="0">關閉 · 0</option><option value="512">512 px</option><option value="1024">1024 px</option><option value="2048">2048 px</option><option value="4096">4096 px</option></select></div>
      <div class="settings-control"><label for="aaMode">反鋸齒 <small>平滑物件邊緣</small></label><select id="aaMode"><option value="off">關閉</option><option value="fxaa">FXAA · 輕量</option><option value="smaa">SMAA · 細緻</option></select></div>
      <div class="settings-control"><label for="pixelRatio">渲染倍率 <small>相對於裝置像素比</small></label><select id="pixelRatio"><option value="0.75">0.75× · 流暢</option><option value="1">1× · 標準</option><option value="1.5">1.5× · 精細</option></select></div>
      <label class="settings-switch" for="bloomEnabled"><span>泛光 <small>霓虹與亮部光暈</small></span><input id="bloomEnabled" type="checkbox"></label>
      <div class="settings-bloom"><div class="settings-range-head"><label for="bloomStrength">泛光強度</label><output id="bloomStrengthValue" for="bloomStrength"></output></div><input id="bloomStrength" type="range" min="0" max="2" step="0.05" aria-describedby="bloomStrengthHelp"><p class="settings-help" id="bloomStrengthHelp">0 為無光暈，2 為最強；關閉泛光時仍可預先調整。</p></div>
      <label class="settings-switch" for="reflectionsEnabled"><span>環境反射 <small>車身與亮面反光</small></span><input id="reflectionsEnabled" type="checkbox"></label>
      <label class="settings-switch" for="waterEnabled"><span>水面特效 <small>水面動畫與光影</small></span><input id="waterEnabled" type="checkbox"></label>
    </fieldset>
    <fieldset class="settings-section"><legend>介面與音效 <small>INTERFACE</small></legend>
      <label class="settings-switch" for="perfEnabled"><span>效能監視器 <small>遊戲中顯示 FPS 與載入狀態</small></span><input id="perfEnabled" type="checkbox"></label>
      <div class="settings-extras"><button type="button" id="opSound" class="modalbtn" aria-pressed="false">音效</button><button type="button" id="opTouch" class="modalbtn" aria-pressed="false">觸控介面</button></div>
    </fieldset>
    <p id="gfxnote" class="settings-footnote">特效依瀏覽器與顯示卡能力運作。幀率偏低時，先降低載入半徑、陰影解析度或渲染倍率。</p>`;
  container.replaceChildren(root);
  const byId = id => root.querySelector(`#${id}`);
  const elements = Object.fromEntries(Object.keys(CONTROLS).map(id=>[id,byId(id)]));
  let disposed = false;
  const listeners = [];
  const listen = (node,type,fn) => { node.addEventListener(type,fn); listeners.push(()=>node.removeEventListener(type,fn)); };
  const presets = [...root.querySelectorAll('[data-quality]')];

  function refreshStats() {
    if (disposed) return;
    const stats = getStats?.() || {};
    byId('settingsLoaded').textContent = display(stats.loaded);
    byId('settingsPending').textContent = display(stats.pending);
    byId('settingsGrid').textContent = `${display(stats.grid?.x)} / ${display(stats.grid?.z)}`;
    byId('settingsFps').textContent = display(stats.fps);
    const r = finite(elements.chunkRadius.value,1);
    const size = finite(stats.chunkSize ?? stats.cellSize,1000) || 1000;
    const km = metres => (metres/1000).toLocaleString('zh-TW',{maximumFractionDigits:2});
    byId('chunkRadiusDistance').textContent = `半徑 ${km(r*size)} 公里（${display(r*size)} 公尺）／中心至中心直徑 ${km(r*2*size)} 公里；實載 ${r*2+1} × ${r*2+1} 區塊，共 ${(r*2+1)**2} 格（含中心格）`;
  }
  function refresh() {
    if (disposed) return;
    const options = getOptions() || {};
    for (const [id,{key,kind}] of Object.entries(CONTROLS)) {
      const el = elements[id], value = options[key];
      if (value === undefined) continue;
      if (kind === 'boolean') el.checked = !!value;
      else if (el.value !== String(value)) el.value = String(value);
    }
    const preset = PRESETS.find(p=>p.id===options.preset);
    const extras = getExtras?.() || {};
    const base = GRAPHICS_PRESETS[options.preset];
    const custom = !!extras.custom || !!base && Object.values(CONTROLS).some(({key})=>key!=='monitor' && options[key]!==undefined && options[key]!==base[key]);
    byId('settingsPresetLabel').textContent = preset ? custom ? `自訂（基於${preset.name}）` : `${preset.name} · ${preset.tag}` : '自訂';
    presets.forEach(el=>{const picked=el.dataset.quality===options.preset && !custom;el.classList.toggle('picked',picked);el.setAttribute('aria-pressed',String(picked));});
    byId('chunkRadiusValue').textContent = `${elements.chunkRadius.value} 區塊`;
    elements.chunkRadius.setAttribute('aria-valuetext',`${elements.chunkRadius.value} 個區塊`);
    byId('bloomStrengthValue').textContent = finite(elements.bloomStrength.value).toFixed(2);
    elements.bloomStrength.setAttribute('aria-valuetext',finite(elements.bloomStrength.value).toFixed(2));
    root.querySelector('.settings-bloom').classList.toggle('is-inactive',!elements.bloomEnabled.checked);
    const sound = byId('opSound'), touch = byId('opTouch');
    sound.textContent = `音效 · ${extras.muted?'關閉':'開啟'}`;
    sound.setAttribute('aria-pressed',String(!extras.muted));
    touch.textContent = `觸控介面 · ${extras.touch?'開啟':'關閉'}`;
    touch.setAttribute('aria-pressed',String(!!extras.touch));
    sound.disabled = typeof toggleSound !== 'function';
    touch.disabled = typeof toggleTouch !== 'function';
    refreshStats();
  }
  presets.forEach(el=>listen(el,'click',()=>{applyPreset?.(el.dataset.quality);refresh();}));
  for (const [id,{key,kind}] of Object.entries(CONTROLS)) {
    const el = elements[id];
    const commit = () => {
      const value = kind==='boolean' ? el.checked : kind==='number' ? Number(el.value) : el.value;
      change(key,value);
      refresh();
    };
    // Range input is immediate. Do not rebuild the DOM or defer until pointer release.
    listen(el,el.type==='range'?'input':'change',commit);
  }
  listen(byId('opSound'),'click',()=>{toggleSound?.();refresh();});
  listen(byId('opTouch'),'click',()=>{toggleTouch?.();refresh();});
  // Leave Escape and Tab to the caller's dialog; stop gameplay shortcuts on controls.
  listen(root,'keydown',e=>{if(e.key!=='Escape' && e.key!=='Tab')e.stopPropagation();});
  refresh();
  const timer = (doc.defaultView || globalThis).setInterval(refreshStats,500);
  return {
    refresh,
    dispose() {
      if (disposed) return;
      disposed = true;
      (doc.defaultView || globalThis).clearInterval(timer);
      listeners.forEach(remove=>remove());
      root.remove();
    }
  };
}
