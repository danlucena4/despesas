'use strict';

/* =========================================================
   Meu Bolso — controle de despesas pessoal
   Dados salvos no localStorage do navegador.
   ========================================================= */

const STORAGE_KEY = 'meubolso:v1';

const CATEGORIES = {
  expense: [
    { id: 'moradia', name: 'Moradia', emoji: '🏠', color: '#6366f1', need: true },
    { id: 'mercado', name: 'Mercado', emoji: '🛒', color: '#16a34a', need: true },
    { id: 'alimentacao', name: 'Alimentação fora', emoji: '🍽️', color: '#f97316', need: false },
    { id: 'transporte', name: 'Transporte', emoji: '🚗', color: '#0ea5e9', need: true },
    { id: 'contas', name: 'Contas (luz, água, internet)', emoji: '💡', color: '#eab308', need: true },
    { id: 'saude', name: 'Saúde', emoji: '💊', color: '#ef4444', need: true },
    { id: 'educacao', name: 'Educação', emoji: '📚', color: '#8b5cf6', need: true },
    { id: 'lazer', name: 'Lazer', emoji: '🎉', color: '#ec4899', need: false },
    { id: 'assinaturas', name: 'Assinaturas', emoji: '📺', color: '#14b8a6', need: false },
    { id: 'compras', name: 'Compras', emoji: '🛍️', color: '#a855f7', need: false },
    { id: 'pets', name: 'Pets', emoji: '🐾', color: '#a16207', need: false },
    { id: 'outros', name: 'Outros', emoji: '📦', color: '#64748b', need: false },
  ],
  income: [
    { id: 'salario', name: 'Salário', emoji: '💼', color: '#16a34a' },
    { id: 'freelance', name: 'Freelance / extra', emoji: '💻', color: '#0ea5e9' },
    { id: 'investimentos', name: 'Rendimentos', emoji: '📈', color: '#8b5cf6' },
    { id: 'outros-rec', name: 'Outras receitas', emoji: '💰', color: '#64748b' },
  ],
};

const ALL_CATS = [...CATEGORIES.expense, ...CATEGORIES.income];
const catById = (id) => ALL_CATS.find((c) => c.id === id) || CATEGORIES.expense[CATEGORIES.expense.length - 1];

/* ---------------- Utils ---------------- */
const $ = (sel) => document.querySelector(sel);
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt = (cents) => brl.format((cents || 0) / 100);
const pct = (v) => `${Math.round(v * 100)}%`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = (n) => String(n).padStart(2, '0');
const monthKey = (y, m) => `${y}-${pad(m + 1)}`;
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function parseMoney(input) {
  if (typeof input === 'number') return Math.round(input * 100);
  let s = String(input || '').replace(/[R$\s]/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 1.234 -> 1234
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

function centsToInput(cents) {
  return (cents / 100).toFixed(2).replace('.', ',');
}

function shiftMonth(y, m, delta) {
  const d = new Date(y, m + delta, 1);
  return { y: d.getFullYear(), m: d.getMonth() };
}

function monthName(y, m, short = false) {
  return new Date(y, m, 1).toLocaleDateString('pt-BR', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
}

/* ---------------- Store ---------------- */
function defaultData() {
  return { version: 1, transactions: [], budgets: {}, settings: { dismissedFixed: [] } };
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultData();
    const d = JSON.parse(raw);
    return {
      ...defaultData(),
      ...d,
      settings: { ...defaultData().settings, ...(d.settings || {}) },
      transactions: Array.isArray(d.transactions) ? d.transactions : [],
      budgets: d.budgets || {},
    };
  } catch (e) {
    console.error('Falha ao ler dados', e);
    return defaultData();
  }
}

let data = load();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    toast('Não foi possível salvar (armazenamento cheio ou bloqueado).');
  }
}

/* ---------------- State ---------------- */
const now = new Date();
let view = { y: now.getFullYear(), m: now.getMonth() };
let editingId = null;
let lastDeleted = null;

const txOfMonth = (y, m) => {
  const key = monthKey(y, m);
  return data.transactions.filter((t) => t.date.startsWith(key));
};

function totals(list) {
  let income = 0;
  let expense = 0;
  for (const t of list) {
    if (t.type === 'income') income += t.amount;
    else expense += t.amount;
  }
  return { income, expense, balance: income - expense };
}

function byCategory(list) {
  const map = new Map();
  for (const t of list) {
    if (t.type !== 'expense') continue;
    map.set(t.category, (map.get(t.category) || 0) + t.amount);
  }
  return [...map.entries()].map(([id, total]) => ({ cat: catById(id), total })).sort((a, b) => b.total - a.total);
}

/* ---------------- Fixed (recurring) ---------------- */
function pendingFixed(y, m) {
  const prev = shiftMonth(y, m, -1);
  const prevFixed = txOfMonth(prev.y, prev.m).filter((t) => t.fixed);
  if (!prevFixed.length) return [];
  const current = txOfMonth(y, m);
  const have = new Set(current.map((t) => t.seriesId).filter(Boolean));
  return prevFixed.filter((t) => !have.has(t.seriesId || t.id));
}

function launchFixed(y, m) {
  const list = pendingFixed(y, m);
  const dim = daysIn(y, m);
  for (const t of list) {
    const day = Math.min(Number(t.date.slice(8, 10)), dim);
    data.transactions.push({
      ...t,
      id: uid(),
      seriesId: t.seriesId || t.id,
      date: `${monthKey(y, m)}-${pad(day)}`,
      createdAt: Date.now(),
      demo: t.demo || undefined,
    });
  }
  save();
  return list.length;
}

/* ---------------- Rendering ---------------- */
function render() {
  const { y, m } = view;
  const isCurrent = y === now.getFullYear() && m === now.getMonth();
  const label = monthName(y, m);
  $('#monthLabel').textContent = label.charAt(0).toUpperCase() + label.slice(1);
  $('#monthLabel').classList.toggle('is-current', isCurrent);

  const list = txOfMonth(y, m);
  const prev = shiftMonth(y, m, -1);
  const prevList = txOfMonth(prev.y, prev.m);
  const t = totals(list);
  const tp = totals(prevList);

  renderStats(list, t, tp, isCurrent);
  renderFixedBanner();
  renderFilterOptions();
  renderList(list);
  renderDonut(list, t);
  renderBudgets(list);
  renderInsights(list, t, tp, isCurrent);
  renderBars();
}

function renderStats(list, t, tp, isCurrent) {
  const { y, m } = view;
  $('#sumIncome').textContent = fmt(t.income);
  $('#sumExpense').textContent = fmt(t.expense);
  const bal = $('#sumBalance');
  bal.textContent = fmt(t.balance);
  bal.className = 'stat-value ' + (t.balance < 0 ? 'neg' : t.balance > 0 ? 'pos' : '');

  const nInc = list.filter((x) => x.type === 'income').length;
  $('#subIncome').textContent = nInc ? `${nInc} lançamento${nInc > 1 ? 's' : ''}` : 'Nenhuma receita ainda';

  const subExp = $('#subExpense');
  if (tp.expense > 0 && t.expense > 0) {
    const diff = (t.expense - tp.expense) / tp.expense;
    subExp.innerHTML = `<span class="${diff > 0 ? 'neg' : 'pos'}">${diff > 0 ? '▲' : '▼'} ${pct(Math.abs(diff))}</span> vs mês anterior`;
  } else {
    const n = list.filter((x) => x.type === 'expense').length;
    subExp.textContent = n ? `${n} lançamento${n > 1 ? 's' : ''}` : 'Nenhuma despesa ainda';
  }

  const subBal = $('#subBalance');
  if (t.income > 0) {
    const rate = t.balance / t.income;
    subBal.textContent = rate >= 0 ? `Sobrou ${pct(rate)} da renda` : `Gastou ${pct(-rate)} a mais que a renda`;
  } else subBal.textContent = t.expense ? 'Cadastre suas receitas' : ' ';

  // Projeção
  const dim = daysIn(y, m);
  const fixedTotal = list.filter((x) => x.type === 'expense' && x.fixed).reduce((s, x) => s + x.amount, 0);
  const pendingFixedTotal = pendingFixed(y, m).filter((x) => x.type === 'expense').reduce((s, x) => s + x.amount, 0);
  const viewDate = new Date(y, m, 1);
  const curMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  if (isCurrent) {
    const day = now.getDate();
    const variable = list.filter((x) => x.type === 'expense' && !x.fixed && x.date <= todayISO()).reduce((s, x) => s + x.amount, 0);
    const proj = Math.round((variable / day) * dim) + fixedTotal + pendingFixedTotal;
    $('#projLabel').textContent = 'Projeção de gastos';
    $('#sumProjection').textContent = t.expense || pendingFixedTotal ? fmt(proj) : '—';
    $('#subProjection').textContent =
      t.income && t.expense ? (proj > t.income ? 'Acima da sua renda no ritmo atual' : `No ritmo atual, sobra ${fmt(t.income - proj)}`) : `Dia ${day} de ${dim}`;
  } else if (viewDate > curMonthStart) {
    $('#projLabel').textContent = 'Despesas fixas previstas';
    $('#sumProjection').textContent = fmt(fixedTotal + pendingFixedTotal);
    $('#subProjection').textContent = 'Mês futuro';
  } else {
    $('#projLabel').textContent = 'Média de gasto por dia';
    $('#sumProjection').textContent = t.expense ? fmt(Math.round(t.expense / dim)) : '—';
    $('#subProjection').textContent = `${dim} dias no mês`;
  }
}

function renderFixedBanner() {
  const { y, m } = view;
  const banner = $('#fixedBanner');
  const viewDate = new Date(y, m, 1);
  const limit = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const key = monthKey(y, m);

  const demoCount = data.transactions.filter((t) => t.demo).length;
  if (demoCount) {
    banner.hidden = false;
    banner.dataset.mode = 'demo';
    $('#fixedBannerText').innerHTML = '👀 Você está vendo <strong>dados de exemplo</strong>. Quando quiser começar de verdade, limpe-os.';
    $('#launchFixed').textContent = 'Limpar exemplo';
    $('#dismissFixed').hidden = true;
    return;
  }

  const pend = pendingFixed(y, m);
  if (pend.length && viewDate <= limit && !data.settings.dismissedFixed.includes(key)) {
    const total = pend.reduce((s, t) => s + (t.type === 'expense' ? t.amount : 0), 0);
    banner.hidden = false;
    banner.dataset.mode = 'fixed';
    $('#fixedBannerText').innerHTML = `🔁 Há <strong>${pend.length} lançamento${pend.length > 1 ? 's' : ''} fixo${pend.length > 1 ? 's' : ''}</strong> do mês anterior ainda não lançado${pend.length > 1 ? 's' : ''} aqui${total ? ` (${fmt(total)} em despesas)` : ''}.`;
    $('#launchFixed').textContent = 'Lançar agora';
    $('#dismissFixed').hidden = false;
  } else {
    banner.hidden = true;
  }
}

function renderFilterOptions() {
  const sel = $('#filterCategory');
  const current = sel.value;
  const used = new Set(data.transactions.map((t) => t.category));
  const opts = ALL_CATS.filter((c) => used.has(c.id));
  sel.innerHTML =
    '<option value="all">Todas as categorias</option>' +
    opts.map((c) => `<option value="${c.id}">${c.emoji} ${escapeHtml(c.name)}</option>`).join('');
  sel.value = opts.some((c) => c.id === current) ? current : 'all';
}

function renderList(list) {
  const q = $('#search').value.trim().toLowerCase();
  const type = $('#filterType').value;
  const cat = $('#filterCategory').value;
  const wrap = $('#txList');
  const empty = $('#emptyState');

  if (!list.length) {
    wrap.innerHTML = '';
    empty.hidden = false;
    $('#loadDemo').hidden = data.transactions.length > 0;
    return;
  }
  empty.hidden = true;

  const filtered = list
    .filter((t) => (type === 'all' || t.type === type) && (cat === 'all' || t.category === cat))
    .filter((t) => !q || t.description.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q))
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));

  if (!filtered.length) {
    wrap.innerHTML = '<div class="no-results">Nada encontrado com esses filtros.</div>';
    return;
  }

  const groups = new Map();
  for (const t of filtered) {
    if (!groups.has(t.date)) groups.set(t.date, []);
    groups.get(t.date).push(t);
  }

  let html = '';
  const today = todayISO();
  for (const [date, items] of groups) {
    const d = new Date(date + 'T12:00:00');
    let label = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'short' });
    if (date === today) label = 'Hoje';
    const dayTotal = totals(items);
    html += `<div class="tx-group-title"><span>${escapeHtml(label)}</span><span>${dayTotal.expense ? '−' + fmt(dayTotal.expense) : ''}</span></div>`;
    for (const t of items) {
      const c = catById(t.category);
      html += `
        <button class="tx" data-id="${t.id}" title="Clique para editar">
          <span class="tx-icon" style="background:${c.color}22">${c.emoji}</span>
          <span class="tx-main">
            <div class="tx-desc">${escapeHtml(t.description)}${t.fixed ? '<span class="tag">fixa</span>' : ''}</div>
            <div class="tx-meta">${escapeHtml(c.name)} · ${escapeHtml(t.method || '')}${t.notes ? ' · ' + escapeHtml(t.notes) : ''}</div>
          </span>
          <span class="tx-amount ${t.type}">${t.type === 'expense' ? '−' : '+'} ${fmt(t.amount)}</span>
        </button>`;
    }
  }
  wrap.innerHTML = html;
}

function renderDonut(list, t) {
  const wrap = $('#donutWrap');
  const cats = byCategory(list);
  if (!cats.length) {
    wrap.innerHTML = '<p class="muted" style="text-align:center;margin:10px 0">Sem despesas neste mês.</p>';
    return;
  }
  let items = cats;
  if (cats.length > 6) {
    const rest = cats.slice(5).reduce((s, x) => s + x.total, 0);
    items = [...cats.slice(0, 5), { cat: { id: '__rest', name: 'Demais categorias', emoji: '…', color: '#94a3b8' }, total: rest }];
  }
  const total = t.expense;
  const r = 70;
  const C = 2 * Math.PI * r;
  let offset = 0;
  const gap = items.length > 1 ? 2 : 0;
  const segs = items
    .map((it) => {
      const len = (it.total / total) * C;
      const seg = `<circle r="${r}" cx="95" cy="95" fill="none" stroke="${it.cat.color}" stroke-width="24"
        stroke-dasharray="${Math.max(len - gap, 0.5)} ${C}" stroke-dashoffset="${-offset}" transform="rotate(-90 95 95)">
        <title>${escapeHtml(it.cat.name)}: ${fmt(it.total)}</title></circle>`;
      offset += len;
      return seg;
    })
    .join('');

  wrap.innerHTML = `
    <svg viewBox="0 0 190 190" role="img" aria-label="Despesas por categoria">
      <circle r="${r}" cx="95" cy="95" fill="none" stroke="var(--surface-2)" stroke-width="24"/>
      ${segs}
      <text x="95" y="92" text-anchor="middle" class="donut-center-value">${fmt(total)}</text>
      <text x="95" y="110" text-anchor="middle" class="donut-center-label">gastos no mês</text>
    </svg>
    <ul class="legend">
      ${items
        .map(
          (it) => `<li>
            <span class="dot" style="background:${it.cat.color}"></span>
            ${it.cat.id === '__rest' ? `<span>${escapeHtml(it.cat.name)}</span>` : `<button data-cat="${it.cat.id}" title="Filtrar">${it.cat.emoji} ${escapeHtml(it.cat.name)}</button>`}
            <span class="pct">${pct(it.total / total)}</span>
            <span class="val">${fmt(it.total)}</span>
          </li>`
        )
        .join('')}
    </ul>`;
}

function renderBudgets(list) {
  const wrap = $('#budgetList');
  const entries = Object.entries(data.budgets).filter(([, v]) => v > 0);
  if (!entries.length) {
    wrap.innerHTML = `<p class="muted" style="margin:0">Defina limites mensais por categoria e acompanhe aqui quanto já usou. <a href="#" id="budgetCta">Definir orçamentos</a></p>`;
    return;
  }
  const spent = Object.fromEntries(byCategory(list).map((x) => [x.cat.id, x.total]));
  wrap.innerHTML = entries
    .map(([id, limit]) => ({ c: catById(id), limit, used: spent[id] || 0 }))
    .sort((a, b) => b.used / b.limit - a.used / a.limit)
    .map(({ c, limit, used }) => {
      const ratio = used / limit;
      const cls = ratio > 1 ? 'over' : ratio >= 0.8 ? 'warn' : '';
      return `<div class="budget-item">
        <div class="b-head"><span>${c.emoji} ${escapeHtml(c.name)}</span><span>${fmt(used)} / ${fmt(limit)}</span></div>
        <div class="bar ${cls}"><i style="width:${Math.min(ratio, 1) * 100}%"></i></div>
      </div>`;
    })
    .join('');
}

function renderBars() {
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const { y, m } = shiftMonth(view.y, view.m, -i);
    months.push({ y, m, ...totals(txOfMonth(y, m)) });
  }
  const max = Math.max(1, ...months.map((x) => Math.max(x.income, x.expense)));
  const W = 320;
  const H = 150;
  const base = 128;
  const colW = W / 6;
  const bw = 14;
  const bars = months
    .map((mo, i) => {
      const x = i * colW + colW / 2;
      const hi = (mo.income / max) * 110;
      const he = (mo.expense / max) * 110;
      const sel = i === 5;
      return `
        <rect x="${x - bw - 1}" y="${base - hi}" width="${bw}" height="${Math.max(hi, 0)}" rx="3" fill="var(--income)" opacity="${sel ? 1 : 0.55}"><title>Receitas: ${fmt(mo.income)}</title></rect>
        <rect x="${x + 1}" y="${base - he}" width="${bw}" height="${Math.max(he, 0)}" rx="3" fill="var(--expense)" opacity="${sel ? 1 : 0.55}"><title>Despesas: ${fmt(mo.expense)}</title></rect>
        <text x="${x}" y="${base + 16}" text-anchor="middle" style="${sel ? 'font-weight:700;fill:var(--text)' : ''}">${monthName(mo.y, mo.m, true).replace('.', '')}</text>`;
    })
    .join('');
  $('#barsWrap').innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Receitas e despesas nos últimos 6 meses">
      <line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="var(--border)"/>
      ${bars}
    </svg>
    <div class="bars-legend"><span class="l-inc">Receitas</span><span class="l-exp">Despesas</span></div>`;
}

/* ---------------- Insights (sugestões) ---------------- */
function renderInsights(list, t, tp, isCurrent) {
  const out = [];
  const add = (kind, emoji, html) => out.push({ kind, emoji, html });
  const expenses = list.filter((x) => x.type === 'expense');
  const cats = byCategory(list);

  if (!list.length) {
    add('', '👋', 'Registre <strong>todas</strong> as entradas e saídas do mês, até as pequenas. É assim que aparecem os vazamentos.');
    add('', '🔁', 'Marque contas recorrentes (aluguel, internet, streaming) como <strong>fixas</strong>: no mês seguinte o app oferece lançá-las com um clique.');
    add('', '🎯', 'Uma regra simples para começar: <strong>50% necessidades, 30% desejos, 20% para guardar</strong>.');
    renderInsightList(out);
    return;
  }

  // 1. Taxa de poupança
  if (t.income > 0) {
    const rate = t.balance / t.income;
    if (rate < 0) add('bad', '🚨', `Você gastou <strong>${fmt(-t.balance)}</strong> a mais do que recebeu neste mês. Corte primeiro nas categorias de desejo (lazer, compras, delivery).`);
    else if (rate < 0.1) add('warn', '⚠️', `Você está guardando só <strong>${pct(rate)}</strong> da renda. Tente chegar a 10% e depois 20%: separe o valor logo que o salário cair.`);
    else if (rate >= 0.2) add('good', '🏆', `Excelente! Você está guardando <strong>${pct(rate)}</strong> da renda. Que tal direcionar isso para uma reserva de emergência (6 meses de gastos)?`);
    else add('good', '👍', `Você está guardando <strong>${pct(rate)}</strong> da renda. Falta pouco para a meta de 20%.`);
  } else if (expenses.length) {
    add('', '💼', 'Cadastre também suas <strong>receitas</strong> para ver quanto da renda você está conseguindo guardar.');
  }

  // 2. Orçamentos estourados / perto do limite
  const spent = Object.fromEntries(cats.map((x) => [x.cat.id, x.total]));
  const over = [];
  const near = [];
  for (const [id, limit] of Object.entries(data.budgets)) {
    if (!limit) continue;
    const used = spent[id] || 0;
    if (used > limit) over.push(`${catById(id).name} (+${fmt(used - limit)})`);
    else if (used >= limit * 0.8) near.push(catById(id).name);
  }
  if (over.length) add('bad', '🎯', `Orçamento estourado em: <strong>${escapeHtml(over.join(', '))}</strong>.`);
  if (near.length && isCurrent) add('warn', '⏳', `Já usou mais de 80% do orçamento de <strong>${escapeHtml(near.join(', '))}</strong>. Segure um pouco até o fim do mês.`);

  // 3. Categoria dominante
  if (cats.length >= 2 && t.expense > 0) {
    const top = cats[0];
    const share = top.total / t.expense;
    if (share >= 0.35 && !top.cat.need) add('warn', top.cat.emoji, `<strong>${escapeHtml(top.cat.name)}</strong> concentra ${pct(share)} dos seus gastos. Vale definir um orçamento para essa categoria.`);
    else if (share >= 0.3) add('', top.cat.emoji, `Sua maior despesa é <strong>${escapeHtml(top.cat.name)}</strong> (${pct(share)} do total, ${fmt(top.total)}).`);
  }

  // 4. Comparação com mês anterior por categoria
  const prev = shiftMonth(view.y, view.m, -1);
  const prevCats = Object.fromEntries(byCategory(txOfMonth(prev.y, prev.m)).map((x) => [x.cat.id, x.total]));
  let jump = null;
  for (const c of cats) {
    const p = prevCats[c.cat.id];
    if (p && c.total - p > 5000 && c.total / p >= 1.3) {
      if (!jump || c.total - p > jump.diff) jump = { c, diff: c.total - p, ratio: c.total / p - 1 };
    }
  }
  if (jump) add('warn', '📈', `Gastos com <strong>${escapeHtml(jump.c.cat.name)}</strong> subiram ${pct(jump.ratio)} (${fmt(jump.diff)} a mais) em relação ao mês anterior.`);
  else if (tp.expense > 0 && t.expense < tp.expense && !isCurrent) add('good', '📉', `Você gastou <strong>${fmt(tp.expense - t.expense)}</strong> a menos que no mês anterior. Boa!`);

  // 5. Pequenos gastos
  const small = expenses.filter((x) => x.amount <= 3000);
  const smallTotal = small.reduce((s, x) => s + x.amount, 0);
  if (small.length >= 6 && t.expense > 0 && smallTotal / t.expense >= 0.1) {
    add('warn', '🐜', `${small.length} gastos pequenos (até R$ 30) somam <strong>${fmt(smallTotal)}</strong>. Esses "gastos formiga" passam despercebidos.`);
  }

  // 6. Assinaturas
  const subs = spent['assinaturas'] || 0;
  if (subs > 0) add('', '📺', `Assinaturas somam <strong>${fmt(subs)}/mês</strong> (${fmt(subs * 12)}/ano). Cancele as que você não usou nas últimas semanas.`);

  // 7. 50/30/20
  if (t.income > 0 && t.expense > 0) {
    const needs = cats.filter((x) => x.cat.need).reduce((s, x) => s + x.total, 0);
    const wants = t.expense - needs;
    const nR = needs / t.income;
    const wR = wants / t.income;
    if (nR > 0.5 || wR > 0.3) {
      add('', '⚖️', `Regra 50/30/20: necessidades estão em <strong>${pct(nR)}</strong> (ideal ≤ 50%) e desejos em <strong>${pct(wR)}</strong> (ideal ≤ 30%) da renda.`);
    }
  }

  // 8. Crédito
  const credit = expenses.filter((x) => x.method === 'Cartão de crédito').reduce((s, x) => s + x.amount, 0);
  if (t.expense > 0 && credit / t.expense >= 0.6 && credit > 50000) {
    add('', '💳', `${pct(credit / t.expense)} das despesas foram no cartão de crédito (${fmt(credit)}). Confira se cabe na fatura sem entrar no rotativo.`);
  }

  // 9. Sem orçamentos
  if (!Object.values(data.budgets).some((v) => v > 0) && expenses.length >= 5) {
    add('', '🎯', 'Você ainda não definiu orçamentos. Comece pelas 2 ou 3 categorias em que mais gasta. <a href="#" data-open-budgets>Definir agora</a>');
  }

  if (!out.length) add('good', '✅', 'Tudo sob controle por aqui. Continue registrando!');
  renderInsightList(out.slice(0, 6));
}

function renderInsightList(items) {
  $('#insights').innerHTML = items
    .map((i) => `<li class="${i.kind}"><span class="i-emoji">${i.emoji}</span><span>${i.html}</span></li>`)
    .join('');
}

/* ---------------- Transaction dialog ---------------- */
const txDialog = $('#txDialog');
const txForm = $('#txForm');

function fillCategorySelect(type, selected) {
  const sel = $('#categorySelect');
  sel.innerHTML = CATEGORIES[type].map((c) => `<option value="${c.id}">${c.emoji} ${escapeHtml(c.name)}</option>`).join('');
  if (selected && CATEGORIES[type].some((c) => c.id === selected)) sel.value = selected;
}

function fillDescriptionSuggestions() {
  const seen = new Map();
  for (const t of [...data.transactions].sort((a, b) => b.createdAt - a.createdAt)) {
    const k = t.description.trim();
    if (k && !seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k);
    if (seen.size >= 60) break;
  }
  $('#descSuggestions').innerHTML = [...seen.values()].map((d) => `<option value="${escapeHtml(d)}"></option>`).join('');
}

function defaultDateForView() {
  const isCurrent = view.y === now.getFullYear() && view.m === now.getMonth();
  return isCurrent ? todayISO() : `${monthKey(view.y, view.m)}-01`;
}

function openTxDialog(id = null) {
  editingId = id;
  txForm.reset();
  $('#formError').hidden = true;
  fillDescriptionSuggestions();
  const t = id ? data.transactions.find((x) => x.id === id) : null;
  $('#txDialogTitle').textContent = t ? 'Editar lançamento' : 'Novo lançamento';
  $('#deleteTx').hidden = !t;

  const type = t ? t.type : 'expense';
  txForm.type.value = type;
  fillCategorySelect(type, t && t.category);
  txForm.amount.value = t ? centsToInput(t.amount) : '';
  txForm.description.value = t ? t.description : '';
  txForm.date.value = t ? t.date : defaultDateForView();
  txForm.method.value = t ? t.method : 'Pix';
  txForm.fixed.checked = t ? !!t.fixed : false;
  txForm.notes.value = t ? t.notes || '' : '';

  txDialog.showModal();
  setTimeout(() => txForm.amount.focus(), 30);
}

txForm.addEventListener('change', (e) => {
  if (e.target.name === 'type') fillCategorySelect(e.target.value);
  if (e.target.name === 'description' && !editingId) {
    // autocompleta categoria/forma de pagamento a partir de um lançamento anterior igual
    const d = e.target.value.trim().toLowerCase();
    const prev = [...data.transactions].sort((a, b) => b.createdAt - a.createdAt).find((t) => t.description.trim().toLowerCase() === d);
    if (prev) {
      txForm.type.value = prev.type;
      fillCategorySelect(prev.type, prev.category);
      txForm.method.value = prev.method;
      if (!txForm.amount.value) txForm.amount.value = centsToInput(prev.amount);
    }
  }
});

txForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const err = $('#formError');
  const amount = parseMoney(txForm.amount.value);
  const description = txForm.description.value.trim();
  const date = txForm.date.value;

  let msg = '';
  if (!Number.isFinite(amount) || amount <= 0) msg = 'Informe um valor maior que zero.';
  else if (amount > 100000000000) msg = 'Valor muito alto.';
  else if (!description) msg = 'Informe uma descrição.';
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) msg = 'Informe uma data válida.';
  if (msg) {
    err.textContent = msg;
    err.hidden = false;
    return;
  }

  const payload = {
    type: txForm.type.value,
    amount,
    description,
    category: txForm.category.value,
    date,
    method: txForm.method.value,
    fixed: txForm.fixed.checked,
    notes: txForm.notes.value.trim(),
  };

  if (editingId) {
    const t = data.transactions.find((x) => x.id === editingId);
    Object.assign(t, payload);
    if (t.fixed && !t.seriesId) t.seriesId = t.id;
    toast('Lançamento atualizado.');
  } else {
    const id = uid();
    data.transactions.push({ id, seriesId: payload.fixed ? id : undefined, createdAt: Date.now(), ...payload });
    toast(payload.type === 'expense' ? 'Despesa adicionada.' : 'Receita adicionada.');
  }
  save();

  // se a data for de outro mês, navega até ele
  const [yy, mm] = date.split('-').map(Number);
  view = { y: yy, m: mm - 1 };
  txDialog.close();
  render();
});

$('#deleteTx').addEventListener('click', () => {
  const idx = data.transactions.findIndex((x) => x.id === editingId);
  if (idx < 0) return;
  lastDeleted = data.transactions.splice(idx, 1)[0];
  save();
  txDialog.close();
  render();
  toast('Lançamento excluído.', 'Desfazer', () => {
    if (lastDeleted) {
      data.transactions.push(lastDeleted);
      lastDeleted = null;
      save();
      render();
    }
  });
});

/* ---------------- Budgets dialog ---------------- */
const budgetDialog = $('#budgetDialog');

function openBudgets() {
  $('#budgetFields').innerHTML = CATEGORIES.expense
    .map(
      (c) => `<label class="field">
        <span>${c.emoji} ${escapeHtml(c.name)}</span>
        <input name="${c.id}" inputmode="decimal" placeholder="Sem limite" value="${data.budgets[c.id] ? centsToInput(data.budgets[c.id]) : ''}" />
      </label>`
    )
    .join('');
  budgetDialog.showModal();
}

$('#budgetForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const budgets = {};
  for (const c of CATEGORIES.expense) {
    const v = parseMoney(e.target[c.id].value);
    if (Number.isFinite(v) && v > 0) budgets[c.id] = v;
  }
  data.budgets = budgets;
  save();
  budgetDialog.close();
  render();
  toast('Orçamentos salvos.');
});

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
document.querySelectorAll('dialog').forEach((d) =>
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close(); // clique fora fecha
  })
);

/* ---------------- Toast ---------------- */
let toastTimer;
function toast(text, actionLabel, action) {
  const el = $('#toast');
  $('#toastText').textContent = text;
  const btn = $('#toastAction');
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel || '';
  btn.onclick = () => {
    el.hidden = true;
    action && action();
  };
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), actionLabel ? 6000 : 2600);
}

/* ---------------- Export / backup ---------------- */
function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportCSV(all) {
  const list = (all ? data.transactions : txOfMonth(view.y, view.m)).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!list.length) return toast('Não há lançamentos para exportar.');
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['Data', 'Tipo', 'Descrição', 'Categoria', 'Forma de pagamento', 'Valor', 'Fixa', 'Observação'].join(';')];
  for (const t of list) {
    const [y, m, d] = t.date.split('-');
    rows.push(
      [
        `${d}/${m}/${y}`,
        t.type === 'expense' ? 'Despesa' : 'Receita',
        q(t.description),
        q(catById(t.category).name),
        q(t.method),
        ((t.type === 'expense' ? -t.amount : t.amount) / 100).toFixed(2).replace('.', ','),
        t.fixed ? 'Sim' : 'Não',
        q(t.notes),
      ].join(';')
    );
  }
  download(all ? 'meu-bolso-tudo.csv' : `meu-bolso-${monthKey(view.y, view.m)}.csv`, '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
}

function backup() {
  download(`meu-bolso-backup-${todayISO()}.json`, JSON.stringify(data, null, 2), 'application/json');
  toast('Backup baixado.');
}

$('#restoreInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.transactions)) throw new Error('formato');
    const valid = parsed.transactions.filter(
      (t) => t && typeof t.id === 'string' && Number.isFinite(t.amount) && /^\d{4}-\d{2}-\d{2}$/.test(t.date) && (t.type === 'income' || t.type === 'expense')
    );
    if (!confirm(`Restaurar ${valid.length} lançamentos? Isso substitui os dados atuais deste navegador.`)) return;
    data = { ...defaultData(), ...parsed, transactions: valid, settings: { ...defaultData().settings, ...(parsed.settings || {}) } };
    save();
    render();
    toast('Backup restaurado.');
  } catch (err) {
    toast('Arquivo inválido. Use um backup gerado pelo Meu Bolso.');
  }
});

/* ---------------- Demo data ---------------- */
function loadDemo() {
  const tx = [];
  const add = (mo, day, type, amount, description, category, method, fixed = false, seriesId) => {
    const { y, m } = shiftMonth(now.getFullYear(), now.getMonth(), -mo);
    const d = Math.min(day, mo === 0 ? now.getDate() : daysIn(y, m));
    const id = uid();
    tx.push({ id, seriesId: fixed ? seriesId : undefined, type, amount: Math.round(amount * 100), description, category, method, fixed, date: `${monthKey(y, m)}-${pad(d)}`, notes: '', createdAt: Date.now() - mo * 1e9 + day, demo: true });
  };
  for (let mo = 2; mo >= 0; mo--) {
    const v = 1 + (mo - 1) * 0.08;
    add(mo, 5, 'income', 5200, 'Salário', 'salario', 'Transferência', true, 'demo-sal');
    if (mo !== 1) add(mo, 18, 'income', 750, 'Projeto freela', 'freelance', 'Pix');
    add(mo, 5, 'expense', 1650, 'Aluguel', 'moradia', 'Boleto', true, 'demo-alug');
    add(mo, 8, 'expense', 119.9, 'Internet', 'contas', 'Cartão de crédito', true, 'demo-net');
    add(mo, 10, 'expense', 187.4 * v, 'Conta de luz', 'contas', 'Pix');
    add(mo, 12, 'expense', 55.9, 'Streaming', 'assinaturas', 'Cartão de crédito', true, 'demo-str');
    add(mo, 12, 'expense', 21.9, 'Música', 'assinaturas', 'Cartão de crédito', true, 'demo-mus');
    add(mo, 3, 'expense', 412.35 * v, 'Mercado do mês', 'mercado', 'Cartão de débito');
    add(mo, 17, 'expense', 236.8 * v, 'Mercado', 'mercado', 'Cartão de débito');
    add(mo, 7, 'expense', 220, 'Combustível', 'transporte', 'Cartão de crédito');
    add(mo, 14, 'expense', 89.9 * (mo === 0 ? 2.3 : 1), 'Delivery', 'alimentacao', 'Cartão de crédito');
    add(mo, 20, 'expense', 64.5, 'Restaurante', 'alimentacao', 'Pix');
    add(mo, 2, 'expense', 18.5, 'Café', 'alimentacao', 'Pix');
    add(mo, 9, 'expense', 12, 'Lanche', 'alimentacao', 'Dinheiro');
    add(mo, 15, 'expense', 24.9, 'Uber', 'transporte', 'Cartão de crédito');
    add(mo, 22, 'expense', 140, 'Cinema e jantar', 'lazer', 'Cartão de crédito');
    add(mo, 11, 'expense', 99.9, 'Academia', 'saude', 'Cartão de crédito', true, 'demo-acad');
    if (mo === 1) add(mo, 19, 'expense', 349.9, 'Tênis', 'compras', 'Cartão de crédito');
    if (mo === 0) add(mo, 6, 'expense', 78.4, 'Farmácia', 'saude', 'Pix');
  }
  data.transactions = tx;
  data.budgets = { alimentacao: 35000, mercado: 70000, lazer: 25000 };
  data.settings.dismissedFixed = [];
  save();
  view = { y: now.getFullYear(), m: now.getMonth() };
  render();
  toast('Dados de exemplo carregados.');
}

function clearAll(skipConfirm) {
  if (!skipConfirm && !confirm('Apagar TODOS os lançamentos e orçamentos deste navegador? Não dá para desfazer (a não ser que você tenha um backup).')) return;
  const theme = data.settings.theme;
  data = defaultData();
  if (theme) data.settings.theme = theme;
  save();
  render();
  toast('Dados apagados.');
}

/* ---------------- Events ---------------- */
$('#prevMonth').addEventListener('click', () => {
  view = shiftMonth(view.y, view.m, -1);
  render();
});
$('#nextMonth').addEventListener('click', () => {
  view = shiftMonth(view.y, view.m, 1);
  render();
});
$('#monthLabel').addEventListener('click', () => {
  view = { y: now.getFullYear(), m: now.getMonth() };
  render();
});

$('#addBtn').addEventListener('click', () => openTxDialog());
$('#fab').addEventListener('click', () => openTxDialog());
$('#emptyAdd').addEventListener('click', () => openTxDialog());
$('#loadDemo').addEventListener('click', loadDemo);
$('#editBudgets').addEventListener('click', openBudgets);

$('#txList').addEventListener('click', (e) => {
  const item = e.target.closest('.tx');
  if (item) openTxDialog(item.dataset.id);
});

$('#donutWrap').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  const sel = $('#filterCategory');
  sel.value = sel.value === b.dataset.cat ? 'all' : b.dataset.cat;
  render();
  $('.transactions-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

document.addEventListener('click', (e) => {
  if (e.target.closest('#budgetCta, [data-open-budgets]')) {
    e.preventDefault();
    openBudgets();
  }
});

['input', 'change'].forEach((ev) => {
  $('#search').addEventListener(ev, () => renderList(txOfMonth(view.y, view.m)));
});
$('#filterType').addEventListener('change', () => renderList(txOfMonth(view.y, view.m)));
$('#filterCategory').addEventListener('change', () => renderList(txOfMonth(view.y, view.m)));

$('#launchFixed').addEventListener('click', () => {
  if ($('#fixedBanner').dataset.mode === 'demo') {
    clearAll(true);
    return;
  }
  const n = launchFixed(view.y, view.m);
  render();
  toast(`${n} lançamento${n > 1 ? 's' : ''} fixo${n > 1 ? 's' : ''} adicionado${n > 1 ? 's' : ''}.`);
});
$('#dismissFixed').addEventListener('click', () => {
  data.settings.dismissedFixed.push(monthKey(view.y, view.m));
  save();
  render();
});

// tema
$('#themeToggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  data.settings.theme = next;
  save();
});

// menu
const menu = $('#menu');
$('#menuBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  menu.hidden = !menu.hidden;
});
document.addEventListener('click', (e) => {
  if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true;
});
menu.addEventListener('click', (e) => {
  const action = e.target.closest('button')?.dataset.action;
  if (!action) return;
  menu.hidden = true;
  if (action === 'budgets') openBudgets();
  if (action === 'export-csv') exportCSV(false);
  if (action === 'export-csv-all') exportCSV(true);
  if (action === 'backup') backup();
  if (action === 'restore') $('#restoreInput').click();
  if (action === 'clear') clearAll();
});
$('#footBackup').addEventListener('click', (e) => {
  e.preventDefault();
  backup();
});

// atalhos de teclado
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  if (e.key === 'n' || e.key === 'N') {
    e.preventDefault();
    openTxDialog();
  } else if (e.key === 'ArrowLeft') $('#prevMonth').click();
  else if (e.key === 'ArrowRight') $('#nextMonth').click();
});

// sincroniza entre abas
window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY) {
    data = load();
    render();
  }
});

render();
