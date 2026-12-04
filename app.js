/* =========================================================
   CEC/DOE 电池充电器能耗分析系统 - 重构版
   计算逻辑与原版 100% 对齐，仅重构 UI 与交互
   ========================================================= */

// ---------- 类别常数表 ----------
const CATEGORY_DATA = {
  1: { tam: 20.66, tsb: 0.1, toff: 0, n: 0.15 },
  2: { tam: 7.82, tsb: 5.29, toff: 0, n: 0.54 },
  3: { tam: 6.42, tsb: 0.3, toff: 0, n: 0.1 },
  4: { tam: 16.84, tsb: 0.91, toff: 0, n: 0.5 },
  5: { tam: 6.52, tsb: 1.16, toff: 0, n: 0.11 },
  6: { tam: 17.15, tsb: 6.85, toff: 0, n: 0.34 },
  7: { tam: 8.14, tsb: 7.3, toff: 0, n: 0.32 }
};

// ---------- 核心计算函数 ----------
function determineCategory(Er, Umax, inductive) {
  if (Er < 5 && inductive) return 1;
  if (Er < 100) {
    if (Umax < 4) return 2;
    if (Umax >= 4 && Umax <= 10) return 3;
    if (Umax > 10) return 4;
  }
  if (Er >= 100 && Er <= 3000) {
    if (Umax < 20) return 5;
    if (Umax >= 20) return 6;  // 修复：>= 20V
  }
  if (Er > 3000) return 7;     // 修复：去掉电压条件
  return 4;
}

function isFormulaOne(tcd, nConst, tam) {
  return !((tcd - 5) * nConst > tam);
}

function computeUEC_kWh(sample, category, tcd, constObj) {
  const { E24, Eb, Pm, Psb, Poff } = sample;
  const { tam, tsb, toff, n } = constObj;
  const useFormulaOne = isFormulaOne(tcd, n, tam);
  const baseEnergy = E24 - 5 * Pm - Eb;
  let mainTerm = 0;
  if (useFormulaOne) {
    const part1 = n * baseEnergy * 24 / tcd;
    const deltaTam = tam - (tcd - 5) * n;
    const part2 = Pm * (deltaTam > 0 ? deltaTam : 0);
    mainTerm = part1 + part2;
  } else {
    if (tcd - 5 <= 0) return 0;
    mainTerm = n * baseEnergy * 24 / (tcd - 5);
  }
  const staticPart = Psb * tsb + Poff * toff;
  let uecWh = 365 * (mainTerm + staticPart);
  if (uecWh < 0) uecWh = 0;
  return uecWh / 1000;
}

function checkSingleCEC(N, E24, Eb, Pm, Psb) {
  const sumPower = Pm + Psb;
  let condE24 = false, condPower = false;
  if (Eb <= 2.5) {
    condE24 = E24 <= 16 * N;
    condPower = sumPower <= N + 0.0021 * Eb;
  } else if (Eb <= 100) {
    condE24 = E24 <= 12 * N + 1.6 * Eb;
    condPower = sumPower <= N + 0.0021 * Eb;
  } else if (Eb <= 1000) {
    condE24 = E24 <= 22 * N + 1.5 * Eb;
    condPower = sumPower <= N + 0.0021 * Eb;
  } else {
    condE24 = E24 <= 36.4 * N + 1.486 * Eb;
    condPower = sumPower <= N + 0.0021 * Eb;
  }
  return condE24 && condPower;
}

function getMaxAllowance(category, avgEb) {
  switch(category) {
    case 1: return 3.04;
    case 2: return 0.144 * avgEb + 2.95;
    case 3: return avgEb < 10 ? 1.42 : 0.0255 * avgEb + 1.16;
    case 4: return 0.11 * avgEb + 3.18;
    case 5: return 0.0257 * avgEb + 0.815;
    case 6: return 0.0778 * avgEb + 2.4;
    case 7: return 0.0502 * avgEb + 4.53;
    default: return 999;
  }
}

// ---------- 本地存储 ----------
const STORAGE_KEY = "bat_charger_energy_data_v2";
const HISTORY_KEY = "bat_charger_history_list_v2";

function saveAllDataToLocal() {
  const data = {
    globalN: val('globalN'),
    globalEr: val('globalEr'),
    globalUmax: val('globalUmax'),
    globalTcd: val('globalTcd'),
    globalInductive: getInductiveValue(),
    sampleName1: val('sampleName1'),
    sampleName2: val('sampleName2'),
    e24_1: val('e24_1'), eb_1: val('eb_1'), pm_1: val('pm_1'),
    psb_1: val('psb_1'), poff_1: val('poff_1'),
    e24_2: val('e24_2'), eb_2: val('eb_2'), pm_2: val('pm_2'),
    psb_2: val('psb_2'), poff_2: val('poff_2')
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function loadDataFromLocal() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return false;
  try {
    const d = JSON.parse(raw);
    if (d.globalN !== undefined) setVal('globalN', d.globalN);
    if (d.globalEr !== undefined) setVal('globalEr', d.globalEr);
    if (d.globalUmax !== undefined) setVal('globalUmax', d.globalUmax);
    if (d.globalTcd !== undefined) setVal('globalTcd', d.globalTcd);
    if (d.globalInductive !== undefined) setInductiveValue(d.globalInductive);
    if (d.sampleName1 !== undefined) setVal('sampleName1', d.sampleName1);
    if (d.sampleName2 !== undefined) setVal('sampleName2', d.sampleName2);
    ['e24_1','eb_1','pm_1','psb_1','poff_1','e24_2','eb_2','pm_2','psb_2','poff_2'].forEach(k => {
      if (d[k] !== undefined) setVal(k, d[k]);
    });
    return true;
  } catch(e) { return false; }
}

// ---------- 历史记录 ----------
const DEFAULT_HISTORY_ITEM = {
  id: Date.now(),
  timestamp: "示例数据 (CEC标准样例)",
  data: {
    e24_1: 112.49, eb_1: 76.169, pm_1: 0.401, psb_1: 0.636,
    e24_2: 113.62, eb_2: 76.206, pm_2: 0.421, psb_2: 0.644
  }
};

function getHistoryList() {
  const raw = localStorage.getItem(HISTORY_KEY);
  if (!raw) return [];
  try { return JSON.parse(raw); } catch(e) { return []; }
}

function saveHistoryList(list) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
}

function initHistory() {
  let list = getHistoryList();
  if (list.length === 0) {
    list = [DEFAULT_HISTORY_ITEM];
    saveHistoryList(list);
  }
}

function saveCurrentToHistory() {
  const fields = ['e24_1','eb_1','pm_1','psb_1','e24_2','eb_2','pm_2','psb_2'];
  const allEmpty = fields.every(f => !val(f));
  if (allEmpty) {
    alert('没有有效数据可保存至历史记录，请先填写样品数据。');
    return;
  }
  const now = new Date();
  const pad = n => n.toString().padStart(2, '0');
  const timestamp = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const data = {};
  fields.forEach(f => {
    const v = val(f);
    data[f] = v === '' ? '' : parseFloat(v);
  });
  const newItem = { id: Date.now(), timestamp, data };
  const list = getHistoryList();
  list.unshift(newItem);
  saveHistoryList(list);
  alert('当前样品数据已保存至历史记录。');
}

function loadHistoryItem(item) {
  const d = item.data;
  ['e24_1','eb_1','pm_1','psb_1','e24_2','eb_2','pm_2','psb_2'].forEach(k => {
    setVal(k, d[k] !== '' ? d[k] : '');
  });
  saveAllDataToLocal();
  runAnalysis();
  closeModal();
}

function deleteHistoryItem(index, item) {
  if (confirm(`确定要删除 "${item.timestamp}" 这条历史记录吗？`)) {
    let list = getHistoryList();
    list = list.filter((_, idx) => idx !== index);
    saveHistoryList(list);
    renderHistoryList();
  }
}

function renderHistoryList() {
  const container = document.getElementById('historyList');
  const list = getHistoryList();
  if (!list.length) {
    container.innerHTML = '<div class="empty-history">暂无历史数据，先填写样品数据并保存即可生成记录。</div>';
    return;
  }
  let html = '';
  list.forEach((item, idx) => {
    const d = item.data;
    const summary = `E24: ${d.e24_1 || '-'} / ${d.e24_2 || '-'} Wh · Eb: ${d.eb_1 || '-'} / ${d.eb_2 || '-'} Wh`;
    html += `
      <div class="history-item">
        <div class="history-info">
          📅 ${item.timestamp}
          <div class="history-sub">${summary}</div>
        </div>
        <div class="history-buttons">
          <button class="btn btn-ghost" data-load-idx="${idx}">加载</button>
          <button class="btn btn-danger" data-del-idx="${idx}">删除</button>
        </div>
      </div>
    `;
  });
  container.innerHTML = html;
  container.querySelectorAll('[data-load-idx]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-load-idx'));
      const list = getHistoryList();
      if (list[idx]) loadHistoryItem(list[idx]);
    });
  });
  container.querySelectorAll('[data-del-idx]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-del-idx'));
      const list = getHistoryList();
      if (list[idx]) deleteHistoryItem(idx, list[idx]);
    });
  });
}

// ---------- 模态框 ----------
function openModal() {
  renderHistoryList();
  document.getElementById('historyModal').classList.add('active');
}
function closeModal() {
  document.getElementById('historyModal').classList.remove('active');
}

// ---------- 工具函数 ----------
function val(id) { return document.getElementById(id).value; }
function setVal(id, v) { document.getElementById(id).value = v; }

function getInductiveValue() {
  const checked = document.querySelector('input[name="inductive"]:checked');
  return checked ? checked.value : 'false';
}

function setInductiveValue(v) {
  const radio = document.querySelector(`input[name="inductive"][value="${v}"]`);
  if (radio) radio.checked = true;
}

function flashNumber(el) {
  if (!el) return;
  el.classList.remove('number-flash');
  void el.offsetWidth; // 触发重绘
  el.classList.add('number-flash');
}

// ---------- 主分析函数 ----------
function runAnalysis() {
  // 读取全局参数
  let N = parseFloat(val('globalN'));
  let Er = parseFloat(val('globalEr'));
  let Umax = parseFloat(val('globalUmax'));
  let tcd = parseFloat(val('globalTcd'));
  let inductive = getInductiveValue() === 'true';
  if (isNaN(N)) N = 1;
  if (isNaN(Er)) Er = 66.24;
  if (isNaN(Umax)) Umax = 16.6;
  if (isNaN(tcd) || tcd < 5) tcd = 24;

  // 类别判定
  const category = determineCategory(Er, Umax, inductive);
  const consts = CATEGORY_DATA[category];
  if (!consts) return;
  const nDaily = consts.n;
  const tamVal = consts.tam;
  const useFormulaOne = isFormulaOne(tcd, nDaily, tamVal);
  const formulaText = useFormulaOne ? '公式一 (含Pm补偿)' : '公式二 (延长空载)';

  document.getElementById('catDisplay').textContent = `${category} 类`;
  document.getElementById('formulaDisplay').textContent = formulaText;

  // 样品名称
  let name1 = val('sampleName1').trim() || '1#样品';
  let name2 = val('sampleName2').trim() || '2#样品';
  document.getElementById('thName1').textContent = name1;
  document.getElementById('thName2').textContent = name2;

  // 样品数据
  const s1 = {
    E24: parseFloat(val('e24_1')) || 0,
    Eb: parseFloat(val('eb_1')) || 0,
    Pm: parseFloat(val('pm_1')) || 0,
    Psb: parseFloat(val('psb_1')) || 0,
    Poff: parseFloat(val('poff_1')) || 0
  };
  const s2 = {
    E24: parseFloat(val('e24_2')) || 0,
    Eb: parseFloat(val('eb_2')) || 0,
    Pm: parseFloat(val('pm_2')) || 0,
    Psb: parseFloat(val('psb_2')) || 0,
    Poff: parseFloat(val('poff_2')) || 0
  };

  // UEC 计算
  let uec1 = computeUEC_kWh(s1, category, tcd, consts);
  let uec2 = computeUEC_kWh(s2, category, tcd, consts);
  uec1 = parseFloat(uec1.toFixed(6));
  uec2 = parseFloat(uec2.toFixed(6));
  const uecMean = (uec1 + uec2) / 2;
  const sd = Math.abs(uec1 - uec2) / Math.sqrt(2);
  const ucl = uecMean + 12.706 * (sd / Math.sqrt(2));
  const uclDiv105 = ucl / 1.05;
  const declareValue = Math.max(uec1, uec2, uclDiv105);
  const avgEb = (s1.Eb + s2.Eb) / 2;
  const maxAllow = getMaxAllowance(category, avgEb);
  const finalPass = declareValue <= maxAllow;

  // --- 渲染 Hero 区 ---
  const declaredEl = document.getElementById('declared_val');
  declaredEl.textContent = declareValue.toFixed(3);
  flashNumber(declaredEl);

  document.getElementById('limit_val').textContent = `${maxAllow.toFixed(3)} kWh/yr`;

  const verdictHero = document.getElementById('verdict_hero');
  const verdictTitle = document.getElementById('verdict_title');
  const verdictSub = document.getElementById('verdict_sub');
  const verdictIcon = verdictHero.querySelector('.verdict-icon');

  if (finalPass) {
    verdictHero.classList.remove('fail');
    verdictTitle.textContent = 'PASS';
    verdictSub.textContent = '符合 CEC / DOE 标准';
    verdictIcon.textContent = '✓';
  } else {
    verdictHero.classList.add('fail');
    verdictTitle.textContent = 'FAIL';
    verdictSub.textContent = '超出联邦标准限值';
    verdictIcon.textContent = '✕';
  }

  // --- 渲染表格 ---
  setText('res_e24_1', s1.E24.toFixed(2));
  setText('res_e24_2', s2.E24.toFixed(2));
  setText('res_eb_1', s1.Eb.toFixed(3));
  setText('res_eb_2', s2.Eb.toFixed(3));
  setText('avg_eb', avgEb.toFixed(3));
  setText('res_pm_1', s1.Pm.toFixed(3));
  setText('res_pm_2', s2.Pm.toFixed(3));
  setText('res_psb_1', s1.Psb.toFixed(3));
  setText('res_psb_2', s2.Psb.toFixed(3));
  setText('uec1_val', uec1.toFixed(3));
  setText('uec2_val', uec2.toFixed(3));
  setText('uec_mean', uecMean.toFixed(3));
  setText('uec_sd', sd.toFixed(4));
  setText('uec_ucl', ucl.toFixed(3));
  setText('declared_val_table', declareValue.toFixed(3));
  setText('limit_val_table', maxAllow.toFixed(3));

  const verdictHtml = finalPass
    ? '<span class="pass-badge">PASS</span>'
    : '<span class="fail-badge">FAIL</span>';
  document.getElementById('final_verdict_cell').innerHTML = verdictHtml;

  // CEC 合格性
  const isTcd24 = Math.abs(tcd - 24) < 0.01;
  let cec1Msg = 'N/A', cec2Msg = 'N/A';
  let cec1Pass = false, cec2Pass = false;
  if (isTcd24) {
    cec1Pass = checkSingleCEC(N, s1.E24, s1.Eb, s1.Pm, s1.Psb);
    cec2Pass = checkSingleCEC(N, s2.E24, s2.Eb, s2.Pm, s2.Psb);
    cec1Msg = cec1Pass ? '<span class="pass-badge">合格</span>' : '<span class="fail-badge">不合格</span>';
    cec2Msg = cec2Pass ? '<span class="pass-badge">合格</span>' : '<span class="fail-badge">不合格</span>';
  }
  document.getElementById('cec_pass1').innerHTML = cec1Msg;
  document.getElementById('cec_pass2').innerHTML = cec2Msg;

  // 样品卡片上的小徽标
  const hint1 = document.getElementById('cecHint1');
  const hint2 = document.getElementById('cecHint2');
  if (isTcd24) {
    hint1.textContent = cec1Pass ? 'CEC 通过' : 'CEC 不通过';
    hint1.className = 'sample-verdict ' + (cec1Pass ? 'pass' : 'fail');
    hint2.textContent = cec2Pass ? 'CEC 通过' : 'CEC 不通过';
    hint2.className = 'sample-verdict ' + (cec2Pass ? 'pass' : 'fail');
  } else {
    hint1.textContent = '仅tcd=24h';
    hint1.className = 'sample-verdict';
    hint2.textContent = '仅tcd=24h';
    hint2.className = 'sample-verdict';
  }

  // --- 渲染详细推导 ---
  buildDetailedReport(category, consts, tcd, s1, s2, uec1, uec2,
    uecMean, sd, ucl, uclDiv105, declareValue, avgEb, maxAllow,
    finalPass, N, isTcd24, name1, name2, useFormulaOne);

  saveAllDataToLocal();
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

// ---------- 详细推导（4 步卡片式） ----------
function buildDetailedReport(cat, consts, tcd, s1, s2, uec1, uec2,
    mean, sd, ucl, uclDiv105, decl, avgEb, limit, pass,
    N, isTcd24, name1, name2, useFormulaOne) {

  const { n, tam, tsb, toff } = consts;
  const formulaStr = useFormulaOne ? '公式一' : '公式二';
  const formulaDesc = useFormulaOne ? '（带 Pm 补偿）' : '（延长空载）';

  // ---- Step 1: 确定类别与公式 ----
  const step1 = buildStep1(cat, consts, tcd, n, tam, tsb, toff, useFormulaOne, formulaStr, formulaDesc);

  // ---- Step 2: 计算单日能耗 ----
  const step2 = buildStep2(s1, s2, n, tam, tsb, toff, tcd, useFormulaOne, name1, name2);

  // ---- Step 3: 统计分析 ----
  const step3 = buildStep3(uec1, uec2, mean, sd, ucl, uclDiv105, decl, name1, name2);

  // ---- Step 4: 合规判定 ----
  const step4 = buildStep4(cat, avgEb, limit, decl, pass, N, isTcd24, s1, s2);

  // 组装
  document.getElementById('detailPanel').innerHTML = step1 + step2 + step3 + step4;
}

// ---- Step 1: 确定类别与公式 ----
function buildStep1(cat, consts, tcd, n, tam, tsb, toff, useF1, formulaStr, formulaDesc) {
  const lhs = (tcd - 5) * n;
  const cmpSymbol = useF1 ? '≤' : '>';
  const resultClass = useF1 ? 'formula-result f1' : 'formula-result f2';

  // 类别判定流程
  const catFlow = buildCategoryFlow(cat);

  return `
    <div class="step-card">
      <div class="step-sidebar">
        <div class="step-num">1</div>
      </div>
      <div class="step-content">
        <div class="step-header">
          <div class="step-title">确定类别与公式</div>
          <div class="step-desc">根据额定能量 Er 和满电电压 Umax 判定产品类别，并选择适用的能耗计算公式</div>
        </div>
        <div class="step1-grid">
          <div class="step1-left">
            <div class="step1-subtitle">类别判定</div>
            <div class="cat-flow">
              ${catFlow}
            </div>
          </div>
          <div class="step1-right">
            <div class="step1-subtitle">公式选择</div>
            <div class="formula-choice">
              <div class="formula-cond">判定条件：(tcd − 5) × n ≤ ta&amp;m ?</div>
              <div class="formula-calc">
                <span class="calc-num">(${tcd} − 5) × ${n} = <strong>${lhs.toFixed(3)}</strong></span>
                <span class="calc-vs">${cmpSymbol}</span>
                <span class="calc-num">ta&amp;m = <strong>${tam}</strong></span>
              </div>
              <div class="${resultClass}">
                → 适用 <strong>${formulaStr}</strong> ${formulaDesc}
              </div>
            </div>
          </div>
        </div>
        <div class="profile-row">
          <div class="profile-label">Usage Profile 参数（${cat} 类）</div>
          <div class="profile-chips">
            <div class="profile-chip"><span class="chip-key">ta&amp;m</span><span class="chip-val">${tam} h</span></div>
            <div class="profile-chip"><span class="chip-key">n</span><span class="chip-val">${n} 次/天</span></div>
            <div class="profile-chip"><span class="chip-key">tsb</span><span class="chip-val">${tsb} h</span></div>
            <div class="profile-chip"><span class="chip-key">toff</span><span class="chip-val">${toff} h</span></div>
          </div>
        </div>
      </div>
    </div>
  `;
}

// 类别判定 if/else 流程
function buildCategoryFlow(cat) {
  // 从 DOM 读取实际值来展示判定过程
  const Er = parseFloat(document.getElementById('globalEr').value) || 66.24;
  const Umax = parseFloat(document.getElementById('globalUmax').value) || 16.6;
  const inductive = document.querySelector('input[name="inductive"]:checked')?.value === 'true';

  const lines = [];
  const hitClass = 'flow-hit';
  const missClass = 'flow-miss';

  if (inductive && Er < 5) {
    lines.push(`<div class="flow-line ${hitClass}">Er = ${Er} Wh < 5 且 感应连接 → <strong>1 类</strong></div>`);
  } else {
    if (inductive) {
      lines.push(`<div class="flow-line ${missClass}">Er = ${Er} Wh < 5 且 感应连接？→ 否</div>`);
    } else {
      lines.push(`<div class="flow-line ${missClass}">Er < 5 且 感应连接？→ 否（非感应）</div>`);
    }

    if (Er < 100) {
      if (Umax < 4) {
        lines.push(`<div class="flow-line ${hitClass}">Er = ${Er} Wh < 100，Umax = ${Umax} V < 4V → <strong>2 类</strong></div>`);
      } else if (Umax >= 4 && Umax <= 10) {
        if (cat === 3) {
          lines.push(`<div class="flow-line ${hitClass}">Er = ${Er} Wh < 100，Umax = ${Umax} V 在 4~10V → <strong>3 类</strong></div>`);
        } else {
          lines.push(`<div class="flow-line ${missClass}">Er = ${Er} Wh < 100，Umax = ${Umax} V 在 4~10V？→ 否</div>`);
          lines.push(`<div class="flow-line ${hitClass}">Er = ${Er} Wh < 100，Umax = ${Umax} V > 10V → <strong>4 类</strong></div>`);
        }
      } else {
        // Umax > 10
        lines.push(`<div class="flow-line ${missClass}">Er < 100 且 Umax < 4V？→ 否</div>`);
        lines.push(`<div class="flow-line ${missClass}">Er < 100 且 4V ≤ Umax ≤ 10V？→ 否</div>`);
        lines.push(`<div class="flow-line ${hitClass}">Er = ${Er} Wh < 100，Umax = ${Umax} V > 10V → <strong>4 类</strong></div>`);
      }
    } else if (Er >= 100 && Er <= 3000) {
      lines.push(`<div class="flow-line ${missClass}">Er < 100？→ 否</div>`);
      if (Umax < 20) {
        lines.push(`<div class="flow-line ${hitClass}">Er = ${Er} Wh 在 100~3000，Umax = ${Umax} V < 20V → <strong>5 类</strong></div>`);
      } else {
        lines.push(`<div class="flow-line ${missClass}">Er 在 100~3000 且 Umax < 20V？→ 否</div>`);
        lines.push(`<div class="flow-line ${hitClass}">Er = ${Er} Wh 在 100~3000，Umax = ${Umax} V ≥ 20V → <strong>6 类</strong></div>`);
      }
    } else {
      lines.push(`<div class="flow-line ${missClass}">Er < 100？→ 否</div>`);
      lines.push(`<div class="flow-line ${missClass}">100 ≤ Er ≤ 3000？→ 否</div>`);
      lines.push(`<div class="flow-line ${hitClass}">Er = ${Er} Wh > 3000 → <strong>7 类</strong></div>`);
    }
  }

  return lines.join('');
}

// ---- Step 2: 计算单日能耗（两个样品并排） ----
function buildStep2(s1, s2, n, tam, tsb, toff, tcd, useF1, name1, name2) {
  const sample1Html = buildSampleStepCard(name1, s1, n, tam, tsb, toff, tcd, useF1, 1);
  const sample2Html = buildSampleStepCard(name2, s2, n, tam, tsb, toff, tcd, useF1, 2);

  return `
    <div class="step-card">
      <div class="step-sidebar">
        <div class="step-num">2</div>
      </div>
      <div class="step-content">
        <div class="step-header">
          <div class="step-title">计算单日能耗</div>
          <div class="step-desc">分别计算两个样品的日均能耗，再乘以 365 得到年能耗 UEC</div>
        </div>
        <div class="step2-samples">
          ${sample1Html}
          ${sample2Html}
        </div>
      </div>
    </div>
  `;
}

function buildSampleStepCard(name, s, n, tam, tsb, toff, tcd, useF1, idx) {
  const base = s.E24 - 5 * s.Pm - s.Eb;
  const fivePm = 5 * s.Pm;

  // 主项计算
  let mainTermHtml = '';
  let mainTermValue = 0;
  if (useF1) {
    const part1 = n * base * 24 / tcd;
    const delta = tam - (tcd - 5) * n;
    const deltaPos = delta > 0 ? delta : 0;
    const part2 = s.Pm * deltaPos;
    mainTermValue = part1 + part2;
    mainTermHtml = `
      <div class="calc-row">
        <span class="calc-label">主项（公式一）</span>
        <span class="calc-formula">= n · base · 24/tcd + Pm · [ta&amp;m − (tcd−5)n]</span>
      </div>
      <div class="calc-row calc-sub">
        <span class="calc-formula">= ${n} × ${base.toFixed(4)} × 24/${tcd} + ${s.Pm} × ${deltaPos.toFixed(4)}</span>
      </div>
      <div class="calc-row calc-sub">
        <span class="calc-formula">= ${part1.toFixed(4)} + ${part2.toFixed(4)}</span>
      </div>
      <div class="calc-row calc-result">
        <span>= <strong>${mainTermValue.toFixed(4)}</strong> Wh</span>
      </div>
    `;
  } else {
    const denom = tcd - 5;
    if (denom <= 0) {
      mainTermValue = 0;
      mainTermHtml = `
        <div class="calc-row">
          <span class="calc-label">主项（公式二）</span>
          <span class="calc-formula">= n · base · 24/(tcd−5)</span>
        </div>
        <div class="calc-row calc-sub">
          <span class="calc-formula">tcd − 5 = ${denom} ≤ 0 → 主项 = 0</span>
        </div>
        <div class="calc-row calc-result">
          <span>= <strong>0.0000</strong> Wh</span>
        </div>
      `;
    } else {
      mainTermValue = n * base * 24 / denom;
      mainTermHtml = `
        <div class="calc-row">
          <span class="calc-label">主项（公式二）</span>
          <span class="calc-formula">= n · base · 24/(tcd−5)</span>
        </div>
        <div class="calc-row calc-sub">
          <span class="calc-formula">= ${n} × ${base.toFixed(4)} × 24/${denom}</span>
        </div>
        <div class="calc-row calc-result">
          <span>= <strong>${mainTermValue.toFixed(4)}</strong> Wh</span>
        </div>
      `;
    }
  }

  // 静态能耗
  const staticPart = s.Psb * tsb + s.Poff * toff;
  const staticHtml = `
    <div class="calc-row">
      <span class="calc-label">静态能耗</span>
      <span class="calc-formula">= Psb · tsb + Poff · toff</span>
    </div>
    <div class="calc-row calc-sub">
      <span class="calc-formula">= ${s.Psb} × ${tsb} + ${s.Poff} × ${toff}</span>
    </div>
    <div class="calc-row calc-result">
      <span>= <strong>${staticPart.toFixed(4)}</strong> Wh</span>
    </div>
  `;

  // 单日能耗
  const daily = mainTermValue + staticPart;
  const uec = daily * 365 / 1000; // kWh/yr

  return `
    <div class="sample-step-card">
      <div class="sample-step-header">
        <div class="sample-step-index">0${idx}</div>
        <div class="sample-step-name">${name}</div>
      </div>
      <div class="sample-step-body">
        <div class="calc-block">
          <div class="calc-row">
            <span class="calc-label">基础能量 base</span>
            <span class="calc-formula">= E24 − 5·Pm − Eb</span>
          </div>
          <div class="calc-row calc-sub">
            <span class="calc-formula">= ${s.E24.toFixed(3)} − ${fivePm.toFixed(3)} − ${s.Eb.toFixed(3)}</span>
          </div>
          <div class="calc-row calc-result">
            <span>= <strong>${base.toFixed(4)}</strong> Wh</span>
          </div>
        </div>
        <div class="calc-arrow">↓</div>
        <div class="calc-block">
          ${mainTermHtml}
        </div>
        <div class="calc-arrow">↓</div>
        <div class="calc-block">
          ${staticHtml}
        </div>
        <div class="calc-arrow">↓</div>
        <div class="calc-block calc-sum">
          <div class="calc-row">
            <span class="calc-label">单日能耗</span>
            <span class="calc-formula">= 主项 + 静态</span>
          </div>
          <div class="calc-row calc-sub">
            <span class="calc-formula">= ${mainTermValue.toFixed(4)} + ${staticPart.toFixed(4)}</span>
          </div>
          <div class="calc-row calc-result calc-highlight">
            <span>= <strong>${daily.toFixed(4)}</strong> Wh/天</span>
          </div>
          <div class="calc-row calc-year">
            <span>年能耗 = ${daily.toFixed(4)} × 365 ÷ 1000 = <strong class="highlight-num">${uec.toFixed(4)}</strong> kWh/yr</span>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ---- Step 3: 统计分析 ----
function buildStep3(uec1, uec2, mean, sd, ucl, uclDiv105, decl, name1, name2) {
  return `
    <div class="step-card">
      <div class="step-sidebar">
        <div class="step-num">3</div>
      </div>
      <div class="step-content">
        <div class="step-header">
          <div class="step-title">统计分析</div>
          <div class="step-desc">从两个样品的 UEC 值，按 CEC 统计方法计算申报值</div>
        </div>
        <div class="step3-chain">
          <div class="chain-item">
            <div class="chain-label">两个样品 UEC</div>
            <div class="chain-values">
              <div class="chain-val-card">
                <span class="chain-val-name">${name1}</span>
                <span class="chain-val-num">${uec1.toFixed(4)}</span>
                <span class="chain-val-unit">kWh/yr</span>
              </div>
              <div class="chain-val-card">
                <span class="chain-val-name">${name2}</span>
                <span class="chain-val-num">${uec2.toFixed(4)}</span>
                <span class="chain-val-unit">kWh/yr</span>
              </div>
            </div>
          </div>
          <div class="chain-arrow">↓</div>
          <div class="chain-item">
            <div class="chain-label">均值 Mean</div>
            <div class="chain-formula">
              = (UEC₁ + UEC₂) / 2 = (${uec1.toFixed(4)} + ${uec2.toFixed(4)}) / 2
            </div>
            <div class="chain-result">
              = <strong>${mean.toFixed(4)}</strong> kWh/yr
            </div>
          </div>
          <div class="chain-arrow">↓</div>
          <div class="chain-item">
            <div class="chain-label">标准偏差 SD</div>
            <div class="chain-formula">
              = |UEC₁ − UEC₂| / √2 = |${uec1.toFixed(4)} − ${uec2.toFixed(4)}| / 1.4142
            </div>
            <div class="chain-result">
              = <strong>${sd.toFixed(6)}</strong> kWh/yr
            </div>
          </div>
          <div class="chain-arrow">↓</div>
          <div class="chain-item">
            <div class="chain-label">UCL（置信上限）</div>
            <div class="chain-formula">
              = 均值 + 12.706 × (SD / √2) = ${mean.toFixed(4)} + 12.706 × (${sd.toFixed(6)} / 1.4142)
            </div>
            <div class="chain-result chain-highlight">
              = <strong>${ucl.toFixed(4)}</strong> kWh/yr
            </div>
          </div>
          <div class="chain-arrow">↓</div>
          <div class="chain-item">
            <div class="chain-label">UCL / 1.05</div>
            <div class="chain-formula">
              = ${ucl.toFixed(4)} / 1.05
            </div>
            <div class="chain-result chain-highlight">
              = <strong>${uclDiv105.toFixed(4)}</strong> kWh/yr
            </div>
            <div class="chain-note">
              <span class="note-icon">💡</span>
              <span class="note-text">UCL 是 95% 置信上限。由于仅测 2 个样品（自由度 1），UCL 偏高，法规规定除以 1.05 作为申报用的统计项，相当于调整到约 90% 置信水平。</span>
            </div>
          </div>
          <div class="chain-arrow">↓</div>
          <div class="chain-item chain-final">
            <div class="chain-label">申报值 Declared UEC</div>
            <div class="chain-formula">
              = max(UEC₁, UEC₂, UCL/1.05) = max(${uec1.toFixed(4)}, ${uec2.toFixed(4)}, ${uclDiv105.toFixed(4)})
            </div>
            <div class="chain-result chain-declared">
              = <strong>${decl.toFixed(4)}</strong> kWh/yr
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ---- Step 4: 合规判定 ----
function buildStep4(cat, avgEb, limit, decl, pass, N, isTcd24, s1, s2) {
  // 联邦标准限值公式
  let limitFormula = '';
  switch(cat) {
    case 1: limitFormula = '固定值 3.04 kWh/yr'; break;
    case 2: limitFormula = `0.144 × Eb_avg + 2.95 = 0.144 × ${avgEb.toFixed(3)} + 2.95`; break;
    case 3:
      if (avgEb < 10) {
        limitFormula = 'Eb < 10 Wh → 固定值 1.42 kWh/yr';
      } else {
        limitFormula = `0.0255 × Eb_avg + 1.16 = 0.0255 × ${avgEb.toFixed(3)} + 1.16`;
      }
      break;
    case 4: limitFormula = `0.11 × Eb_avg + 3.18 = 0.11 × ${avgEb.toFixed(3)} + 3.18`; break;
    case 5: limitFormula = `0.0257 × Eb_avg + 0.815 = 0.0257 × ${avgEb.toFixed(3)} + 0.815`; break;
    case 6: limitFormula = `0.0778 × Eb_avg + 2.4 = 0.0778 × ${avgEb.toFixed(3)} + 2.4`; break;
    case 7: limitFormula = `0.0502 × Eb_avg + 4.53 = 0.0502 × ${avgEb.toFixed(3)} + 4.53`; break;
  }

  const verdictClass = pass ? 'verdict-pass' : 'verdict-fail';
  const verdictText = pass ? 'PASS ✓ 合格' : 'FAIL ✕ 不合格';

  // CEC 加州标准
  let cecHtml = '';
  if (isTcd24) {
    const cec1Pass = checkSingleCEC(N, s1.E24, s1.Eb, s1.Pm, s1.Psb);
    const cec2Pass = checkSingleCEC(N, s2.E24, s2.Eb, s2.Pm, s2.Psb);
    const cec1E24Pass = checkCEC_E24(N, s1.E24, s1.Eb);
    const cec1PowerPass = checkCEC_Power(N, s1.Eb, s1.Pm, s1.Psb);
    const cec2E24Pass = checkCEC_E24(N, s2.E24, s2.Eb);
    const cec2PowerPass = checkCEC_Power(N, s2.Eb, s2.Pm, s2.Psb);

    // E24 限值
    const e24Limit1 = getCECE24Limit(N, s1.Eb);
    const e24Limit2 = getCECE24Limit(N, s2.Eb);
    // 功率限值
    const pLimit1 = getCECPowerLimit(N, s1.Eb);
    const pLimit2 = getCECPowerLimit(N, s2.Eb);

    cecHtml = `
      <div class="cec-section">
        <div class="cec-title">CEC 加州标准（仅 tcd=24h 适用）</div>
        <div class="cec-grid">
          <div class="cec-col">
            <div class="cec-col-title">1#样品</div>
            <div class="cec-check-row">
              <span class="cec-check-label">E24 限值</span>
              <span class="cec-check-value">${s1.E24.toFixed(2)} ≤ ${e24Limit1.toFixed(2)} Wh</span>
              <span class="cec-check-badge ${cec1E24Pass ? 'pass-badge' : 'fail-badge'}">${cec1E24Pass ? '通过' : '不通过'}</span>
            </div>
            <div class="cec-check-row">
              <span class="cec-check-label">功率限值 (Pm+Psb)</span>
              <span class="cec-check-value">${(s1.Pm + s1.Psb).toFixed(3)} ≤ ${pLimit1.toFixed(4)} W</span>
              <span class="cec-check-badge ${cec1PowerPass ? 'pass-badge' : 'fail-badge'}">${cec1PowerPass ? '通过' : '不通过'}</span>
            </div>
            <div class="cec-col-verdict ${cec1Pass ? 'pass' : 'fail'}">
              ${cec1Pass ? '✓ CEC 合格' : '✕ CEC 不合格'}
            </div>
          </div>
          <div class="cec-col">
            <div class="cec-col-title">2#样品</div>
            <div class="cec-check-row">
              <span class="cec-check-label">E24 限值</span>
              <span class="cec-check-value">${s2.E24.toFixed(2)} ≤ ${e24Limit2.toFixed(2)} Wh</span>
              <span class="cec-check-badge ${cec2E24Pass ? 'pass-badge' : 'fail-badge'}">${cec2E24Pass ? '通过' : '不通过'}</span>
            </div>
            <div class="cec-check-row">
              <span class="cec-check-label">功率限值 (Pm+Psb)</span>
              <span class="cec-check-value">${(s2.Pm + s2.Psb).toFixed(3)} ≤ ${pLimit2.toFixed(4)} W</span>
              <span class="cec-check-badge ${cec2PowerPass ? 'pass-badge' : 'fail-badge'}">${cec2PowerPass ? '通过' : '不通过'}</span>
            </div>
            <div class="cec-col-verdict ${cec2Pass ? 'pass' : 'fail'}">
              ${cec2Pass ? '✓ CEC 合格' : '✕ CEC 不合格'}
            </div>
          </div>
        </div>
      </div>
    `;
  } else {
    cecHtml = `
      <div class="cec-section">
        <div class="cec-title">CEC 加州标准</div>
        <div class="cec-na">仅在 tcd = 24h 时适用（当前 tcd = ${document.getElementById('globalTcd')?.value || tcd} h）</div>
      </div>
    `;
  }

  return `
    <div class="step-card">
      <div class="step-sidebar">
        <div class="step-num">4</div>
      </div>
      <div class="step-content">
        <div class="step-header">
          <div class="step-title">合规判定</div>
          <div class="step-desc">将申报值与联邦标准限值对比，并附 CEC 加州标准双项验证</div>
        </div>

        <div class="verdict-main ${verdictClass}">
          <div class="verdict-main-left">
            <div class="verdict-main-label">联邦标准限值（${cat} 类）</div>
            <div class="verdict-main-formula">${limitFormula}</div>
            <div class="verdict-main-limit">限值 = <strong>${limit.toFixed(4)}</strong> kWh/yr</div>
          </div>
          <div class="verdict-main-center">
            <div class="verdict-vs-text">申报值 vs 限值</div>
            <div class="verdict-vs-nums">
              <span class="vs-decl">${decl.toFixed(3)}</span>
              <span class="vs-cmp ${pass ? 'pass' : 'fail'}">${pass ? '≤' : '>'}</span>
              <span class="vs-limit">${limit.toFixed(3)}</span>
            </div>
          </div>
          <div class="verdict-main-right">
            <div class="verdict-big">${verdictText}</div>
          </div>
        </div>

        ${cecHtml}
      </div>
    </div>
  `;
}

// 辅助函数：CEC E24 判定
function checkCEC_E24(N, E24, Eb) {
  if (Eb <= 2.5) return E24 <= 16 * N;
  if (Eb <= 100) return E24 <= 12 * N + 1.6 * Eb;
  if (Eb <= 1000) return E24 <= 22 * N + 1.5 * Eb;
  return E24 <= 36.4 * N + 1.486 * Eb;
}

function getCECE24Limit(N, Eb) {
  if (Eb <= 2.5) return 16 * N;
  if (Eb <= 100) return 12 * N + 1.6 * Eb;
  if (Eb <= 1000) return 22 * N + 1.5 * Eb;
  return 36.4 * N + 1.486 * Eb;
}

// 辅助函数：CEC 功率判定
function checkCEC_Power(N, Eb, Pm, Psb) {
  return (Pm + Psb) <= N + 0.0021 * Eb;
}

function getCECPowerLimit(N, Eb) {
  return N + 0.0021 * Eb;
}

// ---------- 清空 ----------
function clearSampleData() {
  if (confirm('确定要清空两个样品的 E24、Eb、Pm、Psb 数据吗？\n(Poff 和全局参数不受影响)')) {
    ['e24_1','eb_1','pm_1','psb_1','e24_2','eb_2','pm_2','psb_2'].forEach(id => setVal(id, ''));
    saveAllDataToLocal();
    runAnalysis();
  }
}

// ---------- 展开/收起推导 ----------
let detailVisible = false;
function toggleDetail() {
  detailVisible = !detailVisible;
  const panel = document.querySelector('.panel-detail');
  const icon = document.getElementById('detailToggleIcon');
  const text = document.getElementById('detailToggleText');
  if (detailVisible) {
    panel.classList.add('detail-open');
    icon.textContent = '▴';
    text.textContent = '收起';
  } else {
    panel.classList.remove('detail-open');
    icon.textContent = '▾';
    text.textContent = '展开';
  }
}

// ---------- 主题切换 ----------
const THEME_KEY = 'cec_theme';

function applyTheme(theme) {
  const body = document.body;
  const icon = document.getElementById('themeToggleIcon');
  if (theme === 'light') {
    body.classList.add('light-mode');
    if (icon) icon.textContent = '☀️';
  } else {
    body.classList.remove('light-mode');
    if (icon) icon.textContent = '🌙';
  }
}

function toggleTheme() {
  const isLight = document.body.classList.contains('light-mode');
  const next = isLight ? 'dark' : 'light';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  // 默认深色
  applyTheme(saved === 'light' ? 'light' : 'dark');
}

// ---------- 事件绑定 ----------
function bindEvents() {
  // 所有输入框实时计算
  const inputs = document.querySelectorAll('input[type="number"], input[type="text"], select');
  inputs.forEach(inp => {
    inp.addEventListener('input', runAnalysis);
    inp.addEventListener('change', runAnalysis);
  });

  // radio 单独绑定
  document.querySelectorAll('input[name="inductive"]').forEach(r => {
    r.addEventListener('change', () => {
      // 更新 active 样式
      document.querySelectorAll('.switch-option').forEach(opt => {
        const input = opt.querySelector('input');
        if (input.checked) opt.classList.add('active');
        else opt.classList.remove('active');
      });
      runAnalysis();
    });
  });

  // 按钮
  document.getElementById('saveBtn').addEventListener('click', saveCurrentToHistory);
  document.getElementById('clearDataBtn').addEventListener('click', clearSampleData);
  document.getElementById('historyBtn').addEventListener('click', openModal);
  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  document.getElementById('toggleDetailBtn').addEventListener('click', toggleDetail);
  document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);

  // 点击遮罩关闭
  document.getElementById('historyModal').addEventListener('click', (e) => {
    if (e.target.id === 'historyModal') closeModal();
  });

  // ESC 关闭
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
}

// ---------- 初始化 ----------
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initHistory();
  const hasStored = loadDataFromLocal();
  if (!hasStored) {
    // 首次访问：自动填充 CEC 标准样例数据，用户能直接看到效果
    const sample = DEFAULT_HISTORY_ITEM.data;
    ['e24_1','eb_1','pm_1','psb_1','e24_2','eb_2','pm_2','psb_2'].forEach(id => {
      if (sample[id] !== undefined) setVal(id, sample[id]);
    });
  }
  bindEvents();
  runAnalysis();
});
