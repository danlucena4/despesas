# Controlador de Despesas

Controle financeiro pessoal: despesas, receitas, orçamentos e sugestões, com conta de usuário e dados salvos na nuvem.

**Acesse:** https://danlucena4.github.io/Controlador-de-Despesas/

## Funcionalidades
- **Conta de usuário**: cadastro com nome, e-mail e senha, login com Google, recuperação de senha
- **Dados na nuvem** (Firebase Firestore): nada se perde, sincroniza entre celular e computador, funciona offline
- **Visão geral**: saldo, receitas, despesas, projeção do mês, fluxo de caixa de 6 meses e gastos por categoria
- **Lançamentos**: busca, filtros por tipo e categoria, edição, exclusão com "desfazer", exportação CSV
- **Lançamentos fixos**: no mês seguinte o app oferece lançá-los com um clique
- **Orçamentos** por categoria, com sugestão automática pela média dos últimos meses
- **Sugestões**: taxa de poupança, regra 50/30/20, gastos formiga, assinaturas, aumento por categoria…
- **Configurações**: perfil, tema claro/escuro, backup/importação, troca de senha, exclusão de conta
- Atalhos: `N` novo lançamento · `←` `→` troca de mês

## Arquitetura
Site estático (HTML, CSS e JavaScript puro, sem build) hospedado no GitHub Pages, usando o Firebase para
autenticação e banco de dados.

```
index.html             telas (login, app e modais)
css/styles.css         design system e layout responsivo
js/app.js              aplicação
js/firebase.js         autenticação e acesso aos dados
js/firebase-config.js  credenciais públicas do projeto Firebase
js/categories.js       categorias
firestore.rules        regras de segurança do banco
```

Os dados ficam em `users/{uid}` (perfil e orçamentos) e `users/{uid}/transactions/{id}` (lançamentos).
As regras do Firestore garantem que **cada usuário só lê e escreve os próprios dados**.

## Configurar o Firebase (uma vez)
1. Acesse https://console.firebase.google.com e crie um projeto (o Google Analytics pode ficar desativado).
2. **Authentication** → Começar → em *Método de login*, ative **E-mail/senha** e **Google**.
3. **Authentication** → Configurações → *Domínios autorizados* → adicione `danlucena4.github.io`.
4. **Firestore Database** → Criar banco de dados → local `southamerica-east1 (São Paulo)` → modo de produção.
5. **Firestore Database** → Regras → cole o conteúdo de [`firestore.rules`](firestore.rules) → Publicar.
6. **Configurações do projeto** (engrenagem) → *Seus apps* → ícone `</>` (Web) → registre o app →
   copie o objeto `firebaseConfig` para [`js/firebase-config.js`](js/firebase-config.js).

As chaves do `firebaseConfig` não são secretas: elas só identificam o projeto. Quem protege os dados são as regras do Firestore.

## Rodar localmente
```
npx http-server -p 5173
```
e abra http://localhost:5173 (o `localhost` já vem autorizado no Firebase).
