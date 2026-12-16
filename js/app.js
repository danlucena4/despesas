// Controlador de Despesas — aplicação principal
import * as fb from './firebase.js?v=3';
import { CATEGORIES, ALL_CATS, catById } from './categories.js?v=3';

/* =========================================================
   Utilidades
   ========================================================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brlCompact = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 });
const fmt = (c) => brl.format((c || 0) / 100);
const fmtC = (c) => brlCompact.format((c || 0) / 100);
const pct = (v) => `${Math.round(v * 100)}%`;
const pad = (n) => String(n).padStart(2, '0');
const monthKey = (y, m) => `${y}-${pad(m + 1)}`;
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayISO = () => isoOf(new Date());
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (n) => `<svg class="i"><use href="#i-${n}"/></svg>`;
const shiftMonth = (y, m, d) => {
  const t = new Date(y, m + d, 1);
  return { y: t.getFullYear(), m: t.getMonth() };
};
const monthName = (y, m) => {
  const s = new Date(y, m, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const monthShort = (y, m) => new Date(y, m, 1).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Conta o valor até o número final (efeito "odômetro")
function animateMoney(el, cents) {
  const from = Number.isFinite(el._v) ? el._v : 0;
  el._v = cents;
  cancelAnimationFrame(el._raf);
  if (from === cents || reduceMotion()) {
    el.textContent = fmt(cents);
    return;
  }
  const start = performance.now();
  const dur = 900;
  const step = (now) => {
    const p = Math.min(1, (now - start) / dur);
    const e = 1 - Math.pow(1 - p, 4);
    el.textContent = fmt(Math.round(from + (cents - from) * e));
    if (p < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

// Reinicia uma animação CSS baseada em classe
function replay(el, ...classes) {
  if (!el) return;
  el.classList.remove(...classes);
  void el.offsetWidth;
  el.classList.add(...classes);
}

// Fecha um <dialog> com animação de saída
function closeDialog(dlg) {
  if (!dlg || !dlg.open || dlg.classList.contains('closing')) return;
  if (reduceMotion()) return dlg.close();
  dlg.classList.add('closing');
  setTimeout(() => {
    dlg.classList.remove('closing');
    dlg.close();
  }, 200);
}

function parseMoney(input) {
  let s = String(input ?? '').replace(/[R$\s]/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
const centsToInput = (c) => (c / 100).toFixed(2).replace('.', ',');

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

/* =========================================================
   Estado
   ========================================================= */
const state = {
  user: null,
  profile: null,
  txs: [],
  loaded: false,
  fromCache: false,
  view: { y: new Date().getFullYear(), m: new Date().getMonth() },
  route: 'painel',
  filter: { q: '', type: 'all', cat: 'all' },
  unsubs: [],
};

const now = () => new Date();
const isCurrentView = () => state.view.y === now().getFullYear() && state.view.m === now().getMonth();
const txOfMonth = (y, m) => {
  const k = monthKey(y, m);
  return state.txs.filter((t) => t.date && t.date.startsWith(k));
};

function totals(list) {
  let income = 0, expense = 0;
  for (const t of list) t.type === 'income' ? (income += t.amount) : (expense += t.amount);
  return { income, expense, balance: income - expense };
}

function byCategory(list) {
  const map = new Map();
  for (const t of list) if (t.type === 'expense') map.set(t.category, (map.get(t.category) || 0) + t.amount);
  return [...map].map(([id, total]) => ({ cat: catById(id), total })).sort((a, b) => b.total - a.total);
}

const sortTx = (a, b) => (a.date === b.date ? (b.createdAt || 0) - (a.createdAt || 0) : a.date < b.date ? 1 : -1);

/* =========================================================
   Lançamentos fixos
   ========================================================= */
function pendingFixed(y, m) {
  const prev = shiftMonth(y, m, -1);
  const prevFixed = txOfMonth(prev.y, prev.m).filter((t) => t.fixed);
  if (!prevFixed.length) return [];
  const have = new Set(txOfMonth(y, m).map((t) => t.seriesId).filter(Boolean));
  return prevFixed.filter((t) => !have.has(t.seriesId || t.id));
}

async function launchFixed() {
  const { y, m } = state.view;
  const list = pendingFixed(y, m);
  const dim = daysIn(y, m);
  const uid = state.user.uid;
  const news = list.map((t) => ({
    ...t,
    id: fb.newTxId(uid),
    seriesId: t.seriesId || t.id,
    date: `${monthKey(y, m)}-${pad(Math.min(Number(t.date.slice(8, 10)), dim))}`,
    createdAt: Date.now(),
  }));
  toast(`${plural(news.length, 'lançamento fixo adicionado', 'lançamentos fixos adicionados')}.`);
  await fb.saveManyTx(uid, news).catch(showError);
}

/* =========================================================
   Toast / erros
   ========================================================= */
let toastTimer;
function toast(text, actionLabel, action) {
  const el = $('#toast');
  $('#toastText').textContent = text;
  const btn = $('#toastAction');
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel || '';
  btn.onclick = () => {
    el.hidden = true;
    action?.();
  };
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), actionLabel ? 6500 : 3000);
}
function showError(err) {
  console.error(err);
  toast(fb.errorMessage(err));
}

/* =========================================================
   Telas: splash / setup / auth / app
   ========================================================= */
function showScreen(which) {
  $('#splash').hidden = which !== 'splash';
  $('#setupScreen').hidden = which !== 'setup';
  $('#authScreen').hidden = which !== 'auth';
  $('#appShell').hidden = which !== 'app';
}

/* ---------------- Auth ---------------- */
let authMode = 'login';
function setAuthMode(mode) {
  authMode = mode;
  $$('[data-auth-tab]').forEach((b) => b.classList.toggle('active', b.dataset.authTab === mode));
  const signup = mode === 'signup';
  $('#nameField').hidden = !signup;
  $('#forgotLink').hidden = signup;
  $('#authTitle').textContent = signup ? 'Crie sua conta' : 'Bem-vindo de volta';
  $('#authSubtitle').textContent = signup ? 'Leva menos de um minuto. É grátis.' : 'Entre para ver suas finanças.';
  $('#authSubmit').textContent = signup ? 'Criar conta' : 'Entrar';
  $('#authForm').password.autocomplete = signup ? 'new-password' : 'current-password';
  $('#authForm').password.placeholder = signup ? 'Mínimo de 6 caracteres' : '••••••••';
  $('#authError').hidden = true;
  $('#authOk').hidden = true;
}

function authFeedback(kind, msg) {
  $('#authError').hidden = kind !== 'error';
  $('#authOk').hidden = kind !== 'ok';
  if (kind === 'error') $('#authError').textContent = msg;
  if (kind === 'ok') $('#authOk').textContent = msg;
}

function setBusy(btn, busy, label) {
  btn.disabled = busy;
  if (busy) {
    btn.dataset.label = btn.innerHTML;
    btn.innerHTML = `<span class="spinner" style="width:16px;height:16px;border-width:2px"></span>${label ? ' ' + label : ''}`;
  } else if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
}

function bindAuth() {
  $$('[data-auth-tab]').forEach((b) => b.addEventListener('click', () => setAuthMode(b.dataset.authTab)));
  $('#pwToggle').addEventListener('click', () => {
    const inp = $('#authForm').password;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('#pwToggle').textContent = show ? 'Ocultar' : 'Mostrar';
  });

  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const email = f.email.value.trim();
    const password = f.password.value;
    const name = f.name.value.trim();
    if (authMode === 'signup' && name.length < 2) return authFeedback('error', 'Informe seu nome.');
    if (!/^\S+@\S+\.\S+$/.test(email)) return authFeedback('error', 'Informe um e-mail válido.');
    if (password.length < 6) return authFeedback('error', 'A senha precisa ter pelo menos 6 caracteres.');
    const btn = $('#authSubmit');
    setBusy(btn, true, authMode === 'signup' ? 'Criando conta…' : 'Entrando…');
    try {
      if (authMode === 'signup') {
        pendingSignupName = name;
        await fb.signUp(name, email, password);
      } else await fb.signIn(email, password);
    } catch (err) {
      authFeedback('error', fb.errorMessage(err));
    } finally {
      setBusy(btn, false);
    }
  });

  $('#forgotLink').addEventListener('click', async (e) => {
    e.preventDefault();
    const email = $('#authForm').email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return authFeedback('error', 'Digite seu e-mail no campo acima e clique de novo em "Esqueci a senha".');
    try {
      await fb.resetPassword(email);
      authFeedback('ok', `Se existir uma conta com ${email}, você vai receber um e-mail para criar uma nova senha. Confira também o spam.`);
    } catch (err) {
      authFeedback('error', fb.errorMessage(err));
    }
  });

  $('#googleBtn').addEventListener('click', async () => {
    try {
      await fb.signInGoogle();
    } catch (err) {
      authFeedback('error', fb.errorMessage(err));
    }
  });
}
let pendingSignupName = '';

/* ---------------- Sessão ---------------- */
function startSession(user) {
  stopSession();
  state.user = user;
  state.loaded = false;
  state.profile = { name: user.displayName || pendingSignupName || '', email: user.email, budgets: {}, settings: { dismissedFixed: [] } };
  renderUser();

  state.unsubs.push(
    fb.watchProfile(
      user.uid,
      (p) => {
        state.profile = { budgets: {}, settings: {}, ...p };
        state.profile.settings.dismissedFixed ||= [];
        renderUser();
        if (state.loaded) render();
      },
      showError,
      () => pendingSignupName || user.displayName
    )
  );
  state.unsubs.push(
    fb.watchTransactions(
      user.uid,
      (list, fromCache) => {
        state.txs = list.filter((t) => Number.isFinite(t.amount) && t.date);
        state.fromCache = fromCache;
        if (!state.loaded) {
          state.loaded = true;
          showScreen('app');
        }
        render();
      },
      (err) => {
        showError(err);
        showScreen('app');
      }
    )
  );
}

function stopSession() {
  state.unsubs.forEach((u) => u());
  state.unsubs = [];
  state.txs = [];
  state.user = null;
}

function renderUser() {
  const name = state.profile?.name || state.user?.displayName || '';
  const email = state.user?.email || '';
  $$('[data-user-name]').forEach((el) => (el.textContent = name || 'Usuário'));
  $$('[data-user-email]').forEach((el) => (el.textContent = email));
  $$('[data-avatar]').forEach((el) => (el.textContent = initials(name || email)));
  const pf = $('#profileForm');
  if (document.activeElement !== pf.name) pf.name.value = name;
  pf.email.value = email;
}

/* =========================================================
   Roteamento
   ========================================================= */
const ROUTES = {
  painel: { title: 'Visão geral' },
  lancamentos: { title: 'Lançamentos' },
  orcamentos: { title: 'Orçamentos' },
  configuracoes: { title: 'Configurações' },
};

function readRoute() {
  const r = location.hash.replace(/^#\/?/, '');
  state.route = ROUTES[r] ? r : 'painel';
}

function go(route) {
  location.hash = `#/${route}`;
}

/* =========================================================
   Render principal
   ========================================================= */
function render() {
  if (!state.user) return;
  const { y, m } = state.view;
  $('#monthLabel').textContent = matchMedia('(max-width: 360px)').matches
    ? new Date(y, m, 1).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '').replace(' de ', ' ').replace(/^./, (c) => c.toUpperCase())
    : monthName(y, m);
  $('#pageTitle').textContent = ROUTES[state.route].title;
  $('#monthPicker').style.visibility = state.route === 'configuracoes' ? 'hidden' : '';
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === state.route));
  $$('[data-view]').forEach((v) => (v.hidden = v.dataset.view !== state.route));

  const hour = now().getHours();
  const greet = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const fn = firstName(state.profile?.name);
  const subtitles = {
    painel: `${greet}${fn ? ', ' + fn : ''}! Aqui está o resumo de ${monthName(y, m).toLowerCase()}.`,
    lancamentos: 'Todas as suas entradas e saídas do mês.',
    orcamentos: 'Defina limites e acompanhe seus gastos por categoria.',
    configuracoes: 'Gerencie seu perfil, dados e segurança.',
  };
  $('#pageSubtitle').textContent = subtitles[state.route];
  document.title = `${ROUTES[state.route].title} · Controlador de Despesas`;

  renderBanner();
  renderSync();
  if (state.route === 'painel') renderDashboard();
  if (state.route === 'lancamentos') renderTransactions();
  if (state.route === 'orcamentos') renderBudgetsPage();
  if (state.route === 'configuracoes') renderSettings();

  // anima ao trocar de tela ou de mês (não a cada sincronização)
  const key = `${state.route}|${y}-${m}`;
  if (key !== lastAnimKey) {
    const routeChanged = !lastAnimKey || lastAnimKey.split('|')[0] !== state.route;
    lastAnimKey = key;
    const v = $(`[data-view="${state.route}"]`);
    if (routeChanged) replay(v, 'enter', 'anim');
    else replay(v, 'anim');
    clearTimeout(animTimer);
    animTimer = setTimeout(() => v.classList.remove('enter', 'anim'), 1800);
  }
}
let lastAnimKey = '';
let animTimer;

function renderSync() {
  const el = $('#syncStatus');
  const pending = state.txs.some((t) => t._pending);
  if (!navigator.onLine) {
    el.hidden = false;
    el.textContent = '● Você está offline. Pode continuar usando: tudo será sincronizado quando a conexão voltar.';
  } else if (pending) {
    el.hidden = false;
    el.textContent = '● Sincronizando com a nuvem…';
  } else el.hidden = true;
}

/* ---------------- Banner ---------------- */
let bannerMode = null;
function legacyLocalData() {
  try {
    const d = JSON.parse(localStorage.getItem('meubolso:v1') || 'null');
    const list = (d?.transactions || []).filter((t) => !t.demo);
    return list.length ? { ...d, transactions: list } : null;
  } catch {
    return null;
  }
}

function renderBanner() {
  const banner = $('#banner');
  const { y, m } = state.view;
  const dismiss = $('#bannerDismiss');
  const legacy = legacyLocalData();
  const demoCount = state.txs.filter((t) => t.demo).length;

  if (legacy && !localStorage.getItem('meubolso:legacyDone')) {
    bannerMode = 'legacy';
    $('#bannerText').innerHTML = `Encontramos <strong>${plural(legacy.transactions.length, 'lançamento', 'lançamentos')}</strong> salvos neste navegador pela versão anterior. Quer levá-los para sua conta?`;
    $('#bannerAction').textContent = 'Importar para minha conta';
    dismiss.hidden = false;
    dismiss.textContent = 'Ignorar';
  } else if (demoCount) {
    bannerMode = 'demo';
    $('#bannerText').innerHTML = 'Você está vendo <strong>dados de exemplo</strong>. Quando quiser começar de verdade, limpe-os com um clique.';
    $('#bannerAction').textContent = 'Limpar exemplo';
    dismiss.hidden = true;
  } else {
    const pend = pendingFixed(y, m);
    const limit = new Date(now().getFullYear(), now().getMonth() + 1, 1);
    const dismissed = state.profile?.settings?.dismissedFixed || [];
    if (pend.length && new Date(y, m, 1) <= limit && !dismissed.includes(monthKey(y, m))) {
      bannerMode = 'fixed';
      const total = pend.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
      $('#bannerText').innerHTML = `Você tem <strong>${plural(pend.length, 'lançamento fixo', 'lançamentos fixos')}</strong> do mês anterior para lançar em ${monthName(y, m).toLowerCase()}${total ? ` (${fmt(total)} em despesas)` : ''}.`;
      $('#bannerAction').textContent = 'Lançar agora';
      dismiss.hidden = false;
      dismiss.textContent = 'Agora não';
    } else bannerMode = null;
  }
  banner.hidden = !bannerMode || state.route === 'configuracoes';
}

async function onBannerAction() {
  if (bannerMode === 'fixed') return launchFixed();
  if (bannerMode === 'demo') {
    const ids = state.txs.filter((t) => t.demo).map((t) => t.id);
    toast('Dados de exemplo removidos.');
    return fb.removeManyTx(state.user.uid, ids).catch(showError);
  }
  if (bannerMode === 'legacy') return importLegacy();
}

async function onBannerDismiss() {
  if (bannerMode === 'legacy') {
    localStorage.setItem('meubolso:legacyDone', '1');
    return render();
  }
  if (bannerMode === 'fixed') {
    const list = [...(state.profile.settings.dismissedFixed || []), monthKey(state.view.y, state.view.m)].slice(-24);
    state.profile.settings.dismissedFixed = list;
    render();
    fb.updateProfileData(state.user.uid, { 'settings.dismissedFixed': list }).catch(showError);
  }
}

/* =========================================================
   Visão geral
   ========================================================= */
function renderDashboard() {
  const { y, m } = state.view;
  const list = txOfMonth(y, m);
  const prev = shiftMonth(y, m, -1);
  const t = totals(list);
  const tp = totals(txOfMonth(prev.y, prev.m));

  // KPIs
  const kb = $('#kBalance');
  animateMoney(kb, t.balance);
  kb.classList.toggle('neg', t.balance < 0);
  $('#kBalanceSub').textContent = t.income > 0 ? (t.balance >= 0 ? `Sobrou ${pct(t.balance / t.income)} da sua renda` : `Gastou ${pct(-t.balance / t.income)} além da renda`) : t.expense ? 'Cadastre suas receitas' : 'Comece registrando seus lançamentos';
  animateMoney($('#kIncome'), t.income);
  animateMoney($('#kExpense'), t.expense);
  $('#kIncomeSub').innerHTML = compareBadge(t.income, tp.income, true) || plural(list.filter((x) => x.type === 'income').length, 'lançamento', 'lançamentos');
  $('#kExpenseSub').innerHTML = compareBadge(t.expense, tp.expense, false) || plural(list.filter((x) => x.type === 'expense').length, 'lançamento', 'lançamentos');

  const dim = daysIn(y, m);
  const fixedTotal = list.filter((x) => x.type === 'expense' && x.fixed).reduce((s, x) => s + x.amount, 0);
  const pendFixed = pendingFixed(y, m).filter((x) => x.type === 'expense').reduce((s, x) => s + x.amount, 0);
  if (isCurrentView()) {
    const day = now().getDate();
    const variable = list.filter((x) => x.type === 'expense' && !x.fixed && x.date <= todayISO()).reduce((s, x) => s + x.amount, 0);
    const proj = Math.round((variable / day) * dim) + fixedTotal + pendFixed;
    $('#kProjLabel').textContent = 'Projeção do mês';
    setProj(t.expense || pendFixed ? proj : null);
    $('#kProjSub').textContent = t.income && t.expense ? (proj > t.income ? 'Acima da renda no ritmo atual' : `No ritmo atual, sobram ${fmt(t.income - proj)}`) : `Dia ${day} de ${dim}`;
  } else if (new Date(y, m, 1) > now()) {
    $('#kProjLabel').textContent = 'Fixas previstas';
    setProj(fixedTotal + pendFixed);
    $('#kProjSub').textContent = 'Com base nos lançamentos fixos';
  } else {
    $('#kProjLabel').textContent = 'Média diária';
    setProj(t.expense ? Math.round(t.expense / dim) : null);
    $('#kProjSub').textContent = `Gasto médio em ${dim} dias`;
  }

  renderCashflow();
  renderDonut(list, t);
  renderRecent(list);
  renderInsights(list, t, tp);
  renderBudgetSummary(list);
}

function setProj(v) {
  const el = $('#kProj');
  if (v == null) {
    el._v = NaN;
    el.textContent = '—';
  } else animateMoney(el, v);
}

function compareBadge(cur, prev, higherIsGood) {
  if (!prev || !cur) return '';
  const diff = (cur - prev) / prev;
  if (Math.abs(diff) < 0.005) return '<span class="muted">Igual ao mês anterior</span>';
  const up = diff > 0;
  const good = up === higherIsGood;
  return `<span class="badge ${good ? 'down' : 'up'}">${up ? '↑' : '↓'} ${pct(Math.abs(diff))}</span> vs mês anterior`;
}

function renderCashflow() {
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const { y, m } = shiftMonth(state.view.y, state.view.m, -i);
    months.push({ y, m, ...totals(txOfMonth(y, m)) });
  }
  const W = 640, H = 240, top = 12, bottom = 196, left = 58;
  const rawMax = Math.max(...months.map((x) => Math.max(x.income, x.expense)));
  const step = niceStep(rawMax / 4);
  const max = step * 4;
  const plotW = W - left;
  const colW = plotW / 6;
  const bw = Math.min(22, colW / 4);
  const yOf = (v) => bottom - (v / max) * (bottom - top);

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const v = step * i;
    const yy = yOf(v);
    grid += `<line class="grid-line" x1="${left}" x2="${W}" y1="${yy}" y2="${yy}"/><text x="${left - 10}" y="${yy + 4}" text-anchor="end">${fmtC(v)}</text>`;
  }
  const cols = months
    .map((mo, i) => {
      const x = left + i * colW + colW / 2;
      const sel = i === 5;
      const hi = bottom - yOf(mo.income);
      const he = bottom - yOf(mo.expense);
      const r = (h) => Math.min(5, h / 2);
      const bar = (bx, h, color) => (h > 0 ? `<path class="bar" d="M${bx},${bottom} v${-(h - r(h))} q0,${-r(h)} ${r(h)},${-r(h)} h${bw - 2 * r(h)} q${r(h)},0 ${r(h)},${r(h)} v${h - r(h)} z" fill="${color}" opacity="${sel ? 1 : 0.5}"/>` : '');
      return `<g class="col" data-month="${mo.y}-${mo.m}" style="cursor:pointer;--d:${i}">
        <rect class="hit" x="${x - colW / 2 + 4}" y="${top}" width="${colW - 8}" height="${bottom - top + 28}" rx="8"/>
        ${bar(x - bw - 2, hi, 'var(--income)')}${bar(x + 2, he, 'var(--expense)')}
        <text x="${x}" y="${bottom + 20}" text-anchor="middle" style="${sel ? 'font-weight:700;fill:var(--text)' : ''}">${monthShort(mo.y, mo.m)}</text>
        <title>${monthName(mo.y, mo.m)}\nReceitas: ${fmt(mo.income)}\nDespesas: ${fmt(mo.expense)}\nSaldo: ${fmt(mo.balance)}</title>
      </g>`;
    })
    .join('');
  $('#cashflow').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Fluxo de caixa dos últimos 6 meses">${grid}${cols}</svg>`;
}

function niceStep(v) {
  if (!v || v <= 0) return 25000; // R$ 250
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
}

function renderDonut(list, t) {
  const wrap = $('#donut');
  const cats = byCategory(list);
  if (!cats.length) {
    wrap.innerHTML = emptyBlock('pie', 'Sem despesas neste mês', 'Quando você lançar despesas, verá aqui para onde vai o dinheiro.');
    return;
  }
  let items = cats;
  if (cats.length > 6) {
    const rest = cats.slice(5).reduce((s, x) => s + x.total, 0);
    items = [...cats.slice(0, 5), { cat: { id: '__rest', name: 'Outras categorias', emoji: '•', color: '#94a3b8' }, total: rest }];
  }
  const r = 68, C = 2 * Math.PI * r, gap = items.length > 1 ? 2.5 : 0;
  let off = 0;
  const segs = items
    .map((it) => {
      const len = (it.total / t.expense) * C;
      const s = `<circle class="seg" data-cat="${it.cat.id}" r="${r}" cx="90" cy="90" fill="none" stroke="${it.cat.color}" stroke-width="22" stroke-dasharray="${Math.max(len - gap, 0.5)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 90 90)"><title>${esc(it.cat.name)}: ${fmt(it.total)}</title></circle>`;
      off += len;
      return s;
    })
    .join('');
  wrap.innerHTML = `<div class="donut-box">
    <svg viewBox="0 0 180 180" role="img" aria-label="Gastos por categoria">
      <circle r="${r}" cx="90" cy="90" fill="none" stroke="var(--surface-3)" stroke-width="22"/><g class="segs">${segs}</g>
      <text x="90" y="88" text-anchor="middle" class="donut-value">${fmtC(t.expense)}</text>
      <text x="90" y="106" text-anchor="middle" class="donut-label">em despesas</text>
    </svg>
    <ul class="legend">${items
      .map(
        (it, i) => `<li style="--i:${i}"><button data-cat="${it.cat.id}" title="Ver lançamentos">
          <span class="dot" style="background:${it.cat.color}"></span>
          <span class="name">${esc(it.cat.name)}</span>
          <span class="pct">${pct(it.total / t.expense)}</span>
          <span class="val">${fmt(it.total)}</span></button></li>`
      )
      .join('')}</ul></div>`;
}

function txRow(t, showDate = false, i = 0) {
  const c = catById(t.category);
  const d = new Date(t.date + 'T12:00:00');
  return `<button class="tx" data-id="${esc(t.id)}" style="--i:${Math.min(i, 14)}">
    <span class="cat-ico" style="background:${c.color}1f">${c.emoji}</span>
    <span class="tx-main">
      <span class="tx-desc">${esc(t.description)}${t.fixed ? '<span class="chip">Fixa</span>' : ''}${t._pending ? '<span class="chip pending" title="Aguardando sincronização">Sincronizando</span>' : ''}</span>
      <span class="tx-meta">${esc(c.name)} · ${esc(t.method || '')}${t.notes ? ' · ' + esc(t.notes) : ''}</span>
    </span>
    <span class="tx-right">
      <span class="tx-amount ${t.type}">${t.type === 'expense' ? '− ' : '+ '}${fmt(t.amount)}</span>
      ${showDate ? `<span class="tx-date">${d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '')}</span>` : ''}
    </span>
  </button>`;
}

function emptyBlock(ico, title, text, actions = '') {
  return `<div class="empty"><div class="empty-ico">${icon(ico)}</div><h3>${title}</h3><p>${text}</p>${actions ? `<div class="empty-actions">${actions}</div>` : ''}</div>`;
}

function renderRecent(list) {
  const wrap = $('#recentList');
  if (!list.length) {
    const noData = !state.txs.length;
    wrap.innerHTML = emptyBlock(
      'receipt',
      noData ? 'Comece seu controle financeiro' : 'Nenhum lançamento neste mês',
      noData ? 'Adicione sua primeira receita ou despesa. Quanto mais você registra, mais precisas ficam as sugestões.' : 'Use o botão “Novo lançamento” para registrar uma movimentação.',
      `<button class="btn primary" data-add>${icon('plus')}Novo lançamento</button>${noData ? '<button class="btn" id="loadDemo">Ver com dados de exemplo</button>' : ''}`
    );
    return;
  }
  wrap.innerHTML = [...list].sort(sortTx).slice(0, 6).map((t, i) => txRow(t, true, i)).join('');
}

function renderBudgetSummary(list) {
  const wrap = $('#budgetSummary');
  const budgets = Object.entries(state.profile?.budgets || {}).filter(([, v]) => v > 0);
  if (!budgets.length) {
    wrap.innerHTML = `<div style="grid-column:1/-1">${emptyBlock('target', 'Nenhum orçamento definido', 'Defina quanto quer gastar por mês em cada categoria e acompanhe aqui.', `<a class="btn" href="#/orcamentos">Definir orçamentos</a>`)}</div>`;
    return;
  }
  const spent = Object.fromEntries(byCategory(list).map((x) => [x.cat.id, x.total]));
  wrap.innerHTML = budgets
    .map(([id, limit]) => ({ c: catById(id), limit, used: spent[id] || 0 }))
    .sort((a, b) => b.used / b.limit - a.used / a.limit)
    .map((b, i) => budgetCard(b, i))
    .join('');
}

function budgetCard({ c, limit, used }, i = 0) {
  const ratio = limit ? used / limit : 0;
  const cls = ratio > 1 ? 'over' : ratio >= 0.8 ? 'warn' : '';
  const left = limit - used;
  return `<div class="b-item" style="--i:${i}">
    <div class="b-top"><span class="cat-ico" style="background:${c.color}1f">${c.emoji}</span><span class="b-name">${esc(c.name)}</span><span class="b-pct ${cls}">${pct(ratio)}</span></div>
    <div class="progress ${cls}"><i style="width:${Math.min(ratio, 1) * 100}%"></i></div>
    <div class="b-nums"><span>${fmt(used)} de ${fmt(limit)}</span><span class="${left < 0 ? 'neg' : ''}">${left >= 0 ? `Restam ${fmt(left)}` : `Excedeu ${fmt(-left)}`}</span></div>
  </div>`;
}

/* ---------------- Sugestões ---------------- */
function renderInsights(list, t, tp) {
  const out = [];
  const add = (kind, emoji, html) => out.push({ kind, emoji, html });
  const expenses = list.filter((x) => x.type === 'expense');
  const cats = byCategory(list);
  const budgets = state.profile?.budgets || {};
  const isCur = isCurrentView();

  if (!list.length) {
    add('', '👋', 'Registre <strong>todas</strong> as entradas e saídas do mês, até as pequenas. É assim que se descobrem os vazamentos.');
    add('', '🔁', 'Marque contas recorrentes (aluguel, internet, salário) como <strong>fixas</strong>: no mês seguinte você lança todas com um clique.');
    add('', '⚖️', 'Uma regra simples para começar: <strong>50%</strong> para necessidades, <strong>30%</strong> para desejos e <strong>20%</strong> para guardar.');
    return paintInsights(out);
  }

  if (t.income > 0) {
    const rate = t.balance / t.income;
    if (rate < 0) add('bad', '🚨', `Você gastou <strong>${fmt(-t.balance)}</strong> a mais do que recebeu. Corte primeiro em desejos: lazer, compras e delivery.`);
    else if (rate < 0.1) add('warn', '⚠️', `Você está guardando só <strong>${pct(rate)}</strong> da renda. Tente separar 10% assim que o salário cair — e suba aos poucos para 20%.`);
    else if (rate >= 0.2) add('good', '🏆', `Excelente! Você guardou <strong>${pct(rate)}</strong> da renda. Direcione para uma reserva de emergência de 6 meses de gastos.`);
    else add('good', '👍', `Você está guardando <strong>${pct(rate)}</strong> da renda. Falta pouco para a meta de 20%.`);
  } else if (expenses.length) add('', '💼', 'Cadastre também suas <strong>receitas</strong> para saber quanto da renda está conseguindo guardar.');

  const spent = Object.fromEntries(cats.map((x) => [x.cat.id, x.total]));
  const over = [], near = [];
  for (const [id, limit] of Object.entries(budgets)) {
    if (!limit) continue;
    const used = spent[id] || 0;
    if (used > limit) over.push(`${catById(id).name} (+${fmt(used - limit)})`);
    else if (used >= limit * 0.8) near.push(catById(id).name);
  }
  if (over.length) add('bad', '🎯', `Orçamento estourado em <strong>${esc(over.join(', '))}</strong>.`);
  if (near.length && isCur) add('warn', '⏳', `Você já usou mais de 80% do orçamento de <strong>${esc(near.join(', '))}</strong>. Segure até o fim do mês.`);

  if (cats.length >= 2 && t.expense > 0) {
    const top = cats[0], share = top.total / t.expense;
    if (share >= 0.35 && !top.cat.need) add('warn', top.cat.emoji, `<strong>${esc(top.cat.name)}</strong> concentra ${pct(share)} dos seus gastos. Que tal definir um orçamento para essa categoria?`);
  }

  const prev = shiftMonth(state.view.y, state.view.m, -1);
  const prevCats = Object.fromEntries(byCategory(txOfMonth(prev.y, prev.m)).map((x) => [x.cat.id, x.total]));
  let jump = null;
  for (const c of cats) {
    const p = prevCats[c.cat.id];
    if (p && c.total - p > 5000 && c.total / p >= 1.3 && (!jump || c.total - p > jump.diff)) jump = { c, diff: c.total - p, ratio: c.total / p - 1 };
  }
  if (jump) add('warn', '📈', `Gastos com <strong>${esc(jump.c.cat.name)}</strong> subiram ${pct(jump.ratio)} (${fmt(jump.diff)} a mais) em relação ao mês anterior.`);
  else if (tp.expense > 0 && t.expense < tp.expense && !isCur) add('good', '📉', `Você gastou <strong>${fmt(tp.expense - t.expense)}</strong> a menos que no mês anterior. Boa!`);

  const small = expenses.filter((x) => x.amount <= 3000);
  const smallTotal = small.reduce((s, x) => s + x.amount, 0);
  if (small.length >= 6 && t.expense && smallTotal / t.expense >= 0.08) add('warn', '🐜', `${small.length} gastos pequenos (até R$ 30) somam <strong>${fmt(smallTotal)}</strong>. Os “gastos formiga” passam despercebidos.`);

  const subs = spent.assinaturas || 0;
  if (subs > 0) add('', '📺', `Assinaturas somam <strong>${fmt(subs)}/mês</strong> — ${fmt(subs * 12)} por ano. Cancele as que não usou nas últimas semanas.`);

  if (t.income > 0 && t.expense > 0) {
    const needs = cats.filter((x) => x.cat.need).reduce((s, x) => s + x.total, 0);
    const nR = needs / t.income, wR = (t.expense - needs) / t.income;
    if (nR > 0.5 || wR > 0.3) add('', '⚖️', `Regra 50/30/20: necessidades em <strong>${pct(nR)}</strong> (ideal até 50%) e desejos em <strong>${pct(wR)}</strong> (ideal até 30%) da renda.`);
  }

  const credit = expenses.filter((x) => x.method === 'Cartão de crédito').reduce((s, x) => s + x.amount, 0);
  if (t.expense && credit / t.expense >= 0.6 && credit > 50000) add('', '💳', `${pct(credit / t.expense)} das despesas foram no crédito (${fmt(credit)}). Garanta que a fatura cabe no orçamento para fugir do rotativo.`);

  if (!Object.values(budgets).some((v) => v > 0) && expenses.length >= 5) add('', '🎯', 'Você ainda não tem orçamentos. Comece pelas 2 ou 3 categorias em que mais gasta. <a href="#/orcamentos">Definir agora</a>');

  if (!out.length) add('good', '✅', 'Tudo sob controle por aqui. Continue registrando!');
  paintInsights(out.slice(0, 5));
}

function paintInsights(items) {
  $('#insights').innerHTML = items.map((i, n) => `<li class="${i.kind}" style="--i:${n}"><span class="ins-ico">${i.emoji}</span><span>${i.html}</span></li>`).join('');
}

/* =========================================================
   Lançamentos
   ========================================================= */
function renderTransactions() {
  const { y, m } = state.view;
  const list = txOfMonth(y, m);
  const { q, type, cat } = state.filter;

  // filtro de categoria
  const sel = $('#catFilter');
  const used = new Set(state.txs.map((t) => t.category));
  const opts = ALL_CATS.filter((c) => used.has(c.id) || c.id === cat);
  sel.innerHTML = `<option value="all">Todas as categorias</option>` + opts.map((c) => `<option value="${c.id}">${c.emoji} ${esc(c.name)}</option>`).join('');
  sel.value = cat;
  $$('#typeFilter button').forEach((b) => b.classList.toggle('active', b.dataset.type === type));

  const ql = q.trim().toLowerCase();
  const filtered = list
    .filter((t) => (type === 'all' || t.type === type) && (cat === 'all' || t.category === cat))
    .filter((t) => !ql || t.description.toLowerCase().includes(ql) || (t.notes || '').toLowerCase().includes(ql))
    .sort(sortTx);

  const ft = totals(filtered);
  $('#txSummary').innerHTML = `<span>${plural(filtered.length, 'lançamento', 'lançamentos')}</span><span>Entradas<strong class="pos">${fmt(ft.income)}</strong></span><span>Saídas<strong>${fmt(ft.expense)}</strong></span><span>Resultado<strong class="${ft.balance < 0 ? 'neg' : 'pos'}">${fmt(ft.balance)}</strong></span>`;
  $('#txSummary').hidden = !list.length;

  const wrap = $('#txList');
  if (!list.length) {
    wrap.innerHTML = emptyBlock('receipt', 'Nenhum lançamento neste mês', 'Registre suas receitas e despesas para acompanhar seu mês.', `<button class="btn primary" data-add>${icon('plus')}Novo lançamento</button>`);
    return;
  }
  if (!filtered.length) {
    wrap.innerHTML = emptyBlock('search', 'Nada encontrado', 'Tente outro termo de busca ou limpe os filtros.', '<button class="btn" id="clearFilters">Limpar filtros</button>');
    return;
  }
  const groups = new Map();
  for (const t of filtered) (groups.get(t.date) || groups.set(t.date, []).get(t.date)).push(t);
  const today = todayISO();
  const yest = isoOf(new Date(Date.now() - 864e5));
  let html = '';
  let idx = 0;
  for (const [date, items] of groups) {
    const d = new Date(date + 'T12:00:00');
    let label = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
    if (date === today) label = 'Hoje';
    else if (date === yest) label = 'Ontem';
    const dt = totals(items);
    const net = dt.income - dt.expense;
    html += `<div class="tx-group"><span>${esc(label)}</span><span class="${net < 0 ? '' : 'pos'}">${net < 0 ? '− ' + fmt(-net) : '+ ' + fmt(net)}</span></div>`;
    html += items.map((t) => txRow(t, false, idx++)).join('');
  }
  wrap.innerHTML = html;
}

/* =========================================================
   Orçamentos
   ========================================================= */
function renderBudgetsPage() {
  const { y, m } = state.view;
  const spent = Object.fromEntries(byCategory(txOfMonth(y, m)).map((x) => [x.cat.id, x.total]));
  const budgets = state.profile?.budgets || {};
  const grid = $('#budgetGrid');
  const focused = document.activeElement?.closest?.('#budgetGrid') ? document.activeElement.name : null;
  const currentValues = Object.fromEntries($$('#budgetGrid input').map((i) => [i.name, i.value]));
  const dirty = grid.dataset.dirty === '1';

  grid.innerHTML = CATEGORIES.expense
    .map((c, i) => {
      const limit = budgets[c.id] || 0;
      const used = spent[c.id] || 0;
      const ratio = limit ? used / limit : 0;
      const cls = ratio > 1 ? 'over' : ratio >= 0.8 ? 'warn' : '';
      const val = dirty ? currentValues[c.id] ?? '' : limit ? centsToInput(limit) : '';
      return `<div class="b-item" style="--i:${i}">
        <div class="b-top"><span class="cat-ico" style="background:${c.color}1f">${c.emoji}</span><span class="b-name">${esc(c.name)}</span>${limit ? `<span class="b-pct ${cls}">${pct(ratio)}</span>` : ''}</div>
        ${limit ? `<div class="progress ${cls}"><i style="width:${Math.min(ratio, 1) * 100}%"></i></div>` : ''}
        <div class="b-nums"><span>Gasto no mês: <strong>${fmt(used)}</strong></span>${limit ? `<span class="${limit - used < 0 ? 'neg' : ''}">${limit - used >= 0 ? 'Restam ' + fmt(limit - used) : 'Excedeu ' + fmt(used - limit)}</span>` : ''}</div>
        <label class="field"><span class="amount-wrap"><span class="cur">R$</span><input name="${c.id}" inputmode="decimal" placeholder="Sem limite" value="${esc(val)}" /></span></label>
      </div>`;
    })
    .join('');
  if (focused) grid.querySelector(`input[name="${focused}"]`)?.focus();
  updateBudgetTotal();
}

function updateBudgetTotal() {
  const total = $$('#budgetGrid input').reduce((s, i) => s + (parseMoney(i.value) > 0 ? parseMoney(i.value) : 0), 0);
  const income = totals(txOfMonth(state.view.y, state.view.m)).income;
  $('#budgetTotal').innerHTML = total ? `Total orçado: <strong>${fmt(total)}</strong>${income ? ` · ${pct(total / income)} da renda do mês` : ''}` : '';
}

function suggestBudgets() {
  const sums = {};
  let monthsWithData = 0;
  for (let i = 1; i <= 3; i++) {
    const { y, m } = shiftMonth(state.view.y, state.view.m, -i);
    const l = txOfMonth(y, m);
    if (!l.some((t) => t.type === 'expense')) continue;
    monthsWithData++;
    for (const { cat, total } of byCategory(l)) sums[cat.id] = (sums[cat.id] || 0) + total;
  }
  if (!monthsWithData) return toast('Ainda não há meses anteriores com despesas para calcular a média.');
  let n = 0;
  for (const inp of $$('#budgetGrid input')) {
    const avg = (sums[inp.name] || 0) / monthsWithData;
    if (avg > 0) {
      inp.value = centsToInput(Math.ceil(avg / 1000) * 1000);
      n++;
    }
  }
  $('#budgetGrid').dataset.dirty = '1';
  updateBudgetTotal();
  toast(`Sugestão baseada na média de ${plural(monthsWithData, 'mês', 'meses')} para ${plural(n, 'categoria', 'categorias')}. Revise e salve.`);
}

/* =========================================================
   Configurações
   ========================================================= */
function renderSettings() {
  const pref = localStorage.getItem('meubolso:theme') || 'system';
  $$('#themeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.themeOpt === pref));
  $('#importLocalBtn').hidden = !legacyLocalData();
  const isPassword = state.user?.providerData.some((p) => p.providerId === 'password');
  $('#changePw').hidden = !isPassword;
}

function applyTheme(pref, animate = true) {
  if (animate && !reduceMotion()) {
    const html = document.documentElement;
    html.classList.add('theme-anim');
    clearTimeout(applyTheme._t);
    applyTheme._t = setTimeout(() => html.classList.remove('theme-anim'), 550);
  }
  localStorage.setItem('meubolso:theme', pref);
  const t = pref === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : pref;
  document.documentElement.dataset.theme = t;
  $('#themeToggle use').setAttribute('href', t === 'dark' ? '#i-sun' : '#i-moon');
  if (state.route === 'configuracoes') renderSettings();
}

/* =========================================================
   Modal de lançamento
   ========================================================= */
const txDialog = $('#txDialog');
const txForm = $('#txForm');
let editingId = null;
let selectedCat = null;

function paintCatGrid(type) {
  const cats = CATEGORIES[type];
  if (!cats.some((c) => c.id === selectedCat)) selectedCat = cats[0].id;
  $('#catGrid').innerHTML = cats
    .map((c) => `<button type="button" class="cat-opt ${c.id === selectedCat ? 'sel' : ''}" data-cat-opt="${c.id}"><span class="e">${c.emoji}</span>${esc(c.short || c.name)}</button>`)
    .join('');
}

function openTx(id = null) {
  editingId = id;
  const t = id ? state.txs.find((x) => x.id === id) : null;
  txForm.reset();
  $('#txError').hidden = true;
  $('#txTitle').textContent = t ? 'Editar lançamento' : 'Novo lançamento';
  $('#txDelete').hidden = !t;
  const type = t?.type || 'expense';
  txForm.type.value = type;
  selectedCat = t?.category || (type === 'expense' ? 'mercado' : 'salario');
  paintCatGrid(type);
  txForm.amount.value = t ? centsToInput(t.amount) : '';
  txForm.description.value = t?.description || '';
  txForm.date.value = t?.date || (isCurrentView() ? todayISO() : `${monthKey(state.view.y, state.view.m)}-01`);
  txForm.method.value = t?.method || 'Pix';
  txForm.fixed.checked = !!t?.fixed;
  txForm.notes.value = t?.notes || '';

  const seen = new Map();
  for (const x of [...state.txs].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))) {
    const k = x.description.trim().toLowerCase();
    if (k && !seen.has(k)) seen.set(k, x.description.trim());
    if (seen.size >= 80) break;
  }
  $('#descList').innerHTML = [...seen.values()].map((d) => `<option value="${esc(d)}"></option>`).join('');

  txDialog.showModal();
  setTimeout(() => txForm.amount.focus(), 50);
}

function bindTxDialog() {
  $('#catGrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat-opt]');
    if (!b) return;
    selectedCat = b.dataset.catOpt;
    $$('.cat-opt').forEach((x) => x.classList.toggle('sel', x === b));
  });

  txForm.addEventListener('change', (e) => {
    if (e.target.name === 'type') paintCatGrid(e.target.value);
    if (e.target.name === 'description' && !editingId) {
      const d = e.target.value.trim().toLowerCase();
      const prev = [...state.txs].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).find((t) => t.description.trim().toLowerCase() === d);
      if (prev) {
        txForm.type.value = prev.type;
        selectedCat = prev.category;
        paintCatGrid(prev.type);
        txForm.method.value = prev.method || 'Pix';
        if (!txForm.amount.value) txForm.amount.value = centsToInput(prev.amount);
      }
    }
  });

  txForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = parseMoney(txForm.amount.value);
    const description = txForm.description.value.trim();
    const date = txForm.date.value;
    let msg = '';
    if (!Number.isFinite(amount) || amount <= 0) msg = 'Informe um valor maior que zero.';
    else if (amount > 1e11) msg = 'Valor muito alto.';
    else if (!description) msg = 'Informe uma descrição.';
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) msg = 'Informe uma data válida.';
    if (msg) {
      $('#txError').textContent = msg;
      $('#txError').hidden = false;
      return;
    }
    const uid = state.user.uid;
    const existing = editingId ? state.txs.find((x) => x.id === editingId) : null;
    const tx = {
      ...(existing || {}),
      id: existing?.id || fb.newTxId(uid),
      type: txForm.type.value,
      amount,
      description,
      category: selectedCat,
      date,
      method: txForm.method.value,
      fixed: txForm.fixed.checked,
      notes: txForm.notes.value.trim(),
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };
    if (tx.fixed && !tx.seriesId) tx.seriesId = tx.id;
    fb.saveTx(uid, tx).catch(showError);
    toast(existing ? 'Lançamento atualizado.' : tx.type === 'expense' ? 'Despesa adicionada.' : 'Receita adicionada.');
    const [yy, mm] = date.split('-').map(Number);
    state.view = { y: yy, m: mm - 1 };
    closeDialog(txDialog);
    render();
  });

  $('#txDelete').addEventListener('click', () => {
    const t = state.txs.find((x) => x.id === editingId);
    if (!t) return;
    const uid = state.user.uid;
    fb.removeTx(uid, t.id).catch(showError);
    closeDialog(txDialog);
    toast('Lançamento excluído.', 'Desfazer', () => fb.saveTx(uid, t).catch(showError));
  });
}

/* =========================================================
   Confirmação
   ========================================================= */
function confirmDialog({ title, text, okLabel = 'Confirmar', danger = false, password = false }) {
  const dlg = $('#confirmDialog');
  const form = $('#confirmForm');
  $('#confirmTitle').textContent = title;
  $('#confirmText').textContent = text;
  $('#confirmPwField').hidden = !password;
  $('#confirmError').hidden = true;
  form.password.value = '';
  const ok = $('#confirmOk');
  ok.textContent = okLabel;
  ok.classList.toggle('danger', danger);
  ok.classList.toggle('primary', !danger);
  dlg.showModal();
  return new Promise((resolve) => {
    const onSubmit = (e) => {
      e.preventDefault();
      cleanup();
      resolve({ ok: true, password: form.password.value });
    };
    const onClose = () => {
      cleanup();
      resolve({ ok: false });
    };
    const cleanup = () => {
      form.removeEventListener('submit', onSubmit);
      dlg.removeEventListener('close', onClose);
      closeDialog(dlg);
    };
    form.addEventListener('submit', onSubmit);
    dlg.addEventListener('close', onClose);
  });
}

/* =========================================================
   Exportação / importação
   ========================================================= */
function download(filename, content, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

function exportCSV(all) {
  const list = (all ? state.txs : txOfMonth(state.view.y, state.view.m)).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!list.length) return toast('Não há lançamentos para exportar.');
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = ['Data;Tipo;Descrição;Categoria;Forma de pagamento;Valor;Fixa;Observação'];
  for (const t of list) {
    const [y, m, d] = t.date.split('-');
    rows.push([`${d}/${m}/${y}`, t.type === 'expense' ? 'Despesa' : 'Receita', q(t.description), q(catById(t.category).name), q(t.method), ((t.type === 'expense' ? -t.amount : t.amount) / 100).toFixed(2).replace('.', ','), t.fixed ? 'Sim' : 'Não', q(t.notes)].join(';'));
  }
  download(all ? 'controlador-despesas-completo.csv' : `controlador-despesas-${monthKey(state.view.y, state.view.m)}.csv`, '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
}

function backup() {
  const clean = state.txs.map(({ _pending, ...t }) => t);
  const data = { app: 'controlador-de-despesas', version: 2, exportedAt: new Date().toISOString(), profile: { name: state.profile?.name, budgets: state.profile?.budgets || {} }, transactions: clean };
  download(`controlador-despesas-backup-${todayISO()}.json`, JSON.stringify(data, null, 2), 'application/json');
  toast('Backup baixado.');
}

function sanitizeImported(list) {
  const uid = state.user.uid;
  const existing = new Set(state.txs.map((t) => t.id));
  const validCats = new Set(ALL_CATS.map((c) => c.id));
  return (list || [])
    .filter((t) => t && (t.type === 'income' || t.type === 'expense') && Number.isFinite(t.amount) && t.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(t.date))
    .map((t) => {
      const id = typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(t.id) ? t.id : fb.newTxId(uid);
      return {
        id,
        type: t.type,
        amount: Math.round(t.amount),
        description: String(t.description || 'Sem descrição').slice(0, 80),
        category: validCats.has(t.category) ? t.category : t.type === 'expense' ? 'outros' : 'outros-rec',
        date: t.date,
        method: String(t.method || 'Pix').slice(0, 30),
        fixed: !!t.fixed,
        seriesId: typeof t.seriesId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(t.seriesId) ? t.seriesId : t.fixed ? id : undefined,
        notes: String(t.notes || '').slice(0, 140),
        createdAt: Number(t.createdAt) || Date.now(),
      };
    })
    .filter((t) => !existing.has(t.id));
}

async function importList(list, budgets, label) {
  const clean = sanitizeImported(list);
  if (!clean.length) return toast('Nenhum lançamento novo para importar.');
  const { ok } = await confirmDialog({ title: 'Importar lançamentos', text: `${plural(clean.length, 'lançamento será adicionado', 'lançamentos serão adicionados')} à sua conta (${label}). Lançamentos que já existem não são duplicados.`, okLabel: 'Importar' });
  if (!ok) return false;
  try {
    await fb.saveManyTx(state.user.uid, clean);
    if (budgets && !Object.keys(state.profile?.budgets || {}).length) {
      const b = {};
      for (const [k, v] of Object.entries(budgets)) if (CATEGORIES.expense.some((c) => c.id === k) && Number.isFinite(v) && v > 0) b[k] = Math.round(v);
      if (Object.keys(b).length) await fb.updateProfileData(state.user.uid, { budgets: b });
    }
    toast(`${plural(clean.length, 'lançamento importado', 'lançamentos importados')} com sucesso.`);
    return true;
  } catch (err) {
    showError(err);
    return false;
  }
}

async function importLegacy() {
  const legacy = legacyLocalData();
  if (!legacy) return;
  const done = await importList(legacy.transactions, legacy.budgets, 'versão antiga deste navegador');
  if (done !== false) {
    localStorage.setItem('meubolso:legacyDone', '1');
    render();
  }
}

async function loadDemo() {
  const uid = state.user.uid;
  const tx = [];
  const n = now();
  const add = (mo, day, type, amount, description, category, method, fixed = false, series) => {
    const { y, m } = shiftMonth(n.getFullYear(), n.getMonth(), -mo);
    const d = Math.min(day, mo === 0 ? n.getDate() : daysIn(y, m));
    const id = fb.newTxId(uid);
    tx.push({ id, seriesId: fixed ? `demo-${series}` : undefined, type, amount: Math.round(amount * 100), description, category, method, fixed, date: `${monthKey(y, m)}-${pad(d)}`, notes: '', createdAt: Date.now() - mo * 1e9 + day, demo: true });
  };
  for (let mo = 5; mo >= 0; mo--) {
    const v = 1 + Math.sin(mo * 1.7) * 0.12;
    add(mo, 5, 'income', 5200, 'Salário', 'salario', 'Transferência', true, 'sal');
    if (mo % 2 === 0) add(mo, 18, 'income', 650 + mo * 40, 'Projeto freelance', 'freelance', 'Pix');
    add(mo, 5, 'expense', 1650, 'Aluguel', 'moradia', 'Boleto', true, 'alug');
    add(mo, 8, 'expense', 119.9, 'Internet', 'contas', 'Cartão de crédito', true, 'net');
    add(mo, 10, 'expense', 187.4 * v, 'Conta de luz', 'contas', 'Pix');
    add(mo, 12, 'expense', 55.9, 'Streaming de vídeo', 'assinaturas', 'Cartão de crédito', true, 'str');
    add(mo, 12, 'expense', 21.9, 'Streaming de música', 'assinaturas', 'Cartão de crédito', true, 'mus');
    add(mo, 3, 'expense', 412.35 * v, 'Mercado do mês', 'mercado', 'Cartão de débito');
    add(mo, 17, 'expense', 236.8 * v, 'Mercado', 'mercado', 'Cartão de débito');
    add(mo, 7, 'expense', 220 * v, 'Combustível', 'transporte', 'Cartão de crédito');
    add(mo, 14, 'expense', 89.9 * (mo === 0 ? 2.4 : v), 'Delivery', 'alimentacao', 'Cartão de crédito');
    add(mo, 20, 'expense', 64.5, 'Restaurante', 'alimentacao', 'Pix');
    add(mo, 2, 'expense', 18.5, 'Café', 'alimentacao', 'Pix');
    add(mo, 9, 'expense', 12, 'Lanche', 'alimentacao', 'Dinheiro');
    add(mo, 15, 'expense', 24.9, 'Uber', 'transporte', 'Cartão de crédito');
    add(mo, 22, 'expense', 140 * v, 'Cinema e jantar', 'lazer', 'Cartão de crédito');
    add(mo, 11, 'expense', 99.9, 'Academia', 'saude', 'Cartão de crédito', true, 'acad');
    if (mo === 1) add(mo, 19, 'expense', 349.9, 'Tênis de corrida', 'compras', 'Cartão de crédito');
    if (mo === 3) add(mo, 13, 'expense', 180, 'Consulta médica', 'saude', 'Pix');
    if (mo === 0) add(mo, 6, 'expense', 78.4, 'Farmácia', 'saude', 'Pix');
  }
  toast('Carregando dados de exemplo…');
  try {
    await fb.saveManyTx(uid, tx);
    if (!Object.keys(state.profile?.budgets || {}).length) await fb.updateProfileData(uid, { budgets: { alimentacao: 35000, mercado: 70000, lazer: 25000 } });
  } catch (err) {
    showError(err);
  }
}

/* =========================================================
   Eventos globais
   ========================================================= */
function bindApp() {
  window.addEventListener('hashchange', () => {
    readRoute();
    render();
    window.scrollTo({ top: 0 });
  });

  $('#prevMonth').addEventListener('click', () => {
    replay($('#monthLabel'), 'flip-prev');
    state.view = shiftMonth(state.view.y, state.view.m, -1);
    $('#budgetGrid').dataset.dirty = '';
    render();
  });
  $('#nextMonth').addEventListener('click', () => {
    replay($('#monthLabel'), 'flip-next');
    state.view = shiftMonth(state.view.y, state.view.m, 1);
    $('#budgetGrid').dataset.dirty = '';
    render();
  });
  $('#monthLabel').addEventListener('click', () => {
    state.view = { y: now().getFullYear(), m: now().getMonth() };
    render();
  });

  $('#themeToggle').addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  $$('#themeSeg button').forEach((b) => b.addEventListener('click', () => applyTheme(b.dataset.themeOpt)));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if ((localStorage.getItem('meubolso:theme') || 'system') === 'system') applyTheme('system', false);
  });

  $('#bannerAction').addEventListener('click', onBannerAction);
  $('#bannerDismiss').addEventListener('click', onBannerDismiss);

  // cliques delegados
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-add]')) return openTx();
    const tx = t.closest('.tx');
    if (tx) return openTx(tx.dataset.id);
    const cat = t.closest('#donut [data-cat]');
    if (cat && cat.dataset.cat !== '__rest') {
      state.filter = { q: '', type: 'all', cat: cat.dataset.cat };
      $('#search').value = '';
      return go('lancamentos');
    }
    const col = t.closest('#cashflow .col');
    if (col) {
      const [y, m] = col.dataset.month.split('-').map(Number);
      state.view = { y, m };
      return render();
    }
    if (t.closest('#loadDemo')) return loadDemo();
    if (t.closest('#clearFilters')) {
      state.filter = { q: '', type: 'all', cat: 'all' };
      $('#search').value = '';
      return render();
    }
    if (t.closest('[data-go]')) return go(t.closest('[data-go]').dataset.go);
    if (t.closest('[data-logout]')) return doLogout();
    if (t.closest('[data-close]')) return closeDialog(t.closest('dialog'));
  });

  // fechar modal clicando fora
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => e.target === d && closeDialog(d)));

  // filtros
  $('#search').addEventListener('input', (e) => {
    state.filter.q = e.target.value;
    renderTransactions();
  });
  $('#typeFilter').addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]');
    if (!b) return;
    state.filter.type = b.dataset.type;
    renderTransactions();
  });
  $('#catFilter').addEventListener('change', (e) => {
    state.filter.cat = e.target.value;
    renderTransactions();
  });
  $('#exportMonth').addEventListener('click', () => exportCSV(false));

  // orçamentos
  $('#budgetGrid').addEventListener('input', () => {
    $('#budgetGrid').dataset.dirty = '1';
    updateBudgetTotal();
  });
  $('#suggestBudgets').addEventListener('click', suggestBudgets);
  $('#budgetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const budgets = {};
    for (const inp of $$('#budgetGrid input')) {
      const v = parseMoney(inp.value);
      if (Number.isFinite(v) && v > 0) budgets[inp.name] = v;
    }
    state.profile.budgets = budgets;
    $('#budgetGrid').dataset.dirty = '';
    render();
    toast('Orçamentos salvos.');
    fb.updateProfileData(state.user.uid, { budgets }).catch(showError);
  });

  // perfil
  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = e.target.name.value.trim();
    if (name.length < 2) return toast('Informe um nome válido.');
    state.profile.name = name;
    renderUser();
    try {
      await fb.updateProfileData(state.user.uid, { name });
      toast('Perfil atualizado.');
    } catch (err) {
      showError(err);
    }
  });

  // dados
  $('#exportAll').addEventListener('click', () => exportCSV(true));
  $('#backupBtn').addEventListener('click', backup);
  $('#restoreBtn').addEventListener('click', () => $('#restoreInput').click());
  $('#importLocalBtn').addEventListener('click', importLegacy);
  $('#restoreInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed?.transactions)) throw new Error('formato');
      await importList(parsed.transactions, parsed.budgets || parsed.profile?.budgets, 'arquivo de backup');
    } catch {
      toast('Arquivo inválido. Use um backup gerado pelo Controlador de Despesas.');
    }
  });

  // conta
  $('#changePw').addEventListener('click', async () => {
    try {
      await fb.resetPassword(state.user.email);
      toast(`Enviamos um e-mail para ${state.user.email} com o link para trocar a senha.`);
    } catch (err) {
      showError(err);
    }
  });
  $('#deleteAccountBtn').addEventListener('click', async () => {
    const isPassword = state.user.providerData.some((p) => p.providerId === 'password');
    const { ok, password } = await confirmDialog({
      title: 'Excluir conta permanentemente?',
      text: `Isso apaga sua conta e ${plural(state.txs.length, 'lançamento', 'lançamentos')}. Recomendamos baixar um backup antes. Esta ação não pode ser desfeita.`,
      okLabel: 'Excluir minha conta',
      danger: true,
      password: isPassword,
    });
    if (!ok) return;
    try {
      toast('Excluindo conta…');
      const unsubs = state.unsubs;
      state.unsubs = [];
      unsubs.forEach((u) => u());
      await fb.deleteAccount(password);
      toast('Conta excluída. Sentiremos sua falta!');
    } catch (err) {
      showError(err);
      if (state.user) startSession(state.user);
    }
  });

  // atalhos
  document.addEventListener('keydown', (e) => {
    if (!state.user || document.querySelector('dialog[open]')) return;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      openTx();
    } else if (e.key === 'ArrowLeft') $('#prevMonth').click();
    else if (e.key === 'ArrowRight') $('#nextMonth').click();
  });

  const topbar = $('.topbar');
  window.addEventListener('scroll', () => topbar.classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  let rz;
  window.addEventListener('resize', () => {
    clearTimeout(rz);
    rz = setTimeout(() => state.user && render(), 150);
  });

  window.addEventListener('online', render);
  window.addEventListener('offline', render);
}

async function doLogout() {
  const { ok } = await confirmDialog({ title: 'Sair da conta?', text: 'Seus dados continuam salvos na nuvem. Basta entrar de novo para acessá-los.', okLabel: 'Sair' });
  if (!ok) return;
  stopSession();
  await fb.logout();
}

/* =========================================================
   Início
   ========================================================= */
function boot() {
  applyTheme(localStorage.getItem('meubolso:theme') || 'system', false);
  if (!fb.isConfigured) return showScreen('setup');
  readRoute();
  bindAuth();
  bindApp();
  bindTxDialog();
  setAuthMode('login');

  fb.watchAuth((user) => {
    if (user) {
      if (state.user?.uid !== user.uid) {
        showScreen('splash');
        startSession(user);
      }
    } else {
      stopSession();
      pendingSignupName = '';
      $('#authForm').reset();
      setAuthMode('login');
      showScreen('auth');
    }
  });
}

boot();
