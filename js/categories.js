// Categorias de lançamento. "need" marca necessidades (regra 50/30/20).
export const CATEGORIES = {
  expense: [
    { id: 'moradia', name: 'Moradia', emoji: '🏠', color: '#6366f1', need: true },
    { id: 'mercado', name: 'Mercado', emoji: '🛒', color: '#10b981', need: true },
    { id: 'alimentacao', name: 'Alimentação fora', short: 'Restaurantes', emoji: '🍽️', color: '#f97316', need: false },
    { id: 'transporte', name: 'Transporte', emoji: '🚗', color: '#0ea5e9', need: true },
    { id: 'contas', name: 'Contas da casa', short: 'Contas', emoji: '💡', color: '#eab308', need: true },
    { id: 'saude', name: 'Saúde', emoji: '💊', color: '#ef4444', need: true },
    { id: 'educacao', name: 'Educação', emoji: '📚', color: '#8b5cf6', need: true },
    { id: 'lazer', name: 'Lazer', emoji: '🎉', color: '#ec4899', need: false },
    { id: 'assinaturas', name: 'Assinaturas', emoji: '📺', color: '#06b6d4', need: false },
    { id: 'compras', name: 'Compras', emoji: '🛍️', color: '#a855f7', need: false },
    { id: 'pets', name: 'Pets', emoji: '🐾', color: '#b45309', need: false },
    { id: 'outros', name: 'Outros', emoji: '📦', color: '#64748b', need: false },
  ],
  income: [
    { id: 'salario', name: 'Salário', emoji: '💼', color: '#059669' },
    { id: 'freelance', name: 'Freelance / extra', short: 'Freelance', emoji: '💻', color: '#0ea5e9' },
    { id: 'investimentos', name: 'Rendimentos', emoji: '📈', color: '#8b5cf6' },
    { id: 'outros-rec', name: 'Outras receitas', short: 'Outras', emoji: '💰', color: '#64748b' },
  ],
};

export const ALL_CATS = [...CATEGORIES.expense, ...CATEGORIES.income];
export const catById = (id) => ALL_CATS.find((c) => c.id === id) || CATEGORIES.expense[CATEGORIES.expense.length - 1];
