// Inicialização do Firebase e camada de acesso a dados.
import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  deleteUser,
  setPersistence,
  browserLocalPersistence,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  collection,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  getDocs,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

export const isConfigured = !Object.values(firebaseConfig).some((v) => !v || String(v).includes('COLE_AQUI'));

let app, auth, db;
if (isConfigured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  auth.languageCode = 'pt';
  setPersistence(auth, browserLocalPersistence).catch(() => {});
  // Cache local persistente: o app abre rápido, funciona offline e sincroniza quando a conexão volta.
  try {
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    db = initializeFirestore(app, {});
  }
}

/* ---------------- Auth ---------------- */
export const watchAuth = (cb) => onAuthStateChanged(auth, cb);

export async function signUp(name, email, password) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(cred.user, { displayName: name });
  await ensureProfile(cred.user, name);
  // garante o nome digitado mesmo que o perfil tenha sido criado antes por outra via
  await setDoc(doc(db, 'users', cred.user.uid), { name }, { merge: true });
  return cred.user;
}

export const signIn = (email, password) => signInWithEmailAndPassword(auth, email, password);

export async function signInGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  await ensureProfile(cred.user);
  return cred.user;
}

export const resetPassword = (email) => sendPasswordResetEmail(auth, email);
export const logout = () => signOut(auth);

export async function deleteAccount(password) {
  const user = auth.currentUser;
  const isGoogle = user.providerData.some((p) => p.providerId === 'google.com');
  if (isGoogle && !password) await reauthenticateWithPopup(user, new GoogleAuthProvider());
  else await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
  // apaga lançamentos, depois o perfil, depois a conta
  const snap = await getDocs(collection(db, 'users', user.uid, 'transactions'));
  await commitInChunks(snap.docs.map((d) => (b) => b.delete(d.ref)));
  await deleteDoc(doc(db, 'users', user.uid));
  await deleteUser(user);
}

/* ---------------- Perfil ---------------- */
async function ensureProfile(user, name) {
  const ref = doc(db, 'users', user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      name: name || user.displayName || (user.email || '').split('@')[0],
      email: user.email || '',
      createdAt: serverTimestamp(),
      budgets: {},
      settings: { dismissedFixed: [] },
    });
  }
}

export function watchProfile(uid, cb, onError, fallbackName) {
  return onSnapshot(
    doc(db, 'users', uid),
    async (snap) => {
      if (!snap.exists()) {
        if (auth.currentUser) await ensureProfile(auth.currentUser, fallbackName?.()).catch(onError);
        return;
      }
      cb(snap.data());
    },
    onError
  );
}

export async function updateProfileData(uid, patch) {
  await updateDoc(doc(db, 'users', uid), patch);
  if (patch.name && auth.currentUser) await updateProfile(auth.currentUser, { displayName: patch.name });
}

/* ---------------- Lançamentos ---------------- */
const txCol = (uid) => collection(db, 'users', uid, 'transactions');

export function watchTransactions(uid, cb, onError) {
  return onSnapshot(
    txCol(uid),
    { includeMetadataChanges: true },
    (snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id, _pending: d.metadata.hasPendingWrites })), snap.metadata.fromCache),
    onError
  );
}

export const newTxId = (uid) => doc(txCol(uid)).id;

function clean(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && k !== 'id' && !k.startsWith('_')) out[k] = v;
  return out;
}

export const saveTx = (uid, tx) => setDoc(doc(db, 'users', uid, 'transactions', tx.id), clean(tx));
export const removeTx = (uid, id) => deleteDoc(doc(db, 'users', uid, 'transactions', id));

async function commitInChunks(ops) {
  for (let i = 0; i < ops.length; i += 450) {
    const batch = writeBatch(db);
    ops.slice(i, i + 450).forEach((op) => op(batch));
    await batch.commit();
  }
}

export const saveManyTx = (uid, list) =>
  commitInChunks(list.map((tx) => (b) => b.set(doc(db, 'users', uid, 'transactions', tx.id), clean(tx))));

export const removeManyTx = (uid, ids) =>
  commitInChunks(ids.map((id) => (b) => b.delete(doc(db, 'users', uid, 'transactions', id))));

/* ---------------- Erros em português ---------------- */
export function errorMessage(err) {
  const code = err?.code || '';
  const map = {
    'auth/invalid-email': 'E-mail inválido.',
    'auth/missing-email': 'Informe seu e-mail.',
    'auth/email-already-in-use': 'Já existe uma conta com este e-mail. Tente entrar.',
    'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
    'auth/missing-password': 'Informe sua senha.',
    'auth/invalid-credential': 'E-mail ou senha incorretos.',
    'auth/wrong-password': 'Senha incorreta.',
    'auth/user-not-found': 'Não encontramos uma conta com este e-mail.',
    'auth/too-many-requests': 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
    'auth/network-request-failed': 'Sem conexão com a internet.',
    'auth/popup-closed-by-user': 'Janela de login fechada antes de concluir.',
    'auth/cancelled-popup-request': 'Janela de login fechada antes de concluir.',
    'auth/popup-blocked': 'O navegador bloqueou a janela de login. Permita pop-ups e tente de novo.',
    'auth/operation-not-allowed': 'Este método de login não está habilitado no Firebase.',
    'auth/unauthorized-domain': 'Este domínio não está autorizado no Firebase (Authentication → Configurações → Domínios autorizados).',
    'auth/requires-recent-login': 'Por segurança, entre novamente antes de fazer isso.',
    'permission-denied': 'Sem permissão para acessar esses dados.',
    unavailable: 'Servidor indisponível no momento. Seus dados ficam salvos e serão enviados quando a conexão voltar.',
  };
  return map[code] || (err?.message ? `Erro: ${err.message}` : 'Algo deu errado. Tente novamente.');
}
